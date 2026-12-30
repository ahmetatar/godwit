import { carries, commitOf } from './git.js';
import { evidenceAt, failures } from './evidence.js';
import { gatesChanged, guardedChanges, lockAt, lockProblems } from './lock.js';
import { isNote, specAt } from './project.js';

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
 */
export function stateAt(project, ref, id) {
  const lock = lockAt(project, ref, id);
  if (!lock) return { name: 'unlocked', reasons: [], rounds: 0, records: [] };
  const records = evidenceAt(project, ref, id).filter((r) => r.lock === lock.hash);
  const rounds = records.filter((r) => failures(r).length).length;
  const before = records.findLast((r) => r.kind === 'verdicts' && commitOf(project.root, r.commit)) ?? null;
  const at = (name, reasons = [], found = {}) => ({ name, reasons, lock, records, rounds, before, ...found });

  const broken = [
    ...lockProblems(project, ref, id, lock),
    ...guardedChanges(project, ref, id).map((p) => `${p} is not this branch's to change`),
    ...(gatesChanged(project, lock) ? ['the gates are not the ones the spec was locked with'] : []),
  ];
  if (broken.length) return at('broken', broken);

  const spec = specAt(project, ref, id);
  const holds = (kind, ids) => (r) => r.kind === kind && sameIds(r, ids) && carries(project.root, r.commit, ref, project.baseRef, isNote(id));
  const tests = records.findLast(holds('tests', testedAcs(spec))) ?? null;
  if (!tests) return at('unbuilt');
  const verdicts = records.findLast(holds('verdicts', judgedAcs(spec))) ?? null;
  const found = [tests, verdicts].filter(Boolean).flatMap(failures);
  if (found.length) return at('failing', found, { tests, verdicts });
  return at(verdicts ? 'passed' : 'unjudged', [], { tests, verdicts });
}

export const testedAcs = (spec) => spec.acs.filter((ac) => ac.tests.length).map((ac) => ac.id);
export const judgedAcs = (spec) => spec.acs.filter((ac) => ac.check !== 'person').map((ac) => ac.id);

/** A result counts only when it has each AC once and no other. */
const sameIds = (record, ids) => record.acs.length === ids.length && ids.every((id) => record.acs.some((ac) => ac.id === id));

/**
 * Whether a feature was built and passed, for whatever code came after it: another feature's merge does not undo a verdict,
 * since CI runs every finished feature's tests.
 */
export function isFinished(project, ref, id) {
  const lock = lockAt(project, ref, id);
  if (!lock) return false;
  const last = evidenceAt(project, ref, id).findLast((r) => r.kind === 'verdicts' && r.lock === lock.hash);
  return Boolean(last) && failures(last).length === 0;
}
