import { EXIT, GodwitError, bullets } from './core.js';
import { branchesOf, commitOf, fetchBranches, lastTouching } from './git.js';
import { openPulls, pullAt, requiredChecks, slugOf } from './github.js';
import { brokenBase, deliveryStep } from './next.js';
import { orderOf } from './order.js';
import { GRAPH, branchOf } from './project.js';
import { inPhase, minutesOf, readLog } from './runs.js';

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
  decisions: ['building', 'fix'],
  unjudged: ['building', 'evaluate'],
  passed: ['building', 'open_pr'],
  'ci-failed': ['building', 'fix'],
  conflict: ['building', 'fix'],
  'waiting-for-ci': ['waiting_for_ci', 'wait'],
  'ci-silent': ['waiting_for_ci', null],
  'ci-incomplete': ['blocked', null],
  'base-broken': ['blocked', null],
  blocked: ['blocked', 'open_pr'],
  done: ['awaiting_review', 'review'],
};

export const NODE_STATES = ['waiting', 'eligible', 'building', 'waiting_for_ci', 'ready_to_merge', 'awaiting_review', 'blocked', 'merged'];

/**
 * Resolves the graph on origin's base.
 * @returns {{ product: string, revision: string, base: string, phases: object[], nodes: object[] }} revision: the commit
 *   that approved the graph; base: the one it was held against; nodes: in the order their work is taken
 */
export const resolveGraph = (project) => resolve(project).shown;

/** The same, with what orderOf found on the way. */
export function resolve(project) {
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
  let broken;
  const hub = () => ({
    slug,
    pullOf: (branch) => (pulls.has(branch) ? pullAt(slug, pulls.get(branch).number) : null),
    required: () => (required ??= requiredChecks(slug, base)),
    brokenBase: () => (broken === undefined ? (broken = brokenBase(project, slug)) : broken),
  });

  const log = readLog(project);
  const nodes = graph.nodes.map((node) => {
    const branch = branches.has(branchOf(node.id)) ? branchOf(node.id) : null;
    const shown = { node, branch, head: branch && commitOf(root, `origin/${branch}`), pull: pulls.get(branch) };
    if (finished.has(node.id)) return nodeOf(shown, { state: 'merged', done: node.units.length });
    const reasons = order.unmet(node.id);
    if (reasons.length) return nodeOf(shown, { state: 'waiting', reasons });
    if (!branch) {
      const reason = hub().brokenBase();
      return nodeOf(shown, reason ? { state: 'waiting', reasons: [reason] } : { state: 'eligible', next_action: 'start' });
    }
    return nodeOf(shown, delivery(project, node, `origin/${branch}`, order, hub));
  });
  const phases = graph.phases.map(({ features, ...phase }) => {
    const merged = features.filter((id) => finished.has(id)).length;
    const spent_minutes = Math.floor(minutesOf(log, inPhase(phase.id)));
    const limit = phase.budget_minutes ?? null;
    return { ...phase, budget_minutes: limit, spent_minutes, left_minutes: limit && Math.max(limit - spent_minutes, 0), total: features.length, merged, accepted: merged === features.length };
  });
  const shown = { product: graph.product, revision: lastTouching(root, baseRef, GRAPH), base: commitOf(root, baseRef), phases, nodes };
  return { shown, order, log };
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
    unit: step.local?.unit ?? null,
    done: step.local?.passedOn?.size ?? 0,
  };
}

function nodeOf({ node, branch, head, pull }, { state, next_action = null, need_human = false, reasons = [], decision = null, round = null, unit = null, done = 0 }) {
  return {
    id: node.id,
    phase: node.phase,
    kind: node.kind,
    priority: node.priority,
    depends_on: node.depends_on,
    merge_policy: node.merge_policy,
    state,
    current_unit: unit,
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
