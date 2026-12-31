import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeGraphProject } from './graph-project.js';

let p;
beforeEach(() => { p = makeGraphProject(); });
afterEach(() => p.cleanup());

const node = (id) => p.graph('--feature', id).nodes[0];

test('a green pull request of shared work opens nothing, nor does a branch made too early', () => {
  p.land('design-system');
  p.build('settings');
  p.godwit(['verify', 'settings']);
  assert.equal(p.judge('settings').code, 0);
  assert.equal(node('settings').next_action, 'open_pr');
  p.godwit(['pr', 'settings']);
  assert.equal(node('settings').state, 'waiting_for_ci');
  p.ci('success');
  p.build('contact');

  const settings = node('settings');
  assert.deepEqual([settings.state, settings.next_action, settings.need_human], ['awaiting_review', 'review', true]);
  assert.deepEqual([settings.completed_units, settings.total_units, settings.current_unit], [2, 2, null]);
  assert.equal(settings.pr, 'https://hub/pull/1');
  assert.equal(settings.decision, 'Read and merge https://hub/pull/1');
  const contact = node('contact');
  assert.deepEqual([contact.state, contact.branch, contact.next_action, contact.can_start], ['waiting', 'feature/contact', null, false]);
  assert.deepEqual(contact.reasons, ['shared work comes first, and these are not merged: settings']);
});

test('a node follows its branch from the build to a fix, whatever branch is checked out', () => {
  p.land('settings', 'design-system');
  p.build('authentication', 2);
  const at = () => {
    p.git('switch', '-q', 'main');
    const { state, next_action, round, completed_units, current_unit, need_human } = node('authentication');
    p.git('switch', '-q', 'feature/authentication');
    return [state, next_action, round, completed_units, current_unit, need_human];
  };
  assert.deepEqual(at(), ['building', 'build', 1, 0, 'registration', false]);
  p.godwit(['verify', 'authentication']); // the third unit is not there
  assert.deepEqual(at(), ['building', 'fix', 2, 0, 'registration', false]);
  p.product(...p.lines(), 'authentication-forgot-password');
  p.godwit(['verify', 'authentication']);
  assert.deepEqual(at(), ['building', 'evaluate', 2, 0, 'registration', false]);
  p.judge('authentication', 'AC-02');
  assert.deepEqual(at(), ['building', 'fix', 3, 1, 'login', false]);
  // the others can start meanwhile, and what was not pushed is not seen
  assert.deepEqual(p.eligible(), ['public-catalog', 'contact']);
  const shown = node('authentication');
  assert.deepEqual(shown.evidence.map((e) => e.failures.length > 0), [true, false, true]);
  assert.deepEqual(shown.units[1], { id: 'login', acs: ['AC-02'] });
});

test('a feature that used up its rounds is blocked, and the others go on', () => {
  p.land('settings', 'design-system');
  p.build('contact', 0);
  for (let round = 1; round <= 5; round += 1) p.godwit(['verify', 'contact']);
  assert.equal(p.graph('--blocked').nodes[0].next_action, 'open_pr');
  p.godwit(['pr', 'contact']);
  const { nodes } = p.graph('--blocked');
  assert.deepEqual(nodes.map((n) => [n.id, n.next_action, n.need_human]), [['contact', null, true]]);
  assert.match(nodes[0].reasons[0], /^5 rounds failed$/);
  assert.match(nodes[0].decision, /hub\/pull\/1/);
  assert.deepEqual(p.eligible(), ['authentication', 'public-catalog']);
  const summary = p.graph('--summary');
  assert.deepEqual(summary.states, { waiting: 1, eligible: 2, blocked: 1, merged: 2 });
  assert.deepEqual(summary.decisions.map((d) => d.id), ['contact']);
});
