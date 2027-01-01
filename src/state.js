import { sha256 } from './core.js';
import { carries, commitOf, readAllAt } from './git.js';
import { parseSpec } from './docs.js';
import { evidenceAt, failures, lastVerdictsAt } from './evidence.js';
import { unitsAt } from './graph.js';
import { changeAt, gatesChanged, guardedChanges, lockAt, lockProblems } from './lock.js';
import { isNote, paths, specAt } from './project.js';

/** A feature that failed this often is the human's: a round is a failed result in evidence/. */
export const MAX_ROUNDS = 5;

/**
 * Where a feature stands in one commit, by its files alone:
 *   unlocked  it has no lock.json
 *   broken    the branch changed what is not its to change
 *   blocked   an evaluator finding needs a human decision on this approval
 *   unbuilt   no test result for this code
 *   failing   the tests or the evaluator found a fault in this code
 *   unjudged  the tests pass; the evaluator has not judged this code
 *   passed    the tests and the evaluator pass this code, with every unit in it
 * The units are built one after another. `unit`: the one to pass now, null when each has passed once. `due`: that one and
 * all that passed; their ACs are the ones in `spec`, and only a result for exactly these counts.
 * `reasons`: what is wrong. `tests`, `verdicts`: the results for this code. `before`: the last verdicts for any code.
 * `change`: what the branch changes in the approved spec (changeAt); it starts the rounds from zero.
 */
export function stateAt(project, ref, id) {
  const lock = lockAt(project, ref, id);
  if (!lock) return { name: 'unlocked', reasons: [], rounds: 0, records: [] };
  const change = changeAt(project, ref, id);
  const all = evidenceAt(project, ref, id);
  const records = all.filter((r) => r.lock === lock.hash);
  const rounds = records.filter((r) => failures(r).length).length;
  const at = (name, reasons = [], found = {}) => ({ name, reasons, lock, change, records, rounds, ...found });

  const broken = [
    ...lockProblems(project, ref, id, lock),
    ...guardedChanges(project, ref, id).map((p) => `${p} is not this branch's to change`),
    ...(gatesChanged(project, lock) ? ['the gates are not the ones the spec was locked with'] : []),
  ];
  if (broken.length) return at('broken', broken);

  const whole = specAt(project, ref, id);
  const progress = progressOf(unitsAt(project, ref, id, whole), all);
  const { due } = progress;
  const spec = { ...whole, acs: whole.acs.filter((ac) => due.includes(ac.unit)) };
  const last = (change ? all : records).findLast((r) => r.kind === 'verdicts' && commitOf(project.root, r.commit)) ?? null;
  const before = last?.blockers?.length ? null
    : last && last.lock !== lock.hash ? { ...last, acs: stillAsked(project, ref, id, spec, last) } : last;
  const found = { ...progress, spec, before };
  // A new commit, a test rerun or another verdict cannot settle a product question.
  const unresolved = records.filter((r) => r.kind === 'verdicts' && r.blockers?.length);
  if (unresolved.length) return at('blocked', unresolved.flatMap(failures), found);
  const holds = (kind, ids) => (r) => r.kind === kind && sameUnits(r, due) && sameIds(r, ids) && carries(project.root, r.commit, ref, project.baseRef, isNote(id));
  const tests = records.findLast(holds('tests', testedAcs(spec))) ?? null;
  if (!tests) return at('unbuilt', [], found);
  const verdicts = records.findLast(holds('verdicts', judgedAcs(spec))) ?? null;
  const failed = [tests, verdicts].filter(Boolean).flatMap(failures);
  if (failed.length) return at('failing', failed, { ...found, tests, verdicts });
  return at(verdicts ? 'passed' : 'unjudged', [], { ...found, tests, verdicts });
}

/**
 * How far the units are. One that passed stays due whatever comes after it, also when a new approval changes its ACs, so
 * its tests run again with each later unit.
 * @returns {{ units: string[], unit: string|null, due: string[], passedOn: Map<string, string> }} passedOn: by unit, the
 *   commit it first passed on
 */
function progressOf(units, records) {
  const passedOn = new Map();
  for (const r of records.filter((r) => r.kind === 'verdicts' && !failures(r).length)) {
    for (const unit of r.units ?? []) if (units.includes(unit) && !passedOn.has(unit)) passedOn.set(unit, r.commit);
  }
  const unit = units.find((u) => !passedOn.has(u)) ?? null;
  return { units, unit, due: units.filter((u) => passedOn.has(u) || u === unit), passedOn };
}

/** The verdicts made for another version of the spec whose AC, and the tests it has, are the same now. */
function stillAsked(project, ref, id, spec, { commit, acs }) {
  const then = specAt(project, commit, id).acs;
  return acs.filter((v) => {
    const [was, is] = [then, spec.acs].map((list) => list.find((ac) => ac.id === v.id));
    if (!was || JSON.stringify(was) !== JSON.stringify(is)) return false;
    const [old, now] = [commit, ref].map((at) => readAllAt(project.root, at, is.tests));
    return old.every((text, i) => text === now[i]);
  });
}

export const testedAcs = (spec) => spec.acs.filter((ac) => ac.tests.length).map((ac) => ac.id);
export const judgedAcs = (spec) => spec.acs.filter((ac) => ac.check !== 'person').map((ac) => ac.id);

/** A result counts only when it has each AC once and no other. */
const sameIds = (record, ids) => record.acs.length === ids.length && ids.every((id) => record.acs.some((ac) => ac.id === id));

const sameUnits = (record, units) => record.units?.length === units.length && units.every((u) => record.units.includes(u));

/**
 * Which of the features were built and passed with every unit, for whatever code came after them: another feature's merge does not undo a
 * verdict, since CI runs every finished feature's tests. On the base this means that they were merged.
 * @param {string} [approvals] the commit whose lock.json files count, when they are not those of `ref`
 * @returns {Set<string>}
 */
export function finishedAt(project, ref, ids, approvals = ref) {
  const texts = readAllAt(project.root, approvals, ids.map((id) => paths(id).lock));
  const locks = new Map(ids.map((id, i) => [id, texts[i]]).filter(([, text]) => text !== null).map(([id, text]) => [id, sha256(text)]));
  const last = lastVerdictsAt(project, ref, locks);
  const passed = ids.filter((id) => last.has(id) && !failures(last.get(id)).length);
  const specs = readAllAt(project.root, approvals, passed.map((id) => paths(id).spec));
  // a spec that cannot be read is an error where the plan is read; its feature stays finished, so that its tests still run
  return new Set(passed.filter((id, i) => (parseSpec(specs[i] ?? '').acs ?? []).every((ac) => last.get(id).units?.includes(ac.unit))));
}

export const isFinished = (project, ref, id) => finishedAt(project, ref, [id]).has(id);
