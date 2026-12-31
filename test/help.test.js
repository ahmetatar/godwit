import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { TAGLINE, opening } from '../src/banner.js';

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

test('the bird is for a terminal, the big name for one with room for it, and the colours can be turned off', () => {
  for (const [stream, env] of [[{}, {}], [TTY, { TERM: 'dumb' }]]) assert.deepEqual(opening(stream, env), [TAGLINE]);
  assert.match(opening(TTY, {}).join('\n'), /\x1b\[33m/);
  const [wide, narrow] = [73, 72].map((columns) => opening({ ...TTY, columns }, { NO_COLOR: '1' }));
  for (const lines of [wide, narrow]) {
    assert.ok(lines.some((l) => l.includes("( o)-------'")));
    assert.match(lines.at(-1), /^ {2}godwit builds.* \d+\.\d+\.\d+$/);
    assert.ok(lines.every((l) => l.length <= 73 && !l.includes('\x1b')));
  }
  assert.deepEqual([wide, narrow].map((lines) => lines.join('').includes('█')), [true, false]);
});
