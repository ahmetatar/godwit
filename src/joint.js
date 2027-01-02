import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GodwitError, bullets, sha256, short } from './core.js';
import { FINDINGS, ID_PATTERN, parseSpec } from './docs.js';
import { readAllAt } from './git.js';
import { addFindings, isList, isText, parseAnswer, plain, refuseIf, unknown, wordsAt, writeReview } from './intent.js';
import { ARCHITECTURE, GRAPH, INTENT, paths } from './project.js';

/**
 * The reviewer's look at all specs that are not built yet, together: each can be right by itself and still say something
 * else than another one. What it finds is in docs/features/review.md: findings for the human, and faults that whoever
 * drafts puts right. `Together` has the features it read, each with a hash of its spec and its place in the graph.
 */

const SHAPE = '{"findings":[{"kind":"gap"|"contradiction"|"assumption","about":["<feature>"],"question"}],"faults":[{"features":["<feature>","<feature>"],"what"}]}';

/** `<feature>:<hash>` of each node as a commit has it, or without `ref` the working tree. */
function marksOf({ root }, nodes, ref) {
  const files = nodes.map((n) => paths(n.id).spec);
  const texts = ref ? readAllAt(root, ref, files) : files.map((p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null));
  return nodes.map(({ id, phase, kind, units, depends_on: needs }, i) => `${id}:${short(sha256(JSON.stringify([phase, kind, units, needs, texts[i]])))}`);
}

/**
 * Whether the specs were read together as they are: { state: 'reviewed' | 'unjoined' | 'faulty', reasons }.
 * @param {{ nodes: object[], finished: Set<string> }} approved the plan on the base
 * @param {object[]} nodes the graph as drafted
 * @param {string} [ref] the commit that has the draft, else the working tree
 */
export function jointStanding(project, words, approved, nodes, ref) {
  const open = nodes.filter((n) => !approved.finished.has(n.id));
  const marks = marksOf(project, open, ref);
  const known = marksOf(project, approved.nodes, project.baseRef);
  const { together = [], conflicts = [] } = words.reviews.get(null) ?? {};
  // one alone has nothing to disagree with, and what is approved as it is was read by whoever approved it
  if (open.length < 2 || marks.every((m) => known.includes(m))) return { state: 'reviewed', reasons: [] };
  if (!marks.every((m) => together.includes(m))) return { state: 'unjoined', reasons: ['the specs that are not built yet were not read together as they are now'] };
  return conflicts.length ? { state: 'faulty', reasons: conflicts.map((c) => `${c.features.join(', ')}: ${c.what}`) } : { state: 'reviewed', reasons: [] };
}

const REVIEW_STEP = 'Start the godwit:reviewer agent with this prompt and nothing else: --plan';
export const jointStep = (state) => (state === 'faulty' ? `Correct the draft, without changing what the human asked for. ${REVIEW_STEP}` : REVIEW_STEP);

/** What the reviewer starts from. */
export function jointBrief(project, approved, nodes) {
  const open = nodes.filter((n) => !approved.finished.has(n.id));
  const used = new Set(open.flatMap(({ id }) => parseSpec(readFileSync(join(project.root, paths(id).spec), 'utf8')).uses ?? []).map((u) => u.feature).filter((id) => approved.finished.has(id)));
  const place = (n) => `- ${paths(n.id).spec}: ${n.kind} work of phase ${n.phase}, units ${n.units.join(', ')}${n.depends_on.length ? `, after ${n.depends_on.join(', ')}` : ''}`;
  return [
    '# The specs together',
    `Each was compared with the human's words by itself. Read all of them now, next to each other:\n\n${open.map(place).join('\n')}`,
    ...(used.size ? [`They build on these, which are merged and settled:\n\n${bullets([...used].map((id) => paths(id).spec)).join('\n')}`] : []),
    `The human's words are in ${INTENT}, the order of the work in ${GRAPH}, the stack in ${ARCHITECTURE}.`,
  ].join('\n\n');
}

/** Records what the reviewer found between the specs. Findings stay until the human's words settle them. */
export function recordJoint(project, approved, nodes, input) {
  const words = wordsAt(project);
  if (words.missing || words.errors.length) throw new GodwitError(`Nothing recorded: the human's words cannot be used.\n${bullets(words.errors).join('\n')}`);
  const { state, reasons } = jointStanding(project, words, approved, nodes);
  if (state !== 'unjoined') throw new GodwitError(`Nothing recorded: there is nothing to review now.\n${bullets(reasons).join('\n')}`);
  const { findings, faults } = parseAnswer(input) ?? {};
  const ok = isList(findings, (f) => FINDINGS.includes(f?.kind) && isList(f.about, isText) && f.about.length && isText(f.question))
    && isList(faults, (f) => isList(f?.features, isText) && f.features.length && isText(f.what));
  if (!ok) refuseIf([`give ${SHAPE}, with empty lists when there is nothing`]);
  const ids = nodes.map((n) => n.id).filter((id) => ID_PATTERN.test(id));
  refuseIf([...unknown(findings.flatMap((f) => f.about), ids, 'findings'), ...unknown(faults.flatMap((f) => f.features), ids, 'faults')]);
  const before = words.reviews.get(null) ?? {};
  writeReview(project, null, {
    ...before,
    findings: addFindings(null, before.findings, findings),
    conflicts: faults.map((f, i) => ({ id: `T-${String(i + 1).padStart(2, '0')}`, features: [...new Set(f.features)], what: plain(f.what) })),
    together: marksOf(project, nodes.filter((n) => !approved.finished.has(n.id))),
  });
}
