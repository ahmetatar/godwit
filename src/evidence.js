import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { short } from './core.js';
import { filesAt, git, push, readAllAt } from './git.js';
import { branchOf, paths } from './project.js';

/**
 * evidence/NNN-<kind>-<commit>.json, one file per result, failed ones too; never changed afterwards.
 *   tests     { kind, commit, lock, at, gates: [{ command, code, output }], acs: [{ id, runs: [{ command, code, output }] }] }
 *   verdicts  { kind, commit, lock, at, acs: [{ id, verdict, reason, commit }], faults: [{ rule, what }], notes: [] }
 * `lock` is the hash of the lock.json it was made for. Whether it passed is computed, not stored.
 */

/** The feature's results in a commit, oldest first; a file that is not one of them is left out. */
export function evidenceAt(project, ref, id) {
  const files = filesAt(project.root, ref, paths(id).evidence).sort();
  const texts = readAllAt(project.root, ref, files);
  return files.flatMap((path, i) => {
    try {
      const record = JSON.parse(texts[i]);
      const whole = Array.isArray(record.acs) && (record.kind === 'tests' ? Array.isArray(record.gates) : record.kind === 'verdicts' && Array.isArray(record.faults));
      return whole ? [{ ...record, path, name: path.split('/').pop().replace('.json', '') }] : [];
    } catch {
      return [];
    }
  });
}

/** What failed in a result, one line each; empty when it passed. */
export function failures(record) {
  if (record.kind === 'tests') {
    return [
      ...record.gates.filter((g) => g.code !== 0).map((g) => `gate \`${g.command}\` exited ${g.code}`),
      ...record.acs.filter((ac) => ac.runs.some((r) => r.code !== 0)).map((ac) => `${ac.id}: its test failed`),
    ];
  }
  return [
    ...record.acs.filter((ac) => ac.verdict !== 'pass').map((ac) => `${ac.id}: ${ac.reason}`),
    ...record.faults.map((f) => `${f.what} (rule: ${f.rule})`),
  ];
}

/** Writes a result, commits it alone and pushes the branch. Returns why the push failed, or null. */
export function record(project, id, result) {
  const { evidence } = paths(id);
  const dir = join(project.root, evidence);
  mkdirSync(dir, { recursive: true });
  const last = existsSync(dir) ? Math.max(0, ...readdirSync(dir).map((f) => Number.parseInt(f, 10) || 0)) : 0;
  const path = `${evidence}/${String(last + 1).padStart(3, '0')}-${result.kind}-${short(result.commit)}.json`;
  writeFileSync(join(project.root, path), `${JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2)}\n`);
  git(project.root, 'add', '-f', '--', path);
  git(project.root, 'commit', '-q', '-m', `Record ${result.kind} of ${id}: ${failures(result).length ? 'failed' : 'passed'}`, '--', path);
  return push(project.root, branchOf(id));
}
