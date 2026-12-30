import { EXIT, bullets, print, warn } from './core.js';
import { changedFiles, commitOf, forkPoint, rewritten } from './git.js';
import { lockAt, lockProblems, lockedIds } from './lock.js';
import { FEATURES, branchOf, paths, requireBase, specAt } from './project.js';
import { runAcs, runGates, runner } from './run.js';
import { isFinished, stateAt } from './state.js';

/**
 * What CI holds on every pull request. The working tree is the pull request merged with the base; `head` is the
 * pull request's own last commit, which the verdicts are for.
 */
export function check(project, { head, branch }) {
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

  for (const id of built) fail(id, buildProblems(project, head, id));
  if (branch?.startsWith('feature/') && !built.includes(branch.slice(8))) fail(branch.slice(8), ['this is its branch, and it has no approved spec']);
  const intact = locked.filter((id) => {
    const broken = lockProblems(project, 'HEAD', id, lockAt(project, 'HEAD', id));
    if (!built.includes(id)) fail(id, broken);
    return !broken.length;
  });

  const approvals = changed.filter((p) => p.startsWith(`${FEATURES}/`) && p.endsWith('/lock.json'));
  if (approvals.length) print('Merging this approves, changes or takes back:', ...bullets(approvals), '');

  const run = runner(project);
  problems.push(...runGates(project, run).filter((g) => g.code !== 0).map((g) => `gate failed: ${g.command}\n${g.output}`));
  for (const id of intact.filter((x) => built.includes(x) || isFinished(project, 'HEAD', x))) {
    const failed = runAcs(project, specAt(project, 'HEAD', id), run, `${id} `).filter((ac) => ac.runs.some((r) => r.code !== 0));
    fail(id, failed.map((ac) => `${ac.id} fails\n${ac.runs.filter((r) => r.code !== 0).map((r) => r.output).join('\n')}`));
  }

  if (problems.length) {
    warn('', 'godwit check failed:', ...bullets(problems));
    return EXIT.AGENT;
  }
  for (const id of built) {
    const people = specAt(project, head, id).acs.filter((ac) => ac.check === 'person');
    if (people.length) print('', `${id}: merging signs off what only a person can check:`, ...bullets(people.map((ac) => `${ac.id} ${ac.title}`)));
  }
  print('', `godwit check passed${built.length ? `; built here: ${built.join(', ')}` : ''}.`);
  return EXIT.DONE;
}

/** Why the pull request does not prove that the feature it builds is done. */
function buildProblems(project, head, id) {
  const approved = lockAt(project, project.baseRef, id);
  if (!approved) return [`its spec is not approved: ${paths(id).lock} is not on ${project.baseRef}`];
  if (lockAt(project, head, id)?.hash !== approved.hash) return [`${paths(id).lock} is not the one on ${project.baseRef}`];
  const lost = rewritten(project.root, forkPoint(project.root, project.baseRef, head), head, paths(id).evidence);
  const { name, reasons } = stateAt(project, head, id);
  return [
    ...lost.map((p) => `${p} was changed or removed after it was recorded`),
    ...(name === 'passed' ? [] : [`${name}${reasons.length ? `: ${reasons.join('; ')}` : ''}`]),
  ];
}
