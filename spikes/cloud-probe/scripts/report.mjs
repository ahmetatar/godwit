// Usage: node report.mjs [--push]. Reads the hook log and measures the machine, git and GitHub access.
// --push also pushes HEAD to a new branch, probe/<time>. Prints JSON and writes probe-out/report.json.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, totalmem } from 'node:os';

function run(file, ...args) {
  try {
    return { ok: true, out: execFileSync(file, args, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stderr || e.message).trim().slice(0, 300) };
  }
}

const log = 'probe-out/hooks.jsonl';
const events = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
const fired = {};
for (const e of events) {
  const where = e.agentId ? `in ${e.agentType || 'an unnamed agent'}` : 'in the main session';
  const key = `${e.event}${e.source ? `:${e.source}` : ''} ${where}`;
  fired[key] = (fired[key] ?? 0) + 1;
}

const slug = run('git', 'remote', 'get-url', 'origin').out.match(/([^/:]+\/[^/]+?)(?:\.git)?$/)?.[1];
const branch = `probe/${new Date().toISOString().replace(/[:.]/g, '-')}`;
const report = {
  at: new Date().toISOString(),
  machine: { platform: platform(), node: process.version, cpus: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30) },
  remoteSession: process.env.CLAUDE_CODE_REMOTE ?? null,
  hooks: { fired, refused: events.filter((e) => e.refused).map((e) => e.agentType || (e.agentId ? 'an unnamed agent' : 'main session')) },
  github: slug ? {
    rest: run('gh', 'api', `repos/${slug}`, '--jq', '.permissions'),
    identity: run('gh', 'api', 'user', '--jq', '.login'),
    graphql: run('gh', 'pr', 'list', '--limit', '1'),
  } : 'no GitHub remote',
  push: process.argv.includes('--push') ? { branch, ...run('git', 'push', 'origin', `HEAD:refs/heads/${branch}`) } : 'not tried',
};
mkdirSync('probe-out', { recursive: true });
writeFileSync('probe-out/report.json', `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
