import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { GodwitError, bullets, print, runShell, sha256, short, tail } from './core.js';
import { git, readAllAt } from './git.js';
import { ARCHITECTURE, FEATURES, draftSpec, paths, testCommand } from './project.js';

/**
 * Whether the AC tests of a draft can tell right from wrong, before there is a product to run them on. Whoever drafts
 * writes stand-ins in a folder outside the repository, each a few files laid over the product:
 *   <folder>/<id>/right/                 does what the spec says: every AC test passes
 *   <folder>/<id>/wrong/AC-04-<what>/    laid over the right one, breaks AC-04: a test of AC-04 fails
 * Without its own stand-in the product should fail each test. What comes before the feature and is not merged is there in
 * each trial, as the right stand-in of that feature. The stand-ins are never committed: the builder does not get to see them.
 *
 * docs/features/<id>/trial.json keeps what was found, for the tests as they were: { tests: hash, acs: [{ id, before }],
 * wrong: [{ name, ac, why }], seal }. before: why the product failed the AC, or null when it passes that already.
 */

/** How long one test may take: a broken stand-in can hang it. */
const LONGEST = 2 * 60_000;
/** How much of why a test failed is kept, in characters. */
const REASON = 300;
const AUTHOR = ['-c', 'user.name=godwit', '-c', 'user.email=godwit@localhost', '-c', 'commit.gpgsign=false'];

const hash = (value) => short(sha256(JSON.stringify(value)));
const sealOf = ({ tests, acs, wrong }) => hash([tests, acs, wrong]);
const testedIn = (spec) => spec.acs.filter((ac) => ac.tests.length);
const textsHere = ({ root }) => (files) => files.map((p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null));
/** What a trial is for: which tests each AC has, and what is in them. */
const testsHash = (spec, texts) => hash(testedIn(spec).map((ac) => [ac.id, ac.tests, texts(ac.tests)]));

/** Why the tests of a spec do not count as tried, in a commit or, without `ref`, in the working tree; null when they do. */
export function untried(project, id, spec, ref) {
  if (!testedIn(spec).length) return null;
  const { trial: path } = paths(id);
  const texts = ref ? (files) => readAllAt(project.root, ref, files) : textsHere(project);
  const [text] = texts([path]);
  if (text === null) return `${id}: nobody tried whether its AC tests can tell right from wrong`;
  const trial = parse(text);
  if (!trial || trial.seal !== sealOf(trial)) return `${path} was edited. Only godwit trial writes it`;
  return trial.tests === testsHash(spec, texts) ? null : `${id}: its AC tests changed since they were tried`;
}

/** The trial in the working tree, or null. */
export const trialOf = (project, id) => parse(textsHere(project)([paths(id).trial])[0]);

function parse(text) {
  try {
    const trial = JSON.parse(text);
    return Array.isArray(trial?.acs) && Array.isArray(trial.wrong) ? trial : null;
  } catch {
    return null;
  }
}

/** What to do about tests that were not tried. */
export const trialStep = (id) => `Write stand-ins for ${id} in a folder outside the repository (godwit trial --help), then: godwit trial ${id} <folder>   (with a Bash timeout of 600000 ms)`;

/** What a trial showed, for those who read the draft after it. */
export function trialLines({ acs, wrong }) {
  return [
    ...acs.map((ac) => `${ac.id} on the product as it is: ${ac.before === null ? 'passes already' : ac.before}`),
    ...wrong.map((w) => `${w.ac} on the wrong stand-in ${w.name}: ${w.why}`),
  ];
}

/** Writes what a trial found for the tests as they are in the working tree. */
export function recordTrial(project, id, { acs, wrong }) {
  const trial = { tests: testsHash(draftSpec(project, id), textsHere(project)), acs, wrong };
  writeFileSync(join(project.root, paths(id).trial), `${JSON.stringify({ ...trial, seal: sealOf(trial) }, null, 2)}\n`);
}

/**
 * Runs the AC tests of a draft in the working tree against its stand-ins, and records it when they can tell them apart.
 * @param {{ nodes: object[], finished: Set<string> }} plan the graph as drafted, and what of it is merged
 * @returns {{ problems: string[], acs: object[], wrong: object[] }}
 */
export function tryTests(project, plan, id, folder) {
  const spec = draftSpec(project, id);
  if (!testedIn(spec).length) throw new GodwitError(`${id} has no AC with a test: there is nothing to try.`);
  const { earlier, right, wrongs } = standIns(project, plan, id, spec, folder);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'godwit-trial-')));
  try {
    const at = { ...project, root };
    copyDraft(project, root);
    const unready = project.prepare && failing(at, project.prepare);
    if (unready) throw new GodwitError(`Nothing was tried: \`${project.prepare}\` fails in a fresh copy: ${unready.why}`);
    const found = tryIn(at, spec, earlier, right, wrongs);
    if (!found.problems.length) recordTrial(project, id, found);
    return found;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The folders of the stand-ins a trial needs: { earlier, right, wrongs: [{ name, ac, dir }] }. */
function standIns(project, plan, id, spec, folder) {
  if (!existsSync(folder)) throw new GodwitError(`There is no folder ${folder}.`);
  const top = realpathSync(folder);
  if (!relative(realpathSync(project.root), top).startsWith('..')) throw new GodwitError('The stand-ins must be outside the repository: they are never committed.');
  const earlier = comesBefore(project, plan, id).map((other) => join(top, other, 'right'));
  const right = join(top, id, 'right');
  const wrong = join(top, id, 'wrong');
  const names = existsSync(wrong) ? readdirSync(wrong).filter((n) => !n.startsWith('.')).sort() : [];
  const tested = testedIn(spec).map((ac) => ac.id);
  const wrongs = names.map((name) => ({ name, ac: name.match(/^AC-\d+/)?.[0] ?? null, dir: join(wrong, name) }));
  const dirs = [...earlier, right, ...wrongs.map((w) => w.dir)];
  const reserved = [...project.testRoots, FEATURES, ARCHITECTURE];
  const problems = [
    ...[...earlier, right].filter((dir) => !existsSync(dir)).map((dir) => `${dir} is missing`),
    ...wrongs.filter((w) => !tested.includes(w.ac)).map((w) => `${w.dir}: its name has to start with an AC that has a test, as in AC-01-limit-off-by-one`),
    ...tested.filter((ac) => !wrongs.some((w) => w.ac === ac)).map((ac) => `${ac} has no wrong stand-in: ${join(wrong, `${ac}-<what is wrong>`)}`),
    ...dirs.flatMap((dir) => reserved.filter((p) => existsSync(join(dir, p))).map((p) => `${join(dir, p)}: a stand-in is of the product, never of its tests or specs`)),
  ];
  if (problems.length) throw new GodwitError(`Nothing was tried:\n${bullets(problems).join('\n')}`);
  return { earlier, right, wrongs };
}

/** What has to be merged before a feature is built and is not yet, each after what comes before it. */
function comesBefore(project, { nodes, finished }, id) {
  const found = new Set();
  const seen = new Set([id]);
  const needs = ({ id: of, phase, kind, depends_on: named }) => [
    ...(kind === 'feature' ? nodes.filter((n) => n.phase === phase && n.kind === 'shared').map((n) => n.id) : []),
    ...named,
    ...draftSpec(project, of).uses.map((u) => u.feature),
  ];
  const visit = (of) => needs(nodes.find((n) => n.id === of)).filter((other) => !finished.has(other) && !seen.has(other)).forEach((other) => {
    seen.add(other);
    visit(other);
    found.add(other);
  });
  visit(id);
  return [...found];
}

/** A copy of the working tree without what git ignores, in a repository of its own, to go back to between the trials. */
function copyDraft(project, root) {
  const files = git(project.root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter((p) => p && existsSync(join(project.root, p)));
  for (const p of files) cpSync(join(project.root, p), join(root, p), { recursive: true, verbatimSymlinks: true });
  git(root, 'init', '-q');
  git(root, 'add', '-A', '-f');
  git(root, ...AUTHOR, 'commit', '-q', '--no-verify', '-m', 'Draft');
}

function tryIn(at, spec, earlier, right, wrongs) {
  const acs = testedIn(spec);
  const problems = [];
  const label = (what, ac, result) => print(`${result}  ${what}  ${ac}`);
  // what preparing left behind, such as the packages it installed, stays there for every trial
  const kept = git(at.root, 'ls-files', '-z', '--others', '--directory').split('\0').filter(Boolean);
  /** Lays the folders over the draft and runs the tests of some ACs: { results } by AC, or { broken } when it does not build. */
  const run = (dirs, wanted) => {
    git(at.root, 'reset', '-q', '--hard');
    git(at.root, 'clean', '-fdxq', ...kept.flatMap((p) => ['-e', `/${p.replace(/[\\*?[\]]/g, '\\$&')}`]));
    for (const dir of dirs) cpSync(dir, at.root, { recursive: true });
    const broken = at.build && failing(at, at.build);
    if (broken) return { broken };
    return { results: new Map(wanted.map((ac) => [ac.id, ac.tests.map((t) => failing(at, testCommand(at, t))).filter(Boolean)])) };
  };

  const rightly = run([...earlier, right], acs);
  if (rightly.broken) return { problems: [`the right stand-in does not build: ${rightly.broken.output}`], acs: [], wrong: [] };
  for (const [id, failed] of rightly.results) {
    label('right', id, failed.length ? 'FAIL' : 'ok  ');
    problems.push(...failed.map((f) => `${id} fails on the right stand-in, so the test or the stand-in is wrong:\n${f.output}`));
  }
  if (problems.length) return { problems, acs: [], wrong: [] };

  const before = run(earlier, acs);
  const found = acs.map((ac) => {
    const [first] = before.broken ? [before.broken] : before.results.get(ac.id);
    label('before', ac.id, first ? 'ok  ' : 'pass');
    if (first?.late) problems.push(`${ac.id} takes longer than ${LONGEST / 60_000} minutes on the product as it is: a test has to fail, not to hang`);
    return { id: ac.id, before: first?.why ?? null };
  });
  const wrong = wrongs.map(({ name, ac, dir }) => {
    const { broken, results } = run([...earlier, right, dir], acs.filter((x) => x.id === ac));
    const [first] = broken ? [broken] : results.get(ac);
    label('wrong', name, first && !broken && !first.late ? 'ok  ' : 'FAIL');
    if (broken) problems.push(`the wrong stand-in ${name} does not build, so it shows nothing: ${broken.output}`);
    else if (!first) problems.push(`${ac} passes on the wrong stand-in ${name}: its test is too loose, or the stand-in breaks something else`);
    else if (first.late) problems.push(`${ac} takes longer than ${LONGEST / 60_000} minutes on the wrong stand-in ${name}: it has to fail, not to hang`);
    return { name, ac, why: first?.why ?? null };
  });
  return { problems, acs: found, wrong };
}

/** Runs a command; null when it passes, else { output, why, late }. */
function failing({ root }, command) {
  const { code, output } = runShell(command, root, LONGEST);
  return code === 0 ? null : { output: tail(output, 30), why: reasonIn(output.replaceAll(root, '.')), late: code === 124 };
}

/** What says best why something failed: the assertion with the values that differ, else an error, else the last line. */
function reasonIn(output) {
  const lines = output.replace(/\u001B\[[\d;?]*[A-Za-z]/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => /assert|expected/i.test(l));
  if (at < 0) return (lines.find((l) => /error|cannot|not found/i.test(l)) ?? lines.at(-1) ?? 'no output').slice(0, REASON);
  const [said, ...rest] = lines.slice(at, at + 40);
  const stack = rest.findIndex((l) => /^at /.test(l));
  const values = (stack < 0 ? rest.slice(0, 2) : rest.slice(0, stack)).filter((l) => l !== '+ actual - expected' && /\w/.test(l));
  const differ = values.filter((l) => /^[+-]/.test(l));
  return [said, ...(differ.length ? differ : values)].join(' ').replace(/\s+/g, ' ').slice(0, REASON);
}

/** The form of the folder, for godwit trial --help. */
export const TRIAL_FORM = `The folder holds, for each feature, files that are laid over the product:
  <folder>/<id>/right/                 a small product that does what the spec says; every AC test has to pass on it
  <folder>/<id>/wrong/AC-04-<what>/    only the files that differ from right, with one thing wrong; a test of AC-04 has to fail
Every AC with a test needs a wrong one, and a limit one on each side of it. Name it after what is wrong: the reviewer reads it.
What has to be merged before the feature and is not yet needs a right one in the same folder. It is laid first, and a file
that both have is taken from the later one, so that file has to do what both need. Keep the folder out of the repository.`;
