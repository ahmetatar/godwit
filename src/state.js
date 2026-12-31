import { sha256 } from './core.js';
import { carries, commitOf, readAllAt } from './git.js';
import { evidenceAt, failures, lastVerdictsAt } from './evidence.js';
import { changeAt, gatesChanged, guardedChanges, lockAt, lockProblems } from './lock.js';
import { isNote, paths, specAt } from './project.js';

/** A feature that failed this often is the human's: a round is a failed result in evidence/. */
export const MAX_ROUNDS = 5;

/**
 * Where a feature stands in one commit, by its files alone:
 *   unlocked  it has no lock.json
 *   broken    the branch changed what is not its to change
 *   unbuilt   no test result for this code
 *   failing   the tests or the evaluator found a fault in this code
 *   unjudged  the tests pass; the evaluator has not judged this code
 *   passed    the tests and the evaluator pass this code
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

  const spec = specAt(project, ref, id);
  const last = (change ? all : records).findLast((r) => r.kind === 'verdicts' && commitOf(project.root, r.commit)) ?? null;
  const before = last && last.lock !== lock.hash ? { ...last, acs: stillAsked(project, ref, id, spec, last) } : last;
  const holds = (kind, ids) => (r) => r.kind === kind && sameIds(r, ids) && carries(project.root, r.commit, ref, project.baseRef, isNote(id));
  const tests = records.findLast(holds('tests', testedAcs(spec))) ?? null;
  if (!tests) return at('unbuilt', [], { before });
  const verdicts = records.findLast(holds('verdicts', judgedAcs(spec))) ?? null;
  const found = [tests, verdicts].filter(Boolean).flatMap(failures);
  if (found.length) return at('failing', found, { tests, verdicts, before });
  return at(verdicts ? 'passed' : 'unjudged', [], { tests, verdicts, before });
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

/**
 * Which of the features were built and passed, for whatever code came after them: another feature's merge does not undo a
 * verdict, since CI runs every finished feature's tests. On the base this means that they were merged.
 * @param {string} [approvals] the commit whose lock.json files count, when they are not those of `ref`
 * @returns {Set<string>}
 */
export function finishedAt(project, ref, ids, approvals = ref) {
  const texts = readAllAt(project.root, approvals, ids.map((id) => paths(id).lock));
  const locks = new Map(ids.map((id, i) => [id, texts[i]]).filter(([, text]) => text !== null).map(([id, text]) => [id, sha256(text)]));
  const last = lastVerdictsAt(project, ref, locks);
  return new Set(ids.filter((id) => last.has(id) && !failures(last.get(id)).length));
}

export const isFinished = (project, ref, id) => finishedAt(project, ref, [id]).has(id);
