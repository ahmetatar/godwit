import { EXIT, GodwitError, bullets } from './core.js';
import { failures } from './evidence.js';
import { branchesOf, commitOf, fetchBranches, lastTouching } from './git.js';
import { openPulls, pullAt, requiredChecks, slugOf } from './github.js';
import { deliveryStep } from './next.js';
import { orderOf } from './order.js';
import { GRAPH, branchOf, specAt } from './project.js';

/**
 * The runtime graph: the approved graph on origin's base, held against the branches, the evidence and the pull requests.
 * It is computed each time and stored nowhere. Work not pushed to origin is not in it.
 */

/** Each step of a delivery (deliveryStep) as the state of its node and the next action. */
const STEPS = {
  outdated: ['building', 'merge_base'],
  broken: ['building', 'restore'],
  unbuilt: ['building', 'build'],
  failing: ['building', 'fix'],
  unjudged: ['building', 'evaluate'],
  passed: ['building', 'open_pr'],
  'ci-failed': ['building', 'fix'],
  conflict: ['building', 'fix'],
  'waiting-for-ci': ['waiting_for_ci', 'wait'],
  'ci-silent': ['waiting_for_ci', null],
  blocked: ['blocked', 'open_pr'],
  done: ['awaiting_review', 'review'],
};

export const NODE_STATES = ['waiting', 'eligible', 'building', 'waiting_for_ci', 'ready_to_merge', 'awaiting_review', 'blocked', 'merged'];

/**
 * Resolves the graph on origin's base.
 * @returns {{ product: string, revision: string, base: string, phases: object[], nodes: object[] }} revision: the commit
 *   that approved the graph; base: the one it was held against; nodes: in the order their work is taken
 */
export function resolveGraph(project) {
  const { root, base, baseRef } = project;
  const offline = fetchBranches(root, base, branchOf(''));
  if (offline) throw new GodwitError(`origin does not answer, and the approvals are there: ${offline}`, EXIT.HUMAN);
  const order = orderOf(project);
  if (order.errors.length) throw new GodwitError(`The plan on ${baseRef} cannot be used:\n${bullets(order.errors).join('\n')}`, EXIT.HUMAN);
  const { graph, finished } = order;
  const branches = new Set(branchesOf(root, branchOf('')));
  const slug = slugOf(root);
  const pulls = openPulls(slug);
  let required;
  const hub = () => ({
    slug,
    pullOf: (branch) => (pulls.has(branch) ? pullAt(slug, pulls.get(branch).number) : null),
    required: () => (required ??= requiredChecks(slug, base)),
  });

  const nodes = graph.nodes.map((node) => {
    const branch = branches.has(branchOf(node.id)) ? branchOf(node.id) : null;
    const shown = { node, branch, head: branch && commitOf(root, `origin/${branch}`), pull: pulls.get(branch) };
    if (finished.has(node.id)) return nodeOf(shown, { state: 'merged', done: node.units.length });
    const reasons = order.unmet(node.id);
    if (reasons.length) return nodeOf(shown, { state: 'waiting', reasons });
    if (!branch) return nodeOf(shown, { state: 'eligible', next_action: 'start' });
    return nodeOf(shown, delivery(project, node, `origin/${branch}`, order, hub));
  });
  const phases = graph.phases.map(({ features, ...phase }) => {
    const merged = features.filter((id) => finished.has(id)).length;
    return { ...phase, total: features.length, merged, accepted: merged === features.length };
  });
  return { product: graph.product, revision: lastTouching(root, baseRef, GRAPH), base: commitOf(root, baseRef), phases, nodes };
}

/** Where the work on a node's branch stands. */
function delivery(project, node, ref, order, hub) {
  const step = deliveryStep(project, node.id, ref, order, hub);
  const [name, action] = STEPS[step.state];
  const isHuman = step.code !== EXIT.AGENT;
  // files the agents may not put right themselves stop the work as much as a used up limit does
  const state = step.state === 'broken' && isHuman ? 'blocked' : name;
  return {
    state,
    next_action: isHuman && state !== 'awaiting_review' ? null : action,
    need_human: isHuman,
    reasons: step.reasons,
    decision: state === 'awaiting_review' ? `Read and merge ${step.pull.url}` : isHuman ? step.steps.join(' ') : null,
    round: step.local ? step.local.rounds + 1 : null,
    done: step.local ? unitsDone(node, specAt(project, ref, node.id), step.local) : 0,
  };
}

/** How many units, from the first, have every AC passed by its test and by the evaluator on this code. */
function unitsDone({ units }, spec, { tests, verdicts }) {
  if (!tests || !verdicts || tests.gates.some((gate) => gate.code !== 0) || verdicts.faults.length) return 0;
  const failed = new Set([tests, verdicts].flatMap((record) => record.acs.filter((ac) => failures({ kind: record.kind, gates: [], faults: [], acs: [ac] }).length).map((ac) => ac.id)));
  const open = units.findIndex((unit) => spec.acs.some((ac) => ac.unit === unit && failed.has(ac.id)));
  return open === -1 ? units.length : open;
}

function nodeOf({ node, branch, head, pull }, { state, next_action = null, need_human = false, reasons = [], decision = null, round = null, done = 0 }) {
  const isActive = !['merged', 'waiting', 'eligible'].includes(state);
  return {
    id: node.id,
    phase: node.phase,
    kind: node.kind,
    priority: node.priority,
    merge_policy: node.merge_policy,
    state,
    current_unit: isActive ? node.units[done] ?? null : null,
    completed_units: done,
    total_units: node.units.length,
    round,
    branch,
    head,
    pr: pull?.url ?? null,
    need_human,
    can_start: state === 'eligible',
    // godwit only observes: no project can enable automatic merging yet
    can_merge: false,
    next_action,
    reasons,
    decision,
  };
}
