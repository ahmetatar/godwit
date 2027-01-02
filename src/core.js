import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isatty } from 'node:tty';

/** Who can move a feature on; every command ends with one of these. */
export const EXIT = Object.freeze({
  DONE: 0,
  AGENT: 1,
  HUMAN: 2,
  USAGE: 64,
});

/** An error with a message meant for the reader, and the exit code to end with. */
export class GodwitError extends Error {
  constructor(message, code = EXIT.AGENT) {
    super(message);
    this.name = 'GodwitError';
    this.code = code;
  }
}

export const print = (...lines) => lines.forEach((l) => process.stdout.write(`${l}\n`));
export const warn = (...lines) => lines.forEach((l) => process.stderr.write(`${l}\n`));

/** All of stdin; `what` tells somebody at a terminal what the command waits for. */
export function readInput(what) {
  if (isatty(0)) warn(`Type or paste ${what}, then press Ctrl-D on a line of its own.`);
  return readFileSync(0, 'utf8');
}

export const bullets = (items) => items.map((i) => `- ${i}`);
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const short = (sha) => String(sha).slice(0, 12);

/** The last `n` lines of a text, with a leading `…` when lines were dropped. */
export function tail(text, n = 60) {
  const lines = text.trimEnd().split('\n');
  return lines.length <= n ? lines.join('\n') : ['…', ...lines.slice(-n)].join('\n');
}

/** What an agent starts from has to fit one call: Claude Code cuts a command's output at 30,000 characters. */
const ROOM = 28_000;

/** Joins the parts; one with a `command` gives way to it when there is no room left. */
export function fit(parts) {
  let left = ROOM - parts.filter((p) => typeof p === 'string').reduce((n, p) => n + p.length + 2, 0);
  return parts.map((p) => {
    if (typeof p === 'string') return p;
    if (p.text.length > left) return `${p.title}\n\nToo long to show here: ${p.command}`;
    left -= p.text.length;
    return `${p.title}\n\n${p.text}`;
  }).join('\n\n');
}

/** Blocks for `ms`. The CLI is synchronous throughout. */
export const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/*
 * A test that leaves a server running leaves it holding the output pipe, and spawnSync waits for the pipe. So the command
 * runs in its own process group under a small runner, which ends the rest of the group once `sh` has exited.
 */
const GROUP_RUNNER = `
const { spawn } = require('node:child_process');
const [command, timeoutMs] = process.argv.slice(1);
const child = spawn('sh', ['-c', command], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
const out = [];
child.stdout.on('data', (d) => out.push(d));
child.stderr.on('data', (d) => out.push(d));
const killGroup = (signal) => { try { process.kill(-child.pid, signal); } catch {} };
let code = 1;
let timedOut = false;
let ended = false;
const end = () => {
  if (ended) return;
  ended = true;
  if (timedOut) out.push(Buffer.from('\\n[timed out]'));
  process.stdout.write(Buffer.concat(out), () => process.exit(timedOut ? 124 : code));
};
setTimeout(() => { timedOut = true; killGroup('SIGTERM'); setTimeout(() => killGroup('SIGKILL'), 2000).unref(); }, Number(timeoutMs)).unref();
child.on('exit', (c) => {
  code = c ?? 1;
  killGroup('SIGTERM');
  setTimeout(() => killGroup('SIGKILL'), 2000).unref();
  setTimeout(end, 3000);
});
child.on('close', end);
`;

/** How long one gate or one AC test may take. */
export const COMMAND_TIMEOUT = 10 * 60_000;

/**
 * Runs a shell command. What it leaves running is ended when it exits.
 * @returns {{ code: number, output: string }} code 124 when it took longer than timeoutMs
 */
export function runShell(command, cwd, timeoutMs = COMMAND_TIMEOUT) {
  const r = spawnSync(process.execPath, ['-e', GROUP_RUNNER, `(${command}\n) 2>&1`, String(timeoutMs)], {
    cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  return { code: r.status ?? 1, output: (r.stdout || '') + (r.error ? `\n${r.error.message}` : '') };
}
