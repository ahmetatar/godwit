import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { choices, makeProject, passAgain, untouched, verdict } from './helpers.js';

let p;
beforeEach(() => {
  p = makeProject({ approved: true });
  p.start();
});
afterEach(() => p.cleanup());

const open = () => {
  p.pass();
  p.godwit(['pr', 'orders']);
};

test('a check that fails only in CI goes back to the builder with its log', () => {
  open();
  p.hub((h) => { h.logs[7] = '2026-12-30T10:00:00.123Z Error: no locale tr_TR\n'; });
  p.ci('failure');
  assert.equal(p.status(), 'ci-failed 1');
  assert.match(p.godwit(['brief', 'builder', 'orders']).out, /failed in CI[\s\S]*### godwit check\n\nError: no locale tr_TR/);

  p.product('orders-find', 'orders-list', 'locale');
  p.godwit(['verify', 'orders']);
  p.godwit(['judge', 'orders'], { input: { verdicts: [{ ...verdict('AC-01'), reach: 'It reads the locale.' }, verdict('AC-03')], untouched: [untouched('AC-02', 'Its line is as it was.')] } });
  assert.equal(p.status(), 'passed 1');
  p.godwit(['pr', 'orders']);
  assert.match(p.hub().pulls[0].body, /AC-02 [^\n]*; not judged again: Its line is as it was\.\)/);
  assert.equal(p.hub().pulls[0].body.match(/not judged again/g).length, 1);
  assert.equal(p.hub().pulls.length, 1);
  p.ci('success');
  assert.equal(p.status(), 'done 0');
});

test('when the check ran in parts, the builder gets the logs of those that failed', () => {
  open();
  p.hub((h) => { Object.assign(h.logs, { 7: 'a part failed', 11: 'log of one', 12: 'log of two', 13: 'log of three', 14: 'log of the linter' }); });
  p.ci('failure');
  const job = (id, name, conclusion) => p.hub((h) => { h.checks[p.git('rev-parse', 'HEAD')].push({ id, name, conclusion, html_url: 'https://ci' }); });
  job(11, 'godwit part 1', 'failure');
  job(12, 'godwit part 2', 'success');
  job(13, 'godwit part 3', 'timed_out');
  job(14, 'linter', 'failure'); // not required, so not the builder's
  const brief = p.godwit(['brief', 'builder', 'orders']).out;
  assert.match(brief, /### godwit check\n\n#### godwit part 1\n\nlog of one\n\n#### godwit part 3\n\nlog of three\n/);
  assert.doesNotMatch(brief, /a part failed|log of two|log of the linter/);
});

test('a log with colours, and with the runner\'s cleanup after it, still shows what failed', () => {
  open();
  const at = '2026-12-30T08:12:44.1234567Z ';
  // lines of a real job's log
  const log = [
    '\u001B[31mfailed\u001B[m UnknownTests.An_unknown_code_is_not_found\u001B[90m \u001B[90m(274ms)\u001B[m', '\u001B[31m  Assert.Equal() Failure: Values differ',
    '##[error]Process completed with exit code 1.', 'Post job cleanup.', ...Array(90).fill('[command]/usr/bin/git config --local'),
  ];
  p.hub((h) => { h.logs[7] = log.map((l) => `${at}${l}\n`).join(''); });
  p.ci('failure');
  const brief = p.godwit(['brief', 'builder', 'orders']);
  assert.equal(brief.code, 0, brief.all);
  assert.match(brief.out, /### godwit check\n\nfailed UnknownTests\.An_unknown_code_is_not_found \(274ms\)\n  Assert\.Equal\(\) Failure: Values differ\n##\[error\]Process completed with exit code 1\.\n/);
  assert.doesNotMatch(brief.out, /cleanup|git config/);
});

test('the fourth failure in CI blocks; failures of commits on the way to a fix do not count', () => {
  open();
  for (let failure = 1; failure <= 4; failure += 1) {
    p.ci('failure');
    if (failure === 4) break;
    assert.equal(p.status(), 'ci-failed 1', `after failure ${failure}`);
    p.write('docs/features/orders/decisions.md', choices(`Choice ${failure}`)); // so the commit CI fails on is the one that takes it out
    p.product('orders-find', 'orders-list', `fix ${failure}`);
    p.ci('failure'); // pushed with no verdict yet
    p.godwit(['verify', 'orders']);
    p.ci('failure'); // the same
    p.godwit(['judge', 'orders'], { input: passAgain });
    p.godwit(['pr', 'orders']);
  }
  assert.equal(p.status(), 'blocked 1');
  p.godwit(['pr', 'orders']);
  assert.match(p.hub().pulls[0].body, /needs your decision\n\n- CI failed 4 times/);
  assert.equal(p.status(), 'blocked 2');
});
