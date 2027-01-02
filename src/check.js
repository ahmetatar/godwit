import { EXIT, bullets, print, sleep, warn } from './core.js';
import { changedFiles, commitOf, filesAt, forkPoint, rewritten } from './git.js';
import { loadGraph } from './graph.js';
import { openPull, slugOf } from './github.js';
import { changeAt, follows, lockAt, lockProblems, lockedIds, trialProblems, wordProblems } from './lock.js';
import { builtOn, orderOf, some } from './order.js';
import { isPlan, planProblems } from './plan.js';
import { FEATURES, GRAPH, branchOf, paths, requireBase, specAt } from './project.js';
import { changeMarker } from './pull.js';
import { passTogether, runAcs, runGates, runner } from './run.js';
import { isFinished, stateAt } from './state.js';

const POLL = 10_000;

/**
 * What CI holds on every pull request. The working tree is the pull request merged with the base; `head` is the
 * pull request's own last commit, which the verdicts are for. `part`: which share of the AC tests runs here, for CI jobs
 * side by side; the first one also holds the rules and runs the gates. `wait`: how many seconds the pull request may take
 * to show a changed spec, since its text follows the push that starts CI.
 */
export function check(project, { head, branch, part = { number: 1, of: 1 }, wait = 0 }) {
  requireBase(project);
  if (!commitOf(project.root, head)) {
    warn(`${head} is not here: fetch the full history (actions/checkout with fetch-depth: 0).`);
    return EXIT.AGENT;
  }
  const { root, baseRef } = project;
  const changed = changedFiles(root, forkPoint(root, baseRef, head), head);
  const locked = lockedIds(project, 'HEAD');
  const built = [...new Set([...locked, ...lockedIds(project, baseRef), ...lockedIds(project, head)])]
    .filter((id) => branch === branchOf(id) || changed.some((p) => p.startsWith(`${paths(id).evidence}/`)));
  const problems = [];
  const fail = (id, list) => problems.push(...list.map((p) => `${id}: ${p}`));

  // a repository without a plan yet has nothing to hold it against
  const planned = locked.length || filesAt(root, 'HEAD', FEATURES).includes(GRAPH);
  if (planned) problems.push(...loadGraph(project, 'HEAD').errors.map((e) => `the plan cannot be used: ${e}`));
  if (built.length > 1) problems.push(`one pull request builds one feature, and this one holds work of ${built.join(', ')}`);
  if (isPlan(branch)) fail('the plan', planProblems(project, head));
  const order = built.length ? orderOf(project) : null;
  for (const id of built) fail(id, [...orderProblems(project, head, id, order), ...buildProblems(project, head, id)]);
  if (branch?.startsWith('feature/') && !built.includes(branch.slice(8))) fail(branch.slice(8), ['this is its branch, and it has no approved spec']);
  const intact = locked.filter((id) => {
    const broken = lockProblems(project, 'HEAD', id, lockAt(project, 'HEAD', id));
    if (!built.includes(id)) fail(id, broken);
    return !broken.length;
  });

  const approvals = changed.filter((p) => p.startsWith(`${FEATURES}/`) && p.endsWith('/lock.json'));
  for (const [id, list] of wordProblems(project, 'HEAD', intact, changed, built)) fail(id ?? 'the plan', list);
  for (const id of intact.filter((x) => !built.includes(x) && approvals.includes(paths(x).lock))) fail(id, trialProblems(project, 'HEAD', id));
  if (approvals.length) print('Merging this approves, changes or takes back:', ...bullets(approvals), '');

  // the other parts would only say the same again
  if (part.number > 1) problems.length = 0;
  const run = runner(project);
  if (part.number === 1) problems.push(...runGates(project, run).filter((g) => g.code !== 0).map((g) => `gate failed: ${g.command}\n${g.output}`));
  const due = intact.filter((id) => built.includes(id) || isFinished(project, 'HEAD', id)).map((id) => ({ id, spec: specAt(project, 'HEAD', id) }));
  const filesOf = (features) => [...new Set(features.flatMap(({ spec }) => spec.acs.flatMap((ac) => ac.tests)))];
  const mine = new Set(filesOf(due).filter((_, i) => i % part.of === part.number - 1));
  // the feature built here runs file by file: its own result is what this pull request is about
  const others = filesOf(due.filter(({ id }) => !built.includes(id))).filter((t) => mine.has(t));
  if (passTogether(project, others)) others.forEach((t) => mine.delete(t));
  for (const { id, spec } of due) {
    const failed = runAcs(project, spec, run, `${id} `, (t) => mine.has(t)).filter((ac) => ac.runs.some((r) => r.code !== 0));
    fail(id, failed.map((ac) => `${ac.id} fails\n${ac.runs.filter((r) => r.code !== 0).map((r) => r.output).join('\n')}`));
  }

  const changes = part.number === 1 ? built.filter((id) => changeAt(project, head, id)) : [];
  if (!problems.length) for (const id of changes) fail(id, unshown(project, head, branch, id, wait));

  if (problems.length) {
    warn('', 'godwit check failed:', ...bullets(problems));
    return EXIT.AGENT;
  }
  if (part.of > 1) {
    print('', `godwit check: part ${part.number} of ${part.of} passed.`);
    if (part.number > 1) return EXIT.DONE;
  }
  for (const id of changes) print('', `${id}: merging approves its changed spec. The human asked for:`, ...bullets(changeAt(project, head, id).asked));
  for (const id of built) {
    const people = specAt(project, head, id).acs.filter((ac) => ac.check === 'person');
    if (people.length) print('', `${id}: merging signs off what only a person can check:`, ...bullets(people.map((ac) => `${ac.id} ${ac.title}`)));
  }
  if (part.of === 1) print('', `godwit check passed${built.length ? `; built here: ${built.join(', ')}` : ''}.`);
  return EXIT.DONE;
}

/** Why the work on a feature may not have started, by the plan on the base: the pull request cannot give itself leave. */
function orderProblems(project, head, id, order) {
  const { baseRef } = project;
  if (order.errors.length) return order.errors.map((e) => `the plan on ${baseRef} permits nothing: ${e}`);
  if (!order.graph.nodes.some((node) => node.id === id)) return [`it is not in the graph on ${baseRef}`];
  const lacking = order.lacking(id, head);
  return [
    ...order.unmet(id),
    ...(lacking.length ? [`its branch does not have what comes before it: ${some(lacking)}. Merge ${baseRef} into it`] : []),
    ...builtOn(project, id, head).map((b) => `it is built on ${b}, which is not merged`),
  ];
}

/** Why the pull request does not prove that the feature it builds is done. */
function buildProblems(project, head, id) {
  const approved = lockAt(project, project.baseRef, id);
  if (!approved) return [`its spec is not approved: ${paths(id).lock} is not on ${project.baseRef}`];
  if (!follows(lockAt(project, head, id), approved)) return [`${paths(id).lock} is not the one on ${project.baseRef}`];
  const lost = rewritten(project.root, forkPoint(project.root, project.baseRef, head), head, paths(id).evidence);
  const { name, reasons, unit } = stateAt(project, head, id);
  return [
    ...lost.map((p) => `${p} was changed or removed after it was recorded`),
    ...(name === 'passed' ? [] : [`${name}${unit ? ` at its unit ${unit}` : ''}${reasons.length ? `: ${reasons.join('; ')}` : ''}`]),
  ];
}

/** A spec may change on its feature's branch only where the human who merges it sees that. */
function unshown(project, head, branch, id, wait) {
  const marker = changeMarker(lockAt(project, head, id));
  const slug = slugOf(project.root);
  const isShown = () => openPull(slug, branch)?.body.includes(marker);
  const end = Date.now() + wait * 1000;
  let shown = isShown();
  while (!shown && Date.now() < end) {
    sleep(POLL);
    shown = isShown();
  }
  return shown ? [] : ['its spec was changed, and the pull request does not show that: godwit pr writes it'];
}
