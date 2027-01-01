import { GodwitError, bullets, short } from './core.js';
import { commitOf, isAncestor } from './git.js';
import { checksOn, openPull, requiredChecks, reviewsOf, slugOf, updatePull } from './github.js';
import { lockAt } from './lock.js';
import { builtOn, some } from './order.js';
import { branchOf } from './project.js';
import { decisionsAt } from './pull.js';
import { stateAt } from './state.js';

/**
 * Whether a pull request could be merged without a human, and why not. godwit only observes: it writes the answer on the
 * pull request, for the human to compare with their own, and never merges. Everything is read again from origin and
 * GitHub, and what cannot be read counts against it.
 */

/**
 * @param {{ order: object, pinned: object, log: object[], time: string|null }} by what orderOf found, the graph the run was
 *   started on, the record of the runs and why the feature has no time left
 * @returns {{ would: boolean, reasons: string[], pull: object, head: string, base: string, approval: string }}
 */
export function mergeDecision(project, id, { order, pinned, log, time }) {
  const { root, baseRef } = project;
  const branch = branchOf(id);
  const ref = `origin/${branch}`;
  const [head, base] = [commitOf(root, ref), commitOf(root, baseRef)];
  const slug = slugOf(root);
  const pull = openPull(slug, branch);
  if (!pull) throw new GodwitError(`${id} has no open pull request.`);
  const isAuto = (graph) => graph.nodes.find((n) => n.id === id)?.merge_policy === 'auto';
  const local = stateAt(project, ref, id);
  const people = (local.spec?.acs ?? []).filter((ac) => ac.check === 'person').map((ac) => ac.id);
  const checks = checksOn(slug, head, requiredChecks(slug, project.base)).filter((c) => c.state !== 'passed');
  const { wantChanges, comments, isWhole } = reviewsOf(slug, pull.number);
  const clash = log.findLast((e) => e.do === 'together' && e.heads?.[id] === head && e.base === base);

  const reasons = [
    // who allows it
    [!isAuto(order.graph), 'its merge policy is manual'],
    [isAuto(order.graph) && !isAuto(pinned), 'its merge policy was manual when the run was started'],
    [order.unmet(id).length, order.unmet(id).join('; ')],
    [time, time],
    // what it holds
    [pull.draft, 'the pull request is a draft'],
    [pull.base !== project.base, `the pull request goes to ${pull.base}, not ${project.base}`],
    [pull.head !== head, `the pull request is at ${short(pull.head)} and the branch at ${short(head)}`],
    [local.name !== 'passed', `it is ${local.name}${local.reasons.length ? `: ${some(local.reasons)}` : ''}`],
    [local.change, 'it changes the approved spec'],
    [builtOn(project, id, ref).length, `it is built on ${some(builtOn(project, id, ref))}, which is not merged`],
    // what only a human can settle
    [people.length, `only a person can check ${people.join(', ')}`],
    [decisionsAt(project, id, ref), 'the agent chose where the spec left something open'],
    [pull.asked.length, `a review was asked of ${pull.asked.join(', ')}`],
    [wantChanges.length, `${wantChanges.join(', ')} asked for changes`],
    [comments, 'its code has review comments, and GitHub does not say here whether they are settled'],
    [!isWhole, 'it has more reviews than were read'],
    [clash?.result === 'failed', `it fails together with ${Object.keys(clash?.heads ?? {}).filter((other) => other !== id).join(', ')}`],
    [clash?.result === 'skipped', 'the combined check was skipped'],
    // whether what was checked is what would be merged
    [checks.length, `not passed: ${checks.map((c) => `${c.name} (${c.state})`).join(', ')}`],
    [!isAncestor(root, baseRef, ref), `${baseRef} has moved since its checks ran`],
    [pull.mergeable !== true || !['clean', 'has_hooks'].includes(pull.mergeState), `GitHub would not merge it without a bypass (${pull.mergeState ?? 'it does not say why'})`],
  ].filter(([isAgainst]) => isAgainst).map(([, why]) => why);
  return { would: !reasons.length, reasons, pull, head, base, approval: lockAt(project, baseRef, id).hash };
}

const MARK = '<!-- godwit:merge -->';

/** Writes the decision at the end of the pull request, in the place of an older one. */
export function showDecision(project, { would, reasons, pull, head, base, approval }) {
  const text = [
    MARK,
    '## Would it merge by itself?',
    would ? 'Yes: nothing speaks against it. godwit only observes, so a human still merges it.' : `No. A human merges it.\n\n${bullets(reasons).join('\n')}`,
    `Decided for commit ${short(head)} on ${project.base} ${short(base)}, by the approval ${short(approval)}.`,
  ].join('\n\n');
  const body = `${pull.body.split(MARK)[0].trimEnd()}\n\n${text}`;
  if (body !== pull.body) updatePull(slugOf(project.root), pull.number, { body });
}
