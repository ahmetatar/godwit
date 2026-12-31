import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { print, runShell, short, tail } from './core.js';
import { conflicted, git, tryGit } from './git.js';
import { specAt } from './project.js';
import { passTogether, runAcs, runGates, runner } from './run.js';

/**
 * Tries open pull requests together, on the base as it is now: each passed alone, and still two may not fit. It works in a
 * checkout of its own that is thrown away, moves no branch and pushes nothing. What it finds approves nothing.
 */

/**
 * @param {{ [id: string]: string }} heads the commit of each pull request, by feature id
 * @param {string[]} finished the merged features, whose tests have to go on passing
 * @returns {{ result: 'passed'|'failed'|'skipped', problems: string[], notes: string[] }} notes: what could not be checked here
 */
export function tryTogether(project, heads, finished) {
  const dir = mkdtempSync(join(tmpdir(), 'godwit-together-'));
  git(project.root, 'worktree', 'prune');
  git(project.root, 'worktree', 'add', '-q', '--detach', '--force', dir, project.baseRef);
  try {
    return tryIn({ ...project, root: dir }, heads, finished);
  } finally {
    tryGit(project.root, 'worktree', 'remove', '--force', dir);
    rmSync(dir, { recursive: true, force: true });
  }
}

const merge = (at, sha) => tryGit(at.root, '-c', 'user.name=godwit', '-c', 'user.email=godwit@localhost', 'merge', '-q', '--no-ff', '--no-edit', sha) !== null;

function tryIn(at, heads, finished) {
  const problems = [];
  const included = [];
  for (const [id, sha] of Object.entries(heads)) {
    print(`Merging ${id} at ${short(sha)}`);
    if (merge(at, sha)) included.push(id);
    else {
      problems.push(`${id} conflicts with ${included.join(', ') || 'the base'}: ${conflicted(at.root).join(', ')}`);
      tryGit(at.root, 'merge', '--abort');
    }
  }
  const unready = prepare(at);
  if (unready) return conclude(problems, [unready]);

  const failed = failuresOf(at, included, finished);
  const notes = [];
  for (const owner of new Set(failed.map((f) => f.owner))) {
    const mine = failed.filter((f) => f.owner === owner);
    // what fails here without the others too says something of this computer, not of them
    const alone = aloneIn(at, owner && included.includes(owner) ? heads[owner] : null, mine.map((f) => f.command));
    for (const f of mine) (alone.has(f.command) ? notes : problems).push(alone.has(f.command) ? `${f.what} fails here without the others too, so it says nothing` : `${f.what} fails: ${lastLine(f.output)}`);
  }
  return conclude(problems, notes);
}

const conclude = (problems, notes) => ({ result: problems.length ? 'failed' : notes.length ? 'skipped' : 'passed', problems, notes });
const lastLine = (text) => text.trim().split('\n').at(-1).slice(0, 300);

/** Runs what a fresh checkout needs first. Returns why it could not, or null. */
function prepare({ prepare: command, root }) {
  if (!command) return null;
  const { code, output } = runShell(command, root);
  return code === 0 ? null : `\`${command}\` fails in a fresh checkout, so nothing was run: ${lastLine(tail(output))}`;
}

/** Every gate and AC test that fails: { owner, what, command, output }; owner: the feature it is of, null for a gate. */
function failuresOf(at, included, finished) {
  const run = runner(at);
  const gates = runGates(at, run).map((g) => ({ ...g, owner: null, what: `gate \`${g.command}\`` }));
  const specs = new Map([...included, ...finished].map((id) => [id, specAt(at, 'HEAD', id)]));
  const older = finished.filter((id) => !included.includes(id));
  const passed = passTogether(at, [...new Set(older.flatMap((id) => specs.get(id).acs.flatMap((ac) => ac.tests)))]);
  const tests = [...included, ...(passed ? [] : older)].flatMap((id) => runAcs(at, specs.get(id), run, `${id} `)
    .flatMap((ac) => ac.runs.map((r) => ({ ...r, owner: id, what: `${id} ${ac.id}` }))));
  return [...gates, ...tests].filter((r) => r.code !== 0);
}

/** Which of the commands fail on the base with one pull request, or with none. */
function aloneIn(at, sha, commands) {
  git(at.root, 'checkout', '-q', '--force', '--detach', at.baseRef);
  git(at.root, 'clean', '-fdq');
  if ((sha && !merge(at, sha)) || prepare(at)) return new Set(commands);
  const run = runner(at);
  return new Set(commands.filter((c) => run('alone', c).code !== 0));
}
