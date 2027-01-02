import { ID_PATTERN, parseSpec } from './docs.js';
import { readAllAt, readAt } from './git.js';
import { GRAPH, paths } from './project.js';

/**
 * docs/features/graph.json, the approved plan: ordered phases, the features in each and their units in build order. It
 * holds no progress; src/resolve.js computes that. A mistake in it is an error, never a guess: the plan grants permissions.
 */

const VERSION = 1;
const KINDS = ['shared', 'feature'];
const POLICIES = ['manual', 'auto'];

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isId = (v) => typeof v === 'string' && ID_PATTERN.test(v);
const isCount = (v) => Number.isSafeInteger(v) && v > 0;
const twice = (list) => [...new Set(list.filter((v, i) => list.indexOf(v) !== i))];

const TEXT = [isText, 'must be a text'];
const ID = [isId, 'must be an id: lower case letters, digits and hyphens'];
const COUNT = [isCount, 'must be a whole number above 0'];
const oneOf = (values) => [(v) => values.includes(v), `must be ${values.join(' or ')}`];
const listOf = ([holds, must], what) => [(v) => Array.isArray(v) && v.length > 0 && v.every(holds) && !twice(v).length, `must be a list of ${what}, each once; ${must.replace('must be', 'each is')}`];

/** The fields of each object: its rule, and whether it may be left out. */
const FIELDS = {
  graph: {
    version: { rule: [(v) => v === VERSION, `must be ${VERSION}, the only version this godwit reads`] },
    product: { rule: TEXT },
    phases: { rule: [(v) => Array.isArray(v) && v.length > 0, 'must be a list with at least one phase'] },
    nodes: { rule: [isObject, 'must be an object with a node for each feature'] },
  },
  phase: {
    id: { rule: ID },
    title: { rule: TEXT },
    order: { rule: COUNT },
    budget_minutes: { rule: COUNT, optional: true },
    features: { rule: listOf(ID, 'feature ids') },
  },
  node: {
    kind: { rule: oneOf(KINDS) },
    priority: { rule: COUNT },
    depends_on: { rule: listOf(ID, 'feature ids'), optional: true },
    spec: { rule: TEXT },
    merge_policy: { rule: oneOf(POLICIES), optional: true },
    areas: { rule: listOf(TEXT, 'areas') },
    resources: { rule: listOf(TEXT, 'services'), optional: true },
    budget_minutes: { rule: COUNT, optional: true },
    units: { rule: listOf(ID, 'unit ids') },
  },
};

function fieldProblems(at, kind, value) {
  if (!isObject(value)) return [`${at} must be an object`];
  const known = FIELDS[kind];
  return [
    ...Object.keys(value).filter((k) => !Object.hasOwn(known, k)).map((k) => `${at} has an unknown field ${k}`),
    ...Object.entries(known).flatMap(([k, { rule: [holds, must], optional }]) => {
      if (!Object.hasOwn(value, k)) return optional ? [] : [`${at} has no ${k}`];
      return holds(value[k]) ? [] : [`${at}: ${k} ${must}`];
    }),
  ];
}

/** The keys an object in the text has more than once. JSON.parse keeps the last one and says nothing. */
function repeatedKeys(json) {
  const open = [];
  const found = [];
  for (const [token, string, colon] of json.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]/g)) {
    if (token === '{' || token === '[') open.push(new Set());
    else if (token === '}' || token === ']') open.pop();
    else if (colon) {
      const key = JSON.parse(string);
      if (open.at(-1).has(key)) found.push(key);
      open.at(-1).add(key);
    }
  }
  return found;
}

/**
 * Reads graph.json by itself, without the specs it names.
 * @returns {{ errors: string[], product: string, phases: object[], nodes: object[] }} with errors, the rest is not to be
 *   used. nodes: in the order their work is taken, each with its id, phase and merge_policy
 */
export function parseGraph(source) {
  let graph;
  try {
    graph = JSON.parse(source);
  } catch (e) {
    return { errors: [`is not JSON: ${e.message}`] };
  }
  const errors = [...repeatedKeys(source).map((k) => `the key ${k} is there twice in one object`), ...fieldProblems('the graph', 'graph', graph)];
  // the rules below read these fields
  if (errors.length) return { errors };
  const { product, phases } = graph;
  phases.forEach((phase, i) => errors.push(...fieldProblems(isId(phase?.id) ? `phase ${phase.id}` : `phase number ${i + 1}`, 'phase', phase)));
  for (const [id, node] of Object.entries(graph.nodes)) {
    if (!isId(id)) errors.push(`node ${id}: its key ${ID[1]}`);
    errors.push(...fieldProblems(`node ${id}`, 'node', node));
  }
  if (errors.length) return { errors };

  const members = phases.flatMap((phase) => phase.features);
  const phaseIds = phases.map((phase) => phase.id);
  errors.push(
    ...twice(phaseIds).map((id) => `more than one phase is called ${id}`),
    ...phaseIds.filter((id) => Object.hasOwn(graph.nodes, id)).map((id) => `${id} is both a phase and a feature: a run could mean either`),
    ...phases.slice(1).flatMap((phase, i) => (phase.order > phases[i].order ? [] : [`phase ${phase.id}: order must be above ${phases[i].order}, that of the phase before it`])),
    ...twice(members).map((id) => `${id} is in more than one phase`),
    ...[...new Set(members)].filter((id) => !Object.hasOwn(graph.nodes, id)).map((id) => `${id} is in a phase and has no node`),
    ...Object.keys(graph.nodes).filter((id) => !members.includes(id)).map((id) => `node ${id} is in no phase`),
  );
  const nodes = phases.flatMap((phase) => phase.features.filter((id) => Object.hasOwn(graph.nodes, id)).map((id) => {
    const node = graph.nodes[id];
    if (node.spec !== paths(id).spec) errors.push(`node ${id}: spec must be ${paths(id).spec}`);
    if (node.budget_minutes > phase.budget_minutes) errors.push(`node ${id}: budget_minutes must not be above the ${phase.budget_minutes} of its phase`);
    return { id, phase: phase.id, resources: [], depends_on: [], ...node, merge_policy: node.merge_policy ?? 'manual' };
  }));
  // a node in no phase or in two has no one place to hold its dependencies against
  if (!errors.length) errors.push(...dependencyProblems(nodes));
  const rank = (node) => [phaseIds.indexOf(node.phase), KINDS.indexOf(node.kind), node.priority];
  // the sort is stable, so the place in the phase's list breaks a tie
  nodes.sort((a, b) => rank(a).map((r, i) => r - rank(b)[i]).find((d) => d !== 0) ?? 0);
  return { errors, product, phases, nodes };
}

/** What is wrong with the features the nodes depend on: only others of the same phase and kind, and never in a circle. */
function dependencyProblems(nodes) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const problemOf = ({ id, phase, kind }, needed) => {
    const other = byId.get(needed);
    if (!other) return `it depends on ${needed}, which has no node`;
    if (needed === id) return 'it depends on itself';
    if (other.phase !== phase) return `it depends on ${needed} of phase ${other.phase}, and only features of its own phase can be named`;
    if (other.kind !== kind) return `it is ${kind} work and depends on ${needed}, which is ${other.kind} work: only the same kind can be named`;
    return null;
  };
  const problems = nodes.flatMap((node) => node.depends_on.map((needed) => problemOf(node, needed)).filter(Boolean).map((why) => `node ${node.id}: ${why}`));
  return problems.length ? problems : circles(byId).map((path) => `these depend on each other in a circle: ${path.join(' -> ')}`);
}

/** The circles among the dependencies, each as the path from a feature back to itself. */
function circles(byId) {
  const found = [];
  const seen = new Set();
  const path = [];
  const visit = (id) => {
    if (path.includes(id)) found.push([...path.slice(path.indexOf(id)), id]);
    if (seen.has(id)) return;
    seen.add(id);
    path.push(id);
    byId.get(id).depends_on.forEach(visit);
    path.pop();
  };
  [...byId.keys()].forEach(visit);
  return found;
}

/**
 * Everything a feature depends on, also through others, each before what needs it.
 * @param {Map<string, object>} byId the graph's nodes by their id
 */
export function dependenciesOf(byId, id) {
  const found = new Set();
  const add = (needed) => {
    if (found.has(needed)) return;
    byId.get(needed).depends_on.forEach(add);
    found.add(needed);
  };
  byId.get(id).depends_on.forEach(add);
  return [...found];
}

/** Where a feature's units differ from those its spec lists and those its ACs name. */
export function unitProblems({ id, units }, spec) {
  const isListed = !spec.units || spec.units.join() === units.join();
  return [
    ...(isListed ? [] : [`${id}: its spec lists the units ${spec.units.join(', ')}, and the graph has ${units.join(', ')}`]),
    ...spec.acs.filter((ac) => !units.includes(ac.unit)).map((ac) => `${id}: ${ac.id} belongs to ${ac.unit}, which is not one of its units`),
    ...units.filter((unit) => !spec.acs.some((ac) => ac.unit === unit)).map((unit) => `${id}: its unit ${unit} has no AC`),
  ];
}

/** Where a spec uses another feature that need not be merged before its own work starts. */
export function placeProblems({ phases, nodes }, { id, phase, kind }, { uses }) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const place = (p) => phases.findIndex((x) => x.id === p);
  const before = new Set(dependenciesOf(byId, id));
  return uses.flatMap(({ feature }) => {
    const other = byId.get(feature);
    if (!other) return [`${id}: its spec uses ${feature}, which has no node`];
    if (feature === id) return [`${id}: its spec uses itself`];
    const isShared = other.phase === phase && other.kind === 'shared' && kind === 'feature';
    if (place(other.phase) < place(phase) || isShared || before.has(feature)) return [];
    const can = other.phase === phase && other.kind === kind;
    return [`${id}: its spec uses ${feature}, which need not be merged before it: ${can ? 'name it in depends_on' : `it is ${other.kind} work of phase ${other.phase}, so one of the two has to move`}`];
  });
}

/** A feature's units in build order, as a commit has them; without a graph to ask, in the order the spec names them. */
export function unitsAt(project, ref, id, spec) {
  const node = draftGraph(project, ref).graph?.nodes?.find((n) => n.id === id);
  return node?.units ?? [...new Set(spec.acs.map((ac) => ac.unit))];
}

/** The graph alone in a commit: { errors, graph }. The specs and locks it needs may still be missing. */
export function draftGraph(project, ref) {
  const text = readAt(project.root, ref, GRAPH);
  if (text === null) return { errors: [`${GRAPH} is not in ${ref}`] };
  const { errors, ...graph } = parseGraph(text);
  return { errors: errors.map((e) => `${GRAPH}: ${e}`), graph };
}

/** The graph in a commit with every spec and lock it needs: { errors, graph }. With errors it permits nothing. */
export function loadGraph(project, ref) {
  const { errors, graph } = draftGraph(project, ref);
  if (errors.length) return { errors };
  const [specs, locks] = ['spec', 'lock'].map((file) => readAllAt(project.root, ref, graph.nodes.map((node) => paths(node.id)[file])));
  const wrong = graph.nodes.flatMap((node, i) => {
    const { spec, lock } = paths(node.id);
    const missing = [[specs[i], spec], [locks[i], lock]].filter(([text]) => text === null).map(([, path]) => `${path} is not in ${ref}`);
    if (specs[i] === null) return missing;
    const parsed = parseSpec(specs[i]);
    return [...missing, ...(parsed.errors.length ? parsed.errors.map((e) => `${spec}:${e}`) : [...unitProblems(node, parsed), ...placeProblems(graph, node, parsed)])];
  });
  return { errors: wrong, graph };
}
