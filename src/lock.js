import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GodwitError, bullets, sha256 } from './core.js';
import { parseSpec } from './docs.js';
import { changedFiles, commitsTouching, filesAt, forkPoint, readAllAt, readAt } from './git.js';
import { draftGraph, unitProblems } from './graph.js';
import { draftFiles, intentProblems } from './intent.js';
import { ARCHITECTURE, FEATURES, GRAPH, WORKFLOW, draftSpec, isNote, paths } from './project.js';

/**
 * lock.json: { feature, lockedAt, files: { path: sha256 }, gates: sha256 }. It holds the hashes of the spec, its intent, its
 * AC tests and the gates. The spec is approved once this file is on the remote base branch; nothing here says who approved it.
 *
 * A human who wants something else once the feature is built has the spec changed on the feature's own branch (godwit
 * change). That lock also has `change`: { from, asked: [], files: { path: sha256 | null } }: the hash of the approved lock
 * it changes, what the human asked for, and the other files it changed in the test roots (null: removed). The pull
 * request shows the change first, and merging it approves both.
 */

const gatesHash = (project) => sha256(JSON.stringify([project.gates, project.testRoots, project.oneFile]));
export const inside = (roots) => (path) => roots.some((r) => path === r || path.startsWith(`${r}/`));

/** The hash of a file in the working tree, read as text as readAllAt reads it from a commit, or null when it is not there. */
const hashOf = (project, path) => (existsSync(join(project.root, path)) ? sha256(readFileSync(join(project.root, path), 'utf8')) : null);

/**
 * Writes lock.json for the spec and the AC tests in the working tree.
 * @param {{ from: string, asked: string[], paths: string[] }} [change] when it changes an approved spec; paths: what differs in the test roots
 */
export function writeLock(project, id, change) {
  const { errors, graph } = draftGraph(project, 'HEAD');
  if (errors.length) throw new GodwitError(`${id} cannot be locked:\n${bullets(errors).join('\n')}`);
  const node = graph.nodes.find((n) => n.id === id);
  if (!node) throw new GodwitError(`${id} is not in ${GRAPH} at HEAD: add it and commit first.`);
  const spec = draftSpec(project, id);
  const tests = [...new Set(spec.acs.flatMap((ac) => ac.tests))];
  const approved = lockAt(project, project.baseRef, id);
  const isNew = !change && !approved;
  const problems = [
    ...(isNew && !spec.units ? [`${paths(id).spec} has no Units section; godwit card spec shows its form`] : []),
    ...unitProblems(node, spec),
    ...tests.filter((t) => !existsSync(join(project.root, t))).map((t) => `${t} does not exist`),
    ...tests.filter((t) => !inside(project.testRoots)(t)).map((t) => `${t} is outside the test roots (${project.testRoots.join(', ')})`),
  ];
  if (problems.length) throw new GodwitError(`${id} cannot be locked:\n${bullets(problems).join('\n')}`);
  const files = draftFiles(project, id, spec);
  const { intent } = paths(id);
  const text = existsSync(join(project.root, intent)) ? readFileSync(join(project.root, intent), 'utf8') : null;
  if (text !== null || needsIntent(approved, id)) {
    const unsettled = intentProblems(project, id, text, files, spec);
    if (unsettled.length) throw new GodwitError(`${id} cannot be locked:\n${bullets(unsettled).join('\n')}`);
    files[intent] = hashOf(project, intent);
  }
  // the time makes locking an unchanged spec again a new approval, with its rounds counted from zero
  const lock = { feature: id, lockedAt: new Date().toISOString(), files, gates: gatesHash(project) };
  if (change) {
    const others = change.paths.filter((p) => !(p in files)).map((p) => [p, hashOf(project, p)]);
    lock.change = { from: change.from, asked: change.asked, files: Object.fromEntries(others) };
  }
  writeFileSync(join(project.root, paths(id).lock), `${JSON.stringify(lock, null, 2)}\n`);
  return lock;
}

/** Whether a spec needs its intent reviewed: every one does, but for those approved before godwit had that. */
const needsIntent = (approved, id) => !approved || paths(id).intent in approved.files;

/** Why a commit may not ask for the approval of the lock it has: its spec was not held against what the human said. */
export function approvalProblems(project, ref, id) {
  const { spec, intent } = paths(id);
  const { files } = lockAt(project, ref, id);
  if (!(intent in files)) return needsIntent(lockAt(project, project.baseRef, id), id) ? [`${paths(id).lock} has no reviewed intent: godwit lock asks for it`] : [];
  const [text, specText] = readAllAt(project.root, ref, [intent, spec]);
  const parsed = parseSpec(specText ?? '');
  return parsed.errors.length ? [`${spec} cannot be used: ${parsed.errors[0]}`] : intentProblems(project, id, text, files, parsed);
}

/** A feature's lock in a commit: { hash, files, gates, change }, or null when it has none. */
export function lockAt(project, ref, id) {
  const text = readAt(project.root, ref, paths(id).lock);
  if (text === null) return null;
  try {
    const { files, gates, change } = JSON.parse(text);
    const whole = typeof change?.from === 'string' && Array.isArray(change.asked) && change.asked.length > 0;
    return { hash: sha256(text), files: files ?? {}, gates, change: whole ? { ...change, files: change.files ?? {} } : null };
  } catch {
    return { hash: sha256(text), files: {}, gates: null, change: null };
  }
}

/** Whether a branch's lock is the approved one, or changes it for the human to approve with the feature. */
export const follows = (lock, approved) => lock?.hash === approved.hash || lock?.change?.from === approved.hash;

/**
 * What a branch changes in the approved spec, or null: { from, asked, files, commit }; commit: the one that has the spec
 * and the tests as they were changed.
 */
export function changeAt(project, ref, id) {
  const lock = lockAt(project, ref, id);
  if (!lock?.change || lock.change.from !== lockAt(project, project.baseRef, id)?.hash) return null;
  const point = forkPoint(project.root, project.baseRef, ref);
  return { ...lock.change, commit: commitsTouching(project.root, point, ref, paths(id).lock).at(-1) ?? ref };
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
 * test roots (helpers and fixtures too), the plan, and every spec, its own included. What a human had changed with
 * godwit change is its to have, as it was changed.
 */
export function guardedChanges(project, ref, id) {
  const point = forkPoint(project.root, project.baseRef, ref);
  const inRoots = inside(project.testRoots);
  const note = isNote(id);
  const change = changeAt(project, ref, id);
  const allowed = change ? { ...lockAt(project, ref, id).files, ...change.files } : {};
  const known = Object.keys(allowed);
  const texts = readAllAt(project.root, ref, known);
  const wrong = known.filter((p, i) => (texts[i] === null ? null : sha256(texts[i])) !== allowed[p]);
  const others = changedFiles(project.root, point, ref)
    .filter((p) => p === ARCHITECTURE || p === WORKFLOW || inRoots(p) || (p.startsWith(`${FEATURES}/`) && !note(p)))
    .filter((p) => !(p in allowed) && !(change && p === paths(id).lock));
  return [...wrong, ...others];
}

export const gatesChanged = (project, lock) => lock.gates !== gatesHash(project);
