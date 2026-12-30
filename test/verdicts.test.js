import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject, passAll, verdict } from './helpers.js';

let p;
beforeEach(() => { p = makeProject({ approved: true }); });
afterEach(() => p.cleanup());

test('verdicts are refused before the tests pass, and twice for the same code', () => {
  p.start();
  p.product('orders-find');
  assert.match(p.godwit(['judge', 'orders'], { input: passAll }).err, /no passing test result for this commit/);
  p.godwit(['verify', 'orders']);
  assert.equal(p.godwit(['judge', 'orders'], { input: passAll }).code, 1);
  p.pass();
  const before = p.evidence();
  assert.match(p.godwit(['judge', 'orders'], { input: passAll }).err, /has its verdicts/);
  assert.deepEqual(p.evidence(), before);
});

test('code that changes after the verdict has to pass again', () => {
  p.start();
  p.pass();
  p.product('orders-find', 'orders-list', 'more');
  assert.equal(p.status(), 'unbuilt 1');
  p.godwit(['verify', 'orders']);
  assert.equal(p.status(), 'unjudged 1');
});

test('notes in decisions.md change no verdict, and the pull request shows them', () => {
  p.start();
  p.pass();
  p.write('docs/features/orders/decisions.md', '# Decisions\n\n- Sorted by date, since the spec names no order.\n');
  p.commit();
  assert.equal(p.status(), 'unpushed 1');
  p.git('push', '-q', 'origin', 'HEAD:refs/heads/feature/orders');
  assert.equal(p.status(), 'passed 1');
  p.godwit(['pr', 'orders']);
  assert.match(p.hub().pulls[0].body, /Sorted by date/);
});

test('after a fix only the failed ACs need a new verdict; the others keep theirs and its commit', () => {
  p.start();
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  const first = p.record(0).commit;
  assert.equal(p.godwit(['judge', 'orders'], { input: { verdicts: [verdict('AC-01'), verdict('AC-02', 'fail', 'Lists nothing for page 2.'), verdict('AC-03')] } }).code, 1);
  assert.equal(p.status(), 'failing 1');
  assert.match(p.godwit(['brief', 'builder', 'orders']).out, /AC-02: Lists nothing for page 2\./);

  p.product('orders-find', 'orders-list', 'page 2');
  p.godwit(['verify', 'orders']);
  const brief = p.godwit(['brief', 'evaluator', 'orders']).out;
  assert.match(brief, /## Judge these\n\n- AC-02 [^\n]*\n\n## Passed on/);
  assert.match(brief, /\+page 2/);
  assert.doesNotMatch(brief, /\+orders-find/);

  assert.match(p.godwit(['judge', 'orders'], { input: { verdicts: [verdict('AC-01')], untouched: ['AC-02', 'AC-03'] } }).err, /AC-02 has no passing verdict to keep/);
  assert.equal(p.godwit(['judge', 'orders'], { input: { verdicts: [verdict('AC-02')], untouched: ['AC-01', 'AC-03'] } }).code, 0);
  const last = p.record(-1 + p.evidence().length);
  assert.deepEqual(last.acs.map((ac) => [ac.id, ac.commit === first]), [['AC-01', true], ['AC-02', false], ['AC-03', true]]);
});

test('verdicts that leave out, repeat or invent an AC are not recorded', () => {
  p.start();
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  const judge = (input) => p.godwit(['judge', 'orders'], { input });
  assert.match(judge({ verdicts: [verdict('AC-01'), verdict('AC-02')] }).err, /AC-03 is missing/);
  assert.match(judge({ verdicts: [...passAll.verdicts, verdict('AC-01')] }).err, /AC-01 is there more than once/);
  assert.match(judge({ verdicts: [...passAll.verdicts, verdict('AC-04')] }).err, /AC-04 is not an AC you judge/);
  assert.match(judge({ verdicts: passAll.verdicts.map((v) => ({ ...v, verdict: 'maybe' })) }).err, /Nothing recorded/);
  assert.match(judge('no json').err, /not JSON/);
  assert.equal(p.evidence().length, 1);
});

test('a fault blocks only when it cites a rule of the quality policy', () => {
  p.start();
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  const judge = (rule) => p.godwit(['judge', 'orders'], { input: { ...passAll, faults: [{ rule, what: 'Line 1 shouts.' }] } });
  assert.match(judge('Names are short.').err, /not in the quality policy/);
  assert.equal(p.status(), 'unjudged 1');
  assert.equal(judge('Every line of product.txt is lower case.').code, 1);
  assert.match(p.godwit(['status', 'orders']).out, /failing\n- Line 1 shouts\./);
});
