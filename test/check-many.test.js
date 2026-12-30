import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ARCHITECTURE, makeProject } from './helpers.js';

const EACH = 'for t in {paths}; do sh $t || exit 1; done';

let p;
beforeEach(() => { p = makeProject({ approved: true }); });
afterEach(() => p.cleanup());

/** `orders` is finished and merged, in a project with this command for many test files; then a branch of its own. */
function finished(command = EACH) {
  p.write('architecture.md', ARCHITECTURE.replace('`sh {path}`', `\`sh {path}\`\n- **Many test files:** \`${command}\``));
  p.commit('Many');
  p.git('push', '-q', 'origin', 'main');
  p.start();
  p.pass();
  p.merge();
  p.git('switch', '-q', '-c', 'chore/tidy', 'origin/main');
}
/** On a branch that has the base, so that the working tree is what CI checks. */
const check = (...more) => p.godwit(['check', '--branch', p.git('symbolic-ref', '--short', 'HEAD'), ...more]);

test('the tests of finished features run together; when one fails, each runs by itself and the AC is named', () => {
  finished();
  const fine = check();
  assert.equal(fine.code, 0, fine.all);
  assert.match(fine.out, /ok +2 test files of finished features together:\n +test\/acceptance\/orders\/find\.sh\n +test\/acceptance\/orders\/list\.sh/);
  assert.doesNotMatch(fine.out, /orders AC/);
  p.product('orders-find');
  const broken = check();
  assert.equal(broken.code, 1);
  assert.match(broken.out, /ok +orders AC-01[\s\S]*FAIL +orders AC-02/);
  assert.match(broken.err, /do not pass together[\s\S]*no line orders-list[\s\S]*- orders: AC-02 fails\nno line orders-list/);
});

test('tests that only fail together do not fail the check, and it says so', () => {
  finished('echo two of the same name {paths}; exit 1');
  const r = check();
  assert.equal(r.code, 0, r.all);
  assert.match(r.err, /do not pass together[\s\S]*two of the same name/);
  assert.match(r.out, /ok +orders AC-01[\s\S]*ok +orders AC-02/);
});

test('the feature built here runs file by file, next to the finished ones together', () => {
  finished();
  p.approve('refunds');
  p.start('refunds');
  p.pass('refunds');
  const r = check();
  assert.equal(r.code, 0, r.all);
  assert.match(r.out, /2 test files of finished features together/);
  assert.match(r.out, /ok +refunds AC-01[\s\S]*ok +refunds AC-02/);
  assert.doesNotMatch(r.out, /acceptance\/refunds.*\n.*together|orders AC/);
});

test('the parts share the tests between them, and only the first holds the rules and the gates', () => {
  finished();
  const [one, two] = ['1/2', '2/2'].map((part) => check('--part', part));
  assert.deepEqual([one.code, two.code], [0, 0], one.all + two.all);
  assert.match(one.out, /gate +sh lint\.sh[\s\S]*orders AC-01/);
  assert.doesNotMatch(one.out, /AC-02/);
  assert.match(two.out, /orders AC-02/);
  assert.doesNotMatch(two.out, /gate|AC-01/);

  p.product('orders-find');
  p.write('lint-fails', '');
  p.write('test/acceptance/orders/find.sh', 'true\n');
  p.commit();
  const [rules, tests] = ['1/2', '2/2'].map((part) => check('--part', part));
  assert.deepEqual([rules.code, tests.code], [1, 0], 'a feature whose lock is broken runs nowhere, and the first part refuses it');
  assert.match(rules.err, /find\.sh is locked and was changed[\s\S]*gate failed/);
  p.write('test/acceptance/orders/find.sh', '. ./test/helpers/has.sh\nhas orders-find\n');
  p.commit();
  const [gate, list] = ['1/2', '2/2'].map((part) => check('--part', part));
  assert.match(gate.err, /gate failed/);
  assert.doesNotMatch(gate.err, /AC-02/);
  assert.equal(list.code, 1);
  assert.match(list.err, /orders: AC-02 fails/);
});

test('more parts than tests leave some with nothing to do; a part that does not exist is a wrong call', () => {
  finished();
  assert.equal(check('--part', '4/4').code, 0);
  for (const part of ['0/2', '3/2', '2', 'a/b']) assert.equal(check('--part', part).code, 64, part);
});
