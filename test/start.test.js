import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject, passAll } from './helpers.js';

let p;
beforeEach(() => { p = makeProject(); });
afterEach(() => p.cleanup());

test('a feature goes from an approved spec to a pull request whose CI has passed', () => {
  assert.equal(p.status(), 'unapproved 2');
  p.approve();
  assert.equal(p.status(), 'elsewhere 1');
  const switchTo = p.godwit(['next', 'orders']).out.match(/git switch (.*)/)[1];
  p.git('switch', '-q', ...switchTo.split(' '));
  assert.equal(p.status(), 'unbuilt 1');
  assert.match(p.godwit(['next', 'orders']).out, /godwit:builder agent with the prompt "orders"[\s\S]*godwit verify orders/);

  p.product('orders-find', 'orders-list');
  assert.equal(p.godwit(['verify', 'orders']).code, 0);
  assert.equal(p.status(), 'unjudged 1');
  assert.match(p.godwit(['next', 'orders']).out, /godwit:evaluator agent with the prompt "orders"/);
  assert.equal(p.godwit(['judge', 'orders'], { input: passAll }).code, 0);
  assert.equal(p.status(), 'passed 1');

  assert.equal(p.godwit(['pr', 'orders']).out, 'https://hub/pull/1\n');
  assert.equal(p.status(), 'waiting-for-ci 1');
  p.ci('success');
  assert.equal(p.status(), 'done 0');

  p.merge();
  assert.equal(p.status(), 'merged 0');
});

test('every result is committed and pushed by the CLI', () => {
  p.approve();
  p.start();
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  assert.equal(p.git('status', '--porcelain'), '');
  assert.equal(p.git('ls-remote', 'origin', 'feature/orders').split('\t')[0], p.git('rev-parse', 'HEAD'));
});

test('a feature waits for the ones it depends on to be merged', () => {
  p.approve('orders');
  p.approve('refunds');
  assert.equal(p.status('refunds'), 'waiting 2');
  p.start('orders');
  p.pass('orders');
  assert.equal(p.status('refunds'), 'waiting 2');
  p.merge('orders');
  assert.equal(p.status('refunds'), 'elsewhere 1');
});

test('a session on another branch goes on from the branch on origin', () => {
  p.approve();
  p.start();
  p.product('orders-find');
  p.git('push', '-q', 'origin', 'HEAD:refs/heads/feature/orders');
  p.git('switch', '-q', 'main');
  p.git('branch', '-q', '-D', 'feature/orders');
  const command = p.godwit(['next', 'orders']).out.match(/git switch (.*)/)[1];
  p.git('switch', '-q', ...command.split(' '));
  assert.equal(p.read('product.txt'), 'orders-find\n');
  assert.equal(p.status(), 'unbuilt 1');
});

test('a failed test goes back to the builder with its output', () => {
  p.approve();
  p.start();
  p.product('orders-find');
  const r = p.godwit(['verify', 'orders']);
  assert.equal(r.code, 1);
  assert.match(r.out, /ok +AC-01/);
  assert.match(r.out, /FAIL +AC-02/);
  assert.equal(p.status(), 'failing 1');
  assert.match(p.godwit(['brief', 'builder', 'orders']).out, /Round 1 of 5 failed[\s\S]*no line orders-list/);
});

test('a failed gate fails the round though every AC test passes', () => {
  p.approve();
  p.start();
  p.write('lint-fails', '');
  p.product('orders-find', 'orders-list');
  assert.equal(p.godwit(['verify', 'orders']).code, 1);
  assert.match(p.godwit(['status', 'orders']).out, /failing\n- gate `sh lint.sh` exited 1\n$/);
});

test('verify refuses uncommitted work and another branch', () => {
  p.approve();
  p.start();
  p.write('product.txt', 'orders-find\n');
  assert.match(p.godwit(['verify', 'orders']).err, /uncommitted: product.txt/);
  assert.equal(p.status(), 'uncommitted 1');
  p.git('checkout', '-q', 'product.txt');
  p.git('switch', '-q', 'main');
  assert.match(p.godwit(['verify', 'orders']).err, /built on feature\/orders/);
  assert.deepEqual(p.evidence(), []);
});
