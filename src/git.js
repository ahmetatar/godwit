import { spawnSync } from 'node:child_process';
import { GodwitError } from './core.js';

/** Everything godwit asks git. State is read from commits, never from the working tree. */

/** What only reads the history gives the same answer until something writes; one command asks a lot of it twice. */
const READS = new Set(['cat-file', 'diff', 'log', 'ls-tree', 'merge-base', 'merge-tree', 'rev-list', 'rev-parse', 'show']);
const answers = new Map();

function run(root, args) {
  if (!READS.has(args[0])) answers.clear();
  const key = [root, ...args].join('\0');
  if (!answers.has(key)) answers.set(key, start(root, args));
  const answer = answers.get(key);
  if (!READS.has(args[0])) answers.clear();
  return answer;
}

function start(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (r.error) throw new GodwitError(`git could not start: ${r.error.message}`);
  return r;
}

/** Runs git and returns its output without the last line break; throws when it fails. */
export function git(root, ...args) {
  const r = run(root, args);
  if (r.status !== 0) throw new GodwitError(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.replace(/\n$/, '');
}

/** Like git(), but null when it fails. */
export function tryGit(root, ...args) {
  const r = run(root, args);
  return r.status === 0 ? r.stdout.replace(/\n$/, '') : null;
}

const lines = (text) => (text ?? '').split('\n').filter(Boolean);
const nulls = (text) => (text ?? '').split('\0').filter(Boolean);

/** The commit a ref names, or null. */
export const commitOf = (root, ref) => tryGit(root, 'rev-parse', '-q', '--verify', `${ref}^{commit}`);
export const currentBranch = (root) => tryGit(root, 'symbolic-ref', '--short', '-q', 'HEAD');
export const isAncestor = (root, a, b) => tryGit(root, 'merge-base', '--is-ancestor', a, b) !== null;

/** A file's text in a commit, or null when it is not there. */
export function readAt(root, ref, path) {
  const r = run(root, ['cat-file', 'blob', `${ref}:${path}`]);
  return r.status === 0 ? r.stdout : null;
}

/** The texts of several files in a commit, in one call; null for each that is not there. */
export function readAllAt(root, ref, paths) {
  if (!paths.length) return [];
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: paths.map((p) => `${ref}:${p}\n`).join(''), maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new GodwitError(`git cat-file --batch failed: ${r.error?.message ?? r.stderr}`);
  let at = 0;
  return paths.map(() => {
    const end = r.stdout.indexOf('\n', at);
    const [, type, size] = r.stdout.toString('utf8', at, end).match(/ (\w+) (\d+)$/) ?? [];
    at = end + 1;
    if (!size) return null;
    const text = r.stdout.toString('utf8', at, at + Number(size));
    at += Number(size) + 1;
    return type === 'blob' ? text : null;
  });
}

/** The files under a folder in a commit. */
export const filesAt = (root, ref, dir) => nulls(tryGit(root, 'ls-tree', '-r', '-z', '--name-only', ref, '--', `${dir}/`));

/** The files that differ between two commits; a renamed file is both its paths. */
export const changedFiles = (root, from, to) => nulls(git(root, 'diff', '--no-renames', '--name-only', '-z', from, to));

/** Uncommitted paths, untracked ones included. */
export const dirtyPaths = (root) => nulls(git(root, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all')).map((l) => l.slice(3));

/** Where a commit left the base: what a human had approved for it. */
export function forkPoint(root, baseRef, ref) {
  const point = tryGit(root, 'merge-base', baseRef, ref);
  if (!point) throw new GodwitError(`${baseRef} and ${ref} share no history. Fetch the full history (in CI: actions/checkout with fetch-depth: 0).`);
  return point;
}

/** Files under `dir` that a commit in from..to changed or removed after they were added. */
export const rewritten = (root, from, to, dir) => [...new Set(lines(git(root, 'log', '-m', '--first-parent', '--format=', '--name-only', '--no-renames', '--diff-filter=MDT', `${from}..${to}`, '--', dir)))];

/** The commits of a branch since it left the base that touched one of `paths`, oldest first. */
export const commitsTouching = (root, from, to, ...paths) => lines(git(root, 'log', '--reverse', '--first-parent', '--format=%H', `${from}..${to}`, '--', ...paths));

/** Those that removed `path`, oldest first. */
export const commitsRemoving = (root, from, to, path) => lines(git(root, 'log', '--reverse', '--first-parent', '--no-renames', '--diff-filter=D', '--format=%H', `${from}..${to}`, '--', path));

/** The last commit up to `ref` that removed a file under `dir`, with its message, or null. */
export const lastRemoving = (root, ref, dir) => git(root, 'log', '-1', '--no-renames', '--diff-filter=D', '--format=%h %B', ref, '--', `${dir}/`).trim() || null;

/** The files a merge that is not finished left in conflict. */
export const conflicted = (root) => nulls(git(root, 'diff', '--name-only', '--diff-filter=U', '-z'));

/**
 * Whether what was found on commit `from` still holds on `to`: nothing but notes changed since, or the only other
 * changes came with merges of the base that had no conflict.
 * @param {(path: string) => boolean} isNote
 */
export function carries(root, from, to, baseRef, isNote) {
  if (!commitOf(root, from)) return false;
  const onlyNotes = (a, b) => changedFiles(root, a, b).every(isNote);
  if (onlyNotes(from, to)) return true;
  if (!isAncestor(root, from, to)) return false;
  let at = commitOf(root, to);
  while (at !== from) {
    const [first, second, ...more] = git(root, 'rev-list', '--parents', '-n', '1', at).split(' ').slice(1);
    if (!first || more.length) return false;
    const clean = second ? isCleanBaseMerge(root, at, first, second, baseRef, onlyNotes) : onlyNotes(first, at);
    if (!clean) return false;
    at = first;
    if (onlyNotes(from, at)) return true;
  }
  return true;
}

/** A merge of the base that holds exactly what git makes of its two sides, notes aside. */
function isCleanBaseMerge(root, merge, first, second, baseRef, onlyNotes) {
  if (!isAncestor(root, second, baseRef)) return false;
  const { tree } = tryMerge(root, first, second);
  return tree !== null && onlyNotes(tree, merge);
}

/** What git makes of two commits: { tree, clashes }. The files in conflict are in the tree with their marks. */
export function tryMerge(root, first, second) {
  const r = run(root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', first, second]);
  const [tree, ...clashes] = r.status === 0 || r.status === 1 ? nulls(r.stdout) : [null];
  return { tree, clashes };
}

/** Brings origin's base and the feature's branch, when origin has it, up to date here. */
export function fetchOrigin(root, base, branch) {
  const heads = tryGit(root, 'ls-remote', '--heads', 'origin', base, branch);
  if (heads === null) return 'origin does not answer (git ls-remote origin failed)';
  const there = new Map(lines(heads).map((l) => l.split('\t').reverse()));
  if (!there.has(`refs/heads/${base}`)) return `origin has no branch ${base}`;
  const full = git(root, 'rev-parse', '--is-shallow-repository') === 'true' ? ['--unshallow'] : [];
  const wanted = [base, branch].filter((b) => there.has(`refs/heads/${b}`));
  if (!full.length && wanted.every((b) => commitOf(root, `refs/remotes/origin/${b}`) === there.get(`refs/heads/${b}`))) return null;
  const r = run(root, ['fetch', '-q', ...full, 'origin', ...wanted.map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`)]);
  return r.status === 0 ? null : `git fetch failed: ${r.stderr.trim()}`;
}

/** Brings origin's base and every branch below `prefix` up to date here, and drops those origin no longer has. */
export function fetchBranches(root, base, prefix) {
  const full = git(root, 'rev-parse', '--is-shallow-repository') === 'true' ? ['--unshallow'] : [];
  const r = run(root, ['fetch', '-q', '--prune', ...full, 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`, `+refs/heads/${prefix}*:refs/remotes/origin/${prefix}*`]);
  return r.status === 0 ? null : `git fetch failed: ${r.stderr.trim()}`;
}

/** The names of origin's branches below `prefix`, as they were last fetched. */
export const branchesOf = (root, prefix) => lines(git(root, 'for-each-ref', '--format=%(refname:lstrip=3)', `refs/remotes/origin/${prefix}`));

/** Those of them that a commit was built on and the base does not have. */
export const unmergedIn = (root, ref, baseRef, prefix) => lines(git(root, 'for-each-ref', '--format=%(refname:lstrip=3)', '--merged', ref, '--no-merged', baseRef, `refs/remotes/origin/${prefix}`));

/** The last commit up to `ref` that touched a file. */
export const lastTouching = (root, ref, path) => git(root, 'log', '-1', '--format=%H', ref, '--', path);

/** The messages of a branch's commits, oldest first; none when it does not exist. */
export const messagesOf = (root, ref) => nulls(tryGit(root, 'log', '--reverse', '--first-parent', '-z', '--format=%B', ref));

/** Makes a commit without files on top of `ref`, or a first one when that is not there. Returns it; no branch moves. */
export function commitEmpty(root, ref, message) {
  const parent = commitOf(root, ref);
  const tree = git(root, 'hash-object', '-w', '-t', 'tree', '/dev/null');
  return git(root, 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message);
}

/** Pushes one commit to a branch that must not have moved. Returns why it could not, or null. */
export function pushCommit(root, commit, branch) {
  const r = run(root, ['push', '-q', 'origin', `${commit}:refs/heads/${branch}`]);
  if (r.status !== 0) return r.stderr.trim();
  run(root, ['update-ref', `refs/remotes/origin/${branch}`, commit]);
  return null;
}

/** Pushes HEAD to the branch on origin. Returns why it could not, or null. */
export function push(root, branch) {
  const r = run(root, ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`]);
  if (r.status !== 0) return r.stderr.trim();
  run(root, ['update-ref', `refs/remotes/origin/${branch}`, 'HEAD']);
  return null;
}
