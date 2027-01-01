import { EXIT, GodwitError, bullets, print, short } from './core.js';
import { evidenceAt, failures } from './evidence.js';
import { paths, specAt } from './project.js';
import { NODE_STATES } from './resolve.js';

/** The parts of the resolved graph `godwit graph` can show. Each is cut from the whole, so a view changes no answer. */

/** The options that pick one, for parseArgs. */
export const VIEWS = {
  summary: { type: 'boolean' },
  phase: { type: 'string' },
  feature: { type: 'string' },
  eligible: { type: 'boolean' },
  blocked: { type: 'boolean' },
};

/** One view of the graph; without a name, all of it. */
export function viewOf(project, graph, [name, value] = []) {
  const { phases, nodes, ...head } = graph;
  const find = (list) => list.find((item) => item.id === value) ?? unknown(name, value);
  switch (name) {
    case 'summary': return { ...head, phases: phases.map((phase) => ({ ...phase, states: count(nodes.filter((n) => n.phase === phase.id)) })), states: count(nodes), decisions: nodes.filter((n) => n.need_human).map(({ id, decision }) => ({ id, decision })) };
    case 'phase': return { ...head, phases: [find(phases)], nodes: nodes.filter((n) => n.phase === value) };
    case 'feature': return { ...head, nodes: [{ ...find(nodes), ...details(project, find(nodes)) }] };
    case 'eligible': return { ...head, nodes: nodes.filter((n) => n.can_start) };
    case 'blocked': return { ...head, nodes: nodes.filter((n) => n.state === 'blocked') };
    default: return graph;
  }
}

function unknown(name, id) {
  throw new GodwitError(`The approved graph has no ${name} ${id}.`, EXIT.HUMAN);
}

const count = (nodes) => Object.fromEntries(NODE_STATES.map((state) => [state, nodes.filter((n) => n.state === state).length]).filter(([, n]) => n));

/** What only the view of one feature shows: its units with their ACs, and every result. */
function details(project, { id, state, branch }) {
  const ref = branch && state !== 'merged' ? `origin/${branch}` : project.baseRef;
  const { acs } = specAt(project, ref, id);
  const units = [...new Set(acs.map((ac) => ac.unit))].map((unit) => ({ id: unit, acs: acs.filter((ac) => ac.unit === unit).map((ac) => ac.id) }));
  const evidence = evidenceAt(project, ref, id, { merged: state === 'merged' })
    .map((record) => ({ file: `${paths(id).evidence}/${record.name}.json`, commit: record.commit, failures: failures(record) }));
  return { units, evidence };
}

const timeOf = (phase) => (phase.budget_minutes ? `${phase.left_minutes} of ${phase.budget_minutes} minutes left` : `${phase.spent_minutes} minutes used, no limit`);
const counts = (states) => Object.entries(states).map(([state, n]) => `${n} ${state}`).join(', ');

export function printGraph({ product, revision, base, phases = [], nodes, states, decisions }) {
  print(`${product}: graph of ${short(revision)}, on base ${short(base)}`);
  if (states) {
    print('', `All: ${counts(states)}`, ...phases.map((p) => `${p.id}: ${counts(p.states)}; ${timeOf(p)}`));
    if (decisions.length) print('', 'For the human:', ...bullets(decisions.map((d) => `${d.id}: ${d.decision}`)));
    return;
  }
  if (!nodes.length) return print('', 'None.');
  const width = Math.max(...nodes.map((n) => n.id.length));
  const lines = (list) => list.flatMap((n) => [`${n.id.padEnd(width)}  ${line(n)}`, ...[...n.reasons, ...(n.decision ? [n.decision] : [])].map((r) => `  - ${r}`)]);
  if (!phases.length) print('', ...lines(nodes));
  for (const phase of phases) {
    print('', `${phase.title} (${phase.id}): ${phase.merged} of ${phase.total} merged, ${timeOf(phase)}`, ...lines(nodes.filter((n) => n.phase === phase.id)));
  }
  for (const { units, evidence } of nodes.filter((n) => n.units)) {
    print('', 'Units:', ...bullets(units.map((u) => `${u.id}: ${u.acs.join(', ')}`)));
    if (evidence.length) print('', 'Evidence:', ...evidence.flatMap((e) => [`- ${e.file}: ${e.failures.length ? 'failed' : 'passed'}`, ...e.failures.map((f) => `  - ${f}`)]));
  }
}

export function line(n) {
  const active = n.current_unit ? `unit ${n.current_unit}, ${n.completed_units} of ${n.total_units} passed` : '';
  return [n.state, active, n.round > 1 ? `round ${n.round}` : '', n.next_action ? `next: ${n.next_action}` : '', n.pr ?? ''].filter(Boolean).join('; ');
}
