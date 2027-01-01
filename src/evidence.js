import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { short } from './core.js';
import { filesAt, git, push, readAllAt } from './git.js';
import { FEATURES, branchOf, paths } from './project.js';

/**
 * evidence/NNN-<kind>-<commit>.json, one file per result, failed ones too; never changed afterwards.
 *   tests     { kind, commit, lock, units, at, gates: [{ command, code, output }], acs: [{ id, runs: [{ command, code, output }] }] }
 *   verdicts  { kind, commit, lock, units, at, acs: [{ id, verdict, reason, commit }], faults: [{ rule, what }], blockers: [] }
 * `lock` is the hash of the lock.json it was made for, `units` the units whose ACs were due. Whether it passed is computed, not stored.
 */

/** The feature's results in a commit, oldest first; a file that is not one of them is left out. */
export function evidenceAt(project, ref, id, { merged = false } = {}) {
  const records = recordsIn(project, ref, filesAt(project.root, ref, paths(id).evidence).sort());
  // Hold open deliveries with older notes too. Preserve the historical verdicts on the base
  // so lastVerdictsAt continues to include already merged features in regression testing.
  if (merged) return records;
  return records.map((r) => r.kind === 'verdicts' && r.notes?.length
    ? { ...r, blockers: [...(r.blockers ?? []), ...r.notes] } : r);
}

/** The features' last verdicts for the lock they have in a commit, as a map from id; one without any is left out. */
export function lastVerdictsAt(project, ref, locks) {
  const files = filesAt(project.root, ref, FEATURES).filter((p) => /^[^/]+\/evidence\/\d+-verdicts-[^/]+$/.test(p.slice(FEATURES.length + 1))).sort();
  const idOf = (path) => path.slice(FEATURES.length + 1).split('/')[0];
  const wanted = files.filter((p) => locks.has(idOf(p)));
  return new Map(recordsIn(project, ref, wanted).map((r) => [idOf(r.path), r]).filter(([id, r]) => r.kind === 'verdicts' && r.lock === locks.get(id)));
}

function recordsIn(project, ref, files) {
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
    ...(record.blockers ?? []).map((issue) => `Needs a decision: ${issue}`),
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
