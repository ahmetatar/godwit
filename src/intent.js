import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, GodwitError, bullets, fit, sha256, short } from './core.js';
import { FINDINGS, parseIntent, parseReview, scopeOf } from './docs.js';
import { filesAt, forkPoint, readAllAt, readAt } from './git.js';
import { FEATURES, INTENT, REVIEW, draftSpec, paths } from './project.js';
import { trialLines, trialOf } from './trial.js';

/**
 * docs/features/intent.md keeps everything the human said, in one place and word for word; the plan and every spec follow
 * from it. An independent reviewer reads it in two passes, and only `godwit review` writes what it finds:
 *   docs/features/review.md        what it expects from the words alone, what later words leave out, and what it found
 *                                  between the specs (joint.js)
 *   docs/features/<id>/review.md   which words and expectations each AC of a feature follows from, and the questions left
 * A feature that is changed on its own branch (godwit change) adds sources called S-<id>-<n>. What is expected from those is
 * in its own review.md, so that two such branches do not number the same thing twice.
 *
 * Where a feature's draft stands (`state`):
 *   missing    there is no intent.md
 *   unusable   a file breaks its format, lost words that were approved or read, or a review was edited
 *   open       a finding waits for the human; only their words settle it, no other review takes it away
 *   unread     some of the human's words have not been read by the reviewer
 *   uncompared the draft, or the words it follows from, changed since the reviewer compared them
 *   faulty     an AC, its example and its test do not agree; whoever drafts puts that right, without the human
 *   reviewed   nothing is open
 */

export const plain = (text) => text.replace(/\s+/g, ' ').trim();
export const isText = (v) => typeof v === 'string' && v.trim() !== '';
const hash = (value) => short(sha256(JSON.stringify(value)));
/** What came later is in the seal only when there is any, so that the reviews before it still fit theirs. */
const sealOf = ({ findings, expected, leftOut, criteria, faults, conflicts, together, read, sources, draft, basis }) => hash([findings, expected, leftOut, criteria, read, sources, draft, basis, ...(faults.length ? [faults] : []), ...(together.length ? [[together, conflicts]] : [])]);
/** Where the review of a scope is: a feature's id, or null for the words the whole plan follows from. */
const reviewPath = (scope) => (scope ? paths(scope).review : REVIEW);

/** What a comparison of the draft is for: the spec, the AC tests and their trial, by the hashes a lock has of them. */
const draftHash = (id, files) => hash(Object.entries(files).filter(([path]) => path !== paths(id).review).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The spec, its AC tests and their trial in the working tree, as { path: sha256 }; a test that is not there has null. */
export function draftFiles(project, id, spec = draftSpec(project, id)) {
  const { spec: path, trial } = paths(id);
  const files = [path, ...new Set(spec.acs.flatMap((ac) => ac.tests)), ...(existsSync(join(project.root, trial)) ? [trial] : [])];
  return Object.fromEntries(files.map((p) => [p, existsSync(join(project.root, p)) ? sha256(readFileSync(join(project.root, p), 'utf8')) : null]));
}

/**
 * The human's words and every review of them, in a commit or, without `ref`, in the working tree:
 * { missing, errors, sources, reviews: Map by scope }.
 */
export function wordsAt(project, ref) {
  const { root, baseRef } = project;
  const texts = ref
    ? (files) => readAllAt(root, ref, files)
    : (files) => files.map((p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null));
  const scopes = ref
    ? filesAt(root, ref, FEATURES).map((p) => p.slice(FEATURES.length + 1).split('/')).filter((p) => p.length === 2 && p[1] === 'review.md').map(([id]) => id)
    : existsSync(join(root, FEATURES)) ? readdirSync(join(root, FEATURES)).filter((id) => existsSync(join(root, paths(id).review))) : [];
  const [text, ...rest] = texts([INTENT, REVIEW, ...scopes.map((id) => paths(id).review)]);
  if (text === null) return { missing: true, errors: [], sources: [], reviews: new Map() };

  const { errors: wrong, sources = [] } = parseIntent(text);
  const errors = wrong.map((e) => `${INTENT}: ${e}`);
  const reviews = new Map();
  [null, ...scopes].forEach((scope, i) => {
    if (rest[i] === null) return;
    const review = parseReview(rest[i]);
    const at = reviewPath(scope);
    if (review.errors.length) errors.push(...review.errors.map((e) => `${at}: ${e}`));
    else if (review.seal !== sealOf(review)) errors.push(`${at} was edited. Put it back; only godwit review writes it`);
    else if (!wrong.length && review.read.length && review.sources !== readHash(sources, review.read)) errors.push(`${INTENT}: words that were read were changed or removed (${review.read.join(', ')}). Put them back, and add a source for what the human says now`);
    reviews.set(scope, { findings: [], expected: [], leftOut: [], criteria: [], faults: [], conflicts: [], together: [], read: [], ...review });
  });
  // a branch does not have yet what was approved since it left the base
  const approved = readAt(root, forkPoint(root, baseRef, ref ?? 'HEAD'), INTENT);
  if (!wrong.length && approved !== null) {
    errors.push(...lostFrom(sourcesOf(approved), sources).map((id) => `${INTENT}: ${id} is approved and was changed or removed. Put it back, and add a source for what the human says now`));
  }
  const findings = new Map([...reviews.values()].flatMap((r) => r.findings.map((f) => [f.id, plain(f.question)])));
  if (!errors.length) {
    const isRead = (s) => reviews.get(scopeOf(s.id))?.read.includes(s.id);
    errors.push(...sources.flatMap((s) => s.settles.flatMap((f) => {
      if (!findings.has(f)) return [`${INTENT}: ${s.id} settles ${f}, and there is no such finding`];
      // what was read before this rule stays as it is
      return !isRead(s) && plain(s.words).includes(findings.get(f)) ? [`${INTENT}: ${s.id} quotes the question of ${f}. Keep only the human's words in the quote; **Settles:** shows the question`] : [];
    })));
  }
  return { missing: false, errors, sources, reviews };
}

export const sourcesOf = (text) => (text === null ? [] : parseIntent(text).sources ?? []);
const readHash = (sources, ids) => hash(ids.map((id) => sources.find((s) => s.id === id) ?? null));
/** The ids of the sources in `before` that are not the same in `after`. */
const lostFrom = (before, after) => before.filter((old) => JSON.stringify(old) !== JSON.stringify(after.find((s) => s.id === old.id))).map((s) => s.id);

const expectedIn = ({ reviews }) => [...reviews.values()].flatMap((r) => r.expected);
const leftOutIn = ({ reviews }) => new Map([...reviews.values()].flatMap((r) => r.leftOut.map((l) => [l.expected, l])));
const settlersOf = ({ sources }, finding) => sources.filter((s) => s.settles.includes(finding));
const unreadOf = ({ sources, reviews }, scope) => sources.filter((s) => scopeOf(s.id) === scope && !reviews.get(scope)?.read.includes(s.id));

/** What the comparison of a draft rests on. Words on anything else do not make it stale. */
function basisOf(words, { criteria, findings }) {
  const [from, covers] = ['from', 'covers'].map((k) => [...new Set(criteria.flatMap((c) => c[k]))].sort());
  const gone = leftOutIn(words);
  return hash([
    from.map((id) => words.sources.find((s) => s.id === id) ?? null),
    covers.map((id) => [expectedIn(words).find((e) => e.id === id) ?? null, gone.get(id) ?? null]),
    findings.map((f) => settlersOf(words, f.id)),
  ]);
}

/**
 * Where a feature stands, or with no id the words of the whole plan: { state, reasons }.
 * @param {Record<string, string>} [files] the spec and its tests, with their hashes
 */
export function standing(words, id, files) {
  if (words.missing) return { state: 'missing', reasons: [`${INTENT} does not exist; godwit card intent shows its form`] };
  if (words.errors.length) return { state: 'unusable', reasons: words.errors };
  const review = words.reviews.get(id);
  const open = (review?.findings ?? []).filter((f) => !settlersOf(words, f.id).length);
  if (open.length) return { state: 'open', reasons: open.map((f) => `${f.id} (${f.kind}): ${f.question}`) };
  const unread = [null, ...(id ? [id] : [])].flatMap((scope) => unreadOf(words, scope));
  if (unread.length) return { state: 'unread', reasons: [`${INTENT}: the reviewer has not read ${unread.map((s) => s.id).join(', ')}`] };
  if (id && !review?.draft) return { state: 'uncompared', reasons: [`${id}: the spec and its tests were not compared with the human's words`] };
  if (id && (review.draft !== draftHash(id, files) || review.basis !== basisOf(words, review))) {
    return { state: 'uncompared', reasons: [`${id}: its spec, its tests or the words they follow from changed since they were compared`] };
  }
  const faults = id ? faultsIn(words, id, files) : [];
  return faults.length ? { state: 'faulty', reasons: faults } : { state: 'reviewed', reasons: [] };
}

/** What the reviewer found wrong within the draft as it is now; a draft that changed since has to be compared again. */
export function faultsIn(words, id, files) {
  const { draft, faults = [] } = words.reviews.get(id) ?? {};
  return draft === draftHash(id, files) ? faults.map((f) => `${id}: ${f.ac}: ${f.what}`) : [];
}

/** Where the draft in the working tree stands. */
export const draftStanding = (project, id, words = wordsAt(project)) => standing(words, id, id && !words.missing ? draftFiles(project, id) : {});

/** What the human asked for that none of these features does: an AC has to cover it, or words of the human leave it out. */
export function uncovered(words, ids) {
  if (words.missing || words.errors.length) return [];
  const covered = new Set(ids.flatMap((id) => words.reviews.get(id)?.criteria ?? []).flatMap((c) => c.covers));
  const gone = leftOutIn(words);
  return expectedIn(words).filter((e) => !covered.has(e.id) && !gone.has(e.id))
    .map((e) => `no feature covers ${e.id} (${e.title}): give it an AC and start the reviewer for that feature, or ask the human whether to leave it out`);
}

/** Everything that is expected, each with the ACs that do it, { id, acs } by feature, or the words that leave it out. */
export function coverageOf(words) {
  const gone = leftOutIn(words);
  return expectedIn(words).map((e) => ({
    ...e,
    leftOut: gone.get(e.id) ?? null,
    by: [...words.reviews].map(([id, r]) => ({ id, acs: r.criteria.filter((c) => c.covers.includes(e.id)).map((c) => c.ac) })).filter(({ acs }) => acs.length),
  }));
}

/** Why a spec may not be approved by what is known of the words it follows from; empty when it may. */
export function unsettled(words, id, files, spec) {
  const { state, reasons } = standing(words, id, files);
  if (state !== 'reviewed') return [...reasons, ...stepFor(id, state)];
  const known = words.sources.map((s) => s.id);
  return assumptionsOf(spec)
    .filter((a) => !(a.match(/\bS-(?:[a-z0-9-]+-)?\d+\b/g) ?? []).some((s) => known.includes(s)))
    .map((a) => `${paths(id).spec}: the assumption "${a}" does not name the source that settles it, as in (S-02)`);
}

/** The assumptions of a spec, one for each item of its list, or for each paragraph. */
function assumptionsOf({ assumptions }) {
  return assumptions.split(/\n(?=[-*] )|\n\s*\n/).map((a) => plain(a.replace(/^[-*] /, ''))).filter((a) => a && !/^none\.?$/i.test(a));
}

/** What to do about a state, for whoever drafts the plan. */
export function stepFor(id, state) {
  const review = `Start the godwit:reviewer agent with this prompt and nothing else: ${id ?? '--intent'}`;
  return {
    missing: [`Write down in ${INTENT} what the human said, word for word.`],
    open: [`Ask the human. Add the answer to ${INTENT}, word for word, with **Settles:** and the finding's id; nothing but their words goes in the quote. Change the draft to match, then start the reviewer again.`],
    unread: [review],
    uncompared: [review],
    faulty: [`Correct the draft, without changing what the human asked for. ${review}`],
  }[state] ?? [];
}

/* A change on a feature's branch */

/** The id for the next words of the human in a change of a feature. */
export const nextSource = ({ sources }, id) => number('S', id, sources);

/** Whether the human's words in a change of a feature are in intent.md, as new words of that change. */
export function hasAsked(project, id, asked) {
  const old = sourcesOf(readAt(project.root, project.baseRef, INTENT)).map((s) => s.id);
  return wordsAt(project).sources.some((s) => scopeOf(s.id) === id && !old.includes(s.id) && plain(s.words).includes(asked));
}

/** Whether a branch did no more to intent.md than to add the words of its own change, as they were read. */
export function onlyAdds(project, point, ref, id) {
  const [before, after] = [point, ref].map((at) => sourcesOf(readAt(project.root, at, INTENT)));
  const read = parseReview(readAt(project.root, ref, paths(id).review) ?? '').read ?? [];
  return !lostFrom(before, after).length
    && after.every((s) => before.some((old) => old.id === s.id) || (scopeOf(s.id) === id && read.includes(s.id)))
    && read.every((s) => after.some((now) => now.id === s))
    && wordsAt(project, ref).errors.length === 0;
}

/** intent.md with the sources of another version that it lacks, of one feature's changes when `id` is given. */
export function withSources(text, other, id) {
  const entries = (t) => t.split(/^(?=### `S-)/m).slice(1).map((entry) => [entry.match(/`(S-[^`]+)`/)[1], entry.trim()]);
  const known = entries(text).map(([source]) => source);
  const missing = entries(other).filter(([source]) => !known.includes(source) && (!id || scopeOf(source) === id));
  return `${[text.trimEnd(), ...missing.map(([, entry]) => entry)].join('\n\n')}\n`;
}

/* The reviewer */

const quote = (text) => text.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');

/** What the reviewer starts from. First the human's words alone; a draft only once it has recorded what it expects. */
export function reviewerBrief(project, id, { state }) {
  const words = wordsAt(project);
  const findings = [...words.reviews.values()].flatMap((r) => r.findings);
  const show = (list) => list.map((s) => [
    `### ${s.id} ${s.title}`, `From ${s.from}`, ...s.settles.map((f) => `It answers: ${findings.find((x) => x.id === f).question}`), ...(s.asked ? [`They were asked:\n\n${s.asked}`] : []), quote(s.words),
  ].join('\n\n')).join('\n\n');
  const gone = leftOutIn(words);
  const expected = expectedIn(words).filter((e) => !gone.has(e.id));
  const line = (e) => `- ${e.id} ${e.title} (${e.from.join(', ')}). Examples: ${e.examples}`;
  if (state === 'unread') {
    const fresh = unreadOf(words, unreadScope(words, id));
    const earlier = words.sources.filter((s) => !fresh.includes(s));
    return fit([
      '# First pass: what the human said',
      'Record what you expect from these words. Whatever plan or draft there is, you do not get to see it yet.',
      `## New words\n\n${show(fresh)}`,
      ...(earlier.length ? [
        { title: '## Said before', text: show(earlier), command: `read ${INTENT}` },
        { title: '## Expected so far', text: expected.map(line).join('\n') || 'Nothing.', command: `read ${REVIEW}` },
      ] : []),
    ]);
  }
  const spec = draftSpec(project, id);
  const tests = [...new Set(spec.acs.flatMap((ac) => ac.tests))];
  const used = spec.uses.map((u) => paths(u.feature).spec);
  const trial = trialOf(project, id);
  const ownerOf = (e) => [...words.reviews].find(([scope, r]) => scope && scope !== id && r.criteria.some((c) => c.covers.includes(e.id)))?.[0];
  const [theirs, open] = [expected.filter(ownerOf), expected.filter((e) => !ownerOf(e))];
  return fit([
    `# Second pass: the draft of ${id}`,
    `## The draft\n\nRead all of it: ${[paths(id).spec, ...tests].join(', ')}.\n\nIts ACs: ${spec.acs.map((ac) => ac.id).join(', ')}.${used.length ? `\n\nIt uses what these specs say, so read them too: ${used.join(', ')}.` : ''}`,
    ...(trial ? [`## How each test failed when godwit tried it\n\nEach passed on a right stand-in, a small version of the product.\n\n${bullets(trialLines(trial)).join('\n')}`] : []),
    `## Expected, and covered by no other feature\n\n${open.map(line).join('\n') || 'None.'}`,
    { title: '## What the human said', text: show(words.sources), command: `read ${INTENT}` },
    ...(theirs.length ? [{ title: '## Expected, and covered by another feature', text: theirs.map((e) => `${line(e)} In ${ownerOf(e)}.`).join('\n'), command: `read ${REVIEW}` }] : []),
  ]);
}

/** The words of the whole plan come first. */
const unreadScope = (words, id) => (unreadOf(words, null).length ? null : id);

const SHAPES = {
  unread: '{"expected":[{"title","from":["S-01"],"examples"}],"left_out":[{"expected":"E-01","by":"S-02","why"}]}',
  uncompared: '{"criteria":[{"ac","from":["S-01"],"covers":["E-01"],"result"}],"findings":[{"kind":"gap"|"contradiction"|"assumption","about":["AC-01"],"question"}],"faults":[{"ac","what"}]}',
};

export const refuseIf = (problems) => {
  if (problems.length) throw new GodwitError(`Nothing recorded:\n${bullets([...new Set(problems)]).join('\n')}`);
};
export const isList = (v, holds) => Array.isArray(v) && v.every(holds);
export const unknown = (ids, known, at) => ids.filter((x) => !known.includes(x)).map((x) => `${at}: there is no ${x}`);
const twice = (ids) => ids.filter((x, i) => ids.indexOf(x) !== i).map((x) => `${x} is there more than once`);

/** The next id of a kind within its scope: E-04, or E-shipping-1 in a change of shipping. */
function number(kind, scope, list, more = 0) {
  const last = Math.max(0, ...list.filter((x) => scopeOf(x.id) === scope).map((x) => Number(x.id.match(/\d+$/)[0])));
  const n = last + 1 + more;
  return scope ? `${kind}-${scope}-${n}` : `${kind}-${String(n).padStart(2, '0')}`;
}

export function parseAnswer(input) {
  try {
    return JSON.parse(input);
  } catch (e) {
    throw new GodwitError(`Nothing recorded: the review is not JSON (${e.message}).`);
  }
}

/** The findings of a review with new ones: those that were there stay. */
export const addFindings = (scope, old = [], findings) => [...old, ...findings.map((f, i) => ({ id: number('F', scope, old, i), kind: f.kind, about: [...new Set(f.about ?? [])], question: plain(f.question) }))];

/** Records one pass of the reviewer. Returns where the draft, or without an id the words, stand then. */
export function recordReview(project, id, input) {
  const words = wordsAt(project);
  const { state, reasons } = draftStanding(project, id, words);
  if (!SHAPES[state]) throw new GodwitError(`Nothing recorded: there is nothing to review now.\n${bullets(reasons).join('\n')}`, state === 'open' ? EXIT.HUMAN : EXIT.AGENT);
  const answer = parseAnswer(input);
  if (state === 'unread') recordExpected(project, words, unreadScope(words, id), answer);
  else recordComparison(project, words, id, answer);
  return draftStanding(project, id);
}

/** The first pass adds to what is expected; what was expected before stays, or words of the human leave it out. */
function recordExpected(project, words, scope, answer) {
  const { expected, left_out: leftOut = [] } = answer ?? {};
  const ok = isList(expected, (e) => isText(e?.title) && isList(e.from, isText) && e.from.length && isText(e.examples))
    && isList(leftOut, (l) => isText(l?.expected) && isText(l.by) && isText(l.why));
  if (!ok) refuseIf([`give ${SHAPES.unread}`]);
  const sources = words.sources.map((s) => s.id);
  const fresh = unreadOf(words, scope);
  const used = [...expected.flatMap((e) => e.from), ...leftOut.map((l) => l.by)];
  const gone = leftOutIn(words);
  refuseIf([
    ...expected.flatMap((e) => unknown(e.from, sources, `"${e.title}"`)),
    ...leftOut.flatMap((l) => [...unknown([l.expected], expectedIn(words).map((e) => e.id), 'left_out'), ...unknown([l.by], sources, l.expected)]),
    ...leftOut.filter((l) => gone.has(l.expected)).map((l) => `${l.expected} is left out already, by ${gone.get(l.expected).by}`),
    ...twice(leftOut.map((l) => l.expected)),
    ...fresh.filter((s) => !used.includes(s.id) && !s.settles.length).map((s) => `nothing is expected from ${s.id}: say what it asks for, or what it leaves out`),
  ]);
  const before = words.reviews.get(scope) ?? {};
  const read = [...(before.read ?? []), ...fresh.map((s) => s.id)];
  writeReview(project, scope, {
    ...before,
    expected: [...(before.expected ?? []), ...expected.map((e, i) => ({ id: number('E', scope, before.expected ?? [], i), title: plain(e.title), from: [...new Set(e.from)], examples: plain(e.examples) }))],
    leftOut: [...(before.leftOut ?? []), ...leftOut.map((l) => ({ expected: l.expected, by: l.by, why: plain(l.why) }))],
    read,
    sources: readHash(words.sources, read),
  });
}

/** The second pass: every AC follows from words of the human, or a finding says that it does not. Findings stay. */
function recordComparison(project, words, id, answer) {
  const { criteria, findings = [], faults = [] } = answer ?? {};
  const ok = isList(criteria, (c) => isText(c?.ac) && isList(c.from, isText) && c.from.length && isList(c.covers ?? [], isText) && isText(c.result))
    && isList(findings, (f) => FINDINGS.includes(f?.kind) && isList(f.about ?? [], isText) && isText(f.question))
    && isList(faults, (f) => isText(f?.ac) && isText(f.what));
  if (!ok) refuseIf([`give ${SHAPES.uncompared}`]);
  const acs = draftSpec(project, id).acs.map((ac) => ac.id);
  const sources = words.sources.map((s) => s.id);
  const expected = expectedIn(words).map((e) => e.id);
  const gone = leftOutIn(words);
  const about = findings.flatMap((f) => f.about ?? []);
  const mapped = criteria.map((c) => c.ac);
  refuseIf([
    ...twice(mapped),
    ...criteria.flatMap((c) => [...unknown([c.ac], acs, 'criteria'), ...unknown(c.from, sources, c.ac), ...unknown(c.covers ?? [], expected, c.ac)]),
    ...criteria.flatMap((c) => (c.covers ?? []).filter((e) => gone.has(e)).map((e) => `${c.ac} covers ${e}, which ${gone.get(e).by} leaves out: raise a finding, or name what it covers now`)),
    ...unknown(about, [...acs, ...sources, ...expected], 'findings'),
    ...unknown(faults.map((f) => f.ac), acs, 'faults'),
    ...twice(faults.map((f) => f.ac)).map((why) => `faults: ${why}`),
    ...acs.filter((ac) => !mapped.includes(ac) && !about.includes(ac)).map((ac) => `${ac} has no source: name the words it follows from in criteria, or raise a finding about it`),
  ]);
  const before = words.reviews.get(id) ?? {};
  const next = {
    ...before,
    findings: addFindings(id, before.findings, findings),
    criteria: criteria.map((c) => ({ ac: c.ac, from: [...new Set(c.from)], covers: [...new Set(c.covers ?? [])], result: plain(c.result) })),
    faults: faults.map((f) => ({ ac: f.ac, what: plain(f.what) })),
    draft: draftHash(id, draftFiles(project, id)),
  };
  writeReview(project, id, { ...next, basis: basisOf(words, next) });
}

export function writeReview(project, scope, { findings = [], expected = [], leftOut = [], criteria = [], faults = [], conflicts = [], together = [], read = [], sources = null, draft = null, basis = null }) {
  const ticks = (list) => list.map((x) => `\`${x}\``).join(', ');
  const entry = (heading, fields) => [`### ${heading}`, fields.filter(([, v]) => v).map(([k, v]) => `- **${k}:** ${v}`).join('\n')].join('\n\n');
  const part = (title, entries) => (entries.length ? [`## ${title}`, ...entries] : []);
  const render = (seal) => `${[
    `# ${scope ? `Review of ${scope}` : 'Review of the intent'}`,
    ...part('Findings', findings.map((f) => entry(`\`${f.id}\``, [['Kind', `\`${f.kind}\``], ['About', ticks(f.about)], ['Question', f.question]]))),
    ...part('Expected behaviour', expected.map((e) => entry(`\`${e.id}\` ${e.title}`, [['From', ticks(e.from)], ['Examples', e.examples]]))),
    ...part('Left out', leftOut.map((l) => entry(`\`${l.expected}\``, [['By', ticks([l.by])], ['Why', l.why]]))),
    ...part('Where the criteria come from', criteria.map((c) => entry(`\`${c.ac}\``, [['From', ticks(c.from)], ['Covers', ticks(c.covers)], ['Result', c.result]]))),
    ...part('To correct', faults.map((f) => entry(`\`${f.ac}\``, [['What', f.what]]))),
    ...part('To correct between specs', conflicts.map((c) => entry(`\`${c.id}\``, [['Features', ticks(c.features)], ['What', c.what]]))),
    '## Record',
    [['Read', ticks(read)], ['Together', ticks(together)], ['Sources', sources && ticks([sources])], ['Draft', draft && ticks([draft])], ['Basis', basis && ticks([basis])], ['Seal', ticks([seal])]].filter(([, v]) => v).map(([k, v]) => `- **${k}:** ${v}`).join('\n'),
  ].join('\n\n')}\n`;
  // sealed as it reads back, since Markdown can read a text in another way than it was given
  const back = parseReview(render('none'));
  refuseIf(back.errors);
  writeFileSync(join(project.root, reviewPath(scope)), render(sealOf(back)));
}
