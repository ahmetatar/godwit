import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { example, makeGraphProject } from './graph-project.js';
import { makeProject, source } from './helpers.js';

/** The example graph with every feature merged, and a planning branch. */
let p;
beforeEach(() => {
  p = makeGraphProject();
  p.land(...Object.keys(example().nodes));
  p.git('switch', '-q', '--no-track', '-c', 'plan/enhancements', 'origin/main');
});
afterEach(() => p.cleanup());

const INTENT = 'docs/features/intent.md';
const GRAPH = 'docs/features/graph.json';
const specOf = (id) => `docs/features/${id}/spec.md`;
const ok = (r) => assert.equal(r.code, 0, r.all);
/** `state code` of the step the plan needs now. */
const turn = () => {
  const r = p.godwit(['next', '--plan']);
  return `${(r.out.split('\n')[0] || r.err).replace('the plan: ', '')} ${r.code}`;
};
const next = () => p.godwit(['next', '--plan']).all;
const say = (words, id = 'S-02') => p.write(INTENT, `${p.read(INTENT)}\n${source(id, words)}\n`);
const read = (input, id = '--intent') => p.godwit(['review', id], { input });
const check = () => p.godwit(['check', '--branch', 'plan/enhancements']);

/** The spec of a new feature, after the one of contact. */
const specFor = (id, uses = '') => p.read(specOf('contact')).replaceAll('contact-form', 'all').replaceAll('contact', id)
  .replace('## Contracts', `${uses && `## Uses\n\n${uses}\n\n`}## Contracts`);
function draft(id, { uses, ...node } = {}) {
  p.regraph((g) => {
    if (!g.phases.some((x) => x.id === 'enhancements')) g.phases.push({ id: 'enhancements', title: 'Customer enhancements', order: 3, features: [] });
    g.phases.at(-1).features.push(id);
    g.nodes[id] = { kind: 'feature', priority: 1, spec: specOf(id), areas: [id], units: ['all'], ...node };
  });
  p.write(specOf(id), specFor(id, uses));
  p.write(`test/acceptance/${id}/all.sh`, `. ./test/helpers/has.sh\nhas ${id}-all\n`);
  if (id !== 'export') p.tried(id); // that one gets an error before anybody tries its tests
}
const compare = (id, from, covers, more) => read({ criteria: [{ ac: 'AC-01', from: [from], covers: [covers], result: 'its line' }], ...more }, id);

test('a request on a shipped product goes from the words to a pull request that leaves the accepted work as it was', () => {
  p.git('switch', '-q', 'main');
  const start = p.godwit(['brief', 'plan']);
  assert.equal(start.code, 1);
  assert.match(start.out, /git switch --no-track -c plan\/<name> origin\/main/);
  p.git('switch', '-q', 'plan/enhancements');
  const brief = p.godwit(['brief', 'plan']);
  ok(brief);
  assert.match(brief.out, /as `S-02`[\s\S]*with order 3\.[\s\S]*- billing: Billing, complete[\s\S]*- contact \(mvp; feature; merged; areas: contact\): The contact feature\. Units: contact-form/);
  assert.doesNotMatch(brief.out, /Acceptance criteria|AC-0/);

  assert.equal(turn(), 'unsaid 1');
  say('Let customers save favorites and get price alerts for them.');
  assert.equal(turn(), 'unread 1');
  assert.match(next(), /godwit:reviewer agent with this prompt and nothing else: --intent/);
  ok(read({ expected: [{ title: 'Favorites are saved', from: ['S-02'], examples: 'one is there' }, { title: 'Price drops are told', from: ['S-02'], examples: '10 to 9' }] }));
  assert.equal(turn(), 'undrafted 1');

  draft('favorites', { uses: '- `authentication` the signed-in customer' });
  draft('price-alerts', { depends_on: ['favorites'], uses: '- `favorites` what a customer saved' });
  assert.equal(turn(), 'uncompared 1');
  assert.match(next(), /else: favorites\n[\s\S]*else: price-alerts\n/);
  ok(compare('favorites', 'S-02', 'E-02'));
  assert.equal(compare('price-alerts', 'S-02', 'E-03', { findings: [{ kind: 'gap', about: ['AC-01'], question: 'Is a drop of one cent told?' }], faults: [{ ac: 'AC-01', what: 'The test knows no price.' }] }).code, 2);
  assert.equal(turn(), 'faulty 1'); // what the planner can do by itself comes before the human
  p.write('test/acceptance/price-alerts/all.sh', `${p.read('test/acceptance/price-alerts/all.sh')}# 10 to 9\n`);
  assert.equal(turn(), 'untried 1');
  p.tried('price-alerts');
  assert.equal(turn(), 'unjoined 1');
  ok(read({ findings: [], faults: [] }, '--plan'));
  assert.equal(turn(), 'open 2');
  p.write(INTENT, `${p.read(INTENT)}\n${source('S-03', 'Yes, any drop.', 'F-price-alerts-1')}\n`);
  assert.equal(turn(), 'unread 1');
  ok(read({ expected: [] }));
  ok(compare('price-alerts', 'S-03', 'E-03'));

  assert.equal(turn(), 'unlocked 1');
  assert.match(next(), /1\. Commit all of the draft\.\n2\. godwit lock favorites\n3\. godwit lock price-alerts\n/);
  assert.equal(p.godwit(['pr', '--plan']).code, 1);
  p.commit('Draft');
  for (const id of ['favorites', 'price-alerts']) ok(p.godwit(['lock', id]));
  assert.equal(turn(), 'uncommitted 1');
  p.commit('Lock');
  assert.equal(turn(), 'unshown 1');
  ok(check());
  ok(p.godwit(['pr', '--plan']));
  assert.equal(turn(), 'waiting-for-ci 1');
  p.hub((h) => { h.logs[7] = 'no such unit\n'; });
  p.ci('failure');
  assert.match(next(), /ci-failed[\s\S]*no such unit/);
  p.ci('success');
  assert.equal(turn(), 'done 0');
  assert.match(next(), /\/godwit:run enhancements/);

  const [{ title, body, base }] = p.hub().pulls;
  assert.deepEqual([title, base], ['Plan: Customer enhancements', 'main']);
  assert.match(body, /> Let customers save favorites[\s\S]*You were asked: Is a drop of one cent told\?\n\n> Yes, any drop\./);
  assert.match(body, /\| E-02 Favorites are saved \| favorites: AC-01 \|\n\| E-03 Price drops are told \| price-alerts: AC-01 \|[\s\S]*<details>[\s\S]*- E-03: 10 to 9\n/);
  assert.doesNotMatch(body, /Expected at first/);
  assert.match(body, /New phase: Customer enhancements[\s\S]*The favorites feature \| all \| 1 \| authentication \| nothing in its phase \|\n.*The price-alerts feature \| all \| 1 \| favorites \| favorites \|/);
  assert.match(body, /6 approved features, 6 of them merged/);
  const touched = p.git('diff', '--name-only', 'origin/main', 'HEAD').split('\n');
  assert.deepEqual(touched.filter((f) => !/favorites|price-alerts/.test(f)), [GRAPH, INTENT, 'docs/features/review.md']);

  // another commit has to be shown too
  p.regraph((g) => { g.nodes.favorites.merge_policy = 'auto'; });
  p.commit('Policy');
  assert.equal(turn(), 'unshown 1');
  ok(p.godwit(['pr', '--plan']));
  assert.match(p.hub().pulls[0].body, /## Who merges\n\n- favorites: asks to be merged without you/);
});

test('the specs of a plan are read together, and what does not fit between them is settled before the lock', () => {
  say('Save favorites and export them.');
  ok(read({ expected: [{ title: 'Saved', from: ['S-02'], examples: 'one is there' }, { title: 'Exported', from: ['S-02'], examples: 'one row' }] }));
  assert.equal(p.godwit(['brief', 'reviewer', '--plan', 'contact']).code, 64);
  draft('favorites', { uses: '- `authentication` the signed-in customer' });
  draft('report', { depends_on: ['favorites'], uses: '- `favorites` the list' });
  ok(compare('favorites', 'S-02', 'E-02'));
  ok(compare('report', 'S-02', 'E-03'));
  assert.match(next(), /unjoined[\s\S]*godwit:reviewer agent with this prompt and nothing else: --plan/);
  const brief = p.godwit(['brief', 'reviewer', '--plan']);
  ok(brief);
  assert.match(brief.out, /favorites\/spec\.md: feature work of phase enhancements[\s\S]*report\/spec\.md: .*after favorites[\s\S]*merged and settled:\n\n- docs\/features\/authentication\/spec\.md\n/);

  const fault = { features: ['favorites', 'report'], what: 'One lists by name, the other expects ids.' };
  const question = { kind: 'gap', about: ['report'], question: 'Does the report have a favorite that is sold out?' };
  assert.match(read({ findings: [], faults: [{ ...fault, features: ['basket'] }] }, '--plan').err, /faults: there is no basket/);
  assert.match(read({ findings: [] }, '--plan').err, /with empty lists when there is nothing/);
  assert.equal(read({ findings: [question], faults: [fault] }, '--plan').code, 1);
  assert.match(next(), /faulty\n- favorites, report: One lists by name/);
  assert.match(read({ findings: [], faults: [] }, '--plan').err, /there is nothing to review now/);

  // a change of either spec is read again, and the question is still there
  p.write(specOf('report'), p.read(specOf('report')).replace('One line for each unit.', 'One line for each name.'));
  assert.equal(turn(), 'uncompared 1');
  ok(compare('report', 'S-02', 'E-03'));
  assert.equal(turn(), 'unjoined 1');
  const r = read({ findings: [], faults: [] }, '--plan');
  assert.equal(r.code, 2);
  assert.match(r.out, /open\n- F-01 \(gap\): Does the report have a favorite that is sold out\?/);
  assert.equal(turn(), 'open 2');
  p.write(INTENT, `${p.read(INTENT)}\n${source('S-03', 'Yes.', 'F-01')}\n`);
  assert.equal(turn(), 'unread 1');
  ok(read({ expected: [] }));
  assert.equal(turn(), 'unlocked 1');

  p.commit('Draft');
  for (const id of ['favorites', 'report']) ok(p.godwit(['lock', id]));
  p.commit('Lock');
  ok(check());
  p.regraph((g) => { delete g.nodes.report.depends_on; g.nodes.favorites.kind = 'shared'; });
  p.commit('Another order');
  assert.match(check().err, /the plan: the specs that are not built yet were not read together as they are now/);
});

test('a plan that touches what is accepted, or the product, is refused here and by CI', () => {
  say('Save favorites.');
  ok(read({ expected: [{ title: 'Favorites are saved', from: ['S-02'], examples: 'one is there' }] }));
  draft('favorites');
  ok(compare('favorites', 'S-02', 'E-02'));
  p.commit('Draft');
  ok(p.godwit(['lock', 'favorites']));
  p.commit('Lock');
  const good = p.git('rev-parse', 'HEAD');
  ok(check());
  const graph = (change) => () => p.regraph(change);
  const evidence = 'docs/features/contact/evidence/002-verdicts-x.json';
  const wrongs = [
    [() => p.write('product.txt', 'more\n'), /product\.txt does not belong in a plan/],
    [() => p.write('test/acceptance/contact/contact-form.sh', 'true\n'), /contact-form\.sh belongs to contact, which is merged: \/godwit:change contact/],
    [() => p.write(evidence, `${p.read(evidence)} `), /002-verdicts-x\.json belongs to contact/],
    [graph((g) => { g.nodes.contact.areas = ['mail']; }), /node contact is merged and was changed/],
    [graph((g) => { g.phases[1].features.push('favorites'); g.phases.pop(); }), /phase billing is complete and was changed/],
    [graph((g) => { g.phases.unshift(g.phases.pop()); g.phases.forEach((x, i) => { x.order = i + 1; }); }), /phase enhancements is new and comes before mvp/],
  ];
  for (const [change, reason] of wrongs) {
    change();
    assert.equal(turn(), 'unusable 1');
    assert.match(next(), reason);
    p.commit('Wrong');
    assert.match(check().err, reason);
    p.git('reset', '-q', '--hard', good);
  }
});

test('words that change an accepted feature are a change, not a plan', () => {
  say('Make the lines upper case.');
  ok(read({ expected: [{ title: 'Upper case', from: ['S-02'], examples: 'A' }], left_out: [{ expected: 'E-01', by: 'S-02', why: 'They change.' }] }));
  assert.equal(turn(), 'not-a-plan 1');
  assert.match(next(), /\/godwit:change contact[\s\S]*git checkout origin\/main -- docs\/features\/intent\.md docs\/features\/review\.md/);
  p.git('checkout', 'origin/main', '--', INTENT, 'docs/features/review.md');
  assert.equal(turn(), 'unsaid 1');
});

test('what a spec uses has to be merged before it', () => {
  say('Save favorites and export them.');
  ok(read({ expected: [{ title: 'Both', from: ['S-02'], examples: 'one is there' }] }));
  draft('favorites');
  for (const [node, reason] of [
    [{ uses: '- `favorites` the list' }, /export: its spec uses favorites, which need not be merged before it: name it in depends_on/],
    [{ uses: '- `basket` the list' }, /uses basket, which has no node/],
    [{ kind: 'shared', uses: '- `favorites` the list' }, /it is feature work of phase enhancements, so one of the two has to move/],
  ]) {
    const before = p.read(GRAPH);
    draft('export', node);
    assert.match(next(), reason);
    p.write(GRAPH, before);
  }
  draft('export', { uses: '- `favorites` the list', depends_on: ['favorites'] });
  assert.equal(turn(), 'untried 1');
  assert.match(next(), /export: nobody tried whether[\s\S]*godwit trial export <folder>/);
});

test('an approved feature that is not merged can be revised or taken out, and is locked again', () => {
  p.onMain(() => p.git('rm', '-rq', 'docs/features/invoices/evidence'));
  assert.equal(turn(), 'outdated 1');
  p.git('merge', '-q', '--no-edit', 'origin/main');
  say('Invoices go by mail.');
  ok(read({ expected: [{ title: 'By mail', from: ['S-02'], examples: 'one mail' }] }));
  p.write(specOf('invoices'), p.read(specOf('invoices')).replace('A visitor uses it.', 'It is mailed.'));
  assert.match(next(), /uncompared[\s\S]*else: invoices\n/);
  ok(read({ criteria: [{ ac: 'AC-01', from: ['S-01', 'S-02'], covers: ['E-01', 'E-02'], result: 'its line' }] }, 'invoices'));
  assert.match(next(), /unlocked[\s\S]*1\. godwit lock invoices\n/);
  ok(p.godwit(['lock', 'invoices']));
  p.commit('Lock');
  ok(check());
  ok(p.godwit(['pr', '--plan']));
  assert.match(p.hub().pulls[0].body, /Changed since you approved them, and not merged yet[\s\S]*The invoices feature/);

  p.regraph((g) => { g.phases.pop(); delete g.nodes.invoices; });
  assert.match(next(), /docs\/features\/invoices is still there, and invoices is not in the graph/);
});

test('a plan on an older base takes that in first, and a first plan starts from nothing', () => {
  p.onMain(() => p.write('product.txt', 'more\n'));
  assert.equal(turn(), 'outdated 1');
  assert.equal(p.godwit(['next', '--plan', 'contact']).code, 64);

  const empty = makeProject();
  try {
    empty.git('switch', '-q', '-c', 'plan/first');
    const brief = empty.godwit(['brief', 'plan']);
    ok(brief);
    assert.match(brief.out, /first plan of this product[\s\S]*as `S-01`[\s\S]*with order 1\./);
    assert.match(empty.godwit(['next', '--plan']).out, /the plan: missing\n/);
  } finally {
    empty.cleanup();
  }
});
