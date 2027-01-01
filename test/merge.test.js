import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeGraphProject } from './graph-project.js';
import { choices, makeProject } from './helpers.js';

const AUTO = 'public-catalog'; // the one feature of the example that may merge by itself

let p;
beforeEach(() => {
  p = makeGraphProject();
  p.land('settings', 'design-system', 'authentication');
});
afterEach(() => p.cleanup());

const body = (n = 0) => p.hub().pulls[n].body;

test('a pull request says whether it would merge by itself, and every reason against it', () => {
  p.godwit(['start', AUTO]);
  const { code, out } = p.drive(AUTO);
  assert.equal(code, 0);
  assert.match(out, /- public-catalog would merge by itself; godwit only observes, so you merge it\n/);
  assert.match(body(), /## Would it merge by itself\?\n\nYes: nothing speaks against it\.[^\n]*\n\nDecided for commit \w{12} on main \w{12}, by the approval \w{12}\.$/);
  assert.equal(p.graph().nodes.find((n) => n.id === AUTO).can_merge, false);

  const against = (change) => {
    const before = p.hub();
    p.hub(change);
    const r = p.godwit(['next', AUTO]);
    const text = body();
    p.hub((h) => { Object.assign(h, { reviews: {}, comments: {} }, before, { pulls: before.pulls.map((x) => ({ ...x, body: text })) }); });
    assert.equal(r.code, 0, r.all);
    assert.equal(text.match(/## Would it merge by itself/g).length, 1);
    return text.split('A human merges it.\n\n')[1]?.split('\n\n')[0];
  };
  const user = { login: 'ada' };
  assert.equal(against((h) => { h.pulls[0].requested_reviewers = [user]; }), '- a review was asked of ada');
  assert.equal(against((h) => { h.reviews = { 1: [{ user, state: 'APPROVED' }, { user, state: 'CHANGES_REQUESTED' }, { user, state: 'COMMENTED' }] }; }), '- ada asked for changes');
  assert.equal(against((h) => { h.reviews = { 1: [{ user, state: 'CHANGES_REQUESTED' }, { user, state: 'APPROVED' }] }; }), undefined);
  assert.match(against((h) => { h.comments = { 1: [{ body: 'Why?' }] }; }), /^- its code has review comments/);
  assert.match(against((h) => { h.pulls[0].mergeable_state = 'blocked'; }), /^- GitHub would not merge it without a bypass \(blocked\)$/);
  assert.match(against((h) => { h.pulls[0].mergeable = null; }), /^- GitHub would not merge it/);
  assert.equal(against((h) => { h.pulls[0].base = 'release'; }), '- the pull request goes to release, not main');
  p.onMain(() => p.regraph((g) => { g.nodes[AUTO].merge_policy = 'manual'; }));
  assert.equal(p.turn(AUTO), `${AUTO}: outdated 1`);
  p.drive(AUTO);
  assert.equal(against(() => {}), '- its merge policy is manual');
});

test('what the agent chose and a policy given later speak against it', () => {
  p.onMain(() => p.regraph((g) => { g.nodes[AUTO].merge_policy = 'manual'; }));
  p.godwit(['start', AUTO]);
  p.onMain(() => p.regraph((g) => { g.nodes[AUTO].merge_policy = 'auto'; }));
  p.start(AUTO);
  p.write(`docs/features/${AUTO}/decisions.md`, choices('Sorted by name'));
  p.commit();
  p.git('push', '-q', 'origin', 'HEAD');
  const { out } = p.drive(AUTO);
  assert.match(out, /would not merge by itself: its merge policy was manual when the run was started; the agent chose where the spec left something open\n/);
  assert.match(body(), /Sorted by name\.[\s\S]*## Would it merge by itself\?/);
});

test('an AC only a person can check speaks against it', () => {
  const shop = makeProject({ approved: true });
  try {
    shop.start();
    shop.pass();
    shop.godwit(['pr', 'orders']);
    shop.ci('success');
    assert.match(shop.next('orders').out, /orders would not merge by itself: its merge policy is manual; only a person can check AC-04\n/);
  } finally {
    shop.cleanup();
  }
});

test('pull requests that are ready are tried together once, and a clash is the human\'s, with no branch changed', () => {
  p.godwit(['start', 'mvp']);
  const before = p.git('worktree', 'list');
  const { code, out, worked } = p.drive('mvp');
  assert.deepEqual(worked, [AUTO, 'contact']);
  assert.equal(p.together.code, 1);
  // what passes is only counted: the gate, and the ACs of the merged features and of the one that is in
  assert.match(p.together.out, /^Merging public-catalog at \w+\nMerging contact at \w+\n9 of 9 gates and AC tests passed\n\n/);
  assert.match(p.together.out, /public-catalog, contact: failed\n- contact conflicts with public-catalog: product\.txt\n/);
  assert.equal(code, 2);
  assert.match(out, /^mvp: needs-you\n[\s\S]*- tried together: public-catalog, contact: failed\n- contact conflicts with public-catalog: product\.txt\n[\s\S]*1\. public-catalog, contact do not fit together\. Merge those that do/);
  assert.match(out, /- merging one of them leaves the others behind origin\/main: \/godwit:run mvp brings them up to date\n/);
  assert.match(body(0), /No\. A human merges it\.\n\n- it fails together with contact\n\n/);
  assert.match(body(1), /- its merge policy is manual\n- it fails together with public-catalog\n/);
  assert.equal(p.git('worktree', 'list'), before.replace(/\w+ \[main\]/, `${p.git('rev-parse', '--short', 'HEAD')} [feature/contact]`));
  const event = p.runs().findLast((e) => e.do === 'together');
  assert.deepEqual(event.heads, { [AUTO]: p.git('rev-parse', `origin/feature/${AUTO}`), contact: p.git('rev-parse', 'origin/feature/contact') });
  assert.equal(p.turn('mvp'), 'mvp: needs-you 2'); // not tried again

  p.onMain(() => p.write('other.txt', 'x\n'));
  assert.equal(p.turn('mvp'), 'contact: outdated 1');
  assert.deepEqual(p.drive('mvp').worked.sort(), ['contact', AUTO]);
  const again = p.runs().filter((e) => e.do === 'together'); // the first result was for the older base
  assert.deepEqual([again.length, again.at(-1).base], [2, p.git('rev-parse', 'origin/main')]);
});

test('a skipped combined check holds the group until it can be run again', () => {
  p.godwit(['start', 'mvp']);
  p.drive('mvp');
  const previous = p.runs().findLast((e) => e.do === 'together');
  p.log(0, { ...previous, result: 'skipped', problems: [], notes: ['Preparation failed'] });
  const step = p.godwit(['next', 'mvp']);
  assert.equal(step.code, 2);
  assert.match(step.out, /Restore the combined check/);
  assert.doesNotMatch(step.out, /Read and merge/);
  assert.equal(p.godwit(['status', 'mvp']).code, 2);
  assert.match(body(), /the combined check was skipped/);
  assert.equal(p.godwit(['together', 'mvp']).code, 1);
  assert.equal(p.runs().at(-1).result, 'failed'); // the retry found the real conflict
});
