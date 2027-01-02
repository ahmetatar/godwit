import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { print, runShell, short, tail } from './core.js';
import { conflicted, git, readAt, tryGit } from './git.js';
import { withSources } from './intent.js';
import { INTENT, specsAt } from './project.js';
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

const AUTHOR = ['-c', 'user.name=godwit', '-c', 'user.email=godwit@localhost'];

/** Two changes that both added words of the human fit: godwit sync puts those together once one of them is merged. */
function merge(at, sha) {
  if (tryGit(at.root, ...AUTHOR, 'merge', '-q', '--no-ff', '--no-edit', sha) !== null) return true;
  const clash = conflicted(at.root);
  if (clash.length !== 1 || clash[0] !== INTENT) return false;
  const [ours, theirs] = ['HEAD', sha].map((ref) => readAt(at.root, ref, INTENT));
  writeFileSync(join(at.root, INTENT), withSources(ours, theirs));
  git(at.root, 'add', '--', INTENT);
  return tryGit(at.root, ...AUTHOR, 'commit', '-q', '--no-edit') !== null;
}

function tryIn(at, heads, finished) {
  const problems = [];
  const included = [];
  for (const [id, sha] of Object.entries(heads)) {
    print(`Merging ${id} at ${short(sha)}`);
    if (merge(at, sha)) included.push(id);
    else {
      const files = conflicted(at.root).join(', ');
      tryGit(at.root, 'merge', '--abort');
      const against = included.filter((other) => tryGit(at.root, 'merge-tree', '--write-tree', heads[other], sha) === null);
      problems.push(`${id} conflicts with ${(against.length ? against : included).join(', ') || 'the base'}: ${files}`);
    }
  }
  const unready = prepare(at);
  if (unready) return conclude(problems, [unready]);

  const failed = failuresOf(at, included, finished);
  const notes = [];
  const together = [];
  for (const owner of new Set(failed.map((f) => f.owner))) {
    const mine = failed.filter((f) => f.owner === owner);
    // what fails here without the others too says something of this computer, not of them
    const alone = failingWith(at, included.includes(owner) ? [heads[owner]] : [], mine.map((f) => f.command));
    for (const f of mine) {
      if (alone.has(f.command)) notes.push(`${f.what} fails here without the others too, so it says nothing`);
      else together.push(f);
    }
  }
  const breaks = included.length > 2 ? whatBreaks(at, included, heads, together) : new Map();
  problems.push(...together.map((f) => `${f.what} fails${breaks.get(f) ?? ''}: ${lastLine(f.output)}`));
  return conclude(problems, notes);
}

/** For each failure of more than two pull requests, which one brings it when they are added one after another. */
function whatBreaks(at, included, heads, failures) {
  const found = new Map();
  for (let n = 1; n <= included.length && found.size < failures.length; n += 1) {
    const now = included.slice(0, n);
    // the tests of a feature that is not in yet would fail for want of it
    const open = failures.filter((f) => !found.has(f) && (!included.includes(f.owner) || now.includes(f.owner)));
    const failing = open.length ? failingWith(at, now.map((id) => heads[id]), open.map((f) => f.command)) : new Set();
    for (const f of open) if (failing.has(f.command)) found.set(f, ` once ${now.at(-1)} is added to ${now.slice(0, -1).join(', ')}`);
  }
  return found;
}

const conclude = (problems, notes) => ({ result: problems.length ? 'failed' : notes.length ? 'skipped' : 'passed', problems, notes });
const lastLine = (text) => text.trim().split('\n').at(-1).slice(0, 300);

/** Runs what a fresh checkout needs first. Returns why it could not, or null. */
function prepare({ prepare: command, root }) {
  if (!command) return null;
  const { code, output } = runShell(command, root);
  return code === 0 ? null : `\`${command}\` fails in a fresh checkout, so nothing was run: ${lastLine(tail(output))}`;
}

/** What passes is only counted: a large graph has thousands of tests, and the driver reads what is printed. */
const QUIET = { quiet: true };

/** Every gate and AC test that fails: { owner, what, command, output }; owner: the feature it is of, null for a gate. */
function failuresOf(at, included, finished) {
  const run = runner(at, QUIET);
  const gates = runGates(at, run).map((g) => ({ ...g, owner: null, what: `gate \`${g.command}\`` }));
  const specs = specsAt(at, 'HEAD', [...new Set([...included, ...finished])]);
  const older = finished.filter((id) => !included.includes(id));
  const passed = passTogether(at, [...new Set(older.flatMap((id) => specs.get(id).acs.flatMap((ac) => ac.tests)))], QUIET);
  const tests = [...included, ...(passed ? [] : older)].flatMap((id) => runAcs(at, specs.get(id), run, `${id} `)
    .flatMap((ac) => ac.runs.map((r) => ({ ...r, owner: id, what: `${id} ${ac.id}` }))));
  const all = [...gates, ...tests];
  const failed = all.filter((r) => r.code !== 0);
  print(`${all.length - failed.length} of ${all.length} gates and AC tests passed${passed ? ', next to those of the finished features' : ''}`);
  return failed;
}

/** Which of the commands fail on the base with these commits, from a clean start: the gates run first, as they may build. */
function failingWith(at, shas, commands) {
  git(at.root, 'checkout', '-q', '--force', '--detach', at.baseRef);
  git(at.root, 'clean', '-fdxq');
  if (!shas.every((sha) => merge(at, sha)) || prepare(at)) return new Set(commands);
  const run = runner(at, QUIET);
  runGates(at, run);
  return new Set(commands.filter((c) => run('again', c).code !== 0));
}
