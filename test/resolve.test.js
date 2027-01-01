import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeGraphProject } from './graph-project.js';

let p;
beforeEach(() => { p = makeGraphProject(); });
afterEach(() => p.cleanup());

const node = (id) => p.graph('--feature', id).nodes[0];

test('only shared work of the first phase can start, and the others say what they wait for', () => {
  const { nodes, revision, base } = p.graph();
  assert.deepEqual(nodes.filter((n) => n.can_start).map((n) => n.id), ['settings', 'design-system']);
  const reasons = Object.fromEntries(nodes.map((n) => [n.id, n.reasons]));
  assert.deepEqual(reasons.settings, []);
  assert.deepEqual(reasons.contact, ['shared work comes first, and these are not merged: settings, design-system']);
  assert.deepEqual(reasons.invoices, ['phase mvp comes first, and these are not merged: settings, design-system, authentication, public-catalog, contact']);
  assert.equal(base, p.git('rev-parse', 'origin/main'));
  assert.equal(revision, p.git('rev-parse', 'origin/main~1')); // the plan, not the locks after it
  assert.ok(nodes.every((n) => n.can_merge === false));
});

test('each merge opens what waited for it: shared work, then the phase', () => {
  p.land('settings');
  assert.deepEqual(p.eligible(), ['design-system']);
  p.land('design-system');
  assert.deepEqual(p.eligible(), ['authentication', 'public-catalog', 'contact']);
  p.land('authentication', 'public-catalog');
  assert.deepEqual(p.eligible(), ['contact']);
  assert.deepEqual(node('invoices').reasons, ['phase mvp comes first, and these are not merged: contact']);
  p.land('contact');
  assert.deepEqual(p.eligible(), ['invoices']);
  p.land('invoices');
  assert.deepEqual(p.graph().phases.map((phase) => [phase.id, phase.merged, phase.accepted]), [['mvp', 5, true], ['billing', 1, true]]);
});

test('shared work waits for the shared work it depends on, and the features for all of it', () => {
  p.onMain(() => p.regraph((g) => { g.nodes.settings.depends_on = ['design-system']; })); // settings has the better priority
  assert.deepEqual(p.eligible(), ['design-system']);
  assert.deepEqual(node('settings').reasons, ['what it depends on comes first, and these are not merged: design-system']);
  assert.deepEqual(node('settings').depends_on, ['design-system']);
  p.land('design-system');
  assert.deepEqual(p.eligible(), ['settings']);
  assert.deepEqual(node('contact').reasons, ['shared work comes first, and these are not merged: settings']);
});

test('a feature waits for each one it depends on, and for no other', () => {
  p.onMain(() => p.regraph((g) => { g.nodes.authentication.depends_on = ['public-catalog', 'contact']; }));
  p.land('settings', 'design-system');
  assert.deepEqual(p.eligible(), ['public-catalog', 'contact']);
  assert.deepEqual(node('authentication').reasons, ['what it depends on comes first, and these are not merged: public-catalog, contact']);
  p.land('contact');
  assert.deepEqual(p.eligible(), ['public-catalog']);
  assert.deepEqual(node('authentication').reasons, ['what it depends on comes first, and these are not merged: public-catalog']);
  p.land('public-catalog');
  assert.deepEqual(p.eligible(), ['authentication']);
});

test('a feature at the end of a chain waits for the whole chain, also when only its start was approved again', () => {
  p.onMain(() => p.regraph((g) => {
    g.nodes['public-catalog'].depends_on = ['authentication'];
    g.nodes.contact.depends_on = ['public-catalog'];
  }));
  p.land('settings', 'design-system');
  assert.deepEqual(node('contact').reasons, ['what it depends on comes first, and these are not merged: authentication, public-catalog']);
  p.land('authentication', 'public-catalog');
  assert.deepEqual(p.eligible(), ['contact']);
  p.onMain(() => p.godwit(['lock', 'authentication']));
  assert.deepEqual(p.eligible(), ['authentication']);
  assert.deepEqual(node('contact').reasons, ['what it depends on comes first, and these are not merged: authentication']);
});

test('an implementation counts only for the approval it was made for', () => {
  p.land('settings', 'design-system');
  p.git('switch', '-q', 'main');
  p.godwit(['lock', 'settings']); // a new approval of the same spec
  p.commit('Approve again');
  p.git('push', '-q', 'origin', 'main');
  assert.deepEqual(p.eligible(), ['settings']);
});

test('a branch takes in shared work that was approved and built again', () => {
  p.land('settings', 'design-system');
  p.begin('contact');
  assert.equal(node('contact').next_action, 'build');
  p.git('switch', '-q', 'main');
  p.godwit(['lock', 'settings']);
  p.commit('Approve again');
  p.land('settings');
  assert.equal(node('contact').next_action, 'merge_base');
  assert.match(node('contact').reasons[0], /what comes before it: settings$/);
});

test('an implementation whose last verdict failed, or that lacks a unit, does not count', () => {
  p.land('settings', 'design-system');
  const dir = 'docs/features/settings/evidence';
  const whole = p.read(`${dir}/002-verdicts-x.json`);
  const last = (change) => {
    const record = JSON.parse(whole);
    change(record);
    p.write(`${dir}/003-verdicts-y.json`, JSON.stringify(record));
    p.commit('Judge again');
    p.git('push', '-q', 'origin', 'main');
    return p.eligible();
  };
  assert.deepEqual(last((r) => { r.acs[1].verdict = 'fail'; }), ['settings']);
  assert.deepEqual(last((r) => { r.units = ['language']; r.acs.pop(); }), ['settings']);
  assert.deepEqual(last(() => {}), ['authentication', 'public-catalog', 'contact']);
});

test('while the base fails its own check nothing can start', () => {
  p.ci('failure');
  const { nodes } = p.graph();
  assert.deepEqual(nodes.filter((n) => n.can_start), []);
  assert.match(nodes[0].reasons[0], /^godwit check fails on origin\/main itself \(\w{12}, https:\/\/ci\/godwit check\)$/);
  p.ci('success');
  assert.deepEqual(p.eligible(), ['settings', 'design-system']);
});

test('views are cut from the whole graph, and print as text too', () => {
  assert.deepEqual(p.graph('--phase', 'billing').nodes, p.graph().nodes.filter((n) => n.phase === 'billing'));
  assert.match(p.godwit(['graph']).out, /MVP \(mvp\): 0 of 5 merged, 240 of 240 minutes left\nsettings +eligible; next: start\n/);
  assert.match(p.godwit(['graph', '--summary']).out, /All: 4 waiting, 2 eligible\n/);
  assert.match(p.godwit(['graph', '--blocked']).out, /None\.\n$/);
  assert.equal(p.godwit(['graph', '--feature', 'nothing']).code, 2);
  assert.equal(p.godwit(['graph', '--eligible', '--blocked']).code, 64);
  assert.equal(p.godwit(['graph', 'mvp']).code, 64);
});

test('nothing is asked of GitHub for a merged feature, and pull requests are listed together', () => {
  p.land('settings', 'design-system', 'authentication');
  p.begin('contact');
  p.begin('public-catalog');
  p.hub((h) => {
    h.calls = [];
    // more than one page of them, and a fork's with the name of a branch here
    h.pulls = Array.from({ length: 100 }, (_, i) => ({ number: i + 1, branch: `other-${i}`, state: 'open' }));
    h.pulls.push({ number: 101, branch: 'feature/contact', state: 'open', owner: 'stranger' }, { number: 102, branch: 'feature/public-catalog', state: 'open' });
  });
  const prs = Object.fromEntries(p.graph().nodes.map((n) => [n.id, n.pr]));
  assert.equal(prs.contact, null);
  assert.equal(prs['public-catalog'], 'https://hub/pull/102');
  const { calls } = p.hub();
  assert.deepEqual(calls.filter((c) => c.includes('/pulls')), [1, 2].map((page) => `GET repos/acme/shop/pulls?state=open&per_page=100&page=${page}`));
  // the base's own check, once for the two that are to be built
  const base = p.git('rev-parse', 'origin/main');
  assert.deepEqual(calls.filter((c) => !c.includes('/pulls')), ['check-runs', 'status'].map((what) => `GET repos/acme/shop/commits/${base}/${what}?per_page=100`));
});

test('a graph that is wrong, or cannot be read, permits nothing', () => {
  const refusal = () => {
    const r = p.godwit(['graph', '--eligible']);
    assert.equal(r.code, 2);
    assert.equal(r.out, '');
    return r.err;
  };
  p.git('rm', '-q', 'docs/features/contact/lock.json');
  p.write('docs/features/invoices/spec.md', p.read('docs/features/invoices/spec.md').replace('**Unit:** `issue`', '**Unit:** `refund`'));
  p.commit('Break the plan');
  assert.deepEqual(p.eligible(), ['settings', 'design-system']); // only origin's base counts
  p.git('push', '-q', 'origin', 'main');
  assert.match(refusal(), /docs\/features\/contact\/lock.json is not in origin\/main\n- invoices: AC-01 belongs to refund, which is not one of its units\n- invoices: its unit issue has no AC/);
  p.git('reset', '-q', '--hard', 'HEAD~1');
  p.git('push', '-q', '-f', 'origin', 'main');
  p.hub((h) => { h.down = 'Bad credentials (HTTP 401)'; });
  assert.match(refusal(), /GitHub did not answer/);
  p.git('remote', 'set-url', 'origin', `${p.home}/gone/shop.git`);
  assert.match(refusal(), /origin does not answer/);
});
