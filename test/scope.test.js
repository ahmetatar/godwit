import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { join } from 'node:path';
import { example, makeGraphProject } from './graph-project.js';

const GRAPH = 'docs/features/graph.json';

let p;
beforeEach(() => { p = makeGraphProject(); });
afterEach(() => p.cleanup());

/** Takes the steps of a run as the driver and its agents would, until it stops. Returns the features it worked on. */
function drive(...selector) {
  const worked = [];
  for (let i = 0; i < 40; i += 1) {
    const r = p.godwit(['next', ...selector]);
    if (r.code !== 1) return { worked: [...new Set(worked)], code: r.code, out: r.out, err: r.err };
    const [, id, state] = r.out.match(/^(\S+): (\S+)$/m);
    worked.push(id);
    const unit = Number(r.out.match(/^unit \S+, (\d+) of/m)?.[1] ?? 1);
    const commands = [...r.out.matchAll(/^\d\. git (.*)$/gm)].map((m) => m[1].split(' '));
    if (commands.length) commands.forEach((c) => p.git(...c));
    else if (state === 'unbuilt') { p.unit(id, unit); p.godwit(['verify', id]); }
    else if (state === 'unjudged') p.judge(id, unit);
    else if (state === 'passed') p.godwit(['pr', id]);
    else if (state === 'waiting-for-ci') p.ci('success');
    else throw new Error(`the driver does not know ${r.out}`);
  }
  throw new Error('the run does not end');
}
const started = (...args) => {
  const r = p.godwit(['start', ...args]);
  assert.equal(r.code, 0, r.err);
  return r.out;
};
/** Changes files on origin's main, whatever branch is checked out. */
function onMain(change) {
  const back = p.git('symbolic-ref', '--short', 'HEAD');
  p.git('switch', '-q', 'main');
  p.git('pull', '-q', '--ff-only', 'origin', 'main');
  change();
  p.commit('Approve');
  p.git('push', '-q', 'origin', 'main');
  p.git('switch', '-q', back);
}
const regraph = (change) => {
  const graph = JSON.parse(p.read(GRAPH));
  change(graph);
  p.write(GRAPH, JSON.stringify(graph, null, 2));
};

test('a phase stops for its shared work, goes on after the merge in the same run, and does not touch the next phase', () => {
  p.land('settings');
  assert.equal(p.turn('mvp'), 'mvp: not-started 2');
  assert.match(started('mvp'), /^Started run \w+ of mvp[\s\S]*- features: settings, design-system, authentication, public-catalog, contact\n- time for phase mvp: 240 minutes, 0 of them used\n- each pull request is merged by a human\n$/);
  const first = drive('mvp');
  assert.deepEqual([first.worked, first.code], [['design-system'], 2]);
  assert.match(first.out, /^mvp: needs-you\n- merged: settings\n- ready for review: design-system\n- authentication: shared work comes first[\s\S]*1\. Read and merge https:\/\/hub\/pull\/1 \(design-system\)\n2\. Then go on: \/godwit:run mvp\n/);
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
  onMain(() => regraph((g) => {
    g.nodes.authentication.units.reverse();
    g.phases[1].features.push('contact');
    g.phases[0].features = g.phases[0].features.filter((id) => !['contact', 'public-catalog'].includes(id));
    delete g.nodes['public-catalog'];
  }));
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
  onMain(() => regraph((g) => { g.nodes.contact.budget_minutes = 1; }));
  p.log(30, { run: 'old', do: 'step', feature: 'contact', phase: 'mvp', change: false });
  p.log(20, { run: 'old', do: 'stop' });
  assert.match(p.godwit(['next', 'contact']).out, /out-of-time\n- its 1 minutes are used up/); // less is allowed at once
});

test('a change of a merged feature has a time of its own', () => {
  p.land('settings', 'design-system', 'contact');
  for (let i = 0; i < 4; i += 1) p.log(1000 - i * 60, { run: 'old', do: 'step', feature: 'contact', phase: 'mvp', change: false });
  p.git('switch', '-q', '--no-track', '-c', 'feature/contact', 'origin/main');
  const spec = 'docs/features/contact/spec.md';
  p.write(spec, p.read(spec).replaceAll('contact-contact-form', 'contact-short-form'));
  p.write('test/acceptance/contact/contact-form.sh', '. ./test/helpers/has.sh\nhas contact-short-form\n');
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
