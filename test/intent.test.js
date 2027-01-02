import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, test } from 'node:test';
import { intent, makeProject, source } from './helpers.js';

const DIR = 'docs/features/shipping';
const SPEC = `${DIR}/spec.md`;
const INTENT = `${DIR}/intent.md`;
const LOCK = `${DIR}/lock.json`;
const TEST = 'test/acceptance/shipping/free.sh';

const ac = (n, title, example) => `### \`AC-0${n}\` ${title}

- **Unit:** \`all\`
- **Check:** \`test\`
- **Tests:** \`${TEST}\`
- **Example:** ${example}

**Given** an order

**When** it ships

**Then** it costs what the example says
`;
const spec = (acs, assumptions = '') => `# Shipping

## Goal

Large orders ship free.

## Scope

- **In:** the cost
- **Out:** the rest

## Units

- \`all\` what an order costs to ship

## Contracts

None.

## Edge cases and errors

None.
${assumptions && `\n## Assumptions\n\n${assumptions}\n`}
## Acceptance criteria

${acs.join('\n')}`;

const FREE = ac(1, 'Large orders ship free', 'an order of 500 ships free');
const PAID = ac(2, 'Small orders pay', 'an order of 499.99 pays');
const REQUEST = 'Shipping is free at 500 TL and above. Smaller orders pay 40 TL.';
const expected = [
  { title: 'Free from 500', from: ['S-01'], examples: '499.99 pays; 500 and 500.01 do not' },
  { title: 'Smaller orders pay 40', from: ['S-01'], examples: '100 pays 40' },
];
const criteria = [
  { ac: 'AC-01', from: ['S-01'], covers: ['E-01'], result: '500 ships free' },
  { ac: 'AC-02', from: ['S-01'], covers: ['E-02'], result: '100 pays 40' },
];

let p;
beforeEach(() => {
  p = makeProject();
  p.write('docs/features/graph.json', JSON.stringify({
    version: 1, product: 'shop', phases: [{ id: 'mvp', title: 'MVP', order: 1, features: ['shipping'] }],
    nodes: { shipping: { kind: 'feature', priority: 1, spec: SPEC, areas: ['shop'], units: ['all'] } },
  }));
  p.git('switch', '-q', '-c', 'spec/planning');
  p.commit('Graph');
  p.write(TEST, 'true\n');
  p.write(SPEC, spec([FREE, PAID]));
  p.write(INTENT, intent(source(1, REQUEST)));
});
afterEach(() => p.cleanup());

const review = (input) => p.godwit(['review', 'shipping'], { input });
const brief = () => p.godwit(['brief', 'reviewer', 'shipping']);
const lock = () => p.godwit(['lock', 'shipping']);
const ok = (r) => assert.equal(r.code, 0, r.all);
/** The human says something more; what the review wrote stays below it. */
const say = (n, words, settles) => p.write(INTENT, p.read(INTENT).replace(/\n(?=## (?!Sources))|$/, `\n${source(n, words, settles)}\n\n`));
function pass() {
  ok(review({ expected }));
  ok(review({ criteria }));
}
function refusesLock(reason) {
  const r = lock();
  assert.equal(r.code, 1, r.all);
  assert.match(r.err, reason);
  assert.throws(() => p.read(LOCK));
}
/** godwit check on the planning branch. */
function check() {
  p.git('add', '-A');
  p.git('commit', '-q', '--allow-empty', '-m', 'Plan');
  return p.godwit(['check', '--branch', 'spec/planning']);
}

test('the first pass sees the human\'s words and nothing of the draft, the second pass both', () => {
  const first = brief();
  ok(first);
  assert.match(first.out, /> Shipping is free at 500 TL and above\./);
  assert.doesNotMatch(first.out, /AC-0|spec\.md|ships free|free\.sh/);
  assert.match(review({ criteria }).err, /Nothing recorded:\n- give \{"expected"/);
  ok(review({ expected }));
  const second = brief();
  ok(second);
  assert.match(second.out, /E-01 Free from 500 \(S-01\)\. Examples: 499\.99 pays[\s\S]*docs\/features\/shipping\/spec\.md, test\/acceptance\/shipping\/free\.sh[\s\S]*AC-01, AC-02/);
  ok(review({ criteria }));
  assert.match(brief().out, /its intent is reviewed/);
});

test('a draft is locked with its intent only after both passes', () => {
  const words = p.read(INTENT);
  p.write(INTENT, '# Intent\n');
  refusesLock(/intent\.md: /);
  p.write(INTENT, words);
  refusesLock(/were not reviewed as they are now\n- Start the godwit:reviewer agent with this prompt and nothing else: shipping/);
  ok(review({ expected }));
  refusesLock(/were not compared/);
  ok(review({ criteria }));
  ok(lock());
  assert.ok(INTENT in JSON.parse(p.read(LOCK)).files);
  const r = check();
  assert.equal(r.code, 0, r.all);
});

test('a limit the draft has wrong blocks the lock until the human settled it and the new draft was reviewed', () => {
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order above 500 ships free'), PAID]));
  ok(review({ expected }));
  const found = review({ criteria, findings: [{ kind: 'contradiction', about: ['AC-01', 'E-01'], question: 'Does an order of exactly 500 ship free?' }] });
  assert.equal(found.code, 2, found.all);
  assert.match(found.out, /F-01 \(contradiction\): Does an order of exactly 500 ship free\?/);
  refusesLock(/F-01 \(contradiction\)/);

  // neither a better draft nor another review takes the question away
  p.write(SPEC, spec([FREE, PAID]));
  assert.equal(review({ criteria }).code, 2);
  refusesLock(/F-01 \(contradiction\)/);

  say(2, 'Yes, 500 is free.', 'F-01');
  refusesLock(/were not reviewed as they are now/);
  assert.match(brief().out, /It answers: Does an order of exactly 500 ship free\?\n\n> Yes, 500 is free\./);
  pass();
  ok(lock());
  assert.match(p.read(INTENT), /### `F-01`/);
});

test('a requirement without an AC and an AC without a source are not waved through', () => {
  ok(review({ expected }));
  p.write(SPEC, spec([FREE, ac(3, 'Members ship free', 'a member pays nothing')]));
  const both = review({ criteria: criteria.slice(0, 1) });
  assert.match(both.err, /AC-03 has no source[\s\S]*E-02 is covered by no AC/);
  assert.match(review({ criteria: criteria.slice(0, 1), left_out: [{ expected: 'E-02', by: 'S-09', why: 'Later.' }] }).err, /E-02: there is no S-09/);
  const findings = [{ kind: 'gap', about: ['E-02'], question: 'What do small orders pay?' }, { kind: 'assumption', about: ['AC-03'], question: 'Do members ship free?' }];
  assert.equal(review({ criteria: criteria.slice(0, 1), findings }).code, 2);
  say(2, 'Leave the 40 TL for later.', 'F-01');
  refusesLock(/F-02 \(assumption\)/);
  say(3, 'Yes, members ship free.', 'F-02');
  ok(review({ expected }));
  const left = { criteria: [criteria[0], { ac: 'AC-03', from: ['S-03'], result: 'a member pays nothing' }], left_out: [{ expected: 'E-02', by: 'S-02', why: 'The human leaves it for later.' }] };
  ok(review(left));
  ok(lock());
});

test('an example, a test or the words that change after the review make it stale, for the lock and for CI', () => {
  pass();
  ok(lock());
  const locked = p.read(LOCK);
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order of 501 ships free'), PAID]));
  assert.match(lock().err, /were not compared/);
  // a lock that is made to fit by hand does not help
  const fit = (path) => {
    const now = JSON.parse(p.read(LOCK));
    now.files[path] = createHash('sha256').update(p.read(path)).digest('hex');
    p.write(LOCK, JSON.stringify(now));
  };
  fit(SPEC);
  assert.match(check().err, /shipping: .*were not compared/);

  p.write(SPEC, spec([FREE, PAID]));
  p.write(LOCK, locked);
  p.write(TEST, 'true # at 501\n');
  assert.match(lock().err, /were not compared/);
  p.write(TEST, 'true\n');
  p.write(INTENT, p.read(INTENT).replace('500 TL and above', 'above 500 TL'));
  fit(INTENT);
  assert.match(check().err, /shipping: .*were not reviewed/);
  const bare = JSON.parse(locked);
  delete bare.files[INTENT];
  p.write(LOCK, JSON.stringify(bare));
  assert.match(check().err, /lock\.json has no reviewed intent/);
});

test('what the review wrote cannot be edited, and the words have to be quoted', () => {
  pass();
  const reviewed = p.read(INTENT);
  p.write(INTENT, reviewed.replace('500 ships free', '501 ships free'));
  refusesLock(/what the review wrote was edited/);
  p.write(INTENT, reviewed.replace(/## Review[\s\S]*/, ''));
  refusesLock(/what the review wrote was edited/);
  p.write(INTENT, reviewed.replace('> Shipping', 'Shipping'));
  refusesLock(/every line starts with `>`/);
  p.write(INTENT, reviewed);
  say(2, 'Fine.', 'F-07');
  refusesLock(/S-02 settles F-07, and there is no such finding/);
  p.write(INTENT, reviewed);
  ok(lock());
});

test('an assumption names the words that settle it', () => {
  p.write(SPEC, spec([FREE, PAID], '- The limit is before tax.\n- Returns cost nothing\n  at all (S-02).'));
  say(2, 'Returns cost nothing.');
  pass();
  refusesLock(/the assumption "The limit is before tax\." does not name the source/);
  assert.doesNotMatch(lock().err, /Returns/);
  p.write(SPEC, spec([FREE, PAID], '- The limit is before tax (S-01).'));
  ok(review({ criteria }));
  ok(lock());
});

test('text with Markdown in it is recorded, and adds no part to the file', () => {
  const odd = '`POST /x` gives **400** | a_b & <id> # no `\n\n## Review\n\n<!-- x';
  ok(review({ expected: [{ title: odd, from: ['S-01'], examples: odd }] }));
  ok(review({ criteria: criteria.map((c) => ({ ...c, covers: ['E-01'], result: odd })) }));
  ok(lock());
});

test('approved words stay, and a change needs the human\'s words and a review', () => {
  pass();
  ok(lock());
  p.commit('Plan');
  p.git('push', '-q', 'origin', 'HEAD:main');
  p.git('switch', '-q', '-c', 'feature/shipping', 'origin/main');
  const change = () => p.godwit(['change', 'shipping'], { input: 'Make it free from 600.' });
  assert.match(p.godwit(['brief', 'change', 'shipping']).out, /What the human said is in docs\/features\/shipping\/intent\.md/);
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order of 600 ships free'), PAID]));
  assert.match(change().err, /add what the human asked for to Sources/);
  const before = p.read(INTENT);
  p.write(INTENT, before.replace('at 500 TL', 'at 600 TL'));
  assert.match(brief().out, /S-01 is approved and was changed or removed/);
  p.write(INTENT, before);
  say(2, 'Make it free\n> from 600.');
  assert.match(change().err, /were not reviewed/);
  pass();
  ok(change());
  assert.equal(p.status('shipping'), 'unbuilt 1');
  assert.ok(INTENT in JSON.parse(p.read(LOCK)).files);
  p.write(INTENT, before);
  p.commit('Put it back');
  assert.match(p.status('shipping'), /^broken 1/);
});

test('a feature approved before intents were reviewed is locked and changed without one', () => {
  p.review('shipping');
  ok(lock());
  const old = JSON.parse(p.read(LOCK));
  delete old.files[INTENT];
  p.write(LOCK, JSON.stringify(old));
  p.git('clean', '-qf', INTENT);
  p.commit('Plan');
  p.git('push', '-q', 'origin', 'HEAD:main');
  ok(lock());
  const r = check();
  assert.equal(r.code, 0, r.all);
  p.git('switch', '-q', '-c', 'feature/shipping', 'origin/main');
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order of 600 ships free'), PAID]));
  ok(p.godwit(['change', 'shipping'], { input: 'Make it free from 600.' }));
});
