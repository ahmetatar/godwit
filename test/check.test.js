import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject, passAll } from './helpers.js';

let p;
beforeEach(() => {
  p = makeProject({ approved: true });
  p.start();
});
afterEach(() => p.cleanup());

/** Runs godwit check as the workflow does: on the pull request merged with the base. */
function check(branch = p.git('symbolic-ref', '--short', 'HEAD'), ...more) {
  const head = p.git('rev-parse', 'HEAD');
  p.git('fetch', '-q', 'origin');
  p.git('switch', '-q', '--detach', 'origin/main');
  p.git('merge', '-q', '--no-ff', '--no-edit', head);
  const r = p.godwit(['check', '--head', head, '--branch', branch, ...more]);
  p.git('switch', '-q', '-');
  p.git('switch', '-q', branch);
  return r;
}

test('check passes a finished feature and names what merging signs off', () => {
  p.pass();
  const r = check();
  assert.equal(r.code, 0, r.all);
  assert.match(r.out, /ok +orders AC-01[\s\S]*merging signs off[\s\S]*AC-04 It prints/);
});

test('check refuses a branch with a weakened test, though its results say passed', () => {
  p.pass();
  p.write('test/acceptance/orders/list.sh', 'true\n');
  p.commit();
  const r = check();
  assert.equal(r.code, 1);
  assert.match(r.err, /list\.sh is locked and was changed/);
});

test('check refuses a weakened helper', () => {
  p.pass();
  p.write('test/helpers/has.sh', 'has() { true; }\n');
  p.commit();
  const r = check();
  assert.equal(r.code, 1);
  assert.match(r.err, /has\.sh is not this branch's to change/);
});

test('check refuses a feature nobody judged, and code that changed after the verdict', () => {
  p.product('orders-find', 'orders-list');
  assert.match(check().err, /orders: unbuilt/);
  p.godwit(['verify', 'orders']);
  assert.match(check().err, /orders: unjudged/);
  p.godwit(['judge', 'orders'], { input: passAll });
  assert.equal(check().code, 0);
  p.product('orders-find', 'orders-list', 'later');
  assert.match(check().err, /orders: unbuilt/);
});

test('check finds the feature by its results when the branch has another name', () => {
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  p.git('switch', '-q', '-c', 'claude/some-work');
  assert.match(check().err, /orders: unjudged/);
});

test('check refuses a feature whose spec only this branch approves', () => {
  p.write('docs/features/orders/lock.json', p.read('docs/features/orders/lock.json').replace('"lockedAt": "', '"lockedAt": "9'));
  p.commit();
  assert.match(check().err, /lock\.json is not the one on origin\/main/);
  p.git('switch', '-q', '-c', 'feature/refunds', 'main');
  assert.match(check().err, /refunds: this is its branch, and it has no approved spec/);
});

test('check refuses a failed result that was taken out again', () => {
  p.product('orders-find');
  p.godwit(['verify', 'orders']);
  p.git('rm', '-q', `docs/features/orders/evidence/${p.evidence()[0]}`);
  p.git('commit', '-q', '-m', 'Tidy');
  p.pass();
  const r = check();
  assert.equal(r.code, 1);
  assert.match(r.err, /001-tests-\w+\.json was changed or removed/);
});

test('check runs the finished features\' tests on another branch, not those of one still to be built', () => {
  p.pass();
  p.merge();
  p.approve('refunds');
  p.git('switch', '-q', '-c', 'chore/tidy', 'origin/main');
  p.write('other.txt', 'x\n');
  p.commit();
  const fine = check();
  assert.equal(fine.code, 0, fine.all);
  assert.match(fine.out, /orders AC-02/);
  assert.doesNotMatch(fine.out, /refunds AC/);
  p.product('orders-find');
  const broken = check();
  assert.equal(broken.code, 1);
  assert.match(broken.err, /orders: AC-02 fails\nno line orders-list/);
});

test('check fails on a gate, and on a base it cannot see', () => {
  p.pass();
  p.git('switch', '-q', '-c', 'chore/lint', 'origin/main');
  p.write('lint-fails', '');
  p.commit();
  assert.match(check().err, /gate failed: sh lint\.sh/);
  p.git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(p.godwit(['check']).code, 2);
});

test('an open product question blocks even with passing ACs, until a new approval', () => {
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  const question = 'Should ŞİŞLİ and şişli count as one name?';
  const judge = (extra) => p.godwit(['judge', 'orders'], { input: { ...passAll, ...extra } });
  assert.match(judge({ blockers: [' '] }).err, /Nothing recorded/);
  assert.equal(judge({ blockers: [question] }).code, 1);
  assert.deepEqual(p.record(1).blockers, [question]);
  assert.equal(p.status(), 'blocked 1');
  assert.match(check().err, /orders: blocked.*ŞİŞLİ/);
  p.godwit(['pr', 'orders']);
  assert.equal(p.hub().pulls[0].draft, true);
  assert.ok(p.hub().pulls[0].body.includes(question));
  assert.equal(p.status(), 'blocked 2');
  p.product('orders-find', 'orders-list', 'more');
  assert.equal(p.godwit(['verify', 'orders']).code, 2);
  assert.equal(judge({}).code, 2);
  assert.equal(p.status(), 'blocked 2');
  p.approve();
  p.git('merge', '--no-edit', 'origin/main');
  assert.equal(p.godwit(['verify', 'orders']).code, 0);
  assert.equal(judge({}).code, 0);
  assert.equal(check().code, 0);
});

test('an older evaluator cannot pass a finding as a note', () => {
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  const input = { ...passAll, notes: ['Ambiguous threshold.'] };
  assert.equal(p.godwit(['judge', 'orders'], { input }).code, 1);
  assert.match(check().err, /blocked.*Ambiguous threshold/);
});

test('legacy notes hold an open delivery and stay historical once already merged', () => {
  p.product('orders-find', 'orders-list');
  p.godwit(['verify', 'orders']);
  const { commit, lock, units } = p.record(0);
  const acs = passAll.verdicts.map(({ ac, ...v }) => ({ id: ac, ...v, commit }));
  const record = { kind: 'verdicts', commit, lock, units, acs, faults: [], notes: ['Which locale?'] };
  p.write('docs/features/orders/evidence/002-verdicts-old.json', JSON.stringify(record));
  p.commit();
  p.git('push', '-q', 'origin', 'HEAD');
  assert.match(check().err, /blocked.*Which locale/);
  const graph = () => JSON.parse(p.godwit(['graph', '--feature', 'orders', '--json']).out).nodes[0];
  assert.deepEqual(graph().evidence.at(-1).failures, ['Needs a decision: Which locale?']);
  p.merge(); // simulate an installation where this had already landed before the upgrade
  const merged = graph();
  assert.equal(merged.state, 'merged');
  assert.deepEqual(merged.evidence.at(-1).failures, []);
});
