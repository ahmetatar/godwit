import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSpec } from '../src/docs.js';
import { dependenciesOf, parseGraph, unitProblems } from '../src/graph.js';
import { example } from './graph-project.js';
import { spec } from './helpers.js';

const errorsOf = (change) => {
  const graph = example();
  change(graph);
  return parseGraph(JSON.stringify(graph)).errors;
};

test('the example is valid, and gives the work in its order: phase, shared first, priority', () => {
  const { errors, nodes } = parseGraph(JSON.stringify(example()));
  assert.deepEqual(errors, []);
  assert.deepEqual(nodes.map((n) => `${n.phase} ${n.id}`), ['mvp settings', 'mvp design-system', 'mvp authentication', 'mvp public-catalog', 'mvp contact', 'billing invoices']);
});

test('priority decides before the place in the phase, and the place breaks a tie', () => {
  const graph = example();
  graph.phases[0].features = ['contact', 'public-catalog', 'authentication', 'design-system', 'settings'];
  graph.nodes['public-catalog'].priority = 3;
  assert.deepEqual(parseGraph(JSON.stringify(graph)).nodes.map((n) => n.id), ['settings', 'design-system', 'authentication', 'contact', 'public-catalog', 'invoices']);
});

test('a feature depends on what it names and on what that depends on; two ways to one feature are no circle', () => {
  const graph = example();
  graph.nodes.authentication.depends_on = ['public-catalog', 'contact'];
  graph.nodes['public-catalog'].depends_on = ['contact'];
  const { errors, nodes } = parseGraph(JSON.stringify(graph));
  assert.deepEqual(errors, []);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  assert.deepEqual(['authentication', 'public-catalog', 'contact'].map((id) => dependenciesOf(byId, id)), [['contact', 'public-catalog'], ['contact'], []]);
});

test('a node without a merge policy is manual', () => {
  const { nodes } = parseGraph(JSON.stringify(example()));
  assert.deepEqual(nodes.filter((n) => n.merge_policy === 'auto').map((n) => n.id), ['public-catalog']);
  assert.equal(nodes.find((n) => n.id === 'contact').merge_policy, 'manual');
});

const refused = [
  ['another version', (g) => { g.version = 2; }, /version must be 1/],
  ['a missing field', (g) => { delete g.nodes.contact.areas; }, /^node contact has no areas$/],
  ['an unknown field of the graph', (g) => { g.progress = {}; }, /^the graph has an unknown field progress$/],
  ['an unknown field of a phase', (g) => { g.phases[1].status = 'open'; }, /^phase billing has an unknown field status$/],
  ['an unknown field of a node', (g) => { g.nodes.contact.depends = ['settings']; }, /^node contact has an unknown field depends$/],
  ['an unknown kind', (g) => { g.nodes.contact.kind = 'core'; }, /kind must be shared or feature/],
  ['an unknown merge policy', (g) => { g.nodes.contact.merge_policy = 'automatic'; }, /merge_policy must be manual or auto/],
  ['an id that is not one', (g) => { g.phases[0].id = 'The MVP'; }, /phase number 1: id must be an id/],
  ['an empty phase', (g) => { g.phases[1].features = []; }, /phase billing: features must be a list/],
  ['a feature twice in one phase', (g) => { g.phases[1].features.push('invoices'); }, /phase billing: features must be a list of feature ids, each once/],
  ['a feature in two phases', (g) => { g.phases[1].features.push('contact'); }, /^contact is in more than one phase$/],
  ['a member without a node', (g) => { delete g.nodes.contact; }, /^contact is in a phase and has no node$/],
  ['a node in no phase', (g) => { g.phases[0].features.pop(); }, /^node contact is in no phase$/],
  ['two phases with one id', (g) => { g.phases[1].id = 'mvp'; }, /^more than one phase is called mvp$/],
  ['an id that is a phase and a feature', (g) => { g.phases[1].id = 'contact'; }, /^contact is both a phase and a feature/],
  ['two phases with one order', (g) => { g.phases[1].order = 1; }, /^phase billing: order must be above 1/],
  ['phases out of order', (g) => { g.phases.reverse(); }, /^phase mvp: order must be above 2/],
  ['a budget of nothing', (g) => { g.phases[0].budget_minutes = 0; }, /budget_minutes must be a whole number above 0/],
  ['a node budget above that of its phase', (g) => { g.nodes.invoices.budget_minutes = 91; }, /^node invoices: budget_minutes must not be above the 90 of its phase$/],
  ['the spec of another feature', (g) => { g.nodes.contact.spec = 'docs/features/settings/spec.md'; }, /^node contact: spec must be docs\/features\/contact\/spec.md$/],
  ['a unit twice', (g) => { g.nodes.settings.units = ['language', 'language']; }, /node settings: units must be a list of unit ids, each once/],
  ['no dependencies as an empty list', (g) => { g.nodes.contact.depends_on = []; }, /^node contact: depends_on must be a list of feature ids, each once/],
  ['a dependency that is no list', (g) => { g.nodes.contact.depends_on = 'authentication'; }, /^node contact: depends_on must be a list/],
  ['a dependency that is no id', (g) => { g.nodes.contact.depends_on = ['The login']; }, /^node contact: depends_on must be a list .* each is an id/],
  ['a dependency twice', (g) => { g.nodes.contact.depends_on = ['authentication', 'authentication']; }, /^node contact: depends_on must be a list of feature ids, each once/],
  ['a dependency without a node', (g) => { g.nodes.contact.depends_on = ['login']; }, /^node contact: it depends on login, which has no node$/],
  ['a feature that depends on itself', (g) => { g.nodes.contact.depends_on = ['contact']; }, /^node contact: it depends on itself$/],
  ['a dependency in an earlier phase', (g) => { g.nodes.invoices.depends_on = ['contact']; }, /^node invoices: it depends on contact of phase mvp, and only/],
  ['a dependency in a later phase', (g) => { g.nodes.contact.depends_on = ['invoices']; }, /^node contact: it depends on invoices of phase billing, and only/],
  ['shared work that depends on a feature', (g) => { g.nodes.settings.depends_on = ['contact']; }, /^node settings: it is shared work and depends on contact, which is feature work/],
  ['a feature that depends on shared work', (g) => { g.nodes.contact.depends_on = ['settings']; }, /^node contact: it is feature work and depends on settings, which is shared work/],
  ['a circle of two', (g) => { g.nodes.settings.depends_on = ['design-system']; g.nodes['design-system'].depends_on = ['settings']; }, /^these depend on each other in a circle: settings -> design-system -> settings$/],
  ['a circle that others lead to', (g) => {
    g.phases[0].features.push('bookings');
    g.nodes.bookings = { ...g.nodes.contact, spec: 'docs/features/bookings/spec.md', depends_on: ['authentication'] };
    g.nodes.authentication.depends_on = ['public-catalog'];
    g.nodes['public-catalog'].depends_on = ['contact'];
    g.nodes.contact.depends_on = ['public-catalog'];
  }, /^these depend on each other in a circle: public-catalog -> contact -> public-catalog$/],
];
for (const [what, change, message] of refused) {
  test(`refused: ${what}`, () => {
    const errors = errorsOf(change);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], message);
  });
}

test('a time limit is optional, for a phase and for a node', () => {
  assert.deepEqual(errorsOf((g) => { delete g.phases[1].budget_minutes; g.nodes.invoices.budget_minutes = 500; }), []);
});

test('a node budget may be the whole of its phase', () => {
  assert.deepEqual(errorsOf((g) => { g.nodes.invoices.budget_minutes = 90; }), []);
});

test('a key that is there twice is refused, though JSON.parse takes the last one', () => {
  const twice = JSON.stringify(example()).replace('"nodes":{', '"nodes":{"contact":{},');
  assert.deepEqual(parseGraph(twice).errors, ['the key contact is there twice in one object']);
  // the same key in two objects, and a text that looks like one, are fine
  assert.deepEqual(errorsOf((g) => { g.product = '{"a": 1, "a": 2}'; }), []);
});

test('what is not JSON, or not an object, is refused', () => {
  assert.match(parseGraph('{').errors[0], /^is not JSON/);
  assert.deepEqual(parseGraph('[]').errors, ['the graph must be an object']);
  assert.deepEqual(parseGraph('null').errors, ['the graph must be an object']);
});

test('the spec lists the units of the graph in its order; one from before that section need not', () => {
  const list = (...units) => parseSpec(spec('orders').replace(/- `all` .*/, units.map((u) => `- \`${u}\` does ${u}`).join('\n')));
  const listed = (s) => unitProblems({ id: 'orders', units: ['all', 'print'] }, s).filter((e) => e.includes('lists'));
  assert.deepEqual(list('all', 'print').units, ['all', 'print']);
  assert.deepEqual(listed(list('all', 'print')), []);
  assert.deepEqual(listed(list('print', 'all')), ['orders: its spec lists the units print, all, and the graph has all, print']);
  assert.match(parseSpec(spec('orders').replace(/- `all` .*/, '- all of it')).errors[0], /expected a value in backticks/);
  const old = parseSpec(spec('orders').replace(/## Units\n\n.*\n\n/, ''));
  assert.deepEqual([old.errors, old.units, listed(old)], [[], null, []]);
});

test('each AC names one of the units, and each unit has an AC', () => {
  const parsed = parseSpec(spec('orders').replace('- **Unit:** `all`', '- **Unit:** `speed`'));
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(unitProblems({ id: 'orders', units: ['all', 'print'] }, parsed), [
    'orders: its spec lists the units all, and the graph has all, print',
    'orders: AC-01 belongs to speed, which is not one of its units',
    'orders: its unit print has no AC',
  ]);
});
