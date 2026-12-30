import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject } from './helpers.js';

let p;
beforeEach(() => { p = makeProject({ approved: true }); });
afterEach(() => p.cleanup());

test('five failed rounds block the feature, with a draft pull request that asks', () => {
  p.start();
  for (let round = 1; round <= 5; round += 1) {
    assert.match(p.status(), round === 1 ? /^unbuilt 1$/ : /^failing 1$/);
    p.product(`try ${round}`);
    p.godwit(['verify', 'orders']);
  }
  assert.equal(p.status(), 'blocked 1');
  p.godwit(['pr', 'orders']);
  const [pull] = p.hub().pulls;
  assert.equal(pull.draft, true);
  assert.match(pull.body, /needs your decision\n\n- 5 rounds failed\n- AC-01: its test failed/);
  assert.equal(p.status(), 'blocked 2');

  p.product('orders-find', 'orders-list');
  assert.equal(p.status(), 'blocked 2');
});

test('a new approval of a blocked feature gives new rounds, and its draft makes way for a pull request', () => {
  p.start();
  for (let round = 1; round <= 5; round += 1) {
    p.product(`try ${round}`);
    p.godwit(['verify', 'orders']);
  }
  p.godwit(['pr', 'orders']);
  p.approve();
  assert.equal(p.status(), 'outdated 1');
  p.git('merge', '-q', '--no-edit', 'origin/main');
  assert.equal(p.status(), 'unbuilt 1');
  p.pass();
  assert.equal(p.status(), 'passed 1');
  p.godwit(['pr', 'orders']);
  assert.deepEqual(p.hub().pulls.map((x) => [x.state, x.draft]), [['closed', true], ['open', false]]);
  p.ci('success');
  assert.equal(p.status(), 'done 0');
});
