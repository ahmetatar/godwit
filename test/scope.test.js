import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { join } from 'node:path';
import { waitLines } from '../src/scope.js';
import { example, makeGraphProject } from './graph-project.js';

let p;
beforeEach(() => { p = makeGraphProject(); });
afterEach(() => p.cleanup());

const drive = (...selector) => p.drive(...selector);
const onMain = (change) => p.onMain(change);
const started = (...args) => {
  const r = p.godwit(['start', ...args]);
  assert.equal(r.code, 0, r.err);
  return r.out;
};
const regraph = (change) => p.regraph(change);

test('a phase stops for its shared work, goes on after the merge in the same run, and does not touch the next phase', () => {
  p.land('settings');
  assert.equal(p.turn('mvp'), 'mvp: not-started 2');
  assert.match(started('mvp'), /^Started run \w+ of mvp[\s\S]*- features: settings, design-system, authentication, public-catalog, contact, 1 merged\n- time for phase mvp: 240 minutes, 0 used\n- each pull request is merged by a human\n$/);
  const first = drive('mvp');
  assert.deepEqual([first.worked, first.code], [['design-system'], 2]);
  assert.match(first.out, /^mvp: needs-you\n- merged: settings\n- ready for review: design-system\n- authentication, public-catalog, contact: shared work comes first, and these are not merged: design-system\n- design-system would not merge by itself: [^\n]*\n\nFor the human:\n1\. Read and merge https:\/\/hub\/pull\/1 \(design-system\)\n2\. Then go on: \/godwit:run mvp\n/);
  assert.equal(p.godwit(['status', 'mvp']).code, 2);

  p.merge('design-system');
  p.hub((h) => { h.pulls[0].state = 'closed'; });
  p.land('authentication', 'public-catalog');
  assert.match(started('mvp'), /^Goes on with run /);
  const rest = drive('mvp');
  assert.deepEqual([rest.worked, rest.code], [['contact'], 0]);
  assert.match(rest.out, /^mvp: done\n[\s\S]*- ready for review: contact\n/);
  assert.equal(p.godwit(['status', 'mvp']).code, 0);
  assert.equal(p.git('ls-remote', 'origin', 'feature/invoices'), '');

  const runs = p.runs();
  assert.equal(new Set(runs.map((e) => e.run)).size, 1);
  assert.deepEqual(runs.filter((e) => e.do !== 'step').map((e) => e.do), ['start', 'stop', 'resume', 'end']);
  assert.ok(runs.filter((e) => e.do === 'step').every((e) => e.phase === 'mvp' && e.change === false));
  assert.match(started('mvp'), /^Started run /); // the last one did what it was started for
});

test('the graph goes on into the next phase; one feature alone builds nothing it waits for', () => {
  started('contact');
  assert.equal(p.turn('contact'), 'contact: waiting 2');
  p.land('settings', 'design-system', 'authentication', 'public-catalog', 'contact');
  started('--graph');
  assert.equal(p.turn('--graph'), 'invoices: elsewhere 1');
  assert.match(p.godwit(['next', '--graph']).out, /^Run of --graph\n[\s\S]*then ask godwit next --graph again/);
  assert.equal(p.godwit(['next', '--graph', 'mvp']).code, 64);
  assert.equal(p.godwit(['start', 'nothing']).code, 2);
});

test('begun work goes before new work, and blocked work holds nothing up', () => {
  p.land('settings', 'design-system');
  p.begin('contact');
  p.git('switch', '-q', 'main');
  started('mvp');
  assert.equal(p.turn('mvp'), 'contact: elsewhere 1');
  p.git('switch', '-q', 'feature/contact');
  for (let round = 1; round <= 5; round += 1) p.godwit(['verify', 'contact']);
  assert.equal(p.turn('mvp'), 'contact: blocked 1');
  p.godwit(['pr', 'contact']);
  assert.equal(p.turn('mvp'), 'authentication: elsewhere 1');
  p.git('switch', '-q', '--no-track', '-c', 'feature/public-catalog', 'origin/main'); // only here, and begun
  assert.equal(p.turn('mvp'), 'public-catalog: unbuilt 1');
});

test('no run starts or resumes a feature before what it depends on, and a blocked one holds only those after it', () => {
  p.onMain(() => p.regraph((g) => { g.nodes.contact.depends_on = ['authentication']; g.nodes.contact.priority = 1; g.nodes.authentication.priority = 2; }));
  p.land('settings', 'design-system');
  for (const selector of ['contact', 'mvp', '--graph']) started(selector);
  p.begin('contact'); // work that was begun goes first, but not before its turn
  assert.equal(p.turn('contact'), 'contact: waiting 2');
  assert.match(p.godwit(['next', 'contact']).out, /- what it depends on comes first, and these are not merged: authentication\n/);
  p.git('switch', '-q', 'main');
  for (const selector of ['mvp', '--graph']) assert.equal(p.turn(selector), 'authentication: elsewhere 1');

  p.begin('authentication');
  for (let round = 1; round <= 5; round += 1) p.godwit(['verify', 'authentication']);
  p.godwit(['pr', 'authentication']);
  p.git('switch', '-q', 'main');
  for (const selector of ['mvp', '--graph']) assert.equal(p.turn(selector), 'public-catalog: elsewhere 1');
  p.land('public-catalog');
  const { code, out } = p.godwit(['next', 'mvp']);
  assert.equal(code, 2);
  assert.match(out, /- contact: what it depends on comes first, and these are not merged: authentication\n/);

  p.land('authentication');
  assert.equal(p.turn('mvp'), 'contact: elsewhere 1');
});

test('a feature whose dependencies changed during a run is held, with those after it, and the others go on', () => {
  p.onMain(() => p.regraph((g) => { g.nodes.contact.depends_on = ['authentication']; }));
  p.land('settings', 'design-system');
  started('mvp');
  p.onMain(() => p.regraph((g) => { g.nodes.authentication.depends_on = ['public-catalog']; }));
  assert.equal(p.turn('mvp'), 'public-catalog: elsewhere 1');
  p.land('public-catalog');
  const { code, out } = p.godwit(['next', 'mvp']);
  assert.equal(code, 2);
  assert.match(out, /- authentication: it depends on public-catalog now, and on nothing when the run was started\n/);
  p.land('authentication');
  assert.match(p.godwit(['next', 'mvp']).out, /- contact: it depends on authentication, public-catalog now, and on authentication when the run was started\n/);
  p.onMain(() => p.regraph((g) => { delete g.nodes.contact.depends_on; }));
  assert.match(p.godwit(['next', 'mvp']).out, /- contact: it depends on nothing now, and on authentication when the run was started\n/);
  started('mvp', '--new');
  assert.equal(p.turn('mvp'), 'contact: elsewhere 1');
});

test('a run goes by the approval it was started on until the human starts it anew', () => {
  started('mvp');
  onMain(() => {
    p.godwit(['lock', 'settings']);
    regraph((g) => {
      g.phases[0].features.push('search');
      g.nodes.search = { ...example().nodes.contact, spec: 'docs/features/search/spec.md' };
      g.nodes['public-catalog'].priority = 9;
    });
    p.write('docs/features/search/spec.md', p.read('docs/features/contact/spec.md'));
    p.commit('Search');
    p.tried('search');
    p.review('search');
    const r = p.godwit(['lock', 'search']);
    assert.equal(r.code, 0, r.err);
  });
  assert.equal(p.turn('mvp'), 'design-system: elsewhere 1');
  p.land('design-system');
  const { code, out } = p.godwit(['next', 'mvp']);
  assert.equal(code, 2);
  assert.match(out, /- settings: its spec, tests or gates were approved again\n/);
  assert.match(out, /To go on by it: \/godwit:run mvp --new/);
  assert.doesNotMatch(out, /search/);
  assert.match(started('mvp'), /^Goes on with/);
  assert.equal(p.turn('mvp'), 'mvp: needs-you 2');
  assert.match(started('mvp', '--new'), /^Started run[\s\S]*contact, search/);
  assert.equal(p.turn('mvp'), 'settings: elsewhere 1');
});

test('a feature that was moved, taken out or given other units is held', () => {
  p.land('settings', 'design-system');
  started('mvp');
  onMain(() => {
    regraph((g) => {
      g.nodes.authentication.units.reverse();
      g.phases[1].features.push('contact');
      g.phases[0].features = g.phases[0].features.filter((id) => !['contact', 'public-catalog'].includes(id));
      delete g.nodes['public-catalog'];
    });
    p.commit('Graph');
    const file = 'docs/features/authentication/spec.md';
    const listed = p.read(file).match(/(?:^- `[^\n]*\n)+/m)[0];
    p.write(file, p.read(file).replace(listed, `${listed.trim().split('\n').reverse().join('\n')}\n`));
    p.review('authentication');
    const r = p.godwit(['lock', 'authentication']);
    assert.equal(r.code, 0, r.err);
  });
  const { code, out } = p.godwit(['next', 'mvp']);
  assert.equal(code, 2);
  assert.match(out, /- public-catalog: it is no longer in the graph\n/);
  assert.match(out, /- authentication: its units are others\n/);
  assert.match(out, /- contact: phase mvp comes first/);
  onMain(() => regraph((g) => { g.nodes.authentication.kind = 'shared'; }));
  assert.match(p.godwit(['next', 'mvp']).out, /- authentication: it is shared work now, and was feature\n/);
  p.land('authentication');
  assert.match(p.godwit(['next', 'mvp']).out, /- contact: it moved from phase mvp to billing\n/);
});

test('the time of a phase is one for all its runs; starting again gives no more, and work here is pushed first', () => {
  p.land('settings', 'design-system');
  started('contact');
  for (let i = 0; i < 4; i += 1) p.log(1000 - i * 60, { run: 'old', do: 'step', feature: 'authentication', phase: 'mvp', change: false });
  assert.match(p.godwit(['graph']).out, /MVP \(mvp\): 2 of 5 merged, 0 of 240 minutes left/);
  p.start('contact');
  p.unit('contact', 1);
  assert.equal(p.turn('contact'), 'contact: out-of-time 1');
  p.git('push', '-q', 'origin', 'HEAD:refs/heads/feature/contact');
  assert.equal(p.turn('contact'), 'contact: out-of-time 2');
  started('contact', '--new');
  assert.equal(p.turn('contact'), 'contact: out-of-time 2');

  onMain(() => regraph((g) => { g.phases[0].budget_minutes = 300; }));
  assert.equal(p.turn('contact'), 'contact: out-of-time 2'); // the run was started on 240
  started('contact', '--new');
  assert.equal(p.turn('contact'), 'contact: unbuilt 1');
  onMain(() => regraph((g) => { delete g.phases[0].budget_minutes; }));
  for (let i = 0; i < 4; i += 1) p.log(700 - i * 60, { run: 'older', do: 'step', feature: 'authentication', phase: 'mvp', change: false });
  assert.equal(p.turn('contact'), 'contact: out-of-time 2');
  assert.match(started('contact', '--new'), /time for phase mvp: no limit, 48\d used/);
  assert.equal(p.turn('contact'), 'contact: unbuilt 1');
  onMain(() => regraph((g) => { g.nodes.contact.budget_minutes = 1; }));
  p.log(30, { run: 'old', do: 'step', feature: 'contact', phase: 'mvp', change: false });
  p.log(20, { run: 'old', do: 'stop' });
  assert.match(p.godwit(['next', 'contact']).out, /out-of-time\n- its 1 minutes are used up/); // less is allowed at once
});

test('a run brings a ready pull request up to date before new work; without time the human is told to', () => {
  p.land('settings');
  started('mvp');
  assert.deepEqual(drive('mvp').worked, ['design-system']);
  onMain(() => p.write('other.txt', 'x\n'));
  assert.equal(p.graph('--feature', 'design-system').nodes[0].next_action, 'merge_base');
  p.git('switch', '-q', 'main');
  assert.equal(p.turn('mvp'), 'design-system: elsewhere 1');
  const { worked, code, out } = drive('mvp');
  assert.deepEqual([worked, code], [['design-system'], 2]);
  assert.match(out, /- ready for review: design-system\n/);

  onMain(() => p.write('other.txt', 'y\n'));
  for (let i = 0; i < 4; i += 1) p.log(1000 - i * 60, { run: 'old', do: 'step', feature: 'settings', phase: 'mvp', change: false });
  assert.match(p.godwit(['next', 'mvp']).out, /- design-system: the 240 minutes of phase mvp are used up\n[\s\S]*Update the branch of https:\/\/hub\/pull\/1, and merge it once its checks pass \(design-system\)\n/);
});

test('a change of a merged feature has a time of its own', () => {
  p.land('settings', 'design-system', 'contact');
  for (let i = 0; i < 4; i += 1) p.log(1000 - i * 60, { run: 'old', do: 'step', feature: 'contact', phase: 'mvp', change: false });
  p.git('switch', '-q', '--no-track', '-c', 'feature/contact', 'origin/main');
  const spec = 'docs/features/contact/spec.md';
  p.write(spec, p.read(spec).replaceAll('contact-contact-form', 'contact-short-form'));
  p.write('test/acceptance/contact/contact-form.sh', '. ./test/helpers/has.sh\nhas contact-short-form\n');
  p.review('contact', 'Make it short.');
  const r = p.godwit(['change', 'contact'], { input: 'Make it short.' });
  assert.equal(r.code, 0, r.err);
  started('contact');
  assert.equal(p.turn('contact'), 'contact: unbuilt 1');
  const { change, approval } = p.runs().at(-1);
  assert.equal(change, true);
  for (let i = 0; i < 4; i += 1) p.log(600 - i * 60, { run: 'older', do: 'step', feature: 'contact', phase: 'mvp', change: true, approval });
  assert.match(p.godwit(['next', 'contact']).out, /out-of-time\n- the 240 minutes for a change of it are used up/);
});

test('another session goes on with the run from a fresh clone, and is told when the first may still be there', () => {
  p.land('settings', 'design-system');
  started('mvp');
  assert.equal(p.turn('mvp'), 'authentication: elsewhere 1');
  p.begin('authentication');
  p.passUnits('authentication', 1);
  const again = join(p.home, 'again');
  p.git('clone', '-q', p.origin, again);
  p.dir = again;
  assert.match(started('mvp'), /^Goes on with run[\s\S]*a session took a step of authentication at/);
  const step = p.godwit(['next', 'mvp']);
  p.git(...step.out.match(/1\. git (.*)/)[1].split(' '));
  assert.match(p.godwit(['next', 'mvp']).out, /authentication: unbuilt\nunit login, 2 of 3/);
  assert.equal(p.runs().filter((e) => e.do === 'start').length, 1);
});

test('a run of a large graph counts what is merged and what waits, and still says all that is for the human', () => {
  const late = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((phase) => [1, 2].map((n) => ({ phase: `late-${phase}`, id: `${phase}-${n}` })));
  onMain(() => {
    regraph((g) => {
      for (const { phase, id } of late) {
        if (id.endsWith('1')) g.phases.push({ id: phase, title: phase, order: g.phases.length + 1, features: [] });
        g.phases.at(-1).features.push(id);
        g.nodes[id] = { ...example().nodes.contact, kind: id.endsWith('1') ? 'shared' : 'feature', spec: `docs/features/${id}/spec.md` };
        p.write(`docs/features/${id}/spec.md`, p.read('docs/features/contact/spec.md'));
      }
    });
    p.commit('Later phases');
    for (const { id } of late) {
      p.tried(id);
      p.review(id);
      assert.equal(p.godwit(['lock', id]).code, 0);
    }
  });
  p.land('settings');
  const start = started('--graph');
  assert.match(start, /- features: 18 features, 1 merged\n- time for phase mvp: [^\n]*\n- time for phase billing: /);
  assert.match(start, /- time for phase late-c: [^\n]*\n- 3 more phases are open: godwit graph --summary shows their time\n/);
  assert.doesNotMatch(start, /late-d/);

  const { code, out } = drive('--graph');
  assert.equal(code, 2);
  // the reason of the nearest phase in full, and one line for everything after it
  assert.match(out, /- authentication, public-catalog, contact: shared work comes first, and these are not merged: design-system\n- 13 features: phase mvp comes first, and these are not merged: design-system, authentication, public-catalog, contact\n- design-system would not merge by itself: [^\n]*\n\nFor the human:\n1\. Read and merge https:\/\/hub\/pull\/1 \(design-system\)\n/);
  assert.doesNotMatch(out, /a-2/);
});

test('when the base fails its own check, a run says so beside what waits for other work', () => {
  p.land('settings');
  started('mvp');
  p.ci('failure');
  const { code, out } = p.godwit(['next', 'mvp']);
  assert.equal(code, 2);
  assert.match(out, /- design-system: godwit check fails on origin\/main itself[^\n]*\n- authentication, public-catalog, contact: shared work comes first/);
});

test('of many different reasons to wait the nearest are shown and the rest counted', () => {
  const chain = (length) => Array.from({ length }, (_, i) => ({ id: `f-${i + 2}`, phase: 'mvp', reasons: [`after f-${i + 1}`] }));
  const later = { id: 'later', phase: 'billing', reasons: ['phase mvp comes first', 'shared work comes first'] };
  assert.deepEqual(waitLines([...chain(2), later]), ['f-2: after f-1', 'f-3: after f-2', 'later: phase mvp comes first']);
  assert.equal(waitLines(chain(10)).length, 10);
  assert.deepEqual(waitLines(chain(12)).slice(9), ['f-11: after f-10', '2 more reasons to wait: godwit graph shows them']);
  assert.deepEqual(waitLines([]), []);
});
