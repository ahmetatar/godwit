import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { opening, stylesFor } from '../src/banner.js';

const CLI = fileURLToPath(new URL('../cli/godwit.js', import.meta.url));
const godwit = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: tmpdir(), encoding: 'utf8' });
const TTY = { isTTY: true };

test('help, --help and -h list the commands; without a command the same list is a wrong call', () => {
  const { status, stdout } = godwit('help');
  assert.equal(status, 0);
  assert.match(stdout, /^godwit builds.*\n\n {2}start /);
  for (const flag of ['--help', '-h']) assert.deepEqual([godwit(flag).status, godwit(flag).stdout], [0, stdout]);
  assert.deepEqual([godwit().status, godwit().stdout], [64, stdout]);
});

test('every command says how it is called, outside a project and without its arguments', () => {
  const names = [...godwit('help').stdout.matchAll(/^ {2}(\S+)/gm)].map(([, name]) => name);
  assert.ok(names.includes('verify') && names.includes('hook'));
  for (const name of names) {
    for (const flag of ['--help', '-h']) {
      const { status, stdout, stderr } = godwit(name, flag);
      assert.deepEqual([status, stderr], [0, ''], `${name} ${flag}`);
      assert.ok(stdout.startsWith(`Usage: godwit ${name} `), stdout);
    }
  }
});

test('an unknown option is still a wrong call', () => {
  const { status, stderr } = godwit('status', '--nope');
  assert.equal(status, 64);
  assert.match(stderr, /Usage: godwit status/);
});

test('the bird is for a terminal only, and its colours can be turned off', () => {
  assert.deepEqual(opening({}, stylesFor({}, {})), ['godwit builds one approved feature at a time.']);
  const plain = opening(TTY, stylesFor(TTY, { NO_COLOR: '1' })).join('\n');
  assert.match(plain, /\( o\)-+' +godwit \d+\.\d+\.\d+\n/);
  assert.doesNotMatch(plain, /\x1b/);
  assert.match(opening(TTY, stylesFor(TTY, {})).join('\n'), /\x1b\[33m/);
});
