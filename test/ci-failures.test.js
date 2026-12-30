import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject, passAll, verdict } from './helpers.js';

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
  p.godwit(['judge', 'orders'], { input: { verdicts: [verdict('AC-01')], untouched: ['AC-02', 'AC-03'] } });
  assert.equal(p.status(), 'passed 1');
  p.godwit(['pr', 'orders']);
  assert.equal(p.hub().pulls.length, 1);
  p.ci('success');
  assert.equal(p.status(), 'done 0');
});

test('the fourth failure in CI blocks; failures of commits on the way to a fix do not count', () => {
  open();
  for (let failure = 1; failure <= 4; failure += 1) {
    p.ci('failure');
    if (failure === 4) break;
    assert.equal(p.status(), 'ci-failed 1', `after failure ${failure}`);
    p.product('orders-find', 'orders-list', `fix ${failure}`);
    p.ci('failure'); // pushed with no verdict yet
    p.godwit(['verify', 'orders']);
    p.ci('failure'); // the same
    p.godwit(['judge', 'orders'], { input: passAll });
    p.godwit(['pr', 'orders']);
  }
  assert.equal(p.status(), 'blocked 1');
  p.godwit(['pr', 'orders']);
  assert.match(p.hub().pulls[0].body, /needs your decision\n\n- CI failed 4 times/);
  assert.equal(p.status(), 'blocked 2');
});
