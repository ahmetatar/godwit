import { bullets, short } from './core.js';
import { formatCard } from './docs.js';
import { failures } from './evidence.js';
import { forkPoint, git, isAncestor, lastRemoving } from './git.js';
import { failureLog, slugOf } from './github.js';
import { MAX_ROUNDS, judgedAcs } from './state.js';
import { FEATURES, paths, readable, specAt, testCommand } from './project.js';

/** What each agent starts from, so that it opens few files. Claude Code cuts a command's output at 30,000 characters. */
const ROOM = 28_000;

const LOCKFILES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', '*.lock'];

/** Joins the parts; one with a `command` gives way to it when there is no room left. */
function fit(parts) {
  let left = ROOM - parts.filter((p) => typeof p === 'string').reduce((n, p) => n + p.length + 2, 0);
  return parts.map((p) => {
    if (typeof p === 'string') return p;
    if (p.text.length > left) return `${p.title}\n\nToo long to show here: ${p.command}`;
    left -= p.text.length;
    return `${p.title}\n\n${p.text}`;
  }).join('\n\n');
}

/** The spec, with only the ACs of `ids` when they are given. */
function specPart(project, id, ids) {
  const [head, ...acs] = readable(project, 'HEAD', paths(id).spec).split(/^(?=### `AC-\d+`)/m);
  const wanted = acs.filter((ac) => !ids || ids.includes(ac.match(/AC-\d+/)[0]));
  const rest = acs.length - wanted.length;
  return {
    title: `## The spec (${paths(id).spec}, locked${rest ? `; ${rest} ACs of other units are left out` : ''})`,
    text: [head, ...wanted].join(''),
    command: `read ${paths(id).spec}`,
  };
}

/** What to build now and what not yet, for a feature with several units. */
function unitPart({ units, unit, due } = {}) {
  if (!unit || units.length === 1) return [];
  const earlier = due.filter((u) => u !== unit);
  const later = units.filter((u) => !due.includes(u));
  return [[
    `## Your unit: ${unit} (${units.indexOf(unit) + 1} of ${units.length})`,
    'Build this one and no other.',
    ...(earlier.length ? [`Built before it, and their ACs still have to pass: ${earlier.join(', ')}.`] : []),
    ...(later.length ? [`Not now, each has its own turn: ${later.join(', ')}.`] : []),
  ].join('\n\n')];
}

/** The ACs a builder has to read in full: those of its unit, and any that failed. */
function acsToBuild({ unit, spec, tests, verdicts } = {}) {
  if (!unit) return undefined;
  const failed = [
    ...(tests?.acs ?? []).filter((ac) => ac.runs.some((r) => r.code !== 0)),
    ...(verdicts?.acs ?? []).filter((ac) => ac.verdict !== 'pass'),
  ].map((ac) => ac.id);
  return spec.acs.filter((ac) => ac.unit === unit || failed.includes(ac.id)).map((ac) => ac.id);
}

/** The builder's start: the spec, where the work stands and what failed last. */
export function builderBrief(project, id, step) {
  const { root, baseRef } = project;
  const spec = specAt(project, 'HEAD', id);
  const point = forkPoint(root, baseRef, 'HEAD');
  const commits = git(root, 'log', '--reverse', '--format=%h %s', `${point}..HEAD`);
  const tests = (step.local?.spec ?? spec).acs.flatMap((ac) => ac.tests.map((t) => `${ac.id}: ${testCommand(project, t)}`));
  return fit([
    `# Build ${id}: ${spec.title}`,
    ...unitPart(step.local),
    `Locked, not yours to change: everything in ${project.testRoots.join(', ')}, the specs, architecture.md, the godwit workflow.`,
    `## Stack\n\n${project.stack}`,
    `## Commands\n\n${bullets([...project.gates.map((g) => `gate: ${g}`), ...tests]).join('\n')}`,
    `## Commits on this branch\n\n${commits || 'none yet'}`,
    { title: '## Why you were started', text: reasonFor(project, id, step), command: `read the last files in ${paths(id).evidence}/` },
    specPart(project, id, acsToBuild(step.local)),
  ]);
}

/** What the builder is there for: a first build, or the failure it has to fix, with its output. */
function reasonFor(project, id, { state, reasons, local, failed }) {
  const fix = 'Fix the cause for every input it covers. A fault the evaluator found becomes a unit test first, then the fix.';
  if (state === 'conflict') return `${reasons.join('; ')}. Finish the merge, or start it with git merge ${project.baseRef}. Keep what both sides do, and commit.`;
  if (state === 'decisions') return `The code is right. Only the form of ${paths(id).decisions} is not, and the human reads it on the pull request. Put every entry in its form, keep what each says, change nothing else, and commit and push it.\n\n${bullets(reasons).join('\n')}\n\n${formatCard('decisions')}`;
  if (state === 'ci-failed') {
    const slug = slugOf(project.root);
    return [`These checks passed here and failed in CI. ${fix}`, ...failed.map((c) => `### ${c.name}\n\n${failureLog(slug, c)}`)].join('\n\n');
  }
  if (state === 'failing') {
    const outputs = [...(local.tests.gates ?? []), ...local.tests.acs.flatMap((ac) => ac.runs)].filter((r) => r.code !== 0);
    const unique = [...new Map(outputs.map((r) => [r.command, r])).values()];
    return [`Round ${local.rounds} of ${MAX_ROUNDS} failed. ${fix}`, bullets(reasons).join('\n'), ...unique.map((r) => `### ${r.command}\n\n${r.output}`)].join('\n\n');
  }
  if (local?.change && !local.records.length) {
    const since = sinceOf(project, local);
    return `The human changed the spec, last of all: "${local.change.asked.at(-1)}". Make the product do what it says now, and leave the rest as it is. What changed in the spec:\n\n${specDiff(project, id, since)}`;
  }
  const last = local?.records.at(-1);
  const undone = !last && lastRemoving(project.root, project.baseRef, paths(id).evidence);
  if (undone) return `The feature was merged once and taken back by the commit below. Build it again without what was wrong with it.\n\n${undone}`;
  return last && failures(last).length
    ? `The code changed since the last failure (${last.name}) and was not verified. Go on from there:\n\n${bullets(failures(last)).join('\n')}`
    : 'The feature is not finished. Go on from the commits above, or start it.';
}

/** The commit of the last verdicts, or where the branch left the base: what is judged or merged up to there is not new. */
function sinceOf({ root, baseRef }, { before }) {
  const point = forkPoint(root, baseRef, 'HEAD');
  return before && !isAncestor(root, before.commit, point) ? before.commit : point;
}

const specDiff = (project, id, since) => git(project.root, 'diff', since, 'HEAD', '--', paths(id).spec);

/** The evaluator's start: which ACs to judge, what their tests try, and the code to read. */
export function evaluatorBrief(project, id, { local }) {
  const { root } = project;
  const { before, tests, spec, units, due } = local;
  const later = units.filter((unit) => !due.includes(unit));
  const since = sinceOf(project, local);
  const newSpec = before && before.lock !== local.lock.hash ? specDiff(project, id, since) : '';
  const scope = ['--', '.', `:(exclude)${FEATURES}`, ...project.testRoots.map((r) => `:(exclude)${r}`), ...LOCKFILES.map((f) => `:(exclude,glob)**/${f}`)];
  const mine = new Set(judgedAcs(spec));
  const acs = spec.acs.filter((ac) => mine.has(ac.id));
  const must = new Set(mustJudge(before, acs));
  const line = (ac) => `${ac.id} ${ac.title}. ${ac.tests.length ? `Its test tries: ${ac.example}${ac.inputs ? `; generates ${ac.inputs}` : ''} (${ac.tests.join(', ')})` : `No test, only you check it: ${ac.example}`}`;
  const again = acs.filter((ac) => !must.has(ac.id));
  return fit([
    `# Judge ${id}: ${spec.title}`,
    `Commit ${short(tests.commit)}. Every gate and every AC test due so far passes on it (${tests.path}).`,
    ...(later.length ? [`Units built so far: ${due.join(', ')}. Not built yet, so their absence is no fault: ${later.join(', ')}.`] : []),
    `## Judge these\n\n${bullets(acs.filter((ac) => must.has(ac.id)).map(line)).join('\n') || 'None by themselves.'}`,
    ...(before ? [
      `## Passed on ${short(before.commit)}\n\nBefore you run anything, trace each through the diff below${newSpec ? ' and the change of the spec' : ''}. Judge it again when the diff can touch it, and say how in \`reach\`. Otherwise list it as untouched, and say why it cannot.\n\n${bullets(again.map(line)).join('\n') || 'None.'}`,
      ...(before.faults.length ? [`## Faults against the stack or the quality policy, last time\n\n${bullets(before.faults.map((f) => `${f.what} (rule: ${f.rule})`)).join('\n')}`] : []),
    ] : []),
    `## How to run the product\n\n${project.product}`,
    `## Stack\n\n${project.stack}`,
    `## Quality policy\n\n${project.policy}`,
    specPart(project, id, later.length ? spec.acs.map((ac) => ac.id) : undefined),
    ...(newSpec ? [{ title: `## What the human changed in the spec since your last verdicts`, text: newSpec, command: `git diff ${short(since)} HEAD -- ${paths(id).spec}` }] : []),
    { title: `## The diff since ${before ? 'your last verdicts' : 'the base'} (without specs, AC tests and lock files)`, text: git(root, 'diff', since, 'HEAD', ...scope), command: `git diff ${short(since)} HEAD ${scope.map((s) => (s.startsWith(':') ? `'${s}'` : s)).join(' ')}` },
  ]);
}

/**
 * The ids of the ACs that need a new verdict whatever the diff is: those without a passing one, and those without a test,
 * since nothing else would notice that the evaluator was wrong to keep the old one.
 */
export function mustJudge(before, acs) {
  return acs.filter((ac) => !ac.tests.length || before?.acs.find((v) => v.id === ac.id)?.verdict !== 'pass').map((ac) => ac.id);
}
