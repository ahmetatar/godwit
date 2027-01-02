import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, GodwitError, bullets, sha256, short } from './core.js';
import { FINDINGS, parseIntent } from './docs.js';
import { readAt } from './git.js';
import { draftSpec, paths } from './project.js';

/**
 * intent.md keeps what the human said and what an independent reviewer made of it, so that a spec is held against the
 * request before it is locked. The reviewer writes down what it expects from the human's words alone, then compares that
 * with the draft. A finding stays in the file until words of the human settle it; no other review takes it away.
 *
 * Where it stands (`state`):
 *   missing    there is no intent.md
 *   unusable   it breaks its format, lost approved words, or what the review wrote was edited
 *   open       a finding waits for the human
 *   unread     the human's words have not been reviewed as they are now
 *   uncompared the draft, as it is now, was not compared with them
 *   reviewed   the spec may be locked
 */

const plain = (text) => text.replace(/\s+/g, ' ').trim();
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const hash = (value) => short(sha256(JSON.stringify(value)));
const sealOf = ({ findings, expected, criteria, leftOut }, { sources, draft }) => hash([findings, expected, criteria, leftOut, sources, draft]);

/** What a review of the draft is for: the spec and the AC tests, by the hashes a lock has of them. */
export const draftHash = (id, files) => hash(Object.entries(files).filter(([path]) => path !== paths(id).intent).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The spec and its AC tests in the working tree, as { path: sha256 }; a file that is not there has null. */
export function draftFiles(project, id, spec = draftSpec(project, id)) {
  const files = [paths(id).spec, ...new Set(spec.acs.flatMap((ac) => ac.tests))];
  return Object.fromEntries(files.map((p) => [p, existsSync(join(project.root, p)) ? sha256(readFileSync(join(project.root, p), 'utf8')) : null]));
}

const draftText = (project, id) => {
  const file = join(project.root, paths(id).intent);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

/** Where an intent.md stands for a draft: { state, reasons, intent }. */
function standing(project, id, text, draft) {
  const file = paths(id).intent;
  if (text === null) return { state: 'missing', reasons: [`${file} does not exist; godwit card intent shows its form`] };
  const intent = parseIntent(text);
  if (intent.errors.length) return { state: 'unusable', reasons: intent.errors.map((e) => `${file}: ${e}`) };
  const { review, sources, findings } = intent;
  const approved = readAt(project.root, project.baseRef, file);
  const lost = (approved === null ? [] : parseIntent(approved).sources ?? [])
    .filter((old) => JSON.stringify(old) !== JSON.stringify(sources.find((s) => s.id === old.id)));
  if (lost.length) return { state: 'unusable', reasons: lost.map((s) => `${file}: ${s.id} is approved and was changed or removed; add a source of its own for what the human says now`) };
  const reviewed = [findings, intent.expected, intent.criteria, intent.leftOut].some((part) => part.length);
  if (review ? review.seal !== sealOf(intent, review) : reviewed) {
    return { state: 'unusable', reasons: [`${file}: what the review wrote was edited. Put it back; only godwit review writes below Sources`] };
  }
  const open = openFindings(intent);
  if (open.length) return { state: 'open', reasons: open.map((f) => `${f.id} (${f.kind}): ${f.question}`), intent };
  if (review?.sources !== hash(sources)) return { state: 'unread', reasons: [`${file}: the human's words were not reviewed as they are now`], intent };
  if (review.draft !== draft) return { state: 'uncompared', reasons: [`${file}: the spec and its tests were not compared with the human's words as they are now`], intent };
  return { state: 'reviewed', reasons: [], intent };
}

const openFindings = ({ findings, sources }) => findings.filter((f) => !sources.some((s) => s.settles.includes(f.id)));

/** Where the intent of the draft in the working tree stands. */
export const draftIntent = (project, id) => standing(project, id, draftText(project, id), draftHash(id, draftFiles(project, id)));

/**
 * Why a spec may not be approved by what is known of its intent; empty when it may.
 * @param {string | null} text intent.md
 * @param {Record<string, string>} files the locked files with their hashes
 */
export function intentProblems(project, id, text, files, spec) {
  const { state, reasons, intent } = standing(project, id, text, draftHash(id, files));
  if (state !== 'reviewed') return [...reasons, ...(stepFor(id, state) ?? [])];
  const known = intent.sources.map((s) => s.id);
  return assumptionsOf(spec)
    .filter((a) => !(a.match(/\bS-\d+\b/g) ?? []).some((s) => known.includes(s)))
    .map((a) => `${paths(id).spec}: the assumption "${a}" does not name the source that settles it, as in (S-02)`);
}

/** The assumptions of a spec, one for each item of its list, or for each paragraph. */
function assumptionsOf({ assumptions }) {
  return assumptions.split(/\n(?=[-*] )|\n\s*\n/).map((a) => plain(a.replace(/^[-*] /, ''))).filter((a) => a && !/^none\.?$/i.test(a));
}

/** What to do about a state, for whoever drafts the spec. */
export function stepFor(id, state) {
  const review = `Start the godwit:reviewer agent with this prompt and nothing else: ${id}`;
  return {
    missing: ['Write down what the human said, word for word.'],
    open: [`Ask the human. Add the answer to Sources in ${paths(id).intent}, word for word, with **Settles:** and the finding's id. Change the draft to match, then start the reviewer again.`],
    unread: [review],
    uncompared: [review],
  }[state];
}

/** The human's new words in a draft that changes an approved spec. */
export function newWords(project, id) {
  const [now, approved] = [draftText(project, id), readAt(project.root, project.baseRef, paths(id).intent)].map((t) => (t === null ? [] : parseIntent(t).sources ?? []));
  return now.filter((s) => !approved.some((old) => old.id === s.id)).map((s) => plain(s.words));
}

const quote = (text) => text.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');

/** What the reviewer starts from. First the human's words alone; the draft only once it has recorded what it expects. */
export function reviewerBrief(project, id, { state, intent }) {
  const answered = (s) => s.settles.map((f) => `It answers: ${intent.findings.find((x) => x.id === f).question}\n\n`).join('');
  const sources = intent.sources.map((s) => `### ${s.id} ${s.title}\n\nFrom ${s.from}\n\n${answered(s)}${quote(s.words)}`).join('\n\n');
  if (state === 'unread') {
    return [
      `# Review the intent of ${id}: first pass`,
      'There is a draft, and you do not get to see it yet. Record what you expect from these words alone.',
      `## What the human said\n\n${sources}`,
    ].join('\n\n');
  }
  const spec = draftSpec(project, id);
  const { spec: specPath } = paths(id);
  const tests = [...new Set(spec.acs.flatMap((ac) => ac.tests))];
  return [
    `# Review the intent of ${id}: second pass`,
    `## What the human said\n\n${sources}`,
    `## What you expect\n\n${intent.expected.map((e) => `- ${e.id} ${e.title} (${e.from.join(', ')}). Examples: ${e.examples}`).join('\n')}`,
    `## The draft\n\nRead all of it: ${[specPath, ...tests].join(', ')}.\n\nIts ACs: ${spec.acs.map((ac) => ac.id).join(', ')}.`,
  ].join('\n\n');
}

const SHAPES = {
  unread: '{"expected":[{"title","from":["S-01"],"examples"}]}',
  uncompared: '{"criteria":[{"ac","from":["S-01"],"covers":["E-01"],"result"}],"left_out":[{"expected","by":"S-02","why"}],"findings":[{"kind":"gap"|"contradiction"|"assumption","about":["AC-01"],"question"}]}',
};

const refused = (problems) => new GodwitError(`Nothing recorded:\n${bullets(problems).join('\n')}`);
const isList = (v, holds) => Array.isArray(v) && v.every(holds);
const number = (prefix, n) => `${prefix}-${String(n).padStart(2, '0')}`;
const unknown = (ids, known, at) => ids.filter((x) => !known.includes(x)).map((x) => `${at}: there is no ${x}`);

/** Records one pass of the reviewer in intent.md. Returns where the draft stands then. */
export function recordReview(project, id, input) {
  const { state, reasons, intent } = draftIntent(project, id);
  if (!SHAPES[state]) throw new GodwitError(`Nothing recorded: there is nothing to review now.\n${bullets(reasons).join('\n')}`, state === 'open' ? EXIT.HUMAN : EXIT.AGENT);
  let answer;
  try {
    answer = JSON.parse(input);
  } catch (e) {
    throw new GodwitError(`Nothing recorded: the review is not JSON (${e.message}).`);
  }
  const draft = state === 'unread' ? null : draftHash(id, draftFiles(project, id));
  const next = state === 'unread' ? expectedFrom(intent, answer) : comparedFrom(project, id, intent, answer);
  const review = { sources: hash(intent.sources), draft };
  write(project, id, next, review);
  return draftIntent(project, id);
}

/** The first pass: earlier expectations give way, findings stay. */
function expectedFrom(intent, answer) {
  const known = intent.sources.map((s) => s.id);
  const { expected } = answer ?? {};
  if (!isList(expected, (e) => isText(e?.title) && isList(e.from, isText) && e.from.length && isText(e.examples)) || !expected.length) throw refused([`give ${SHAPES.unread}`]);
  const problems = expected.flatMap((e) => unknown(e.from, known, `"${e.title}"`));
  if (problems.length) throw refused(problems);
  const list = expected.map((e, i) => ({ id: number('E', i + 1), title: plain(e.title), from: [...new Set(e.from)], examples: plain(e.examples) }));
  return { ...intent, expected: list, criteria: [], leftOut: [] };
}

/** The second pass: every AC has its source and every expectation its AC, or a finding says why not. */
function comparedFrom(project, id, intent, answer) {
  const { criteria, left_out: leftOut = [], findings = [] } = answer ?? {};
  const ok = isList(criteria, (c) => isText(c?.ac) && isList(c.from, isText) && c.from.length && isList(c.covers ?? [], isText) && isText(c.result))
    && isList(leftOut, (l) => isText(l?.expected) && isText(l.by) && isText(l.why))
    && isList(findings, (f) => FINDINGS.includes(f?.kind) && isList(f.about ?? [], isText) && isText(f.question));
  if (!ok) throw refused([`give ${SHAPES.uncompared}`]);
  const acs = draftSpec(project, id).acs.map((ac) => ac.id);
  const sources = intent.sources.map((s) => s.id);
  const expected = intent.expected.map((e) => e.id);
  const about = findings.flatMap((f) => f.about ?? []);
  const mapped = criteria.map((c) => c.ac);
  const covered = [...criteria.flatMap((c) => c.covers ?? []), ...leftOut.map((l) => l.expected)];
  const twice = [...mapped, ...leftOut.map((l) => l.expected)].filter((x, i, all) => all.indexOf(x) !== i);
  const problems = [
    ...[...new Set(twice)].map((x) => `${x} is there more than once`),
    ...criteria.flatMap((c) => [...unknown([c.ac], acs, 'criteria'), ...unknown(c.from, sources, c.ac), ...unknown(c.covers ?? [], expected, c.ac)]),
    ...leftOut.flatMap((l) => [...unknown([l.expected], expected, 'left_out'), ...unknown([l.by], sources, l.expected)]),
    ...unknown(about, [...acs, ...sources, ...expected], 'findings'),
    ...acs.filter((ac) => !mapped.includes(ac) && !about.includes(ac)).map((ac) => `${ac} has no source: name the words it follows from in criteria, or raise a finding about it`),
    ...expected.filter((e) => !covered.includes(e) && !about.includes(e)).map((e) => `${e} is covered by no AC: name the AC, the words that leave it out, or raise a finding about it`),
  ];
  if (problems.length) throw refused([...new Set(problems)]);
  // the ids of expectations are given anew in each review, so a finding that stays does not name them
  const raised = findings.map((f, i) => ({
    id: number('F', intent.findings.length + i + 1), kind: f.kind, about: [...new Set(f.about ?? [])].filter((x) => !expected.includes(x)), question: plain(f.question),
  }));
  return {
    ...intent,
    findings: [...intent.findings, ...raised],
    criteria: criteria.map((c) => ({ ac: c.ac, from: [...new Set(c.from)], covers: [...new Set(c.covers ?? [])], result: plain(c.result) })),
    leftOut: leftOut.map((l) => ({ expected: l.expected, by: l.by, why: plain(l.why) })),
  };
}

/** Writes what the review found below Sources, and leaves the human's words as they are in the file. */
function write(project, id, next, review) {
  const ticks = (list) => list.map((x) => `\`${x}\``).join(', ');
  const entry = (heading, fields) => [`### ${heading}`, fields.filter(([, v]) => v).map(([k, v]) => `- **${k}:** ${v}`).join('\n')].join('\n\n');
  const part = (title, entries) => (entries.length ? [`## ${title}`, ...entries] : []);
  const render = (seal) => `${[
    draftText(project, id).split(/^## (?!Sources\s*$)/m)[0].trimEnd(),
    ...part('Findings', next.findings.map((f) => entry(`\`${f.id}\``, [['Kind', `\`${f.kind}\``], ['About', ticks(f.about)], ['Question', f.question]]))),
    ...part('Expected behaviour', next.expected.map((e) => entry(`\`${e.id}\` ${e.title}`, [['From', ticks(e.from)], ['Examples', e.examples]]))),
    ...part('Where the criteria come from', next.criteria.map((c) => entry(`\`${c.ac}\``, [['From', ticks(c.from)], ['Covers', ticks(c.covers)], ['Result', c.result]]))),
    ...part('Left out', next.leftOut.map((l) => entry(`\`${l.expected}\``, [['By', ticks([l.by])], ['Why', l.why]]))),
    '## Review',
    [['Sources', review.sources], ['Draft', review.draft], ['Seal', seal]].filter(([, v]) => v).map(([k, v]) => `- **${k}:** \`${v}\``).join('\n'),
  ].join('\n\n')}\n`;
  // sealed as it reads back, since Markdown can read a text in another way than it was given
  const back = parseIntent(render('none'));
  if (back.errors.length) throw refused(back.errors);
  writeFileSync(join(project.root, paths(id).intent), render(sealOf(back, review)));
}
