import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { openProject } from '../src/project.js';
import { tryTogether } from '../src/together.js';
import { makeGraphProject } from './graph-project.js';

const DONE = ['settings', 'design-system'];

let p;
let heads;
/** contact and public-catalog each change another end of product.txt, so that they merge. */
beforeEach(() => {
  p = makeGraphProject();
  p.land(...DONE);
  const commit = (id, lines) => {
    p.start(id);
    p.product(...lines);
    p.git('push', '-q', 'origin', 'HEAD');
    return p.git('rev-parse', 'HEAD');
  };
  const old = p.lines();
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
