import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject, passAgain, spec } from './helpers.js';

let p;
/** `orders` is shared work and `refunds` waits for it; both are approved. */
beforeEach(() => {
  p = makeProject({ approved: true });
  p.approve('refunds');
});
afterEach(() => p.cleanup());

/** godwit check on the branch as it is, without the merge CI makes of it and the base. */
const check = () => p.godwit(['check', '--branch', p.git('symbolic-ref', '--short', 'HEAD')]);
const push = () => p.git('push', '-q', 'origin', 'HEAD');

test('work that started before the shared work landed is refused, until its branch has that work', () => {
  p.start('refunds');
  p.pass('refunds'); // no command stops a judge who does not ask next
  assert.equal(p.status('refunds'), 'waiting 2');
  assert.match(check().err, /- refunds: shared work comes first, and these are not merged: orders/);

  p.git('switch', '-q', '--no-track', '-c', 'feature/orders', 'origin/main');
  p.write('orders.txt', ''); // the two change no line in common
  p.write('product.txt', '');
  p.pass('orders');
  p.merge('orders');
  p.git('switch', '-q', 'feature/refunds');
  assert.match(check().err, /- refunds: its branch does not have what comes before it: orders\. Merge origin\/main into it/);
  assert.equal(p.status('refunds'), 'outdated 1');
  assert.match(p.next('refunds').out, /does not have what comes before it: orders[\s\S]*git merge --no-edit origin\/main/);
  assert.equal(p.godwit(['graph', '--feature', 'refunds', '--json']).out.match(/"next_action": "(.*)"/)[1], 'merge_base');

  assert.throws(() => p.git('merge', '-q', '--no-edit', 'origin/main'), /CONFLICT/);
  p.write('product.txt', ['orders-find', 'orders-list', 'refunds-find', 'refunds-list', ''].join('\n'));
  p.commit('Merge');
  push();
  assert.equal(p.status('refunds'), 'unbuilt 1');
  p.godwit(['verify', 'refunds']);
  p.godwit(['judge', 'refunds'], { input: passAgain });
  const r = check();
  assert.equal(r.code, 0, r.all);
});

test('CI refuses work that started before the feature it depends on landed, until its branch has that', () => {
  p.git('switch', '-q', 'main');
  const file = 'docs/features/graph.json';
  const graph = JSON.parse(p.read(file));
  graph.nodes.orders.kind = 'feature';
  graph.nodes.refunds.depends_on = ['orders'];
  p.write(file, JSON.stringify(graph));
  p.commit('Refunds need orders');
  p.git('push', '-q', 'origin', 'main');
  p.start('refunds');
  p.pass('refunds');
  assert.equal(p.status('refunds'), 'waiting 2');
  assert.match(check().err, /- refunds: what it depends on comes first, and these are not merged: orders/);

  p.start('orders');
  p.pass('orders');
  p.merge('orders');
  p.git('switch', '-q', 'feature/refunds');
  assert.match(check().err, /- refunds: its branch does not have what comes before it: orders\. Merge origin\/main into it/);
  assert.equal(p.status('refunds'), 'outdated 1');
});

test('a feature built on another open one is refused, by its branch and by its results', () => {
  p.start('orders');
  p.product('orders-find');
  push();
  p.git('switch', '-q', '-c', 'feature/refunds');
  p.product('orders-find', 'refunds-find');
  assert.match(check().err, /- refunds: it is built on feature\/orders, which is not merged/);

  p.git('switch', '-q', 'feature/orders');
  p.pass('orders');
  p.git('switch', '-q', '-c', 'claude/both');
  p.git('push', '-q', 'origin', '--delete', 'feature/orders');
  p.product(...p.lines(), 'refunds-find');
  p.write('docs/features/refunds/evidence/001-tests-x.json', '{}');
  p.commit();
  assert.match(check().err, /one pull request builds one feature, and this one holds work of orders, refunds/);
});

test('a merged feature can be changed though shared work was added since', () => {
  p.start('orders');
  p.pass('orders');
  p.merge('orders');
  p.start('refunds');
  p.pass('refunds');
  p.merge('refunds');
  const file = 'docs/features/graph.json';
  const graph = JSON.parse(p.read(file));
  p.approve('stock');
  const now = JSON.parse(p.read(file));
  now.nodes.stock.kind = 'shared';
  p.write(file, JSON.stringify(now));
  p.commit('Stock is shared');
  p.git('push', '-q', 'origin', 'main');
  assert.deepEqual(graph.phases[0].features, ['orders', 'refunds']);
  assert.equal(p.status('refunds'), 'merged 0');
  p.git('switch', '-q', 'feature/refunds');
  p.git('merge', '-q', '--no-edit', 'origin/main');
  p.write('docs/features/refunds/spec.md', spec('refunds').replaceAll('refunds-list', 'by-amount'));
  p.write('test/acceptance/refunds/list.sh', '. ./test/helpers/has.sh\nhas by-amount\n');
  p.review('refunds', 'Sort by amount.');
  const r = p.godwit(['change', 'refunds'], { input: 'Sort by amount.' });
  assert.equal(r.code, 0, r.all);
  assert.equal(p.status('refunds'), 'unbuilt 1');
  assert.doesNotMatch(check().err, /comes first/);
});

test('a plan that is wrong passes no check, and one that is wrong on the base permits no work', () => {
  p.start('orders');
  p.pass('orders');
  assert.equal(check().code, 0);
  p.git('switch', '-q', '-c', 'plan/next', 'origin/main');
  p.git('rm', '-q', 'docs/features/refunds/lock.json');
  p.commit('Take back an approval');
  assert.match(check().err, /the plan cannot be used: docs\/features\/refunds\/lock\.json is not in HEAD/);
  p.git('rm', '-q', 'docs/features/graph.json');
  p.commit('No plan');
  assert.match(check().err, /the plan cannot be used: docs\/features\/graph\.json is not in HEAD/);
  p.git('push', '-q', 'origin', 'HEAD:main');
  p.git('switch', '-q', 'feature/orders');
  assert.equal(p.status('orders'), 'unapproved 2');
  assert.match(check().err, /orders: the plan on origin\/main permits nothing: docs\/features\/graph\.json is not in origin\/main/);
});

test('only a feature of the graph can be locked, with its units and ACs in agreement', () => {
  p.git('switch', '-q', 'main');
  p.write('docs/features/stock/spec.md', spec('stock'));
  assert.match(p.godwit(['lock', 'stock']).err, /stock is not in docs\/features\/graph\.json at HEAD/);
  p.write('docs/features/orders/spec.md', spec('orders').replace('- **Unit:** `all`', '- **Unit:** `some`'));
  const before = p.read('docs/features/orders/lock.json');
  assert.match(p.godwit(['lock', 'orders']).err, /AC-01 belongs to some, which is not one of its units/);
  assert.equal(p.read('docs/features/orders/lock.json'), before);
});

test('a new spec has to list its units; one approved without them can be locked again', () => {
  p.git('switch', '-q', 'main');
  const without = (id) => spec(id).replace(/## Units\n\n.*\n\n/, '');
  p.write('docs/features/orders/spec.md', without('orders'));
  p.review('orders');
  assert.equal(p.godwit(['lock', 'orders']).code, 0);
  p.git('checkout', '-q', '--', '.');
  const graph = JSON.parse(p.read('docs/features/graph.json'));
  graph.phases[0].features.push('stock');
  graph.nodes.stock = { ...graph.nodes.orders, spec: 'docs/features/stock/spec.md' };
  p.write('docs/features/graph.json', JSON.stringify(graph));
  for (const t of ['find', 'list']) p.write(`test/acceptance/stock/${t}.sh`, 'true\n');
  p.commit();
  p.write('docs/features/stock/spec.md', without('stock'));
  assert.match(p.godwit(['lock', 'stock']).err, /docs\/features\/stock\/spec\.md has no Units section; godwit card spec shows its form/);
  p.write('docs/features/stock/spec.md', spec('stock'));
  p.tried('stock');
  p.review('stock');
  assert.equal(p.godwit(['lock', 'stock']).code, 0);
});
