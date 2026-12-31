import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject, passAll } from './helpers.js';

/** What someone does to the base without godwit. */
let p;
beforeEach(() => { p = makeProject({ approved: true }); });
afterEach(() => p.cleanup());

/** Commits to main on origin, and gives that commit a result of its own. */
function onMain(conclusion, change) {
  const back = p.git('symbolic-ref', '--short', 'HEAD');
  p.git('switch', '-q', 'main');
  p.git('pull', '-q', '--ff-only', 'origin', 'main');
  change();
  p.commit('By hand');
  p.git('push', '-q', 'origin', 'main');
  if (conclusion) p.ci(conclusion);
  p.git('switch', '-q', back);
}

test('a merge that was taken back is built again from the base, with what the revert says', () => {
  p.start();
  p.pass();
  p.merge();
  assert.equal(p.status(), 'merged 0');
  p.git('revert', '--no-edit', '-m', '1', 'HEAD');
  p.git('commit', '-q', '--amend', '-m', 'Revert orders: it lost the last page');
  p.git('push', '-q', 'origin', 'main');
  p.git('switch', '-q', 'feature/orders');
  assert.equal(p.status(), 'outdated 1');
  const command = p.next('orders').out.match(/1\. git (.*)/)[1];
  p.git(...command.split(' '));
  assert.equal(p.status(), 'unbuilt 1');
  assert.match(p.godwit(['brief', 'builder', 'orders']).out, /merged once and taken back[\s\S]*Revert orders: it lost the last page/);
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  assert.equal(p.godwit(['judge', 'orders'], { input: passAll }).code, 0);
  assert.equal(p.status(), 'passed 1');
});

test('nothing is built while the base fails its own check', () => {
  onMain('failure', () => p.write('other.txt', 'x\n'));
  p.git('fetch', '-q', 'origin');
  p.start();
  assert.equal(p.status(), 'base-broken 2');
  assert.match(p.next('orders').out, /godwit check fails on origin\/main itself[\s\S]*Put origin\/main right/);
  assert.equal(p.godwit(['brief', 'builder', 'orders']).code, 1);
  onMain('success', () => p.write('other.txt', 'y\n'));
  assert.equal(p.status(), 'outdated 1');
  p.git('merge', '-q', '--ff-only', 'origin/main');
  assert.equal(p.status(), 'unbuilt 1');
});

test('a failure in CI that comes from the base stops for the human, and once that is right CI runs again', () => {
  p.start();
  p.pass();
  p.godwit(['pr', 'orders']);
  onMain('failure', () => p.write('other.txt', 'x\n'));
  p.ci('failure');
  assert.equal(p.status(), 'base-broken 2');
  onMain('success', () => p.write('other.txt', 'y\n'));
  assert.equal(p.status(), 'outdated 1');
  p.git('merge', '-q', '--no-edit', 'origin/main');
  assert.equal(p.status(), 'unpushed 1');
  p.git('push', '-q', 'origin', 'HEAD');
  assert.equal(p.status(), 'waiting-for-ci 1');
  p.ci('failure'); // on the newest base: now it is the feature's own
  assert.equal(p.status(), 'ci-failed 1');
});

test('a pull request that passed is brought up to date when the base moves, and is not judged again', () => {
  p.start();
  p.pass();
  p.godwit(['pr', 'orders']);
  p.ci('success');
  assert.equal(p.status(), 'done 0');
  const evidence = p.evidence();
  onMain('failure', () => p.write('other.txt', 'x\n'));
  assert.equal(p.status(), 'base-broken 2'); // a broken base is not taken in
  onMain('success', () => p.write('other.txt', 'y\n'));
  assert.equal(p.status(), 'outdated 1');
  assert.match(p.godwit(['brief', 'change', 'orders']).out, /git merge --no-edit origin\/main/); // a change starts from the new base too
  const { out } = p.next('orders');
  assert.match(out, /- origin\/main has moved since the pull request was checked\n/);
  p.git(...out.match(/1\. git (.*)/)[1].split(' '));
  assert.equal(p.status(), 'unpushed 1');
  p.git('push', '-q', 'origin', 'HEAD');
  assert.equal(p.status(), 'waiting-for-ci 1');
  p.ci('success');
  assert.equal(p.status(), 'done 0');
  assert.deepEqual(p.evidence(), evidence);
  assert.equal(p.hub().pulls.length, 1);
});

test('a merge that stopped at a conflict goes to the builder, not into a commit', () => {
  p.start();
  p.product('orders-find');
  onMain(null, () => p.write('product.txt', 'other\n'));
  p.git('fetch', '-q', 'origin');
  assert.throws(() => p.git('merge', '-q', '--no-edit', 'origin/main'), /CONFLICT/);
  assert.equal(p.status(), 'conflict 1');
  assert.match(p.godwit(['brief', 'builder', 'orders']).out, /a merge was not finished: product\.txt\. Finish the merge/);
});
