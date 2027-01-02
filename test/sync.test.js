import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeGraphProject } from './graph-project.js';

const INTENT = 'docs/features/intent.md';
const IDS = ['settings', 'design-system'];

let p;
beforeEach(() => { p = makeGraphProject(); });
afterEach(() => p.cleanup());

/** The human changes the feature, and it is built up to a pull request whose CI passed. */
function change(id) {
  p.start(id);
  const file = `docs/features/${id}/spec.md`;
  p.write(file, p.read(file).replace('A visitor uses it.', 'Every visitor uses it.'));
  p.review(id, `Every visitor of ${id}.`);
  const r = p.godwit(['change', id], { input: `Every visitor of ${id}.` });
  assert.equal(r.code, 0, r.all);
  p.write(`${id}.txt`, 'its own\n');
  p.passUnits(id);
  p.godwit(['pr', id]);
  p.ci('success');
  assert.equal(p.status(id), 'done 0');
}

test('two changes at once both keep their words, and the later one its verdicts', () => {
  // one file for each feature, so that only the words clash
  p.onMain(() => p.write('test/helpers/has.sh', 'has() { grep -qx "$1" product.txt *.lines 2>/dev/null || { cat *.lines | grep -qx "$1"; }; }\n'));
  p.product = (...lines) => {
    const own = lines.at(-1);
    const file = `${IDS.find((id) => own.startsWith(id))}.lines`;
    p.write(file, `${p.git('ls-files', file) ? p.read(file) : ''}${own}\n`);
    p.commit('Build');
  };
  IDS.forEach(change);
  assert.equal(p.godwit(['start', 'mvp']).code, 0);
  const together = p.godwit(['together', 'mvp']);
  assert.match(together.out, /settings, design-system: passed/, together.all);

  p.merge('settings');
  p.hub((h) => { h.pulls[0].state = 'closed'; h.pulls[1].mergeable = false; });
  p.git('switch', '-q', 'feature/design-system');
  assert.equal(p.status('design-system'), 'conflict 1');
  assert.match(p.next('design-system').out, /1\. godwit sync design-system/);
  assert.equal(p.godwit(['sync', 'design-system']).code, 0);
  for (const id of IDS) assert.match(p.read(INTENT), new RegExp(`### \`S-${id}-1\`[^#]*> Every visitor of ${id}\\.`));
  assert.equal(p.status('design-system'), 'unpushed 1'); // nothing to build or judge again
});

test('a merge that stopped at the words is finished, and one that stopped elsewhere is the builder\'s', () => {
  change('settings');
  change('design-system');
  p.merge('settings');
  p.git('switch', '-q', 'feature/design-system');
  assert.throws(() => p.git('merge', '-q', '--no-edit', 'origin/main'));
  assert.equal(p.status('design-system'), 'conflict 1');
  assert.match(p.next('design-system').out, /product\.txt[\s\S]*godwit:builder/);
  assert.match(p.godwit(['sync', 'design-system']).err, /product\.txt conflict too/);
  p.write('product.txt', 'settings-language\nsettings-time-zone\ndesign-system-tokens\n');
  p.git('add', 'product.txt');
  assert.match(p.next('design-system').out, /1\. godwit sync design-system/);
  assert.equal(p.godwit(['sync', 'design-system']).code, 0);
  assert.equal(p.status('design-system'), 'unbuilt 1');
});
