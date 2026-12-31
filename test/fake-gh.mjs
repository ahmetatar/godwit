// Stands in for `gh api <path> --method <m> [--input -]`: GitHub is the JSON file FAKE_HUB. The shapes of its answers are
// written after GitHub's REST documentation, not captured from it.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const [, , api, path, , method] = process.argv;
const hub = JSON.parse(readFileSync(process.env.FAKE_HUB, 'utf8'));
hub.calls.push(`${method} ${path}`);
const save = () => writeFileSync(process.env.FAKE_HUB, JSON.stringify(hub));
const fail = (why) => {
  save();
  process.stderr.write(`gh: ${why}\n`);
  process.exit(1);
};
const answer = (value) => {
  save();
  process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value));
  process.exit(0);
};
if (api !== 'api') fail('only gh api works in the cloud');
if (hub.down) fail(hub.down);

const tip = (branch) => execFileSync('git', ['--git-dir', process.env.FAKE_ORIGIN, 'rev-parse', branch], { encoding: 'utf8' }).trim();
const shown = (p) => ({ mergeable: true, mergeable_state: 'clean', requested_reviewers: [], requested_teams: [], ...p, base: { ref: p.base }, html_url: `https://hub/pull/${p.number}`, head: { sha: tip(p.branch) } });
const route = path.replace('repos/acme/shop/', '');
let m;
if (method === 'POST' && route === 'pulls') {
  const { title, body, head, base, draft } = JSON.parse(readFileSync(0, 'utf8'));
  if (hub.pulls.some((p) => p.branch === head && p.state === 'open')) fail('A pull request already exists (HTTP 422)');
  const pull = { number: hub.pulls.length + 1, title, body, branch: head, base, draft, state: 'open', created_at: new Date().toISOString() };
  hub.pulls.push(pull);
  answer(shown(pull));
}
if ((m = route.match(/^pulls\/(\d+)$/))) {
  const pull = hub.pulls.find((p) => p.number === Number(m[1]));
  if (method === 'PATCH') Object.assign(pull, JSON.parse(readFileSync(0, 'utf8')));
  answer(shown(pull));
}
if ((m = route.match(/^pulls\/(\d+)\/(reviews|comments)\?per_page=100$/))) answer(hub[m[2]]?.[m[1]] ?? []);
if ((m = route.match(/^pulls\?state=open&head=acme:(.*)$/))) answer(hub.pulls.filter((p) => p.state === 'open' && p.branch === decodeURIComponent(m[1])).map(shown));
if ((m = route.match(/^pulls\?state=open&per_page=(\d+)&page=(\d+)$/))) {
  const [size, page] = [Number(m[1]), Number(m[2])];
  const label = (p) => ({ ref: p.branch, label: `${p.owner ?? 'acme'}:${p.branch}` });
  answer(hub.pulls.filter((p) => p.state === 'open').slice(size * (page - 1), size * page).map((p) => ({ ...p, html_url: `https://hub/pull/${p.number}`, head: label(p) })));
}
if (route === 'branches/main') answer({ protection: { required_status_checks: { contexts: hub.required } } });
if (route === 'rules/branches/main') {
  if (hub.rules === null) fail('Upgrade to GitHub Pro (HTTP 403)');
  answer(hub.rules.map((context) => ({ type: 'required_status_checks', parameters: { required_status_checks: [{ context }] } })));
}
if ((m = route.match(/^commits\/(\w+)\/check-runs/))) answer({ check_runs: hub.checks[m[1]] ?? [] });
if ((m = route.match(/^commits\/(\w+)\/status/))) answer({ statuses: hub.statuses?.[m[1]] ?? [] });
if ((m = route.match(/^actions\/jobs\/(\d+)\/logs$/))) {
  const log = hub.logs[m[1]] ?? fail('Not Found (HTTP 404)');
  // word for word what gh 2.106.1 says
  if (log.includes('\u001B') && !process.argv.includes('--allow-escape-sequences')) fail('the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway');
  answer(log);
}
fail(`no such route ${method} ${path} (HTTP 404)`);
