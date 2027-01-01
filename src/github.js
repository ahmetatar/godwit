import { spawnSync } from 'node:child_process';
import { EXIT, GodwitError, sleep, tail } from './core.js';
import { git } from './git.js';

/** GitHub over `gh api` REST calls: the cloud's proxy refuses GraphQL, which `gh pr` needs. */

/** The name of the CI job that runs `godwit check`. */
export const CHECK = 'godwit check';
/** The jobs that check runs in side by side: this and a number. CHECK waits for them, and only they have a log worth reading. */
const PART = /^godwit part \d+$/;

const ATTEMPTS = 3;
/** The most GitHub lists in one answer. */
const PAGE = 100;
const ESCAPES = '--allow-escape-sequences';

/** owner/repo of origin; in the cloud origin is a proxy's address that ends the same way. */
export function slugOf(root) {
  const slug = git(root, 'remote', 'get-url', 'origin').match(/([^/:]+\/[^/]+?)(?:\.git)?\/?$/)?.[1];
  if (!slug) throw new GodwitError('origin is not a GitHub repository.', EXIT.HUMAN);
  return slug;
}

/** One REST call; `missing` is returned for a 403 or 404 when it is given. Throws, for the human, when GitHub does not answer. */
function api(path, { method = 'GET', body, missing, raw = false } = {}) {
  const args = ['api', path, '--method', method, ...(body ? ['--input', '-'] : [])];
  for (let attempt = 1; ; attempt += 1) {
    const r = spawnSync('gh', args, { encoding: 'utf8', input: body && JSON.stringify(body), timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
    if (r.status === 0) return raw ? r.stdout : JSON.parse(r.stdout);
    const why = (r.error?.message ?? r.stderr).trim();
    // gh holds back an answer with colours in it, such as a log, and names the flag; an older gh does not know the flag
    if (why.includes(ESCAPES) && !args.includes(ESCAPES)) {
      args.push(ESCAPES);
      continue;
    }
    const refused = /HTTP 4\d\d/.test(why);
    if (missing !== undefined && /HTTP 40[34]/.test(why)) return missing;
    // a write is not repeated: it may have arrived
    if (refused || method !== 'GET' || attempt === ATTEMPTS) throw new GodwitError(`GitHub did not answer ${method} ${path}: ${why}`, EXIT.HUMAN);
    sleep(2000 * attempt);
  }
}

const pull = (pr) => ({
  number: pr.number, url: pr.html_url, body: pr.body ?? '', draft: pr.draft, head: pr.head.sha, base: pr.base?.ref ?? null, createdAt: pr.created_at, mergeable: pr.mergeable ?? null,
  mergeState: pr.mergeable_state ?? null, asked: [...(pr.requested_reviewers ?? []).map((u) => u.login), ...(pr.requested_teams ?? []).map((t) => t.slug)],
});

/** The branch's open pull request, or null. */
export function openPull(slug, branch) {
  const [first] = api(`repos/${slug}/pulls?state=open&head=${slug.split('/')[0]}:${encodeURIComponent(branch)}`);
  return first ? pullAt(slug, first.number) : null;
}

/** Every open pull request as { number, url, draft }, by its branch in this repository; a fork's are left out. */
export function openPulls(slug) {
  const owner = slug.split('/')[0].toLowerCase();
  const found = new Map();
  for (let page = 1; ; page += 1) {
    const list = api(`repos/${slug}/pulls?state=open&per_page=${PAGE}&page=${page}`);
    for (const pr of list) if (pr.head.label.toLowerCase() === `${owner}:${pr.head.ref}`.toLowerCase()) found.set(pr.head.ref, { number: pr.number, url: pr.html_url, draft: pr.draft });
    if (list.length < PAGE) return found;
  }
}

/** One pull request, with whether it can be merged. */
export const pullAt = (slug, number) => pull(api(`repos/${slug}/pulls/${number}`));

export const createPull = (slug, { title, body, branch, base, draft }) => pull(api(`repos/${slug}/pulls`, { method: 'POST', body: { title, body, head: branch, base, draft } }));
export const updatePull = (slug, number, change) => pull(api(`repos/${slug}/pulls/${number}`, { method: 'PATCH', body: change }));

/**
 * What people said on a pull request: who wants a change last of all they said, and how many comments its code has. REST
 * does not tell whether a comment is settled.
 */
export function reviewsOf(slug, number) {
  const reviews = api(`repos/${slug}/pulls/${number}/reviews?per_page=${PAGE}`);
  const last = new Map(reviews.filter((r) => r.state !== 'COMMENTED').map((r) => [r.user?.login ?? 'someone', r.state]));
  const comments = api(`repos/${slug}/pulls/${number}/comments?per_page=${PAGE}`).length;
  return { wantChanges: [...last].filter(([, state]) => state === 'CHANGES_REQUESTED').map(([login]) => login), comments, isWhole: reviews.length < PAGE };
}

/** The checks a merge into the base needs, godwit's own always among them. */
export function requiredChecks(slug, base) {
  const branch = encodeURIComponent(base);
  const classic = api(`repos/${slug}/branches/${branch}`, { missing: {} }).protection?.required_status_checks?.contexts ?? [];
  const rules = api(`repos/${slug}/rules/branches/${branch}`, { missing: [] })
    .filter((r) => r.type === 'required_status_checks')
    .flatMap((r) => r.parameters.required_status_checks.map((c) => c.context));
  return [...new Set([CHECK, ...classic, ...rules])];
}

const FAILED = ['failure', 'timed_out', 'startup_failure', 'error'];

/**
 * Only success proves a required check ran. Skipped and neutral require attention without a code repair.
 * Cancelled or absent checks can still be rerun, so wait for a result.
 */
export function checksOn(slug, sha, names) {
  const runs = api(`repos/${slug}/commits/${sha}/check-runs?per_page=100`).check_runs
    .map((r) => ({ name: r.name, result: r.conclusion, job: r.id, url: r.html_url }));
  const statuses = api(`repos/${slug}/commits/${sha}/status?per_page=100`).statuses
    .map((s) => ({ name: s.context, result: s.state, job: null, url: s.target_url }));
  return names.map((name) => {
    const found = [...runs, ...statuses].filter((c) => c.name === name);
    const failed = found.find((c) => FAILED.includes(c.result));
    if (failed) {
      const parts = name === CHECK ? runs.filter((c) => PART.test(c.name) && FAILED.includes(c.result)) : [];
      return { name, state: 'failed', url: failed.url, jobs: parts.length ? parts : [failed] };
    }
    const incomplete = found.find((c) => ['neutral', 'skipped'].includes(c.result));
    if (incomplete) return { name, state: 'incomplete', result: incomplete.result, url: incomplete.url, jobs: [] };
    return { name, state: found.length && found.every((c) => c.result === 'success') ? 'passed' : 'running', url: found[0]?.url ?? null, jobs: [] };
  });
}

/** A job's log as its steps printed it: without times, colours and what the runner does after them. */
const plain = (log) => log
  .replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /gm, '')
  .replace(/\u001B\[[\d;?]*[A-Za-z]/g, '')
  .replace(/^Post job cleanup\.\r?\n[\s\S]*/m, '');

/** The end of each failed job's log, when it is a GitHub Actions job; else where to read it. */
export function failureLog(slug, { jobs }) {
  const lines = Math.min(80, Math.max(40, Math.floor(160 / jobs.length)));
  return jobs.map(({ name, job, url }) => {
    const log = job ? api(`repos/${slug}/actions/jobs/${job}/logs`, { missing: '', raw: true }) : '';
    const text = log ? tail(plain(log), lines) : `No log to show: ${url ?? 'the check gives no address'}`;
    return jobs.length > 1 ? `#### ${name}\n\n${text}` : text;
  }).join('\n\n');
}
