import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ARCHITECTURE, makeProject } from './helpers.js';

let p;
beforeEach(() => { p = makeProject(); });
afterEach(() => p.cleanup());

for (const [what, path, text] of [
  ['an AC test', 'test/acceptance/orders/list.sh', 'true\n'],
  ['a helper', 'test/helpers/has.sh', 'has() { true; }\n'],
  ['a new file in the test roots', 'test/helpers/more.sh', 'true\n'],
  ['the spec', 'docs/features/orders/spec.md', 'easier\n'],
  ['the graph', 'docs/features/graph.json', '{}\n'],
  ['the quality policy', 'architecture.md', ARCHITECTURE.replace('lower case', 'upper case')],
]) {
  test(`a branch that changes ${what} is told how to restore it, and cannot be verified`, () => {
    p.approve();
    p.start();
    p.product('orders-find');
    p.write(path, text);
    p.commit();
    assert.equal(p.status(), 'broken 1');
    assert.equal(p.godwit(['verify', 'orders']).code, 1);
    assert.deepEqual(p.evidence(), []);
    const command = p.godwit(['next', 'orders']).out.match(/1\. (git .*)/)[1];
    p.git(...command.replaceAll('"', '').split(' ').slice(1));
    p.git('commit', '-q', '-m', 'Restore');
    assert.equal(p.status(), 'unbuilt 1');
  });
}

test('gates changed on the base after the spec was locked need a human', () => {
  p.approve();
  p.write('architecture.md', p.read('architecture.md').replace('sh lint.sh', 'true'));
  p.git('pull', '-q', '--ff-only', 'origin', 'main');
  p.commit();
  p.git('push', '-q', 'origin', 'main');
  p.start();
  assert.equal(p.status(), 'broken 2');
});

test('an origin that does not answer is the human\'s', () => {
  p.approve();
  p.git('remote', 'set-url', 'origin', `${p.home}/nowhere/shop.git`);
  assert.equal(p.status(), 'offline 2');
});

test('a wrong call ends with 64, a repository without setup with 2', () => {
  assert.equal(p.godwit([]).code, 64);
  assert.equal(p.godwit(['nope']).code, 64);
  assert.equal(p.godwit(['next']).code, 64);
  assert.equal(p.godwit(['next', 'orders', 'more']).code, 64);
  assert.equal(p.godwit(['next', 'orders', '--fast']).code, 64);
  p.approve();
  assert.equal(p.status('unknown'), 'unplanned 2');
  p.git('rm', '-q', 'architecture.md');
  assert.equal(p.godwit(['next', 'orders']).code, 2);
});
