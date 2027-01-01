import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { openProject } from '../src/project.js';
import { tryTogether } from '../src/together.js';
import { makeGraphProject } from './graph-project.js';

const DONE = ['settings', 'design-system'];

let p;
let heads;
let old;
/** A pull request's commit: the feature's branch with these lines in product.txt. */
const commit = (id, lines) => {
  p.start(id);
  p.product(...lines);
  p.git('push', '-q', 'origin', 'HEAD');
  return p.git('rev-parse', 'HEAD');
};
/** contact and public-catalog each change another end of product.txt, so that they merge. */
beforeEach(() => {
  p = makeGraphProject();
  p.land(...DONE);
  old = p.lines();
  heads = {
    contact: commit('contact', ['contact-contact-form', ...old]),
    'public-catalog': commit('public-catalog', [...old, 'public-catalog-listing', 'public-catalog-detail']),
  };
});
afterEach(() => p.cleanup());

const tried = () => tryTogether(openProject(p.dir), heads, DONE);

test('two that fit pass, with the tests of what is merged; nothing of the try stays', () => {
  const refs = p.git('for-each-ref');
  assert.deepEqual(tried(), { result: 'passed', problems: [], notes: [] });
  assert.equal(p.git('for-each-ref'), refs);
  assert.equal(p.git('worktree', 'list').split('\n').length, 1);
  assert.equal(p.git('status', '--porcelain'), '');
});

test('two that merge and break a gate or a merged feature only together fail', () => {
  p.onMain(() => p.write('lint.sh', 'grep -q contact-contact-form product.txt && grep -q public-catalog-detail product.txt && { echo too much; exit 1; }; true\n'));
  p.onMain(() => p.write('test/acceptance/settings/language.sh', 'if sh lint.sh; then true; else echo no room; exit 1; fi\n'));
  assert.deepEqual(tried(), { result: 'failed', problems: ['gate `sh lint.sh` fails: too much', 'settings AC-01 fails: no room'], notes: [] });
});

test('it names each command that fails, and only counts those that pass', (t) => {
  p.onMain(() => p.write('test/acceptance/settings/language.sh', 'grep -q contact-contact-form product.txt && grep -q public-catalog-detail product.txt && exit 1; true\n'));
  const printed = [];
  const write = t.mock.method(process.stdout, 'write', (text) => printed.push(text));
  try {
    tried();
  } finally {
    write.mock.restore();
  }
  const lines = printed.join('').split('\n').filter((l) => !l.startsWith('Merging'));
  assert.deepEqual(lines, ['FAIL  settings AC-01  sh test/acceptance/settings/language.sh', '6 of 7 gates and AC tests passed', '']);
});

test('of three the one that breaks the others is named, and a conflict names the one it is with', () => {
  const units = ['registration', 'login', 'forgot-password'].map((unit) => `authentication-${unit}`);
  const middle = commit('authentication', [...old.slice(0, 2), ...units, ...old.slice(2)]);
  heads = { contact: heads.contact, authentication: middle, 'public-catalog': heads['public-catalog'] };
  p.onMain(() => p.write('lint.sh', 'grep -q contact-contact-form product.txt && grep -q public-catalog-detail product.txt && { echo too much; exit 1; }; true\n'));
  assert.deepEqual(tried().problems, ['gate `sh lint.sh` fails once public-catalog is added to contact, authentication: too much']);
  // an AC of the last one: it is not tried before its feature is in
  p.onMain(() => {
    p.write('lint.sh', 'true\n');
    p.write('test/acceptance/contact/contact-form.sh', '. ./test/helpers/has.sh\nhas contact-contact-form\ngrep -q public-catalog-detail product.txt && { echo crowded; exit 1; }; true\n');
  });
  const { contact, ...others } = heads;
  heads = { 'public-catalog': others['public-catalog'], authentication: middle, contact };
  assert.deepEqual(tried().problems, ['contact AC-01 fails once contact is added to public-catalog, authentication: crowded']);
  heads = { contact, ...others };
  p.git('switch', '-q', 'main');
  heads['public-catalog'] = commit('other', ['other', ...old]);
  assert.deepEqual(tried().problems, ['public-catalog conflicts with contact: product.txt']);
});

test('a test that reads what a gate built is tried again on a new build', () => {
  p.onMain(() => {
    p.write('.gitignore', 'built\n');
    p.write('lint.sh', 'cp product.txt built\n');
    p.write('test/acceptance/settings/language.sh', 'test -e built || exit 1\ngrep -q contact-contact-form built && grep -q public-catalog-detail built && { echo no room; exit 1; }; true\n');
  });
  assert.deepEqual(tried(), { result: 'failed', problems: ['settings AC-01 fails: no room'], notes: [] });
});

test('what fails here without the others too is not put down to them, and Prepare makes a fresh checkout ready', () => {
  p.onMain(() => {
    p.write('.gitignore', 'deps\n');
    p.write('lint.sh', 'test -e deps || { echo not installed; exit 1; }\n');
  });
  const { result, notes } = tried();
  assert.equal(result, 'skipped');
  assert.deepEqual(notes, ['gate `sh lint.sh` fails here without the others too, so it says nothing']);
  const prepare = (command) => p.write('architecture.md', p.read('architecture.md').replace(/- \*\*(Prepare:\*\* .*\n- \*\*)?Lint/, `- **Prepare:** \`${command}\`\n- **Lint`));
  prepare('touch deps');
  assert.equal(tried().result, 'passed');
  prepare('false');
  assert.deepEqual(tried().notes.map((n) => n.split(',')[0]), ['`false` fails in a fresh checkout']);
});
