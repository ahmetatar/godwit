import { EXIT, GodwitError, bullets, short } from './core.js';
import { commitOf, currentBranch, dirtyPaths, fetchBranches, isAncestor } from './git.js';
import { dependenciesOf, loadGraph } from './graph.js';
import { lockAt } from './lock.js';
import { mergeDecision, showDecision } from './merge.js';
import { nextStep } from './next.js';
import { few, orderOf, some } from './order.js';
import { branchOf, specsAt } from './project.js';
import { resolve } from './resolve.js';
import { LONGEST_STEP, addEvent, inPhase, lastRun, minutesOf, newRun, readLog } from './runs.js';
import { tryTogether } from './together.js';

/**
 * A run: one feature, one phase or the whole graph, as it was approved when the human started it. It takes one feature at a
 * time. What is approved later never adds to it; what is taken back or changed holds the work it touches.
 */

export const GRAPH_SCOPE = '--graph';

/** The features a selector names in a graph, in the order their work is taken; null when it names nothing. */
function selected(graph, selector) {
  if (selector === GRAPH_SCOPE) return graph.nodes.map((n) => n.id);
  if (graph.phases.some((p) => p.id === selector)) return graph.nodes.filter((n) => n.phase === selector).map((n) => n.id);
  return graph.nodes.some((n) => n.id === selector) ? [selector] : null;
}

const isFeature = (graph, selector) => graph.nodes.some((n) => n.id === selector);
const human = (state, reasons, steps, more) => ({ state, code: EXIT.HUMAN, reasons, steps, ...more });
const again = (selector) => `/godwit:run ${selector} --new`;

/** The graph a run goes by: the one at the commit it was started on. */
function pinnedGraph(project, run) {
  if (!commitOf(project.root, run.revision)) throw new GodwitError(`The run was started on ${short(run.revision)}, and origin does not have that commit any more. Start it again: ${again(run.selector)}`, EXIT.HUMAN);
  const { errors, graph } = loadGraph(project, run.revision);
  if (errors.length) throw new GodwitError(`The plan the run was started on cannot be used:\n${bullets(errors).join('\n')}`, EXIT.HUMAN);
  return graph;
}

/** What differs, for a feature still to be merged, between the approval the run was started on and the one that holds now. */
function changesOf(project, run, pinned, live, id) {
  const [was, is] = [pinned, live].map((graph) => graph.nodes.find((n) => n.id === id));
  if (!is) return ['it is no longer in the graph'];
  const place = (graph, node) => graph.phases.findIndex((p) => p.id === node.phase);
  const before = (graph, node) => graph.phases.slice(0, place(graph, node)).map((p) => p.id).join();
  const needed = (graph) => dependenciesOf(new Map(graph.nodes.map((n) => [n.id, n])), id).sort().join(', ');
  return [
    ...(was.phase !== is.phase ? [`it moved from phase ${was.phase} to ${is.phase}`] : before(pinned, was) !== before(live, is) ? ['other phases come before its own'] : []),
    ...(was.kind !== is.kind ? [`it is ${is.kind} work now, and was ${was.kind}`] : []),
    ...(needed(pinned) !== needed(live) ? [`it depends on ${needed(live) || 'nothing'} now, and on ${needed(pinned) || 'nothing'} when the run was started`] : []),
    ...(was.units.join() !== is.units.join() ? ['its units are others'] : []),
    ...(lockAt(project, run.revision, id)?.hash !== lockAt(project, project.baseRef, id)?.hash ? ['its spec, tests or gates were approved again'] : []),
  ];
}

/** Why a feature has no time left, or null; without a limit in the graph it always has. The lower limit counts when it was changed since the start. */
export function timeUp(project, { graph: live, finished }, pinned, log, id) {
  const both = (pick) => Math.min(...[pinned, live].map(pick).filter((n) => n !== undefined));
  const node = (graph) => graph.nodes.find((n) => n.id === id);
  const own = both((graph) => node(graph)?.budget_minutes);
  const { phase } = node(live);
  const ofPhase = both((graph) => graph.phases.find((p) => p.id === phase)?.budget_minutes);
  if (finished.has(id)) {
    const approval = lockAt(project, project.baseRef, id).hash;
    const limit = Math.min(own, ofPhase);
    return minutesOf(log, (e) => e.feature === id && e.change && e.approval === approval) >= limit ? `the ${limit} minutes for a change of it are used up` : null;
  }
  if (minutesOf(log, inPhase(phase)) >= ofPhase) return `the ${ofPhase} minutes of phase ${phase} are used up`;
  if (minutesOf(log, (e) => e.feature === id && !e.change) >= own) return `its ${own} minutes are used up`;
  return null;
}

/** The step of one feature within a run: nextStep, unless the approval it was started on or its time is gone. */
function stepOf(project, run, pinned, log, id) {
  const step = nextStep(project, id);
  if (step.code !== EXIT.AGENT) return step;
  const order = orderOf(project);
  if (!order.finished.has(id)) {
    const changes = changesOf(project, run, pinned, order.graph, id);
    if (changes.length) return human('changed', changes, [`Look at what changed since ${short(run.revision)}. To go on by it: ${again(run.selector)}`]);
  }
  const why = timeUp(project, order, pinned, log, id);
  if (!why) return step;
  // it passed, and only the base moved on: no reason to wait for more time
  const byHand = step.state === 'outdated' && step.pull ? [`Update the branch of ${step.pull.url}, and merge it once its checks pass (${id})`] : [];
  return unsaved(project, id) ?? human('out-of-time', [why], [...byHand, `Raise budget_minutes in the graph and merge that, then ${again(run.selector)}`]);
}

/** Work that only this computer has is pushed before a run stops for its time. */
function unsaved({ root, baseRef }, id) {
  const branch = branchOf(id);
  if (currentBranch(root) !== branch) return null;
  const isDirty = dirtyPaths(root).length > 0;
  const isPushed = commitOf(root, `origin/${branch}`) === commitOf(root, 'HEAD') || isAncestor(root, 'HEAD', baseRef);
  if (!isDirty && isPushed) return null;
  return { state: 'out-of-time', code: EXIT.AGENT, reasons: ['the time is used up, and work here is not pushed'], steps: [...(isDirty ? [`Commit what is there on ${branch}`] : []), `git push origin HEAD:refs/heads/${branch}`] };
}

/** How many lines about features that wait, and how many phases, a run prints at most. The driver reads all of it. */
const MAX_WAITS = 10;
const MAX_PHASES = 5;

/** Reasons as lines, each once with all the features it holds. */
function byReason(held) {
  const ids = new Map();
  for (const { id, reasons } of held) for (const r of reasons) ids.set(r, [...(ids.get(r) ?? []), id]);
  return [...ids].map(([reason, of]) => `${few(of)}: ${reason}`);
}

/** Why features wait for others. In a later phase the earlier one is reason enough. */
export function waitLines(waiting) {
  const lines = byReason(waiting.map((n) => ({ id: n.id, reasons: n.phase === waiting[0].phase ? n.reasons : n.reasons.slice(0, 1) })));
  return lines.length > MAX_WAITS ? [...lines.slice(0, MAX_WAITS), `${lines.length - MAX_WAITS} more reasons to wait: godwit graph shows them`] : lines;
}

/** The one step a phase or the graph needs now: that of the feature whose turn it is, with its id in `feature`. */
function stepAmong(project, run, pinned, log) {
  const { shown, order } = resolve(project);
  const ids = selected(pinned, run.selector);
  const nodes = [...shown.nodes.filter((n) => ids.includes(n.id)), ...ids.filter((id) => !order.graph.nodes.some((n) => n.id === id)).map((id) => ({ id, state: 'removed' }))];
  const merged = nodes.filter((n) => n.state === 'merged').map((n) => n.id);
  const reviews = nodes.filter((n) => n.state === 'awaiting_review').map((n) => ({ id: n.id, url: n.pr }));
  // one that waits for no other feature waits for the base to be put right, and the human has to read that
  const waiting = nodes.filter((n) => n.state === 'waiting' && order.unmet(n.id).length);
  const held = nodes.filter((n) => (n.state === 'waiting' && !waiting.includes(n)) || n.state === 'removed' || (n.need_human && n.state !== 'awaiting_review'))
    .map((n) => (n.state === 'removed' ? { id: n.id, reasons: ['it is no longer in the graph'], steps: [`To go on without it: ${again(run.selector)}`] } : { id: n.id, reasons: n.reasons, steps: n.decision ? [n.decision] : [] }));
  const known = new Set([...merged, ...reviews.map((r) => r.id), ...[...waiting, ...held].map((n) => n.id)]);

  // work that was begun goes first, and of that the one on this computer, which may be further than origin knows
  const turn = (n) => (currentBranch(project.root) === branchOf(n.id) ? 0 : n.can_start ? 2 : 1);
  for (const { id } of nodes.filter((n) => !known.has(n.id)).sort((a, b) => turn(a) - turn(b))) {
    const step = stepOf(project, run, pinned, log, id);
    if (step.code === EXIT.AGENT || step.state === 'offline') return { ...step, feature: id };
    if (step.code === EXIT.DONE) (step.pull ? reviews.push({ id, url: step.pull.url }) : merged.push(id));
    else held.push({ id, reasons: step.reasons, steps: step.steps });
  }
  const { due, tried } = groupsOf(project, order, log, reviews.map((r) => r.id));
  const inTime = due.filter(({ heads }) => !Object.keys(heads).every((id) => timeUp(project, order, pinned, log, id)));
  if (inTime.length) {
    const names = inTime.map((g) => Object.keys(g.heads).join(', '));
    return { state: 'together', code: EXIT.AGENT, phase: inTime[0].phase, reasons: names.map((n) => `ready, and not tried together yet: ${n}`), steps: [`godwit together ${run.selector}   (with a Bash timeout of 600000 ms)`] };
  }
  const clashes = tried.filter((t) => t.result === 'failed');
  const skipped = tried.filter((t) => t.result === 'skipped');
  const reviewable = reviews.filter((r) => !skipped.some((t) => t.heads[r.id]));
  const steps = [...new Set([...reviewable.map((r) => `Read and merge ${r.url} (${r.id})`), ...held.flatMap((h) => h.steps)])];
  const reasons = [
    ...(merged.length ? [`merged: ${few(merged)}`] : []),
    ...(reviews.length ? [`ready for review: ${reviews.map((r) => r.id).join(', ')}`] : []),
    ...(reviews.length > 1 ? [`merging one of them leaves the others behind ${project.baseRef}: /godwit:run ${run.selector} brings them up to date`] : []),
    ...tried.flatMap((t) => [`tried together: ${Object.keys(t.heads).join(', ')}: ${t.result}`, ...t.problems, ...t.notes]),
    ...due.map((g) => `not tried together, for want of time: ${Object.keys(g.heads).join(', ')}`),
    ...byReason(held),
    ...waitLines(waiting),
  ];
  const ready = reviews.map((r) => r.id);
  if (!held.length && !waiting.length && !clashes.length && !skipped.length) return { state: 'done', code: EXIT.DONE, reasons, steps, ready };
  return human('needs-you', reasons, [
    ...skipped.map((t) => `Restore the combined check for ${Object.keys(t.heads).join(', ')}, then run godwit together ${run.selector}`),
    ...clashes.map((t) => `${Object.keys(t.heads).join(', ')} do not fit together. Merge those that do; what is left is put right on the new base after that`),
    ...steps,
    `Then go on: /godwit:run ${run.selector}`,
  ], { ready });
}

/**
 * The groups of pull requests to try together: those of a phase that are ready, the shared ones and the others apart. A
 * result counts for the very commits it was made on. due: not tried yet, as { phase, heads }; tried: the results.
 */
function groupsOf({ root, baseRef }, { graph }, log, ready) {
  const base = commitOf(root, baseRef);
  const groups = graph.phases.flatMap(({ id: phase }) => ['shared', 'feature'].map((kind) => ({
    phase, heads: Object.fromEntries(graph.nodes.filter((n) => n.phase === phase && n.kind === kind && ready.includes(n.id)).map((n) => [n.id, commitOf(root, `origin/${branchOf(n.id)}`)])),
  }))).filter((g) => Object.keys(g.heads).length > 1);
  const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, sha]) => b[id] === sha);
  const found = groups.map((g) => ({ ...g, event: log.findLast((e) => e.do === 'together' && e.base === base && same(g.heads, e.heads)) }));
  return { due: found.filter((g) => !g.event).map(({ phase, heads }) => ({ phase, heads })), tried: found.filter((g) => g.event).map((g) => g.event) };
}

/** Tries each group of a run's pull requests that is ready and was not tried yet, and records what came of it. */
export function runTogether(project, selector) {
  const log = readLog(project);
  const run = lastRun(log, selector);
  if (!run) throw new GodwitError(`No run was started with ${selector}.`, EXIT.HUMAN);
  const ids = selected(pinnedGraph(project, run), selector);
  const { shown, order } = resolve(project);
  const ready = shown.nodes.filter((n) => ids.includes(n.id) && n.state === 'awaiting_review').map((n) => n.id);
  const { due, tried } = groupsOf(project, order, log, ready);
  const retry = tried.filter((t) => t.result === 'skipped');
  const base = commitOf(project.root, project.baseRef);
  return [...due, ...retry].map(({ phase, heads }) => {
    const found = tryTogether(project, heads, [...order.finished]);
    addEvent(project, { run: run.run, do: 'together', phase, base, heads, ...found });
    return { heads, ...found };
  });
}

/** Writes on each pull request that is ready whether it would merge by itself. Returns a line for each. */
function observe(project, pinned, log, ready) {
  const order = orderOf(project);
  return ready.map((id) => {
    const decision = mergeDecision(project, id, { order, pinned, log, time: timeUp(project, order, pinned, log, id) });
    showDecision(project, decision);
    return `${id} would ${decision.would ? 'merge by itself; godwit only observes, so you merge it' : `not merge by itself: ${decision.reasons.join('; ')}`}`;
  });
}

/** The step a run needs now, recorded with its time. */
export function runStep(project, selector) {
  const log = readLog(project);
  const run = lastRun(log, selector);
  if (!run) return human('not-started', ['no run was started with this'], [`Start it: /godwit:run ${selector}`]);
  const pinned = pinnedGraph(project, run);
  const isOne = isFeature(pinned, selector);
  let step = isOne ? { ...stepOf(project, run, pinned, log, selector), feature: selector } : stepAmong(project, run, pinned, log);
  if (step.state === 'offline') return step;
  if (step.code === EXIT.AGENT) {
    const { graph, finished } = orderOf(project);
    const { feature, state } = step;
    const phase = step.phase ?? graph.nodes.find((n) => n.id === feature).phase;
    const work = feature ? { feature, approval: lockAt(project, project.baseRef, feature).hash, change: finished.has(feature) } : { change: false };
    addEvent(project, { run: run.run, do: 'step', phase, ...work, state });
  } else {
    const ready = isOne ? (step.code === EXIT.DONE && step.pull ? [selector] : []) : step.ready;
    step = { ...step, reasons: [...step.reasons, ...observe(project, pinned, log, ready ?? [])] };
    const kind = step.code === EXIT.DONE ? 'end' : 'stop';
    if (run.events.at(-1).do !== kind) addEvent(project, { run: run.run, do: kind, state: step.state });
  }
  return step;
}

/** Where a phase or the graph stands, without a run and without recording anything. */
export function scopeStatus(project, selector) {
  const { shown, order, log } = resolve(project);
  const ids = selected(order.graph, selector);
  const nodes = shown.nodes.filter((n) => ids.includes(n.id));
  const isOpen = (n) => !['merged', 'awaiting_review'].includes(n.state);
  const canMove = nodes.some((n) => isOpen(n) && n.state !== 'waiting' && !n.need_human);
  if (nodes.some(isOpen)) return { nodes, code: canMove ? EXIT.AGENT : EXIT.HUMAN };
  const ready = nodes.filter((n) => n.state === 'awaiting_review').map((n) => n.id);
  const { tried, due } = groupsOf(project, order, log, ready);
  const problems = tried.filter((t) => t.result !== 'passed').map((t) => `Combined check ${t.result}: ${Object.keys(t.heads).join(', ')}`);
  return { nodes, problems, code: due.length ? EXIT.AGENT : problems.length ? EXIT.HUMAN : EXIT.DONE };
}

/** Whether a selector is a phase or the graph, and not one feature. When origin does not answer, what is here decides. */
export function isScope(project, selector) {
  if (selector === GRAPH_SCOPE) return true;
  fetchBranches(project.root, project.base, branchOf(''));
  return orderOf(project).graph?.phases.some((p) => p.id === selector) ?? false;
}

/**
 * Starts a run, or goes on with the last one of the same selector when that did not end. `anew`: by the plan as it is
 * approved now, whatever was started before.
 * @returns {string[]} what the human should know before it runs
 */
export function startRun(project, selector, anew) {
  const { root, baseRef } = project;
  const log = readLog(project);
  const last = lastRun(log, selector);
  const isResumed = !anew && last && last.events.at(-1).do !== 'end';
  const order = orderOf(project);
  if (order.errors.length) throw new GodwitError(`The plan on ${baseRef} cannot be used:\n${bullets(order.errors).join('\n')}`, EXIT.HUMAN);
  const run = isResumed ? last : newRun(selector, commitOf(root, baseRef));
  const graph = isResumed ? pinnedGraph(project, run) : order.graph;
  const ids = selected(graph, selector);
  if (!ids) throw new GodwitError(`${selector} is neither a feature nor a phase of the graph on ${baseRef}.`, EXIT.HUMAN);
  addEvent(project, isResumed ? { run: run.run, do: 'resume' } : run);

  const nodes = graph.nodes.filter((n) => ids.includes(n.id));
  const phases = graph.phases.filter((p) => nodes.some((n) => n.phase === p.id));
  const openPhases = phases.length > MAX_PHASES ? phases.filter((p) => nodes.some((n) => n.phase === p.id && !order.finished.has(n.id))) : phases;
  const merged = ids.filter((id) => order.finished.has(id)).length;
  const specs = specsAt(project, run.revision, ids);
  const people = nodes.filter((n) => specs.get(n.id).acs.some((ac) => ac.check === 'person')).map((n) => n.id);
  const recent = [...log].reverse().find((e) => e.do !== 'start' && e.do !== 'resume' && ids.includes(e.feature));
  const isBusy = recent?.do === 'step' && log.findLast((e) => e.run === recent.run) === recent && Date.now() - Date.parse(recent.at) < LONGEST_STEP;
  return [
    `${isResumed ? 'Goes on with' : 'Started'} run ${run.run} of ${selector}, by what was approved at ${short(run.revision)}.`,
    ...bullets([
      `features: ${few(ids)}${merged ? `, ${merged} merged` : ''}`,
      ...openPhases.slice(0, MAX_PHASES).map((p) => `time for phase ${p.id}: ${p.budget_minutes ? `${p.budget_minutes} minutes` : 'no limit'}, ${Math.floor(minutesOf(log, inPhase(p.id)))} used`),
      ...(openPhases.length > MAX_PHASES ? [`${openPhases.length - MAX_PHASES} more phases are open: godwit graph --summary shows their time`] : []),
      `each pull request is merged by a human${people.length ? `; these have ACs only a person can check: ${some(people)}` : ''}`,
      ...(isBusy ? [`a session took a step of ${recent.feature} at ${recent.at} and has not come back. Two sessions on one feature undo each other's work: make sure that one is over`] : []),
    ]),
  ];
}
