import * as tmd from '../vendor/typed-markdown/typed-markdown.mjs';

/**
 * The Markdown files godwit reads, each against a schema: what the schema does not explain is an error with its line.
 *   architecture  architecture.md
 *   spec          docs/features/<id>/spec.md
 *   intent        docs/features/intent.md, everything the human said, word for word
 *   review        docs/features/review.md and docs/features/<id>/review.md, which only godwit review writes
 *   decisions     docs/features/<id>/decisions.md, what the builder chose where the spec left it open
 */

const { doc, sections, section, heading, repeat, fields, list, inline, token, tokens, oneOf, command, paths, text, prose, steps } = tmd;

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const FEATURE_ID = { pattern: ID_PATTERN, example: 'orders' };
const AC_ID = { pattern: /^AC-\d+$/, example: 'AC-01' };

/** The ids of the human's words (S), what is expected from them (E) and the reviewer's findings (F); S-orders-1: in a change of orders. */
const ownId = (kind) => ({ pattern: new RegExp(`^${kind}-(?:[a-z0-9][a-z0-9-]*-)?\\d+$`), example: `${kind}-01` });
const [SOURCE_ID, EXPECTED_ID, FINDING_ID] = ['S', 'E', 'F'].map(ownId);
/** The feature whose change an id belongs to, or null. */
export const scopeOf = (id) => id.match(/^[SEF]-(?:(.+)-)?\d+$/)[1] ?? null;
const ids = ({ pattern, example: one }) => tokens({ pattern, example: [one] });
export const FINDINGS = ['gap', 'contradiction', 'assumption'];

/** The kinds of AC with a test of their own, which the CLI runs. */
const TESTED = ['test', 'property'];

/** The rules within one AC. */
function acProblems(ac) {
  const problems = ['Given', 'When', 'Then'].filter((s) => !ac.body.some(([k]) => k === s)).map((s) => `missing a **${s}** step`);
  const tested = TESTED.includes(ac.Check);
  if (tested && !ac.Tests) problems.push(`Check \`${ac.Check}\` needs **Tests:** with its test files`);
  if (!tested && ac.Tests) problems.push(`**Tests:** go with Check \`test\` or \`property\`, not \`${ac.Check}\``);
  if ((ac.Check === 'property') !== Boolean(ac.Inputs)) problems.push('**Inputs:** (what the test generates, and its limits) go with Check `property`, and only with it');
  if ((ac.Check === 'person') !== Boolean(ac.Why)) problems.push('**Why:** (why only a person can check it) goes with Check `person`, and only with it');
  return problems;
}

/** The other features whose work this one builds on. */
const USES = list(inline({ feature: token(FEATURE_ID), what: text({ example: 'the signed-in customer' }) }), { min: 1 });

/** Every unit in build order, with what it adds. */
const UNITS = list(inline({ unit: token({ pattern: ID_PATTERN, example: 'lookup' }), what: text({ example: 'a client gets one order by its id' }) }), { min: 1 });

const specWith = (units) => doc({
  title: text({ example: 'Look up an order' }),
  sections: sections({
    Goal: prose({ example: 'The shop front shows an order to its customer.' }),
    Scope: fields({ In: text({ example: 'GET /orders/:id' }), Out: text({ example: 'listing and searching orders' }) }),
    Units: units,
    Uses: USES.optional(),
    Contracts: prose({ example: '- `GET /orders/:id` → 200 with the order as JSON, 404 with `{ "error": "order not found" }`.' }),
    'Edge cases and errors': prose({ example: '- An id that is not a number: 404, same error.' }),
    Assumptions: prose({ example: '- An unknown id is a 404, not an empty 200.' }).optional(),
    'Acceptance criteria': repeat(section({
      heading: heading(3, { id: token(AC_ID), title: text({ example: 'A known order is returned' }) }),
      fields: fields({
        Unit: token({ pattern: ID_PATTERN, example: 'lookup' }),
        Check: oneOf(['test', 'property', 'evaluator', 'person']),
        Tests: paths({ example: ['test/acceptance/orders/find.test.js'] }).optional(),
        Inputs: text({ example: '1 to 30 orders, quantities 0 to 1000' }).optional(),
        Example: text({ example: 'order 1001 gives 200 with its 2 lines; order 9999 gives 404' }),
        Why: text({ example: 'the receipt printer is not reachable from the cloud' }).optional(),
      }),
      body: steps(['Given', 'When', 'Then', 'And']),
      check: acProblems,
      example: {
        id: 'AC-01',
        title: 'A known order is returned',
        Unit: 'lookup',
        Check: 'test',
        Tests: ['test/acceptance/orders/find.test.js'],
        Example: 'order 1001 gives 200 with its 2 lines',
        body: [['Given', 'the API holds order 1001'], ['When', 'a client sends GET /orders/1001'], ['Then', 'the response is 200 with order 1001 as JSON']],
      },
    }), { min: 1 }),
  }),
});

/** The start of what stands above the quote: the questions that the words answer, when no finding of the reviewer asked them. */
const ASKED = '**Asked:**';
/** The body of a source as { asked, words }: words is a quote without its marks, asked null when nothing was asked. */
function saidIn(md) {
  const lines = md.split('\n');
  const start = lines[0].startsWith(ASKED) ? lines.findIndex((l) => l.startsWith('>')) : 0;
  const [above, quoted] = start < 0 ? [lines, []] : [lines.slice(0, start), lines.slice(start)];
  return {
    isQuote: quoted.length > 0 && quoted.every((l) => l.startsWith('>')),
    asked: above.join('\n').slice(ASKED.length).trim() || null,
    words: quoted.map((l) => l.replace(/^> ?/, '')).join('\n').trim(),
  };
}

/** What the human said. `Settles` names the findings of the reviewer that the words answer. */
const SOURCES = repeat(section({
  heading: heading(3, { id: token(SOURCE_ID), title: text({ example: 'The request' }) }),
  fields: fields({
    From: text({ example: 'the human, on 2027-01-02, asking for the feature' }),
    Settles: ids(FINDING_ID).optional(),
  }),
  body: prose({ example: '> Shipping is free at 500 TL and above.' }),
  check: ({ body }) => (saidIn(body.md).isQuote ? [] : ['give the words as a quote and nothing else: every line starts with `>`. Questions that they answer go above it, after `**Asked:**`']),
  example: { id: 'S-01', title: 'The request', From: 'the human, on 2027-01-02, asking for the feature', body: '> Shipping is free at 500 TL and above.' },
}), { min: 1 });

/** What `godwit review` writes, for the words of the whole plan or for one feature. */
const REVIEW = doc({
  title: text(),
  sections: sections({
    Findings: repeat(section({
      heading: heading(3, { id: token(FINDING_ID) }),
      fields: fields({ Kind: oneOf(FINDINGS), About: tokens({ pattern: /^((AC|S|E)-)?[a-z0-9-]+$/ }).optional(), Question: text() }),
    })).optional(),
    'Expected behaviour': repeat(section({
      heading: heading(3, { id: token(EXPECTED_ID), title: text() }),
      fields: fields({ From: ids(SOURCE_ID), Examples: text() }),
    })).optional(),
    'Left out': repeat(section({
      heading: heading(3, { id: token(EXPECTED_ID) }),
      fields: fields({ By: token(SOURCE_ID), Why: text() }),
    })).optional(),
    'Where the criteria come from': repeat(section({
      heading: heading(3, { id: token(AC_ID) }),
      fields: fields({ From: ids(SOURCE_ID), Covers: ids(EXPECTED_ID).optional(), Result: text() }),
    })).optional(),
    'To correct': repeat(section({
      heading: heading(3, { id: token(AC_ID) }),
      fields: fields({ What: text() }),
    })).optional(),
    'To correct between specs': repeat(section({
      heading: heading(3, { id: token({ pattern: /^T-\d+$/ }) }),
      fields: fields({ Features: ids(FEATURE_ID), What: text() }),
    })).optional(),
    Record: fields({ Read: ids(SOURCE_ID).optional(), Together: tokens({ pattern: /^[a-z0-9-]+:[0-9a-f]+$/ }).optional(), Sources: token().optional(), Draft: token().optional(), Basis: token().optional(), Seal: token() }),
  }),
});

export const SCHEMAS = {
  architecture: doc({
    title: text({ example: 'Architecture' }),
    sections: sections({
      Stack: prose({ example: '- **HTTP:** Express 5.\n- **Data:** SQLite, through `node:sqlite`.\n- **Never added:** an ORM, a bundler.' }),
      Checks: fields({
        Base: token({ example: 'main' }),
        Prepare: command({ example: 'npm ci' }).optional(),
        Build: command({ example: 'npm run build' }).optional(),
        Lint: command({ example: 'npm run lint' }).optional(),
        'Unit tests': command({ example: 'npm test' }).optional(),
        'Test roots': paths({ example: ['test/acceptance', 'test/helpers'] }),
        'One test file': command({ example: 'node --test {path}' }),
        'Many test files': command({ example: 'node --test {paths}' }).optional(),
      }),
      Product: prose({ example: 'Start it with `PORT=4000 npm start`, call it with `curl localhost:4000/orders/1001`, stop it with Ctrl-C.' }),
      'Quality policy': prose({ example: '- Every query to the database goes through `src/db/`.' }),
    }),
  }),
  spec: specWith(UNITS),
  intent: doc({ title: text({ example: 'Intent' }), sections: sections({ Sources: SOURCES }) }),
  decisions: doc({
    title: text({ example: 'Decisions' }),
    body: repeat(section({
      heading: heading(2, { title: text({ example: 'Orders go by date' }) }),
      fields: fields({
        Decision: text({ example: 'the list has the newest order first.' }),
        Reason: text({ example: 'the spec names no order, and a customer looks for the last one.' }),
        Rejected: text({ example: 'the order of the ids, which says nothing to a customer.' }),
      }),
    }), { min: 1 }),
  }),
};

/** A spec as it is read: those approved before Units was a section do not have it, and godwit lock asks new ones for it. */
const READ = { ...SCHEMAS, spec: specWith(UNITS.optional()), review: REVIEW };

/** What the structure alone does not say. */
const NOTES = {
  intent: '\n## Words that answer questions\n\nWhen the words make no sense without what was asked, put that above the quote as the human got it, suggestions too, after `**Asked:**`. The quote holds the human\'s words alone. A question of the reviewer needs none of this: name it in **Settles:**.\n\n```markdown\n**Asked:** 1. Is the limit before tax? Suggested: yes.\n\n> Yes, as you suggest.\n```',
};

const card = (kind) => tmd.card(SCHEMAS[kind], { name: kind }) + (NOTES[kind] ?? '');
export { card as formatCard };

function read(kind, source) {
  const { value, errors } = tmd.read(source, READ[kind]);
  return { value, errors: errors.map((e) => `${e.range.start.line}:${e.range.start.column} ${e.message} (${e.code})`) };
}

/** Each document parser returns { errors, ... }: with errors, the rest is not to be used. */

export function parseArchitecture(source) {
  const { value, errors } = read('architecture', source);
  if (errors.length) return { errors };
  const c = value.Checks;
  const gates = [c.Build, c.Lint, c['Unit tests']].filter(Boolean);
  const testRoots = c['Test roots'].map((r) => r.replace(/^\.\//, '').replace(/\/+$/, ''));
  const oneFile = c['One test file'];
  if (!gates.length) errors.push('Checks: name at least one of Build, Lint and Unit tests');
  if (!/\{(path|name|stem)\}/.test(oneFile)) errors.push('Checks: One test file must hold {path}, {name} or {stem}, where the test file goes');
  const manyFiles = c['Many test files'] ?? null;
  if (manyFiles && !manyFiles.includes('{paths}')) errors.push('Checks: Many test files must hold {paths}, where the test files go');
  return { errors, base: c.Base, prepare: c.Prepare ?? null, build: c.Build ?? null, gates, testRoots, oneFile, manyFiles, stack: value.Stack.md, product: value.Product.md, policy: value['Quality policy'].md };
}

export const parseDecisions = (source) => ({ errors: read('decisions', source).errors });

/** intent.md: { errors, sources }; `asked`: the questions that the words answer, if any. */
export function parseIntent(source) {
  const { value, errors } = read('intent', source);
  if (errors.length) return { errors };
  const sources = value.Sources.map((s) => {
    const { asked, words } = saidIn(s.body.md);
    // without a question there is no such key, so that what was read before there were any still has the same hash
    return { id: s.id, title: s.title.md, from: s.From.md, settles: s.Settles ?? [], words, ...(asked && { asked }) };
  });
  const known = sources.map((s) => s.id);
  errors.push(
    ...known.filter((id, i) => known.indexOf(id) !== i).map((id) => `more than one source is called ${id}`),
    ...sources.filter((s) => !s.words).map((s) => `${s.id} quotes nothing`),
  );
  return { errors, sources };
}

/** review.md: { errors, findings, expected, leftOut, criteria, faults, conflicts, together, read, sources, draft, basis, seal }. */
export function parseReview(source) {
  const { value, errors } = read('review', source);
  if (errors.length) return { errors };
  const { Read = [], Together = [], Sources = null, Draft = null, Basis = null, Seal } = value.Record;
  return {
    errors,
    findings: (value.Findings ?? []).map((f) => ({ id: f.id, kind: f.Kind, about: f.About ?? [], question: f.Question.md })),
    expected: (value['Expected behaviour'] ?? []).map((e) => ({ id: e.id, title: e.title.md, from: e.From, examples: e.Examples.md })),
    leftOut: (value['Left out'] ?? []).map((l) => ({ expected: l.id, by: l.By, why: l.Why.md })),
    criteria: (value['Where the criteria come from'] ?? []).map((c) => ({ ac: c.id, from: c.From, covers: c.Covers ?? [], result: c.Result.md })),
    faults: (value['To correct'] ?? []).map((f) => ({ ac: f.id, what: f.What.md })),
    conflicts: (value['To correct between specs'] ?? []).map((c) => ({ id: c.id, features: c.Features, what: c.What.md })),
    together: Together, read: Read, sources: Sources, draft: Draft, basis: Basis, seal: Seal,
  };
}

/** The same specs are read again and again within one command, a thousand of them in a large graph. */
const specs = new Map();
export function parseSpec(source) {
  if (!specs.has(source)) specs.set(source, readSpec(source));
  return specs.get(source);
}

function readSpec(source) {
  const { value, errors } = read('spec', source);
  if (errors.length) return { errors };
  const acs = value['Acceptance criteria'].map((ac) => ({
    id: ac.id,
    title: ac.title.plain,
    unit: ac.Unit,
    check: ac.Check,
    tests: ac.Tests ?? [],
    inputs: ac.Inputs?.md,
    example: ac.Example.md,
    why: ac.Why?.md,
    steps: ac.body.map(([keyword, step]) => ({ keyword, text: step.md })),
  }));
  const twice = acs.map((ac) => ac.id).filter((id, i, all) => all.indexOf(id) !== i);
  if (twice.length) errors.push(`more than one AC is called ${[...new Set(twice)].join(', ')}`);
  const units = value.Units?.map((u) => u.unit) ?? null;
  return { errors, title: value.title.plain, units, uses: value.Uses?.map((u) => ({ feature: u.feature, what: u.what.md })) ?? [], acs, assumptions: value.Assumptions?.md ?? '' };
}
