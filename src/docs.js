import * as tmd from '../vendor/typed-markdown/typed-markdown.mjs';

/**
 * The Markdown files godwit reads, each against a schema: what the schema does not explain is an error with its line.
 *   architecture  architecture.md
 *   plan          docs/features/PLAN.md
 *   spec          docs/features/<id>/spec.md
 */

const { doc, sections, section, heading, repeat, fields, token, refs, oneOf, command, paths, text, prose, steps } = tmd;

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const FEATURE_ID = { pattern: ID_PATTERN, example: 'orders' };
const AC_ID = { pattern: /^AC-\d+$/, example: 'AC-01' };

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

export const SCHEMAS = {
  architecture: doc({
    title: text({ example: 'Architecture' }),
    sections: sections({
      Checks: fields({
        Base: token({ example: 'main' }),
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
  plan: doc({
    title: text({ example: 'Plan' }),
    sections: sections({
      Intent: prose({ example: 'A small HTTP API for our shop\'s orders.' }),
      Features: repeat(section({
        heading: heading(3, { id: token(FEATURE_ID), title: text({ example: 'Look up an order' }) }),
        fields: fields({ Depends: refs('plan', { example: ['orders'] }) }).optional(),
        body: prose({ example: 'GET /orders/:id returns the order, 404 for an unknown id.' }),
        example: { id: 'create-order', title: 'Create an order', Depends: ['orders'], body: 'POST /orders stores the order and returns it with its id.' },
      })),
    }),
  }),
  spec: doc({
    title: text({ example: 'Look up an order' }),
    sections: sections({
      Goal: prose({ example: 'The shop front shows an order to its customer.' }),
      Scope: fields({ In: text({ example: 'GET /orders/:id' }), Out: text({ example: 'listing and searching orders' }) }),
      Contracts: prose({ example: '- `GET /orders/:id` → 200 with the order as JSON, 404 with `{ "error": "order not found" }`.' }),
      'Edge cases and errors': prose({ example: '- An id that is not a number: 404, same error.' }),
      Assumptions: prose({ example: '- An unknown id is a 404, not an empty 200.' }).optional(),
      'Acceptance criteria': repeat(section({
        heading: heading(3, { id: token(AC_ID), title: text({ example: 'A known order is returned' }) }),
        fields: fields({
          Unit: token({ pattern: ID_PATTERN, example: 'lookup' }).optional(),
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
          Check: 'test',
          Tests: ['test/acceptance/orders/find.test.js'],
          Example: 'order 1001 gives 200 with its 2 lines',
          body: [['Given', 'the API holds order 1001'], ['When', 'a client sends GET /orders/1001'], ['Then', 'the response is 200 with order 1001 as JSON']],
        },
      }), { min: 1 }),
    }),
  }),
};

const card = (kind) => tmd.card(SCHEMAS[kind], { name: kind });
export { card as formatCard };

function read(kind, source) {
  const { value, errors } = tmd.read(source, SCHEMAS[kind]);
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
  return { errors, base: c.Base, gates, testRoots, oneFile, manyFiles, product: value.Product.md, policy: value['Quality policy'].md };
}

export function parsePlan(source) {
  const { value, errors } = read('plan', source);
  if (errors.length) return { errors };
  const features = value.Features.map((f) => ({ id: f.id, title: f.title.plain, depends: f.Depends ?? [] }));
  const ids = new Set(features.map((f) => f.id));
  for (const f of features) {
    for (const d of f.depends) if (!ids.has(d)) errors.push(`${f.id} depends on ${d}, which is not in the plan`);
    if (reaches(features, f.id, f.id)) errors.push(`${f.id} depends on itself, directly or through others`);
  }
  return { errors, features };
}

function reaches(features, from, target, seen = new Set()) {
  return (features.find((f) => f.id === from)?.depends ?? []).some((d) => {
    if (d === target) return true;
    if (seen.has(d)) return false;
    seen.add(d);
    return reaches(features, d, target, seen);
  });
}

export function parseSpec(source) {
  const { value, errors } = read('spec', source);
  if (errors.length) return { errors };
  const acs = value['Acceptance criteria'].map((ac) => ({
    id: ac.id,
    title: ac.title.plain,
    unit: ac.Unit ?? null,
    check: ac.Check,
    tests: ac.Tests ?? [],
    inputs: ac.Inputs?.md,
    example: ac.Example.md,
    why: ac.Why?.md,
    steps: ac.body.map(([keyword, step]) => ({ keyword, text: step.md })),
  }));
  const twice = acs.map((ac) => ac.id).filter((id, i, all) => all.indexOf(id) !== i);
  if (twice.length) errors.push(`more than one AC is called ${[...new Set(twice)].join(', ')}`);
  return { errors, title: value.title.plain, acs };
}
