import { commitOf, forkPoint, unmergedIn } from './git.js';
import { dependenciesOf, loadGraph } from './graph.js';
import { branchOf } from './project.js';
import { finishedAt } from './state.js';

/**
 * Which work has to be on the base before other work starts: all of the earlier phases, then the shared features of the
 * same phase, and what the feature itself depends on, directly or through others.
 */

/** The first `max` of a list, as text. */
export const some = (list, max = 5) => list.slice(0, max).join(', ') + (list.length > max ? ` and ${list.length - max} more` : '');

/** The features by name when they are few, else how many they are. */
export const few = (ids, max = 10) => (ids.length > max ? `${ids.length} features` : ids.join(', '));

/**
 * The approved graph on the base, held against what is merged there.
 * @returns {{ errors: string[], graph: object, finished: Set<string>, unmet: Function, lacking: Function }} with errors, the
 *   rest is not there: a wrong plan permits nothing
 */
export function orderOf(project) {
  const { root, baseRef } = project;
  const { errors, graph } = loadGraph(project, baseRef);
  if (errors.length) return { errors };
  const ids = graph.nodes.map((node) => node.id);
  const finished = finishedAt(project, baseRef, ids);
  const missing = prerequisites(graph);
  return {
    errors,
    graph,
    finished,
    /** Why a feature cannot be worked on. One that is merged can always be changed. */
    unmet: (id) => (finished.has(id) ? [] : missing(id, finished).map(({ first, ids: open }) => `${first} comes first, and these are not merged: ${some(open)}`)),
    /** What a feature needs that is on the base, and was not there yet when the branch at `ref` last took the base in. */
    lacking(id, ref) {
      const point = forkPoint(root, baseRef, ref);
      if (finished.has(id) || point === commitOf(root, baseRef)) return [];
      return missing(id, finishedAt(project, point, ids, baseRef)).flatMap(({ ids: open }) => open);
    },
  };
}

/** The other features' branches that `ref` was built on and that are not merged. */
export const builtOn = ({ root, baseRef }, id, ref) => unmergedIn(root, ref, baseRef, branchOf(''))
  .filter((b) => b !== branchOf(id) && commitOf(root, `origin/${b}`) !== commitOf(root, ref));

/** For a feature and what is finished: the groups of work that come before it and are not whole, as { first, ids }. */
function prerequisites({ phases, nodes }) {
  const node = new Map(nodes.map((n) => [n.id, n]));
  return (id, finished) => {
    const { phase, kind } = node.get(id);
    const place = phases.findIndex((p) => p.id === phase);
    const openIn = (p, isNeeded = () => true) => p.features.filter((f) => !finished.has(f) && isNeeded(f));
    // the first phase still open is enough to say: the ones after it wait too
    const earlier = phases.slice(0, place).find((p) => openIn(p).length);
    const shared = kind === 'feature' ? openIn(phases[place], (f) => node.get(f).kind === 'shared') : [];
    const needed = dependenciesOf(node, id).filter((f) => !finished.has(f));
    return [
      ...(earlier ? [{ first: `phase ${earlier.id}`, ids: openIn(earlier) }] : []),
      ...(shared.length ? [{ first: 'shared work', ids: shared }] : []),
      ...(needed.length ? [{ first: 'what it depends on', ids: needed }] : []),
    ];
  };
}
