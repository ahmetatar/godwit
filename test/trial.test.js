import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeProject } from './helpers.js';

const [GRAPH, SPEC, TRIAL, LOCK] = ['graph.json', 'shipping/spec.md', 'shipping/trial.json', 'shipping/lock.json'].map((f) => `docs/features/${f}`);
const TEST = (ac) => `test/acceptance/shipping/${ac}.sh`;
const ac = (id, title) => `### \`${id}\` ${title}\n\n- **Unit:** \`all\`\n- **Check:** \`test\`\n- **Tests:** \`${TEST(id)}\`\n- **Example:** its line\n\n**Given** it\n\n**When** read\n\n**Then** right\n`;
const spec = (uses = '') => `# Shipping

## Goal

A price.

## Scope

- **In:** it
- **Out:** the rest

## Units

- \`all\` the price

${uses && `## Uses\n\n${uses}\n\n`}## Contracts

price.sh prints the price for a total.

## Edge cases and errors

None.

## Acceptance criteria

${ac('AC-01', 'Free from 500')}
${ac('AC-02', 'Paid below')}`;
const node = (id, more) => ({ kind: 'feature', priority: 1, spec: `docs/features/${id}/spec.md`, areas: ['shop'], units: ['all'], ...more });
const graph = (nodes) => JSON.stringify({ version: 1, product: 'shop', phases: [{ id: 'mvp', title: 'MVP', order: 1, features: Object.keys(nodes) }], nodes });
const price = (test) => `[ "$1" ${test} ] && echo 0 || echo 40\n`;
const expects = (total, result) => `got=$(sh price.sh ${total}); [ "$got" = ${result} ] || { echo "expected ${result} for ${total}, got $got in $PWD"; exit 1; }\n`;

let p;
let folder;
beforeEach(() => {
  p = makeProject();
  folder = join(p.home, 'stand-ins');
  p.git('switch', '-q', '-c', 'plan/shipping');
  p.write(GRAPH, graph({ shipping: node('shipping') }));
  p.write(SPEC, spec());
  p.write(TEST('AC-01'), expects(500, 0));
  p.write(TEST('AC-02'), expects(499, 40));
  lay('shipping/right/price.sh', price('-ge 500'));
  lay('shipping/wrong/AC-01-limit-is-not-free/price.sh', price('-gt 500'));
  lay('shipping/wrong/AC-02-all-free/price.sh', 'echo 0\n');
});
afterEach(() => p.cleanup());

function lay(path, text) {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
}
const trial = (id = 'shipping') => p.godwit(['trial', id, folder]);
const ok = (r) => assert.equal(r.code, 0, r.all);
function refuses(...reasons) {
  const r = trial();
  assert.equal(r.code, 1, r.all);
  for (const reason of reasons) assert.match(r.all, reason);
  assert.throws(() => p.read(TRIAL));
}

test('tests that tell right from wrong are recorded with how they failed, and the draft is left alone', () => {
  const before = p.git('status', '--porcelain', '-uall');
  const r = trial();
  ok(r);
  assert.match(r.out, /shipping: 2 ACs tried, with 2 wrong stand-ins/);
  const { acs, wrong } = JSON.parse(p.read(TRIAL));
  assert.match(acs[0].before, /^expected 0 for 500, got in \.$/);
  assert.deepEqual(wrong, [
    { name: 'AC-01-limit-is-not-free', ac: 'AC-01', why: 'expected 0 for 500, got 40 in .' },
    { name: 'AC-02-all-free', ac: 'AC-02', why: 'expected 40 for 499, got 0 in .' },
  ]);
  assert.equal(p.git('status', '--porcelain', '-uall'), `${before.split('\n').slice(0, 2).join('\n')}\n?? ${TRIAL}\n${before.split('\n').slice(2).join('\n')}`);
  const first = p.read(TRIAL);
  ok(trial());
  assert.equal(p.read(TRIAL), first);
});

test('a loose test, a wrong right one and a broken wrong one are named, and nothing is recorded', () => {
  p.write(TEST('AC-01'), expects(600, 0));
  refuses(/AC-01 passes on the wrong stand-in AC-01-limit-is-not-free: its test is too loose/);
  p.write(TEST('AC-01'), expects(500, 40));
  refuses(/AC-01 fails on the right stand-in[\s\S]*expected 40 for 500, got 0/);
  p.write(TEST('AC-01'), expects(500, 0));
  p.write('architecture.md', p.read('architecture.md').replace('- **Lint:**', '- **Build:** `sh -n price.sh`\n- **Lint:**'));
  lay('shipping/wrong/AC-02-all-free/price.sh', 'if\n');
  refuses(/wrong stand-in AC-02-all-free does not build, so it shows nothing/);
});

test('a folder that cannot show anything is refused before a test runs', () => {
  lay('shipping/wrong/free/price.sh', 'echo 0\n');
  lay('shipping/right/test/acceptance/shipping/AC-01.sh', 'true\n');
  p.write(SPEC, `${spec()}\n${ac('AC-03', 'Abroad')}`);
  p.write(TEST('AC-03'), 'false\n');
  refuses(/wrong\/free: its name has to start with an AC/, /AC-03 has no wrong stand-in/, /right\/test\/acceptance: a stand-in is of the product/);
  for (const [args, code, reason] of [
    [['shipping', p.dir], 1, /must be outside the repository/],
    [['shipping', join(p.home, 'none')], 1, /There is no folder/],
    [['stock', folder], 1, /stock is not in docs\/features\/graph\.json/],
    [['shipping'], 64, /Usage: godwit trial <id> <folder>/],
  ]) {
    const r = p.godwit(['trial', ...args]);
    assert.equal(r.code, code);
    assert.match(r.err, reason);
  }
  assert.match(p.godwit(['trial', '--help']).out, /<folder>\/<id>\/wrong\/AC-04-<what>\//);
});

test('what comes before the feature is there in each trial, and what was prepared stays', () => {
  p.write(GRAPH, graph({ rates: node('rates', { kind: 'shared' }), limits: node('limits'), shipping: node('shipping', { depends_on: ['limits'] }) }));
  p.write('docs/features/limits/spec.md', spec().replace('# Shipping', '# Limits'));
  p.write('docs/features/rates/spec.md', spec().replace('# Shipping', '# Rates'));
  p.write('architecture.md', p.read('architecture.md').replace('- **Lint:**', '- **Prepare:** `mkdir -p packages && echo 0 > packages/free`\n- **Lint:**'));
  p.write('.gitignore', 'packages/\nleft\n');
  lay('shipping/right/price.sh', 'echo >> left; [ "$(wc -l < left)" -le 2 ] && [ "$1" -ge "$(cat limit)" ] && cat packages/free || cat rate\n');
  refuses(/rates\/right is missing/, /limits\/right is missing/);
  lay('rates/right/rate', '40\n');
  lay('limits/right/limit', '500\n');
  ok(trial());
});

test('a plan goes on only with tests that were tried as they are, here and in CI', () => {
  const next = () => p.godwit(['next', '--plan']).out;
  p.write('docs/features/intent.md', '# Intent\n\n## Sources\n\n### `S-01` It\n\n- **From:** the human\n\n> Free from 500.\n');
  ok(p.godwit(['review', '--intent'], { input: { expected: [{ title: 'Free', from: ['S-01'], examples: '500' }] } }));
  assert.match(next(), /the plan: untried\n- shipping: nobody tried[\s\S]*godwit trial shipping <folder>/);
  ok(trial());
  assert.match(next(), /the plan: uncompared/);
  assert.match(p.godwit(['brief', 'reviewer', 'shipping']).out, /How each test failed[\s\S]*- AC-01 on the wrong stand-in AC-01-limit-is-not-free: expected 0 for 500, got 40/);
  p.review('shipping');
  p.commit('Draft');

  const good = p.read(TRIAL);
  p.write(TRIAL, good.replace('got 40', 'got 41'));
  assert.match(p.godwit(['lock', 'shipping']).err, /trial\.json was edited\. Only godwit trial writes it/);
  p.write(TRIAL, good);
  ok(p.godwit(['lock', 'shipping']));
  assert.ok(TRIAL in JSON.parse(p.read(LOCK)).files);
  p.commit('Lock');
  const check = () => p.godwit(['check', '--branch', 'plan/shipping']);
  ok(check());

  p.write(TEST('AC-01'), `${p.read(TEST('AC-01'))}# more\n`);
  assert.match(next(), /its AC tests changed since they were tried/);
  assert.match(p.godwit(['lock', 'shipping']).err, /its AC tests changed since they were tried/);
  p.git('checkout', '-q', '--', '.');
  const lock = JSON.parse(p.read(LOCK));
  delete lock.files[TRIAL];
  p.write(LOCK, JSON.stringify(lock));
  p.git('rm', '-q', TRIAL);
  p.commit('Without it');
  assert.match(check().err, /shipping: nobody tried whether its AC tests can tell right from wrong/);
});
