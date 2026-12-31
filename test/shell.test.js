import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

/** godwit called from a shell, without the plugin around it. */

const CLI = fileURLToPath(new URL('../cli/', import.meta.url));
let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'godwit-shell-')); });
after(() => rmSync(dir, { recursive: true }));

test('a link to godwit works, also a relative one and a link to a link', () => {
  mkdirSync(join(dir, 'a bin'));
  symlinkSync(join(CLI, 'godwit'), join(dir, 'absolute'));
  symlinkSync('../absolute', join(dir, 'a bin', 'twice'));
  symlinkSync(relative(process.platform === 'darwin' ? join('/private', dir) : dir, join(CLI, 'godwit')), join(dir, 'relative'));
  for (const link of ['absolute', 'a bin/twice', 'relative']) {
    const { status, stdout, stderr } = spawnSync(join(dir, link), ['help'], { cwd: tmpdir(), encoding: 'utf8' });
    assert.deepEqual([status, stderr], [0, ''], link);
    assert.match(stdout, /^godwit builds/);
  }
});

test('a reader that closes the pipe early does not change how a command ends', async () => {
  for (const [args, code] of [[['help'], 0], [[], 64]]) {
    const child = spawn(process.execPath, [join(CLI, 'godwit.js'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.destroy();
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const [status] = await once(child, 'close');
    assert.deepEqual([status, err], [code, '']);
  }
});

test('the hook says in one line that its input is not a hook\'s call', () => {
  for (const input of ['', 'ok', 'null', '[]', '{}']) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(CLI, 'godwit.js'), 'hook', 'pre-tool'], { cwd: dir, input, encoding: 'utf8' });
    assert.deepEqual([status, stdout], [64, ''], input);
    assert.match(stderr, /^This is for Claude Code to call.*\n$/);
  }
});
