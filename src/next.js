import { EXIT, GodwitError, short } from './core.js';
import { parseDecisions } from './docs.js';
import { commitOf, commitsTouching, conflicted, currentBranch, dirtyPaths, fetchOrigin, filesAt, forkPoint, git, isAncestor, readAllAt, readAt, tryMerge } from './git.js';
import { CHECK, checksOn, openPull, requiredChecks, slugOf } from './github.js';
import { follows, lockAt } from './lock.js';
import { orderOf, some } from './order.js';
import { INTENT, branchOf, paths } from './project.js';
import { MAX_ROUNDS, stateAt } from './state.js';

/** How often a pull request whose checks fail is sent back to the builder. */
export const MAX_CI_FIXES = 3;
/** How long CI may take before a human looks. */
const CI_PATIENCE = 60 * 60_000;
/** The longest call Claude Code's shell allows, for the steps that take long. */
const LONG = 'with a Bash timeout of 600000 ms';

/** The line in a pull request's body that says which result it shows. */
export const markerOf = (name, local) => `<!-- godwit:${name}:${local.records.at(-1)?.name ?? 'none'} -->`;

/**
 * The one step a feature needs now, computed from git and the pull request; nothing remembers the last one.
 * @returns {{ state: string, code: number, reasons: string[], steps: string[], local?: object, pull?: object, failed?: object[] }}
 *   code: who can take it (EXIT); steps: what to do, in order
 */
export function nextStep(project, id) {
  const { root, base, baseRef } = project;
  const branch = branchOf(id);
  const offline = fetchOrigin(root, base, branch);
  if (offline) return human('offline', [offline], ['The approvals and the pull request are on origin: bring it back, then ask again.']);

  // the start: approved, and everything that comes before it merged
  const order = orderOf(project);
  if (order.errors.length) return human('unapproved', order.errors, ['Merge a pull request with the graph and every spec and lock.json it needs: merging approves them.']);
  if (!order.graph.nodes.some((node) => node.id === id)) return human('unplanned', [`${id} is not a feature of the graph on ${baseRef}`], ['Add it to the graph and merge that.']);
  const approved = lockAt(project, baseRef, id);
  const changed = [branch, `origin/${branch}`].some((b) => lockAt(project, b, id)?.change?.from === approved.hash);
  if (order.finished.has(id) && !changed) return { state: 'merged', code: EXIT.DONE, reasons: [], steps: [] };
  const waiting = order.unmet(id);
  if (waiting.length) return human('waiting', waiting, ['Build and merge them first.']);

  // the branch
  if (currentBranch(root) !== branch) {
    const dirty = dirtyPaths(root);
    if (dirty.length) return agent('elsewhere', [`uncommitted: ${some(dirty)}`], [`This work is not on ${branch}: commit it where it belongs, or ask the human.`]);
    const own = [branch, `origin/${branch}`].find((b) => commitOf(root, b));
    return agent('elsewhere', [`the feature is built on ${branch}`], [own === branch ? `git switch ${branch}` : `git switch --no-track -c ${branch} ${own ?? baseRef}`]);
  }
  const clash = conflicted(root);
  if (clash.length) return agent('conflict', [`a merge was not finished: ${some(clash)}`], onlyWords(clash) && changed ? [`godwit sync ${id}`] : buildSteps(id));
  const dirty = dirtyPaths(root);
  if (dirty.length) return agent('uncommitted', [`uncommitted: ${some(dirty)}`], [`Commit it (or remove what does not belong), then: git push origin HEAD:refs/heads/${branch}`]);
  const remote = commitOf(root, `origin/${branch}`);
  if (remote && !isAncestor(root, remote, 'HEAD')) return agent('behind', [`origin/${branch} has commits this branch does not`], [`git merge --no-edit origin/${branch}`]);
  return deliveryStep(project, id, 'HEAD', order);
}

/** What deliveryStep asks GitHub, for one feature. */
const live = (project) => {
  const slug = slugOf(project.root);
  return { slug, pullOf: (branch) => openPull(slug, branch), required: () => requiredChecks(slug, project.base), brokenBase: () => brokenBase(project, slug) };
};

/** Why no feature can pass now: the base fails its own check, which runs when something is merged into it. Else null. */
export function brokenBase({ root, baseRef }, slug) {
  const head = commitOf(root, baseRef);
  const [{ state, result, url }] = checksOn(slug, head, [CHECK]);
  if (state === 'incomplete') return `${CHECK} was ${result} on ${baseRef} (${short(head)}, ${url ?? 'no address'})`;
  return state === 'failed' ? `${CHECK} fails on ${baseRef} itself (${short(head)}, ${url ?? 'no address'})` : null;
}

const buildSteps = (id) => [
  `Start the godwit:builder agent with the prompt "${id}" and nothing else, and wait until it ends.`,
  `godwit verify ${id}   (${LONG})`,
];

const agent = (state, reasons, steps, more) => ({ state, code: EXIT.AGENT, reasons, steps, ...more });
const human = (state, reasons, steps, more) => ({ state, code: EXIT.HUMAN, reasons, steps, ...more });

/**
 * The one step the work on a feature's branch needs, by the commit `ref`: from the build to the pull request.
 * @param {object} order what orderOf found
 * @param {() => { slug: string, pullOf: Function, required: Function, brokenBase: Function }} hub asked only before the first
 *   build, and once the work here has passed or is blocked
 */
export function deliveryStep(project, id, ref, order, hub = () => live(project)) {
  const { root, baseRef } = project;
  const branch = branchOf(id);
  const approved = lockAt(project, baseRef, id);
  const head = commitOf(root, ref);
  // nothing of its own: not begun, or merged and then taken back on the base, which leaves the old results here
  if (head !== commitOf(root, baseRef) && isAncestor(root, ref, baseRef)) return agent('outdated', [`the branch has nothing that ${baseRef} does not`], [`git merge --ff-only ${baseRef}`]);
  const lacking = order.lacking(id, ref);
  if (lacking.length) return agent('outdated', [`the branch does not have what comes before it: ${some(lacking)}`], [`git merge --no-edit ${baseRef}`]);
  if (!follows(lockAt(project, ref, id), approved)) {
    if (!isAncestor(root, baseRef, ref)) return agent('outdated', [`${baseRef} has another approval of ${id}`], [`git merge --no-edit ${baseRef}`]);
    return agent('broken', [`${paths(id).lock} is not the approved one`], [restore(root, baseRef, [paths(id).lock]), commitRestored]);
  }

  // the work
  const local = stateAt(project, ref, id);
  const build = buildSteps(id);
  const baseFails = (reason, more) => human('base-broken', [reason], [`Put ${baseRef} right in a pull request of its own and merge that: until then no feature can pass.`], { local, ...more });
  if (local.name === 'broken') {
    const guarded = local.reasons.flatMap((r) => r.match(/^(.*) is not this branch's to change$/)?.[1] ?? []);
    if (!guarded.length) return human('broken', local.reasons, [`Lock the spec again on a branch of its own (godwit lock ${id}) and merge that.`], { local });
    const { change } = local;
    if (change && guarded.includes(INTENT)) return agent('broken', local.reasons, [`godwit sync ${id}`], { local });
    const isChanged = (p) => change && (p in local.lock.files || p in change.files);
    const back = [
      [change?.commit, guarded.filter(isChanged)],
      [forkPoint(root, baseRef, ref), guarded.filter((p) => !isChanged(p))],
    ].filter(([, files]) => files.length).map(([ref, files]) => restore(root, ref, files));
    return agent('broken', local.reasons, [back.join(' && '), commitRestored], { local });
  }
  if (local.name === 'blocked') return blocked(id, local, local.reasons, hub().pullOf(branch));
  if (local.name !== 'passed' && local.name !== 'unjudged' && local.rounds >= MAX_ROUNDS) {
    const { pullOf } = hub();
    return blocked(id, local, [`${local.rounds} rounds failed`, ...(local.reasons.length ? local.reasons : [local.records.some((r) => sameWork(r, local)) || !local.unit ? 'the last fix was not verified' : `its unit ${local.unit} is not built`])], pullOf(branch));
  }
  if (local.name === 'unbuilt' && !local.records.length) {
    const reason = hub().brokenBase();
    if (reason) return baseFails(reason);
  }
  if (local.name === 'unbuilt' || local.name === 'failing') return agent(local.name, local.reasons, build, { local });
  const { decisions } = paths(id);
  const chosen = readAt(root, ref, decisions);
  const misshapen = chosen === null ? [] : parseDecisions(chosen).errors;
  if (misshapen.length) return agent('decisions', misshapen.map((e) => `${decisions}:${e}`), build.slice(0, 1), { local });
  if (local.name === 'unjudged') return agent('unjudged', [], [`Start the godwit:evaluator agent with the prompt "${id}" and nothing else, and wait until it ends.`], { local });

  // the pull request
  if (commitOf(root, `origin/${branch}`) !== head) return agent('unpushed', [], [`git push origin HEAD:refs/heads/${branch}`], { local });
  const { slug, pullOf, required, brokenBase: whyBroken } = hub();
  const pull = pullOf(branch);
  const showIt = () => agent('passed', [], [`godwit pr ${id}`], { local, pull });
  if (!pull) return showIt();
  const checks = checksOn(slug, head, required());
  const failed = checks.filter((c) => c.state === 'failed');
  const reasons = failed.map((c) => `CI: ${c.name} failed on ${short(head)} (${c.url ?? 'no address'})`);
  if (failed.length) {
    const reason = whyBroken();
    if (reason) return baseFails(reason, { pull });
    const count = failedInCi(project, id, ref, slug, checks.map((c) => c.name));
    if (count > MAX_CI_FIXES) return blocked(id, local, [`CI failed ${count} times`, ...reasons], pull);
  }
  if (pull.draft || !pull.body.includes(markerOf('passed', local)) || readAt(root, ref, paths(id).decisions) !== null) return showIt();
  if (pull.mergeable === false) {
    const steps = local.change && onlyWords(tryMerge(root, ref, baseRef).clashes) ? [`godwit sync ${id}`] : build;
    return agent('conflict', [`the branch conflicts with ${baseRef}`], steps, { local, pull });
  }
  // a result counts for the base it was made on: a failure may have been the old one's fault, and a pass says nothing of the new one
  if (!isAncestor(root, baseRef, ref)) {
    const reason = whyBroken();
    if (reason) return baseFails(reason, { pull });
    return agent('outdated', [...reasons, `${baseRef} has moved since the pull request was checked`], [`git merge --no-edit ${baseRef}`], { local, pull });
  }
  const incomplete = checks.filter((c) => c.state === 'incomplete');
  if (incomplete.length) return human('ci-incomplete', [
    ...incomplete.map((c) => `CI: ${c.name} was ${c.result} on ${short(head)} (${c.url ?? 'no address'})`), ...reasons,
  ], [`Make the required checks run on ${pull.url}, then resume.`], { local, pull });
  if (failed.length) return agent('ci-failed', reasons, build, { local, pull, failed });
  const running = checks.filter((c) => c.state === 'running').map((c) => c.name);
  if (running.length) {
    const silent = whySilent(project, ref, pull, checks);
    if (silent) return human('ci-silent', [silent], [`Look at ${pull.url}: is the workflow there, and does it run?`], { local, pull });
    return agent('waiting-for-ci', [`running: ${running.join(', ')}`], [`godwit wait ${id}   (${LONG})`], { local, pull });
  }
  return { state: 'done', code: EXIT.DONE, reasons: [], steps: [`The run is over. The human reads and merges ${pull.url}`], local, pull };
}

/** Why it is of no use to wait on for the checks that have no result, or null. */
export function whySilent({ root }, ref, pull, checks) {
  const head = commitOf(root, ref);
  const own = checks.find((c) => c.name === CHECK);
  const isThere = own.state !== 'running' || own.url || readAllAt(root, ref, filesAt(root, ref, '.github/workflows')).some((text) => text?.includes(CHECK));
  if (!isThere) return `no workflow in ${short(head)} runs ${CHECK}`;
  const since = Math.max(Date.parse(git(root, 'show', '-s', '--format=%cI', head)), Date.parse(pull.createdAt));
  const running = checks.filter((c) => c.state === 'running').map((c) => c.name);
  return Date.now() - since > CI_PATIENCE ? `no result from ${running.join(', ')} for ${short(head)} in an hour` : null;
}

/** Whether two changes only added words of the human in the same place, which needs no builder. */
const onlyWords = (files) => files.length === 1 && files[0] === INTENT;

/** Whether a result was for the units due now. */
const sameWork = (record, { due }) => record.units?.length === due.length;

const commitRestored = 'git commit -m "Restore the approved files", then ask again.';

/** The command that puts files back as `ref` has them; one that ref does not have goes. */
function restore(root, ref, files) {
  const there = files.filter((f) => readAt(root, ref, f) !== null);
  const list = (some) => some.map((f) => JSON.stringify(f)).join(' ');
  const gone = files.filter((f) => !there.includes(f));
  return [there.length && `git checkout ${ref} -- ${list(there)}`, gone.length && `git rm -q -- ${list(gone)}`].filter(Boolean).join(' && ');
}

/** Blocked: first the pull request says so, with the decision it needs; then it is the human's. */
function blocked(id, local, reasons, pull) {
  const more = { local, pull };
  if (!pull?.body.includes(markerOf('blocked', local))) return { state: 'blocked', code: EXIT.AGENT, reasons, steps: [`godwit pr ${id}`], ...more };
  return { state: 'blocked', code: EXIT.HUMAN, reasons, steps: [`The decision it needs is at the top of ${pull.url}`], ...more };
}

/**
 * How many commits that had passed here failed in CI. Commits pushed on the way to a fix fail there too, for want of a
 * verdict; they do not count.
 */
function failedInCi(project, id, ref, slug, names) {
  const { root, baseRef } = project;
  const head = commitOf(root, ref);
  const approval = lockAt(project, ref, id).hash;
  const candidates = commitsTouching(root, forkPoint(root, baseRef, ref), ref, paths(id).evidence, paths(id).decisions);
  return [...new Set([...candidates, head])]
    .filter((sha) => {
      const then = stateAt(project, sha, id);
      return then.name === 'passed' && then.lock.hash === approval;
    })
    .filter((sha) => checksOn(slug, sha, names).some((c) => c.state === 'failed')).length;
}

export function requireBranch(project, id) {
  const branch = branchOf(id);
  if (currentBranch(project.root) !== branch) throw new GodwitError(`${id} is built on ${branch}, and that is not checked out. godwit next ${id} says what to do.`);
  const dirty = dirtyPaths(project.root);
  if (dirty.length) throw new GodwitError(`Commit first; uncommitted: ${some(dirty)}`);
}
