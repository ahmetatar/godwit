import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeProject } from './helpers.js';

let p;
beforeEach(() => {
  p = makeProject({ approved: true });
  p.start();
});
afterEach(() => p.cleanup());

const open = () => {
  p.pass();
  p.godwit(['pr', 'orders']);
};

test('the pull request shows the evidence, and first what only a person can check', () => {
  open();
  const [{ title, body, draft, base }] = p.hub().pulls;
  assert.deepEqual([title, draft, base], ['The orders feature', false, 'main']);
  assert.match(body, /AC-04 It prints[\s\S]*the printer is in the office[\s\S]*\*\*Then\*\* one page comes out[\s\S]*## Acceptance criteria[\s\S]*AC-01 It finds one \| passed on \w{12} \| Saw AC-01\./);
});

test('done waits for every check the base requires, from branch protection and from rulesets', () => {
  open();
  p.hub((h) => { h.required = ['build']; h.rules = ['preview']; });
  p.ci('success');
  assert.match(p.godwit(['status', 'orders']).out, /running: build, preview/);
  p.ci('success', 'build');
  assert.equal(p.status(), 'waiting-for-ci 1');
  p.hub((h) => { h.statuses = { [p.git('rev-parse', 'HEAD')]: [{ context: 'preview', state: 'success', target_url: null }] }; });
  assert.equal(p.status(), 'done 0');
});

test('without a workflow for it there is no use in waiting for the check', () => {
  p.git('switch', '-q', 'main');
  p.git('rm', '-q', '.github/workflows/godwit.yml');
  p.commit('No workflow');
  p.git('push', '-q', 'origin', 'main');
  p.git('branch', '-q', '-D', 'feature/orders');
  p.start();
  open();
  assert.equal(p.status(), 'ci-silent 2');
  assert.match(p.next('orders').out, /no workflow in \w{12} runs godwit check/);
  p.ci('success'); // something else ran it
  assert.equal(p.status(), 'done 0');
});

test('without rulesets, and with a cancelled run, it still waits for its own check', () => {
  open();
  p.hub((h) => { h.rules = null; });
  p.ci('cancelled');
  assert.equal(p.status(), 'waiting-for-ci 1');
  p.ci('success');
  assert.equal(p.status(), 'done 0');
});

test('no result within an hour is the human\'s, and so is a GitHub that does not answer', () => {
  open();
  p.hub((h) => { h.pulls[0].created_at = '2020-01-01T00:00:00Z'; });
  assert.equal(p.status(), 'waiting-for-ci 1');
  p.write('docs/features/orders/evidence/note.txt', 'One.\n');
  p.git('add', '-A');
  const old = '2020-01-01T00:00:00Z';
  p.git('-c', 'user.name=T', 'commit', '-q', '-m', 'old', '--date', old);
  p.git('-c', 'rebase.instructionFormat=%s', 'rebase', '-q', '--committer-date-is-author-date', 'HEAD~1', '--force-rebase');
  p.git('push', '-q', 'origin', 'HEAD:refs/heads/feature/orders');
  assert.equal(p.status(), 'ci-silent 2');
  p.hub((h) => { h.down = 'HTTP 401: Bad credentials'; });
  assert.equal(p.godwit(['status', 'orders']).code, 2);
});

test('a pull request that conflicts with the base goes back to the builder', () => {
  open();
  p.hub((h) => { h.pulls[0].mergeable = false; });
  assert.equal(p.status(), 'conflict 1');
  assert.match(p.godwit(['brief', 'builder', 'orders']).out, /git merge origin\/main/);
});

test('only success satisfies a required check, skipped or neutral stops without a code fix', () => {
  open();
  p.hub((h) => { h.rules = ['external QA']; });
  p.ci('success');
  p.ci('skipped', 'unrelated');
  for (const result of ['skipped', 'neutral']) {
    p.ci(result, 'external QA');
    assert.equal(p.status(), 'ci-incomplete 2');
    assert.match(p.next('orders').out, new RegExp('external QA was ' + result));
    assert.match(p.godwit(['graph', '--blocked']).out, /orders/);
  }
  p.ci('success', 'external QA');
  assert.equal(p.status(), 'done 0');
  p.ci('skipped');
  assert.equal(p.status(), 'ci-incomplete 2');
});
