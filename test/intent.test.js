import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, test } from 'node:test';
import { intent, makeProject, source } from './helpers.js';

const DIR = 'docs/features/shipping';
const SPEC = `${DIR}/spec.md`;
const INTENT = 'docs/features/intent.md';
const WHOLE = 'docs/features/review.md';
const REVIEW = `${DIR}/review.md`;
const LOCK = `${DIR}/lock.json`;
const TRIAL = `${DIR}/trial.json`;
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

const node = (id) => ({ kind: 'feature', priority: 1, spec: `docs/features/${id}/spec.md`, areas: ['shop'], units: ['all'] });
const graph = (...ids) => JSON.stringify({
  version: 1, product: 'shop', phases: [{ id: 'mvp', title: 'MVP', order: 1, features: ids }], nodes: Object.fromEntries(ids.map((id) => [id, node(id)])),
});

let p;
beforeEach(() => {
  p = makeProject();
  p.git('switch', '-q', '-c', 'spec/planning');
  p.write('docs/features/graph.json', graph('shipping'));
  p.commit('Graph');
  p.write(TEST, 'true\n');
  p.write(SPEC, spec([FREE, PAID]));
  p.tried('shipping');
  p.write(INTENT, intent(source('S-01', REQUEST)));
});
afterEach(() => p.cleanup());

const review = (input, id = 'shipping') => p.godwit(['review', id], { input });
const brief = (id = 'shipping') => p.godwit(['brief', 'reviewer', id]);
const lock = (id = 'shipping') => p.godwit(['lock', id]);
const ok = (r) => assert.equal(r.code, 0, r.all);
const say = (...args) => p.write(INTENT, `${p.read(INTENT)}\n${source(...args)}\n`);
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
/** The plan is approved, and the feature's branch is checked out. */
function approve() {
  p.commit('Plan');
  p.git('push', '-q', 'origin', 'HEAD:main');
  p.git('switch', '-q', '-c', 'feature/shipping', 'origin/main');
}
const fitLock = (path) => {
  const now = JSON.parse(p.read(LOCK));
  now.files[path] = createHash('sha256').update(p.read(path)).digest('hex');
  p.write(LOCK, JSON.stringify(now));
};

test('the words are read before there is a plan, and the draft is shown only after that', () => {
  p.git('rm', '-q', 'docs/features/graph.json');
  const first = brief('--intent');
  ok(first);
  assert.match(first.out, /## New words[\s\S]*> Shipping is free at 500 TL and above\./);
  assert.doesNotMatch(first.out, /AC-0|spec\.md|ships free|free\.sh/);
  assert.equal(brief().out, first.out);
  assert.match(review({ criteria }, '--intent').err, /Nothing recorded:\n- give \{"expected"/);
  ok(review({ expected }, '--intent'));
  assert.match(brief('--intent').out, /the intent: reviewed/);
  const second = brief();
  ok(second);
  assert.match(second.out, /docs\/features\/shipping\/spec\.md, test\/acceptance\/shipping\/free\.sh[\s\S]*AC-01, AC-02[\s\S]*E-01 Free from 500 \(S-01\)\. Examples: 499\.99 pays/);
  ok(review({ criteria }));
  assert.match(brief().out, /shipping: reviewed/);
});

test('a draft is locked with its review only after both passes', () => {
  const words = p.read(INTENT);
  p.write(INTENT, '# Intent\n');
  refusesLock(/intent\.md: /);
  p.write(INTENT, words);
  refusesLock(/has not read S-01\n- Start the godwit:reviewer agent with this prompt and nothing else: shipping/);
  ok(review({ expected }));
  refusesLock(/were not compared/);
  ok(review({ criteria }));
  ok(lock());
  assert.ok(REVIEW in JSON.parse(p.read(LOCK)).files);
  const r = check();
  assert.equal(r.code, 0, r.all);
});

test('a limit the draft has wrong blocks the lock until the human settled it and the new draft was reviewed', () => {
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order above 500 ships free'), PAID]));
  ok(review({ expected }));
  const found = review({ criteria, findings: [{ kind: 'contradiction', about: ['AC-01', 'E-01'], question: 'Does an order of exactly 500 ship free?' }] });
  assert.equal(found.code, 2, found.all);
  assert.match(found.out, /F-shipping-1 \(contradiction\): Does an order of exactly 500 ship free\?/);
  refusesLock(/F-shipping-1 \(contradiction\)/);

  // neither a better draft nor another review takes the question away
  p.write(SPEC, spec([FREE, PAID]));
  assert.equal(review({ criteria }).code, 2);
  refusesLock(/F-shipping-1 \(contradiction\)/);

  const asked = p.read(INTENT);
  say('S-02', 'Does an order of exactly 500\n> ship free? Yes, 500 is free.', 'F-shipping-1');
  refusesLock(/S-02 quotes the question of F-shipping-1\. Keep only the human's words/);
  p.write(INTENT, asked);
  say('S-02', 'Yes, 500 is free.', 'F-shipping-1');
  refusesLock(/has not read S-02/);
  assert.match(brief().out, /## New words\n\n### S-02[\s\S]*It answers: Does an order of exactly 500 ship free\?\n\n> Yes, 500 is free\.[\s\S]*## Said before\n\n### S-01/);
  ok(review({ expected: [] }));
  refusesLock(/changed since they were compared/);
  ok(review({ criteria }));
  ok(lock());
  assert.match(p.read(REVIEW), /### `F-shipping-1`/);
});

test('what the human asked for and no feature does blocks every lock, until an AC or the human settles it', () => {
  const r = review({ expected: [] });
  assert.match(r.err, /nothing is expected from S-01/);
  ok(review({ expected }));
  p.write(SPEC, spec([FREE]));
  p.tried('shipping');
  assert.match(review({ criteria: criteria.slice(0, 1) }).out, /shipping: reviewed\n- no feature covers E-02/);
  refusesLock(/no feature covers E-02 \(Smaller orders pay 40\): give it an AC/);

  // an AC of another feature will do
  p.write('docs/features/graph.json', graph('shipping', 'rates'));
  p.commit('Two');
  p.write('docs/features/rates/spec.md', spec([PAID]));
  p.tried('rates');
  ok(review({ criteria: criteria.slice(1) }, 'rates'));
  assert.match(brief().out, /shipping: reviewed/);
  ok(lock());
  ok(lock('rates'));
  const both = check();
  assert.equal(both.code, 0, both.all);

  // without that one only the human can leave it out
  p.write('docs/features/graph.json', graph('shipping'));
  p.git('rm', '-rqf', 'docs/features/rates');
  assert.match(check().err, /the plan: no feature covers E-02/);
  say('S-02', 'Leave the 40 TL for later.');
  assert.match(check().err, /the plan: .*has not read S-02/);
  assert.match(review({ expected: [], left_out: [{ expected: 'E-02', by: 'S-09', why: 'Later.' }] }).err, /E-02: there is no S-09/);
  ok(review({ expected: [], left_out: [{ expected: 'E-02', by: 'S-02', why: 'The human leaves it for later.' }] }));
  const r2 = check();
  assert.equal(r2.code, 0, r2.all);
});

test('an AC without words of the human behind it is not waved through', () => {
  p.write(SPEC, spec([FREE, PAID, ac(3, 'Members ship free', 'a member pays nothing')]));
  p.tried('shipping');
  ok(review({ expected }));
  assert.match(review({ criteria }).err, /AC-03 has no source/);
  assert.equal(review({ criteria, findings: [{ kind: 'assumption', about: ['AC-03'], question: 'Do members ship free?' }] }).code, 2);
  say('S-02', 'Yes, members ship free.', 'F-shipping-1');
  ok(review({ expected: [{ title: 'Members ship free', from: ['S-02'], examples: 'a member pays nothing for 100' }] }));
  ok(review({ criteria: [...criteria, { ac: 'AC-03', from: ['S-02'], covers: ['E-03'], result: 'a member pays nothing' }] }));
  ok(lock());
});

test('new words make only the features stale that follow from what they change', () => {
  pass();
  ok(lock());
  const locked = p.read(LOCK);
  say('S-02', 'Returns cost nothing.');
  ok(review({ expected: [{ title: 'Returns are free', from: ['S-02'], examples: 'a return of any order costs 0' }] }, '--intent'));
  assert.match(brief().out, /shipping: reviewed/);
  say('S-03', 'Forget returns. Shipping is free from 600 TL.');
  ok(review({
    expected: [{ title: 'Free from 600', from: ['S-03'], examples: '599.99 pays; 600 does not' }],
    left_out: [{ expected: 'E-01', by: 'S-03', why: 'The limit is 600 now.' }, { expected: 'E-03', by: 'S-03', why: 'No returns.' }],
  }, '--intent'));
  assert.match(check().err, /shipping: shipping: its spec, its tests or the words they follow from changed[\s\S]*no feature covers E-04|no feature covers E-04[\s\S]*shipping: shipping: its spec, its tests or the words/);
  assert.equal(p.read(LOCK), locked);
  assert.match(review({ criteria }).err, /AC-01 covers E-01, which S-03 leaves out/);
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order of 600 ships free'), PAID]));
  ok(review({ criteria: [{ ...criteria[0], from: ['S-03'], covers: ['E-04'] }, criteria[1]] }));
  ok(lock());
  const r = check();
  assert.equal(r.code, 0, r.all);
});

test('an example or a test that changes after the review makes it stale, for the lock and for CI', () => {
  pass();
  ok(lock());
  const locked = p.read(LOCK);
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order of 501 ships free'), PAID]));
  assert.match(lock().err, /changed since they were compared/);
  fitLock(SPEC); // a lock that is made to fit by hand does not help
  assert.match(check().err, /shipping: .*changed since they were compared/);
  p.write(SPEC, spec([FREE, PAID]));
  p.write(LOCK, locked);
  p.write(TEST, 'true # at 501\n');
  const trial = p.read(TRIAL);
  p.tried('shipping');
  assert.match(lock().err, /changed since they were compared/);
  p.write(TRIAL, trial);
  p.write(TEST, 'true\n');
  const bare = JSON.parse(locked);
  delete bare.files[REVIEW];
  p.write(LOCK, JSON.stringify(bare));
  assert.match(check().err, /lock\.json has no review against the human's words/);
});

test('words that were read stay, a review cannot be edited, and the words have to be quoted', () => {
  pass();
  const [words, whole, own] = [INTENT, WHOLE, REVIEW].map((f) => p.read(f));
  p.write(INTENT, words.replace('500 TL', '600 TL'));
  refusesLock(/words that were read were changed or removed \(S-01\)/);
  p.write(INTENT, words.replace('> Shipping', 'Shipping'));
  refusesLock(/every line starts with `>`/);
  p.write(INTENT, words);
  p.write(WHOLE, whole.replace('500 and 500.01 do not', '500.01 does not'));
  refusesLock(/docs\/features\/review\.md was edited/);
  p.write(WHOLE, whole);
  p.write(REVIEW, own.replace('500 ships free', '501 ships free'));
  refusesLock(/shipping\/review\.md was edited/);
  p.write(REVIEW, own);
  say('S-02', 'Fine.', 'F-shipping-7');
  refusesLock(/S-02 settles F-shipping-7, and there is no such finding/);
  p.write(INTENT, words);
  ok(lock());
});

test('an assumption names the words that settle it', () => {
  p.write(SPEC, spec([FREE, PAID], '- The limit is before tax.\n- Returns cost nothing\n  at all (S-01).'));
  pass();
  refusesLock(/the assumption "The limit is before tax\." does not name the source/);
  assert.doesNotMatch(lock().err, /Returns/);
  p.write(SPEC, spec([FREE, PAID], '- The limit is before tax (S-01).'));
  ok(review({ criteria }));
  ok(lock());
});

test('text with Markdown in it is recorded, and adds no part to the file', () => {
  const odd = '`POST /x` gives **400** | a_b & <id> # no `\n\n## Record\n\n<!-- x';
  ok(review({ expected: [{ title: odd, from: ['S-01'], examples: odd }] }));
  ok(review({ criteria: criteria.map((c) => ({ ...c, covers: ['E-01'], result: odd })) }));
  ok(lock());
});

test('a change adds the human\'s words to the same file, and needs a review of them', () => {
  pass();
  ok(lock());
  approve();
  const change = () => p.godwit(['change', 'shipping'], { input: 'Make it free from 600.' });
  assert.match(p.godwit(['brief', 'change', 'shipping']).out, /What the human said is in docs\/features\/intent\.md[^\n]*at its end as `S-shipping-1`/);
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order of 600 ships free'), PAID]));
  assert.match(change().err, /add what the human asked for to docs\/features\/intent\.md as `S-shipping-1`/);
  const [words, whole] = [p.read(INTENT), p.read(WHOLE)];
  say('S-shipping-1', 'Make it free\n> from 600.');
  assert.match(change().err, /has not read S-shipping-1/);
  ok(review({
    expected: [{ title: 'Free from 600', from: ['S-shipping-1'], examples: '600 pays nothing' }],
    left_out: [{ expected: 'E-01', by: 'S-shipping-1', why: 'The limit is 600 now.' }],
  }));
  ok(review({ criteria: [{ ...criteria[0], covers: ['E-shipping-1'] }, criteria[1]] }));
  ok(change());
  assert.equal(p.read(WHOLE), whole); // two changes at once would number the same there
  assert.equal(p.status('shipping'), 'unbuilt 1');

  const changed = p.read(INTENT);
  for (const text of [words, changed.replace('from 600', 'from 700'), changed.replace('at 500', 'at 400'), `${changed}\n${source('S-02', 'More.')}\n`]) {
    p.write(INTENT, text);
    p.commit('Edit the words');
    assert.equal(p.status('shipping'), 'broken 1');
    assert.match(p.next('shipping').out, /intent\.md is not this branch's to change[\s\S]*godwit sync shipping/);
    ok(p.godwit(['sync', 'shipping']));
    assert.equal(p.read(INTENT), changed);
    assert.equal(p.status('shipping'), 'unbuilt 1');
  }
});

test('a branch without a change adds no words', () => {
  pass();
  ok(lock());
  approve();
  say('S-shipping-1', 'Free from 600.');
  p.commit('Words');
  assert.equal(p.status('shipping'), 'broken 1');
  p.git(...p.next('shipping').out.match(/1\. git (.*)/)[1].replaceAll('"', '').split(' '));
  p.git('commit', '-q', '-m', 'Restore');
  assert.equal(p.status('shipping'), 'unbuilt 1');
});

test('a feature approved before the words were kept is locked and changed without them', () => {
  pass();
  ok(lock());
  const old = JSON.parse(p.read(LOCK));
  delete old.files[REVIEW];
  p.write(LOCK, JSON.stringify(old));
  p.git('clean', '-qf', INTENT, WHOLE, REVIEW);
  p.commit('Plan');
  p.git('push', '-q', 'origin', 'HEAD:main');
  ok(lock());
  const r = check();
  assert.equal(r.code, 0, r.all);
  p.git('switch', '-q', '-c', 'feature/shipping', 'origin/main');
  p.write(SPEC, spec([ac(1, 'Large orders ship free', 'an order of 600 ships free'), PAID]));
  ok(p.godwit(['change', 'shipping'], { input: 'Make it free from 600.' }));
});

test('questions that the words answer stand above the quote, and are approved with it', () => {
  const answered = (asked, words) => `${p.read(INTENT)}\n### \`S-02\` The answers\n\n- **From:** the human\n\n${asked}\n\n> ${words}\n`;
  const before = p.read(INTENT);
  p.write(INTENT, answered('Planner: 1. Is the limit before tax?', 'As you suggest.'));
  refusesLock(/every line starts with `>`/);
  p.write(INTENT, before);
  p.write(INTENT, answered('**Asked:** Two things:\n\n1. Is the limit before tax? Suggested: yes.\n2. Do members pay? Suggested: yes.', 'As you suggest.'));
  const words = p.read(INTENT);
  assert.match(brief().out, /They were asked:\n\nTwo things:\n\n1\. Is the limit[^\n]*\n2\. Do members[^\n]*\n\n> As you suggest\./);
  ok(review({ expected: [...expected, { title: 'The limit is before tax', from: ['S-02'], examples: '500 before tax ships free' }] }));
  p.write(INTENT, words.replace('before tax? Suggested: yes', 'before tax? Suggested: no'));
  refusesLock(/words that were read were changed or removed \(S-01, S-02\)/);
});

test('a test that does not check what its AC says goes back to the draft, not to the human', () => {
  ok(review({ expected }));
  const fault = { ac: 'AC-02', what: 'The test never looks at 499.99.' };
  assert.match(review({ criteria, faults: [{ ...fault, ac: 'AC-09' }] }).err, /faults: there is no AC-09/);
  const r = review({ criteria, faults: [fault] });
  assert.equal(r.code, 1, r.all);
  assert.match(r.out, /shipping: faulty\n- shipping: AC-02: The test never looks at 499\.99\.\n- Correct the draft/);
  refusesLock(/AC-02: The test never looks/);
  p.write(TEST, 'true # 499.99\n');
  p.tried('shipping');
  refusesLock(/changed since they were compared/);
  ok(review({ criteria }));
  ok(lock());
});
