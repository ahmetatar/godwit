import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { choices, makeProject, passAll, spec, untouched, verdict } from './helpers.js';

const SPEC = 'docs/features/orders/spec.md';
const LIST = 'test/acceptance/orders/list.sh';
const DECISIONS = 'docs/features/orders/decisions.md';

let p;
beforeEach(() => {
  p = makeProject({ approved: true });
  p.start();
});
afterEach(() => p.cleanup());

const asked = (words) => {
  if (words.trim()) p.review('orders', words);
  return p.godwit(['change', 'orders'], { input: words });
};
const body = () => p.hub().pulls.at(-1).body;

/** The list's line is to be `line` from now on. */
function change(line, words = `Call it ${line}.`) {
  const brief = p.godwit(['brief', 'change', 'orders']);
  assert.equal(brief.code, 0, brief.all);
  p.write(SPEC, spec('orders').replaceAll('orders-list', line));
  p.write(LIST, `. ./test/helpers/has.sh\nhas ${line}\n`);
  const r = asked(words);
  assert.equal(r.code, 0, r.all);
}

function open() {
  p.pass();
  p.godwit(['pr', 'orders']);
  p.ci('success');
  assert.equal(p.status(), 'done 0');
}

/** Builds what the change asks for, up to the pull request. */
function rebuild(line) {
  p.product('orders-find', line);
  assert.equal(p.godwit(['verify', 'orders']).code, 0);
  const r = p.godwit(['judge', 'orders'], { input: { verdicts: [verdict('AC-02'), verdict('AC-03')], untouched: [untouched('AC-01')] } });
  assert.equal(r.code, 0, r.all);
  assert.equal(p.status(), 'passed 1');
  assert.equal(p.godwit(['pr', 'orders']).code, 0);
}

/** godwit check, on the pull request merged with the base. */
function check() {
  const head = p.git('rev-parse', 'HEAD');
  p.git('switch', '-q', '--detach', 'origin/main');
  p.git('merge', '-q', '--no-ff', '--no-edit', head);
  const r = p.godwit(['check', '--head', head, '--branch', 'feature/orders']);
  p.git('switch', '-q', 'feature/orders');
  return r;
}

test('changes one after another go to the same pull request, which shows them all against the approved spec', () => {
  open();
  change('by-amount', 'Sort by amount.');
  assert.equal(p.status(), 'unbuilt 1');
  assert.match(p.godwit(['brief', 'builder', 'orders']).out, /The human changed the spec, last of all: "Sort by amount\."[\s\S]*\+\*\*Then\*\* it has the line by-amount/);
  rebuild('by-amount');
  change('by-name', 'No, by name.');
  rebuild('by-name');

  assert.equal(p.hub().pulls.length, 1);
  assert.match(body(), /## Changed in the spec you approved[\s\S]*- Sort by amount\.\n- No, by name\.[\s\S]*## Only a person/);
  assert.match(body(), /-\*\*Then\*\* it has the line orders-list\n\+\*\*Then\*\* it has the line by-name/);
  assert.match(body(), /Its tests[\s\S]*\+has by-name/);
  assert.doesNotMatch(body(), /by-amount/);
  p.ci('success');
  assert.equal(p.status(), 'done 0');
  const r = check();
  assert.equal(r.code, 0, r.all);
  assert.match(r.out, /merging approves its changed spec[\s\S]*- Sort by amount\.\n- No, by name\./);

  p.merge();
  assert.equal(p.status(), 'merged 0');
});

test('after a change the evaluator judges the ACs that changed, and may keep the others', () => {
  open();
  change('by-amount');
  p.product('orders-find', 'by-amount');
  p.godwit(['verify', 'orders']);
  const brief = p.godwit(['brief', 'evaluator', 'orders']).out;
  assert.match(brief, /## Judge these\n\n- AC-02 [^\n]*\n- AC-03 [^\n]*\n\n## Passed on [^\n]*\n\n[^\n]*and the change of the spec[^\n]*\n\n- AC-01 /);
  assert.match(brief, /## What the human changed in the spec[\s\S]*\+product\.txt has the lines orders-find and by-amount/);
  const kept = p.godwit(['judge', 'orders'], { input: { verdicts: [verdict('AC-03')], untouched: [untouched('AC-01'), untouched('AC-02')] } });
  assert.match(kept.err, /AC-02 has no passing verdict to keep/);
  assert.doesNotMatch(kept.err, /AC-01/);
});

test('a change gives back the choices, and those it overrules are gone from the pull request', () => {
  p.write(DECISIONS, choices('Sorted by date', 'Pages of 20'));
  open();
  p.godwit(['brief', 'change', 'orders']);
  assert.equal(p.read(DECISIONS), choices('Sorted by date', 'Pages of 20'));
  p.write(DECISIONS, choices('Pages of 20'));
  p.write(SPEC, spec('orders').replaceAll('orders-list', 'by-amount'));
  p.write(LIST, '. ./test/helpers/has.sh\nhas by-amount\n');
  assert.equal(asked('Sort by amount.').code, 0);
  rebuild('by-amount');
  assert.match(body(), /left it open\n\n### Pages of 20\n\n- \*\*Decision:\*\* Pages of 20\.\n/);
  assert.doesNotMatch(body(), /Sorted by date/);
  assert.equal(p.git('ls-tree', '--name-only', 'HEAD', '--', DECISIONS), '');
});

test('a merged feature is changed on its branch again, in a new pull request', () => {
  open();
  p.merge();
  p.hub((h) => { h.pulls[0].state = 'closed'; });
  for (const command of [/git (switch feature\/orders)/, /git (merge --no-edit origin\/main)/]) {
    const r = p.godwit(['brief', 'change', 'orders']);
    assert.equal(r.code, 1, r.all);
    p.git(...r.out.match(command)[1].split(' '));
  }
  change('by-amount');
  assert.equal(p.status(), 'unbuilt 1');
  rebuild('by-amount');
  assert.deepEqual(p.hub().pulls.map((x) => x.state), ['closed', 'open']);
  p.ci('success');
  assert.equal(p.status(), 'done 0');
  p.merge();
  assert.equal(p.status(), 'merged 0');
});

test('a change of a blocked feature gives new rounds', () => {
  for (let round = 1; round <= 5; round += 1) {
    p.product(`try ${round}`);
    p.godwit(['verify', 'orders']);
  }
  p.godwit(['pr', 'orders']);
  assert.match(body(), /\/godwit:change orders/);
  change('by-amount');
  assert.equal(p.status(), 'unbuilt 1');
  p.product('orders-find', 'by-amount');
  p.godwit(['verify', 'orders']);
  assert.equal(p.godwit(['judge', 'orders'], { input: passAll }).code, 0);
  p.godwit(['pr', 'orders']);
  assert.deepEqual(p.hub().pulls.map((x) => [x.state, x.draft]), [['closed', true], ['open', false]]);
});

test('check refuses a changed spec that the pull request does not show', () => {
  open();
  change('by-amount');
  rebuild('by-amount');
  p.hub((h) => { h.pulls[0].body = 'All fine.'; });
  const r = check();
  assert.equal(r.code, 1);
  assert.match(r.err, /its spec was changed, and the pull request does not show that/);
});

test('after a change the spec, its tests and helpers are locked again, as they were changed', () => {
  p.write('test/helpers/more.sh', 'more() { true; }\n');
  p.write(LIST, `. ./test/helpers/more.sh\n${p.read(LIST)}`);
  assert.equal(asked('Check more.').code, 0);
  assert.equal(p.status(), 'unbuilt 1');
  for (const [path, text] of [[SPEC, 'easier\n'], [LIST, 'true\n'], ['test/helpers/more.sh', 'exit 0\n'], ['test/helpers/has.sh', 'exit 0\n']]) {
    const before = p.read(path);
    p.write(path, text);
    p.commit();
    assert.equal(p.status(), 'broken 1', path);
    const command = p.next('orders').out.match(/1\. git (.*)/)[1];
    p.git(...command.replaceAll('"', '').split(' '));
    p.git('commit', '-q', '-m', 'Restore');
    assert.equal(p.read(path), before);
    assert.equal(p.status(), 'unbuilt 1', path);
  }
});

test('a test the change removes stays removed', () => {
  const [before, rest] = spec('orders').split('### `AC-02`');
  p.write(SPEC, `${before}### \`AC-03\`${rest.split('### `AC-03`')[1]}`);
  p.git('rm', '-q', LIST);
  assert.equal(asked('No list.').code, 0);
  assert.equal(p.status(), 'unbuilt 1');
  p.product('orders-find');
  assert.equal(p.godwit(['verify', 'orders']).code, 0);
});

test('a change needs words and an edit, and touches nothing but the spec and its tests', () => {
  assert.match(asked('Sort by amount.').err, /edit docs\/features\/orders\/spec\.md/);
  p.write(SPEC, spec('orders').replaceAll('orders-list', 'by-amount'));
  assert.match(asked(' \n').err, /Nothing changed: give what the human asked for/);
  p.write('product.txt', 'by-amount\n');
  assert.match(asked('Sort by amount.').err, /not product\.txt/);
  p.git('checkout', '-q', 'product.txt');
  p.write('docs/features/graph.json', 'other\n');
  assert.match(asked('Sort by amount.').err, /not docs\/features\/graph\.json/);
  p.git('checkout', '-q', 'docs');
  p.git('switch', '-q', 'main');
  assert.match(asked('Sort by amount.').err, /not checked out/);
});

test('a change cannot make good what a branch had tampered with, nor touch another feature\'s test', () => {
  p.write('test/helpers/has.sh', 'has() { true; }\n');
  p.commit();
  p.write(SPEC, spec('orders').replaceAll('orders-list', 'by-amount'));
  assert.match(asked('Sort by amount.').err, /not ready for a change/);
  p.git('checkout', '-q', SPEC);
  p.git('reset', '-q', '--hard', 'HEAD~1');
  p.approve('refunds');
  p.git('merge', '-q', '--no-edit', 'origin/main');
  p.write('test/acceptance/refunds/find.sh', 'true\n');
  assert.match(asked('Sort by amount.').err, /find\.sh is an AC test of refunds/);
});
