import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject } from './helpers.js';

let p;
beforeEach(() => { p = makeProject({ approved: true }); });
afterEach(() => p.cleanup());

test('merging the base without a conflict keeps the verdicts; a change slipped into the merge does not', () => {
  p.start();
  p.pass();
  p.git('switch', '-q', 'main');
  p.write('other.txt', 'someone else\n');
  p.commit();
  p.git('push', '-q', 'origin', 'main');
  p.git('switch', '-q', 'feature/orders');
  p.git('merge', '-q', '--no-ff', '--no-edit', 'main');
  assert.equal(p.status(), 'unpushed 1');

  p.write('product.txt', 'orders-find\norders-list\nslipped in\n');
  p.git('commit', '-q', '-a', '--amend', '--no-edit');
  assert.equal(p.status(), 'unbuilt 1');
});

test('merging a branch that is not the base undoes the verdicts', () => {
  p.start();
  p.pass();
  p.git('switch', '-q', '-c', 'side', 'main');
  p.write('other.txt', 'not approved\n');
  p.commit();
  p.git('switch', '-q', 'feature/orders');
  p.git('merge', '-q', '--no-ff', '--no-edit', 'side');
  assert.equal(p.status(), 'unbuilt 1');
});
