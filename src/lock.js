import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GodwitError, bullets, sha256 } from './core.js';
import { changedFiles, filesAt, forkPoint, readAllAt, readAt } from './git.js';
import { ARCHITECTURE, FEATURES, WORKFLOW, draftSpec, isNote, paths } from './project.js';

/**
 * lock.json: { feature, lockedAt, files: { path: sha256 }, gates: sha256 }. It holds the hashes of the spec, its AC tests
 * and the gates. The spec is approved once this file is on the remote base branch; nothing here says who approved it.
 */

const gatesHash = (project) => sha256(JSON.stringify([project.gates, project.testRoots, project.oneFile]));
const inside = (roots) => (path) => roots.some((r) => path === r || path.startsWith(`${r}/`));

/** Writes lock.json for the spec and the AC tests in the working tree. */
export function writeLock(project, id) {
  const spec = draftSpec(project, id);
  const tests = [...new Set(spec.acs.flatMap((ac) => ac.tests))];
  const problems = [
    ...tests.filter((t) => !existsSync(join(project.root, t))).map((t) => `${t} does not exist`),
    ...tests.filter((t) => !inside(project.testRoots)(t)).map((t) => `${t} is outside the test roots (${project.testRoots.join(', ')})`),
  ];
  if (problems.length) throw new GodwitError(`${id} cannot be locked:\n${bullets(problems).join('\n')}`);
  const files = Object.fromEntries([paths(id).spec, ...tests].map((p) => [p, sha256(readFileSync(join(project.root, p)))]));
  // the time makes locking an unchanged spec again a new approval, with its rounds counted from zero
  const lock = { feature: id, lockedAt: new Date().toISOString(), files, gates: gatesHash(project) };
  writeFileSync(join(project.root, paths(id).lock), `${JSON.stringify(lock, null, 2)}\n`);
  return lock;
}

/** A feature's lock in a commit: { hash, files, gates }, or null when it has none. */
export function lockAt(project, ref, id) {
  const text = readAt(project.root, ref, paths(id).lock);
  if (text === null) return null;
  try {
    const { files, gates } = JSON.parse(text);
    return { hash: sha256(text), files: files ?? {}, gates };
  } catch {
    return { hash: sha256(text), files: {}, gates: null };
  }
}

/** The features with a lock in a commit. */
export function lockedIds(project, ref) {
  return filesAt(project.root, ref, FEATURES).map((p) => p.split('/')).filter((p) => p.length === 4 && p[3] === 'lock.json').map((p) => p[2]);
}

/** Why the spec and the AC tests in a commit are not the locked ones. */
export function lockProblems(project, ref, id, lock) {
  if (!lock.files[paths(id).spec]) return [`${paths(id).lock} is not one godwit lock wrote`];
  const files = Object.keys(lock.files);
  return readAllAt(project.root, ref, files).flatMap((text, i) => {
    if (text === null) return [`${files[i]} is locked and is gone`];
    return sha256(text) === lock.files[files[i]] ? [] : [`${files[i]} is locked and was changed`];
  });
}

/**
 * What a feature's branch changed that is not its to change: the project's policy, the check's workflow, everything in the
 * test roots (helpers and fixtures too), the plan, and every spec, its own included.
 */
export function guardedChanges(project, ref, id) {
  const point = forkPoint(project.root, project.baseRef, ref);
  const inRoots = inside(project.testRoots);
  const note = isNote(id);
  return changedFiles(project.root, point, ref)
    .filter((p) => p === ARCHITECTURE || p === WORKFLOW || inRoots(p) || (p.startsWith(`${FEATURES}/`) && !note(p)));
}

export const gatesChanged = (project, lock) => lock.gates !== gatesHash(project);
