import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { choices, makeProject, passAgain, passAll, untouched, verdict } from './helpers.js';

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
  p.write('docs/features/orders/decisions.md', choices('Sorted by date'));
  p.commit();
  assert.equal(p.status(), 'unpushed 1');
  p.git('push', '-q', 'origin', 'HEAD:refs/heads/feature/orders');
  assert.equal(p.status(), 'passed 1');
  p.godwit(['pr', 'orders']);
  assert.match(p.hub().pulls[0].body, /Sorted by date/);
});

test('choices that are not in their form go back to the builder before anyone judges, and cost no round', () => {
  const file = 'docs/features/orders/decisions.md';
  p.start();
  p.write(file, '# Decisions\n\n- Sorted by date.\n');
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  assert.equal(p.status(), 'decisions 1');
  assert.match(p.next('orders').out, /- docs\/features\/orders\/decisions\.md:3:1 [\s\S]*1\. Start the godwit:builder agent/);
  const brief = p.godwit(['brief', 'builder', 'orders']);
  assert.equal(brief.code, 0, brief.all);
  assert.match(brief.out, /The code is right\.[\s\S]*\*\*Rejected:\*\*/);
  assert.equal(p.godwit(['brief', 'evaluator', 'orders']).code, 1);

  p.write(file, choices('Sorted by date'));
  p.commit();
  assert.equal(p.status(), 'unjudged 1'); // the tests' result still holds
  p.godwit(['judge', 'orders'], { input: passAll });
  p.git('push', '-q', 'origin', 'HEAD:refs/heads/feature/orders');
  p.godwit(['pr', 'orders']);
  assert.match(p.hub().pulls[0].body, /### Sorted by date\n[\s\S]*Failed rounds on the way: 0\./);
});

test('decisions.md is taken out when the pull request shows it, and what a later fix adds joins the text', () => {
  const file = 'docs/features/orders/decisions.md';
  p.start();
  p.write(file, choices('Sorted by date'));
  p.pass();
  p.godwit(['pr', 'orders']);
  assert.equal(p.git('ls-tree', '--name-only', 'origin/feature/orders', '--', file), '');
  assert.equal(p.status(), 'waiting-for-ci 1');
  p.ci('failure');
  assert.equal(p.status(), 'ci-failed 1');

  p.write(file, choices('Pages of 20'));
  p.product('orders-find', 'orders-list', 'fix');
  p.godwit(['verify', 'orders']);
  p.godwit(['judge', 'orders'], { input: passAgain });
  p.godwit(['pr', 'orders']);
  assert.match(p.hub().pulls[0].body, /left it open\n\n### Sorted by date\n\n- \*\*Decision:\*\* [\s\S]*\n\n### Pages of 20\n\n- \*\*Decision:\*\* /);
  p.ci('success');
  assert.equal(p.status(), 'done 0');
  p.merge();
  assert.equal(p.git('ls-tree', '--name-only', 'origin/main', '--', file), '');
});

test('after a fix the failed ACs and those without a test are judged; the others may keep their verdict and its commit', () => {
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
  assert.match(brief, /## Judge these\n\n- AC-02 [^\n]*\n- AC-03 [^\n]*\n\n## Passed on [^\n]*\n\n[^\n]*\n\n- AC-01 [^\n]*\n\n/);
  assert.match(brief, /\+page 2/);
  assert.doesNotMatch(brief, /\+orders-find/);

  const judge = (verdicts, ...kept) => p.godwit(['judge', 'orders'], { input: { verdicts, untouched: kept } });
  const kept = judge([], untouched('AC-01'), untouched('AC-02'), untouched('AC-03')).err;
  assert.doesNotMatch(kept, /AC-01/);
  assert.match(kept, /AC-02 has no passing verdict to keep/);
  assert.match(kept, /AC-03 [^\n]*no test that would notice/);
  assert.equal(p.evidence().length, 3);
  assert.equal(judge([verdict('AC-02'), verdict('AC-03')], untouched('AC-01', 'It reads the first line only.')).code, 0);
  const last = p.record(-1 + p.evidence().length);
  assert.deepEqual(last.acs.map((ac) => [ac.id, ac.commit === first]), [['AC-01', true], ['AC-02', false], ['AC-03', false]]);
  assert.equal(last.acs[0].untouched, 'It reads the first line only.');
});

test('an AC that passed before needs a reason, to be judged again and to be left alone', () => {
  p.start();
  p.pass();
  p.product('orders-find', 'orders-list', 'more');
  p.godwit(['verify', 'orders']);
  const judge = (verdicts, ...kept) => p.godwit(['judge', 'orders'], { input: { verdicts, untouched: kept } });
  const again = judge(passAll.verdicts).err;
  assert.match(again, /AC-01 passed before: say in "reach"/);
  assert.match(again, /AC-02 passed before: say in "reach"/);
  assert.doesNotMatch(again, /AC-03/);
  const rest = [{ ...verdict('AC-02'), reach: 'It counts the lines.' }, verdict('AC-03')];
  assert.match(judge(rest, 'AC-01').err, /Nothing recorded: give/);
  assert.match(judge(rest, untouched('AC-01', ' ')).err, /Nothing recorded: give/);
  assert.equal(p.status(), 'unjudged 1');
  assert.equal(judge(rest, untouched('AC-01')).code, 0);
  assert.deepEqual(p.record(-1 + p.evidence().length).acs.map((ac) => ac.reach), [undefined, 'It counts the lines.', undefined]);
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

const STACK = /## Stack\n\n- \*\*Data:\*\* one text file, never a database\./;

test('a fault blocks only when it cites the stack or a rule of the quality policy, which both agents are given', () => {
  p.start();
  assert.match(p.godwit(['brief', 'builder', 'orders']).out, STACK);
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  const judge = (rule) => p.godwit(['judge', 'orders'], { input: { ...passAll, faults: [{ rule, what: 'Line 1 shouts.' }] } });
  assert.match(p.godwit(['brief', 'evaluator', 'orders']).out, STACK);
  assert.match(judge('Names are short.').err, /not in the stack or the quality policy/);
  assert.equal(p.status(), 'unjudged 1');
  assert.equal(judge('Every line of product.txt is lower case.').code, 1);
  assert.match(p.godwit(['status', 'orders']).out, /failing\n- Line 1 shouts\./);
});

test('a fault may cite the stack', () => {
  p.start();
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  assert.equal(p.godwit(['judge', 'orders'], { input: { ...passAll, faults: [{ rule: 'one text file, never a database', what: 'It opens SQLite.' }] } }).code, 1);
  assert.match(p.godwit(['status', 'orders']).out, /failing\n- It opens SQLite\./);
});
