import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeGraphProject } from './graph-project.js';

const ID = 'authentication'; // registration, login, forgot-password: one AC each

let p;
beforeEach(() => {
  p = makeGraphProject();
  p.land('settings', 'design-system');
  p.begin(ID);
});
afterEach(() => p.cleanup());

const status = () => p.status(ID);
const brief = (role) => p.godwit(['brief', role, ID]).out;
const last = () => p.record(-1 + p.evidence(ID).length, ID);
const check = () => p.godwit(['check', '--branch', `feature/${ID}`]);

test('units are built in order, each with its own tests, brief and verdict, and only the last opens the pull request', () => {
  assert.match(p.next(ID).out, /^authentication: unbuilt\nunit registration, 1 of 3\n/);
  const first = brief('builder');
  assert.match(first, /## Your unit: registration \(1 of 3\)[\s\S]*Not now, each has its own turn: login, forgot-password\./);
  assert.match(first, /AC-01: sh test/);
  assert.doesNotMatch(first, /AC-02|AC-03|Built before it/);

  p.unit(ID, 1);
  assert.equal(p.godwit(['verify', ID]).code, 0); // the tests of login are there and would fail
  assert.deepEqual([last().units, last().acs.map((ac) => ac.id)], [['registration'], ['AC-01']]);
  const judged = brief('evaluator');
  assert.match(judged, /Units built so far: registration\. Not built yet, so their absence is no fault: login, forgot-password\./);
  assert.doesNotMatch(judged, /AC-02|AC-03/);
  assert.match(p.judge(ID, 2).err, /AC-02 is not an AC you judge/);
  assert.equal(p.judge(ID, 1).code, 0);
  assert.equal(status(), 'unbuilt 1');
  assert.match(p.godwit(['pr', ID]).err, /nothing to show in a pull request yet/);
  assert.match(check().err, /authentication: unbuilt at its unit login/);

  const second = brief('builder');
  assert.match(second, /## Your unit: login \(2 of 3\)[\s\S]*still have to pass: registration\.[\s\S]*Not now, each has its own turn: forgot-password\./);
  assert.match(second, /AC-01: sh test[\s\S]*AC-02: sh test[\s\S]*### `AC-02`/);
  assert.doesNotMatch(second, /### `AC-01`|AC-03/);
  p.passUnits(ID, 2, 2);
  assert.deepEqual(last().acs.map((ac) => [ac.id, 'untouched' in ac]), [['AC-01', true], ['AC-02', false]]);

  p.unit(ID, 3);
  p.godwit(['verify', ID]);
  assert.deepEqual(last().units, ['registration', 'login', 'forgot-password']);
  assert.doesNotMatch(brief('evaluator'), /Not built yet/);
  p.judge(ID, 3);
  assert.equal(status(), 'passed 1');
  const r = check();
  assert.equal(r.code, 0, r.all);
  p.godwit(['pr', ID]);
  assert.match(p.hub().pulls[0].body, /## Units\n\n1\. registration: passed on \w{12}\n2\. login: passed on \w{12}\n3\. forgot-password: passed on \w{12}\n/);
});

test('a later unit that breaks an earlier one does not pass, and the builder gets the AC it broke', () => {
  p.passUnits(ID, 1);
  p.product('authentication-login');
  assert.equal(p.godwit(['verify', ID]).code, 1);
  assert.equal(status(), 'failing 1');
  assert.match(p.godwit(['status', ID]).out, /unit login, 2 of 3\n- AC-01: its test failed\n/);
  assert.match(brief('builder'), /no line authentication-registration[\s\S]*### `AC-01`[\s\S]*### `AC-02`/);
  p.product('authentication-registration', 'authentication-login');
  p.godwit(['verify', ID]);
  assert.equal(p.judge(ID, 2).code, 0);
  assert.match(p.next(ID).out, /unit forgot-password, 3 of 3/);
});

test('a new unit gives no new rounds, and a blocked one says which passed', () => {
  p.passUnits(ID, 1);
  for (let round = 1; round <= 4; round += 1) p.godwit(['verify', ID]);
  assert.equal(status(), 'failing 1');
  p.unit(ID, 2);
  p.godwit(['verify', ID]);
  p.judge(ID, 2, 'AC-02'); // the fifth
  assert.equal(status(), 'blocked 1');
  p.godwit(['pr', ID]);
  assert.match(p.hub().pulls[0].body, /## Units\n\n1\. registration: passed on \w{12}\n2\. login: \*\*stopped here\*\*\n3\. forgot-password: not started$/);
});

test('code changed after the last unit is tested with every unit, and a change of an early one keeps the later ones due', () => {
  p.passUnits(ID);
  p.product(...p.lines(), 'more');
  assert.match(p.next(ID).out, /^authentication: unbuilt\n\nDo this/); // no unit is left to build
  p.godwit(['verify', ID]);
  assert.equal(last().acs.length, 3);
  assert.equal(p.judge(ID, 3).code, 0);
  assert.equal(status(), 'passed 1');

  const spec = 'docs/features/authentication/spec.md';
  p.write(spec, p.read(spec).replaceAll('authentication-registration', 'authentication-sign-up'));
  p.write('test/acceptance/authentication/registration.sh', '. ./test/helpers/has.sh\nhas authentication-sign-up\n');
  p.review(ID, 'Call it sign-up.');
  assert.equal(p.godwit(['change', ID], { input: 'Call it sign-up.' }).code, 0);
  p.product('authentication-sign-up');
  assert.equal(p.godwit(['verify', ID]).code, 1);
  assert.match(p.godwit(['status', ID]).out, /failing\n- AC-02: its test failed\n- AC-03: its test failed\n$/);
});
