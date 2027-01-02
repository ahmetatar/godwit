import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GodwitError, EXIT, bullets } from './core.js';
import { changedFiles, commitOf, conflicted, currentBranch, dirtyPaths, forkPoint, git, isAncestor, push, readAt, tryGit } from './git.js';
import { hasAsked, nextSource, sourcesOf, withSources, wordsAt } from './intent.js';
import { changeAt, follows, inside, lockAt, lockedIds, writeLock } from './lock.js';
import { nextStep } from './next.js';
import { some } from './order.js';
import { INTENT, branchOf, paths, requireBase, specAt, testCommand } from './project.js';
import { decisionsAt } from './pull.js';
import { isFinished, stateAt } from './state.js';

/**
 * A human wants an approved feature to do something else. The spec and its tests are changed on the feature's own branch,
 * and the same pull request shows the change first, so its one merge approves the code and the spec.
 */

/** The states in which the branch is not ready to have its spec changed; what next says then comes first. */
const NOT_READY = ['offline', 'unplanned', 'unapproved', 'waiting', 'elsewhere', 'uncommitted', 'behind', 'outdated', 'broken'];

/** The step that has to come before a change, or null. */
export function beforeChange(project, id) {
  const step = nextStep(project, id);
  if (NOT_READY.includes(step.state)) return step;
  return step.state === 'merged' ? reopen(project, id) : null;
}

/** What brings back the branch of a merged feature: its change is a new pull request. */
function reopen(project, id) {
  const { root, baseRef } = project;
  const branch = branchOf(id);
  const agent = (reason, step) => ({ state: 'merged', code: EXIT.AGENT, reasons: [reason], steps: [step] });
  const dirty = dirtyPaths(root);
  if (dirty.length) return agent(`uncommitted: ${some(dirty)}`, 'Commit it where it belongs, or ask the human.');
  if (currentBranch(root) !== branch) {
    const own = [branch, `origin/${branch}`].find((b) => commitOf(root, b));
    return agent(`a change is made on ${branch}`, own === branch ? `git switch ${branch}` : `git switch --no-track -c ${branch} ${own ?? baseRef}`);
  }
  return isAncestor(root, baseRef, 'HEAD') ? null : agent(`${branch} is older than ${baseRef}`, `git merge --no-edit ${baseRef}`);
}

/** Where the change starts: what to edit, and the choices so far, put back in decisions.md. */
export function changeBrief(project, id) {
  const spec = specAt(project, 'HEAD', id);
  const file = paths(id).decisions;
  const decisions = isFinished(project, project.baseRef, id) && !changeAt(project, 'HEAD', id) ? null : decisionsAt(project, id);
  if (decisions) writeFileSync(join(project.root, file), `# Decisions\n\n${decisions}\n`);
  const tests = spec.acs.flatMap((ac) => ac.tests.map((t) => `${ac.id}: ${testCommand(project, t)}`));
  return [
    `# Change ${id}: ${spec.title}`,
    `The spec is ${paths(id).spec}; \`godwit card spec\` prints its format. Test roots: ${project.testRoots.join(', ')}.`,
    ...(paths(id).review in lockAt(project, 'HEAD', id).files ? [`What the human said is in ${INTENT}; \`godwit card intent\` prints its format. Their next words on ${id} go at its end as \`${nextSource(wordsAt(project), id)}\`, and the change needs a review.`] : []),
    `## Its AC tests\n\n${bullets(tests).join('\n') || 'None.'}`,
    `## What the builder chose where the spec left it open\n\n${decisions ? `They are in ${file} now. Remove the ones the change overrules and leave the others.\n\n${decisions}` : 'Nothing.'}`,
  ].join('\n\n');
}

/** Locks the spec and tests as the working tree has them, with what the human asked for, and commits and pushes them. */
export function changeSpec(project, id, input) {
  const { root, baseRef } = project;
  const asked = input.replace(/\s+/g, ' ').trim();
  if (!asked) throw new GodwitError('Nothing changed: give what the human asked for, in their words, on stdin.');
  requireBase(project);
  if (currentBranch(root) !== branchOf(id)) throw new GodwitError(`${id} is changed on ${branchOf(id)}, and that is not checked out. Start with godwit brief change ${id}.`);
  const approved = lockAt(project, baseRef, id);
  const { name, change } = stateAt(project, 'HEAD', id);
  const isOld = isFinished(project, baseRef, id) && !isAncestor(root, baseRef, 'HEAD');
  if (!approved || !follows(lockAt(project, 'HEAD', id), approved) || name === 'broken' || isOld) {
    throw new GodwitError(`The branch is not ready for a change. godwit brief change ${id} says what to do.`);
  }

  const inRoots = inside(project.testRoots);
  const { spec, review, lock, decisions } = paths(id);
  const dirty = dirtyPaths(root);
  const edited = dirty.filter((p) => p === spec || inRoots(p));
  const foreign = dirty.filter((p) => !edited.includes(p) && ![lock, INTENT, review, decisions].includes(p));
  if (foreign.length) throw new GodwitError(`Nothing changed: a change of the spec touches the spec and its tests, not ${some(foreign)}.`);
  if (!edited.length) throw new GodwitError(`Nothing changed: edit ${spec} and its tests first.`);
  const taken = lockedIds(project, 'HEAD').filter((other) => other !== id)
    .flatMap((other) => edited.filter((p) => p in lockAt(project, 'HEAD', other).files).map((p) => `${p} is an AC test of ${other}`));
  if (taken.length) throw new GodwitError(`Nothing changed:\n${bullets(taken).join('\n')}`);

  if (review in approved.files && !hasAsked(project, id, asked)) {
    throw new GodwitError(`Nothing changed: add what the human asked for to ${INTENT} as \`${nextSource(wordsAt(project), id)}\`, in the same words.`);
  }

  const before = changedFiles(root, forkPoint(root, baseRef, 'HEAD'), 'HEAD').filter(inRoots);
  writeLock(project, id, {
    from: approved.hash,
    asked: [...(change?.asked ?? []), asked],
    paths: [...new Set([...before, ...edited.filter(inRoots)])],
  });
  git(root, 'reset', '-q'); // git add does not find a file whose removal is staged already
  git(root, 'add', '-A', '--', lock, ...dirty);
  git(root, 'commit', '-q', '-m', `Change the spec of ${id}`, '-m', asked);
  return { files: edited, problem: push(root, branchOf(id)) };
}

/**
 * Takes the base into a changed feature's branch when both added words to intent.md, which git cannot put together: the
 * base's, then those of this change. Also puts intent.md back when the branch did something else to it.
 */
export function syncWords(project, id) {
  const { root, baseRef } = project;
  requireBase(project);
  if (currentBranch(root) !== branchOf(id)) throw new GodwitError(`${branchOf(id)} is not checked out. godwit next ${id} says what to do.`);
  const change = changeAt(project, 'HEAD', id);
  if (!change) throw new GodwitError(`${id} is not changed on its branch: there are no words to keep. godwit next ${id} says what to do.`);
  if (!commitOf(root, 'MERGE_HEAD')) {
    const dirty = dirtyPaths(root);
    if (dirty.length) throw new GodwitError(`Commit first; uncommitted: ${some(dirty)}`);
    if (!isAncestor(root, baseRef, 'HEAD')) tryGit(root, 'merge', '-q', '--no-commit', '--no-ff', baseRef);
  }
  const others = conflicted(root).filter((p) => p !== INTENT);
  if (others.length) throw new GodwitError(`${some(others)} conflict too. godwit next ${id} says what to do.`);
  const theirs = readAt(root, commitOf(root, 'MERGE_HEAD') ?? baseRef, INTENT);
  const mine = readAt(root, change.commit, INTENT);
  if (!sourcesOf(mine).length) throw new GodwitError(`${INTENT} cannot be read in ${change.commit}.`);
  writeFileSync(join(root, INTENT), withSources(theirs ?? mine, mine, id));
  git(root, 'add', '--', INTENT);
  if (commitOf(root, 'MERGE_HEAD')) git(root, 'commit', '-q', '--no-edit');
  else if (dirtyPaths(root).length) git(root, 'commit', '-q', '-m', `Put back what the human said about ${id}`);
}
