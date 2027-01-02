import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordTrial } from '../src/trial.js';

const CLI = fileURLToPath(new URL('../cli/godwit.js', import.meta.url));
const FAKE_GH = fileURLToPath(new URL('./fake-gh.mjs', import.meta.url));

export const ARCHITECTURE = `# Architecture

## Stack

- **Data:** one text file, never a database.

## Checks

- **Base:** \`main\`
- **Lint:** \`sh lint.sh\`
- **Test roots:** \`test/acceptance\`, \`test/helpers\`
- **One test file:** \`sh {path}\`

## Product

Read product.txt.

## Quality policy

- Every line of product.txt
  is lower case.
`;

/** The graph with these features: `orders` is shared work, so the others wait for it. */
const graph = (ids) => JSON.stringify({
  version: 1,
  product: 'shop',
  phases: [{ id: 'mvp', title: 'MVP', order: 1, budget_minutes: 60, features: ids }],
  nodes: Object.fromEntries(ids.map((id) => [id, { kind: id === 'orders' ? 'shared' : 'feature', priority: 1, spec: `docs/features/${id}/spec.md`, areas: ['shop'], units: ['all'] }])),
}, null, 2);

/** Two ACs with a test, one only the evaluator checks, one only a person does. */
export const spec = (id) => `# The ${id} feature

## Goal

A customer sees it.

## Scope

- **In:** product.txt
- **Out:** the rest

## Units

- \`all\` a customer finds one and lists all

## Contracts

product.txt has the lines ${id}-find and ${id}-list.

## Edge cases and errors

None.

## Acceptance criteria

### \`AC-01\` It finds one

- **Unit:** \`all\`
- **Check:** \`test\`
- **Tests:** \`test/acceptance/${id}/find.sh\`
- **Example:** the line ${id}-find

**Given** the product

**When** it is read

**Then** it has the line ${id}-find

### \`AC-02\` It lists all

- **Unit:** \`all\`
- **Check:** \`test\`
- **Tests:** \`test/acceptance/${id}/list.sh\`
- **Example:** the line ${id}-list

**Given** the product

**When** it is read

**Then** it has the line ${id}-list

### \`AC-03\` It is quick

- **Unit:** \`all\`
- **Check:** \`evaluator\`
- **Example:** an answer within a second

**Given** the product

**When** it is read

**Then** it answers within a second

### \`AC-04\` It prints

- **Unit:** \`all\`
- **Check:** \`person\`
- **Example:** one page
- **Why:** the printer is in the office

**Given** the office printer

**When** a person prints it

**Then** one page comes out
`;

/** The first project of each kind in a test file; the others are copies of it, since building one takes many git calls. */
const made = {};
process.on('exit', () => Object.values(made).forEach((p) => p.cleanup()));

/** A project after setup; `approved`: with the spec of `orders` approved too. */
export function makeProject({ approved = false } = {}) {
  const kind = approved ? 'approved' : 'setup';
  if (!made[kind]) {
    made[kind] = project();
    if (approved) made[kind].approve();
  }
  return project(made[kind]);
}

/** A copy of a project as it stands, with an origin and a GitHub of its own. */
export const copyOf = (from) => project(from);

/** A project with an origin (a bare repository) and a GitHub that is a JSON file behind a fake gh. */
function project(from) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'godwit-test-')));
  const origin = join(home, 'acme', 'shop.git');
  const dir = join(home, 'work');
  const bin = join(home, 'fake-bin');
  const hub = join(home, 'github.json');
  if (from) cpSync(from.home, home, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE_GH}" "$@"\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const env = {
    ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_HUB: hub, FAKE_ORIGIN: origin,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com',
  };
  const exec = (file, args, cwd, input) => spawnSync(file, args, { cwd, env, input, encoding: 'utf8' });

  const p = {
    home, dir, origin,
    git(...args) {
      const r = exec('git', args, p.dir);
      if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}${r.stdout}`);
      return r.stdout.trim();
    },
    write(path, text) {
      mkdirSync(dirname(join(p.dir, path)), { recursive: true });
      writeFileSync(join(p.dir, path), text);
    },
    read: (path) => readFileSync(join(p.dir, path), 'utf8'),
    commit(message = 'change') {
      p.git('add', '-A');
      p.git('commit', '-q', '-m', message);
    },
    godwit(args, { input, cwd = p.dir } = {}) {
      const r = exec(process.execPath, [CLI, ...args], cwd, input === undefined ? undefined : typeof input === 'string' ? input : JSON.stringify(input));
      return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
    },
    /** What godwit next says of a run, which is started first when it was not. */
    next(...args) {
      const start = p.godwit(['start', ...args]);
      if (start.code !== 0) throw new Error(start.err);
      return p.godwit(['next', ...args]);
    },
    /** `state code` of godwit status. */
    status(id = 'orders') {
      const r = p.godwit(['status', id]);
      return `${r.out.split('\n')[0].replace(`${id}: `, '')} ${r.code}`;
    },
    hub: (change) => {
      const state = existsSync(hub) ? JSON.parse(readFileSync(hub, 'utf8')) : { pulls: [], checks: {}, required: [], rules: [], logs: {}, calls: [] };
      if (change) {
        change(state);
        writeFileSync(hub, JSON.stringify(state));
      }
      return state;
    },
    /** The result of `name` on the pull request's last commit. */
    ci: (conclusion, name = 'godwit check') => p.hub((h) => {
      const sha = p.git('rev-parse', 'HEAD');
      h.checks[sha] = [...(h.checks[sha] ?? []).filter((c) => c.name !== name), { id: 7, name, conclusion, html_url: `https://ci/${name}` }];
    }),
    /** Puts the feature in the graph and locks its spec on main, as a merged spec pull request would. */
    approve(id = 'orders') {
      const back = p.git('symbolic-ref', '--short', 'HEAD');
      p.git('switch', '-q', 'main');
      p.git('pull', '-q', '--ff-only', 'origin', 'main');
      const file = 'docs/features/graph.json';
      const ids = existsSync(join(p.dir, file)) ? JSON.parse(p.read(file)).phases[0].features : [];
      p.write(file, graph([...new Set([...ids, id])]));
      if (p.git('status', '--porcelain')) p.commit('Graph');
      p.write(`docs/features/${id}/spec.md`, spec(id));
      for (const t of ['find', 'list']) p.write(`test/acceptance/${id}/${t}.sh`, `. ./test/helpers/has.sh\nhas ${id}-${t}\n`);
      p.tried(id);
      p.review(id);
      const r = p.godwit(['lock', id]);
      if (r.code !== 0) throw new Error(r.err);
      p.commit(`Spec of ${id}`);
      p.git('push', '-q', 'origin', 'main');
      p.git('switch', '-q', back);
    },
    /** Records that the AC tests can tell right from wrong, without a trial. */
    tried: (id = 'orders') => recordTrial({ root: p.dir }, id, { acs: [], wrong: [] }),
    /** The reviewer's passes on the draft, without a finding. words: what the human says now, in a change of the feature. */
    review(id = 'orders', words) {
      if (!existsSync(join(p.dir, INTENT))) p.write(INTENT, intent(source('S-01', 'The product has lines.')));
      if (words) p.write(INTENT, `${p.read(INTENT)}\n${source(`S-${id}-${p.read(INTENT).split(`### \`S-${id}-`).length}`, words)}\n`);
      for (let brief = p.godwit(['brief', 'reviewer', id]); !/: reviewed/.test(brief.out); brief = p.godwit(['brief', 'reviewer', id])) {
        const ids = (part, pattern) => [...(brief.out.split(part)[1] ?? '').split(/^## /m)[0].matchAll(pattern)].map(([, x]) => x);
        const covers = [...ids('## Expected, and covered by no other feature', /^- (E-\S+)/gm), ...ids('## Expected, and covered by another feature', /^- (E-\S+)/gm)];
        const input = brief.out.startsWith('# First pass')
          ? { expected: ids('## New words', /^### (S-\S+)/gm).map((s) => ({ title: `As ${s} says`, from: [s], examples: 'its lines' })) }
          : { criteria: [...p.read(`docs/features/${id}/spec.md`).matchAll(/^### `(AC-\d+)`/gm)].map(([, ac]) => ({ ac, from: ['S-01'], covers, result: 'its line' })) };
        const r = p.godwit(['review', id], { input });
        if (r.code !== 0) throw new Error(r.all);
      }
    },
    start: (id = 'orders') => p.git('switch', '-q', '--no-track', '-c', `feature/${id}`, 'origin/main'),
    product(...lines) {
      p.write('product.txt', lines.map((l) => `${l}\n`).join(''));
      p.commit('Build');
    },
    evidence: (id = 'orders') => (existsSync(join(p.dir, `docs/features/${id}/evidence`)) ? readdirSync(join(p.dir, `docs/features/${id}/evidence`)).sort() : []),
    record: (n, id = 'orders') => JSON.parse(p.read(`docs/features/${id}/evidence/${p.evidence(id)[n]}`)),
    /** Everything up to a passed evaluation. */
    pass(id = 'orders') {
      p.product(...p.lines(), `${id}-find`, `${id}-list`);
      p.godwit(['verify', id]);
      return p.godwit(['judge', id], { input: passAll });
    },
    lines: () => p.read('product.txt').split('\n').filter(Boolean),
    /** Merges the feature's branch into main on origin, as the human does. */
    merge(id = 'orders') {
      p.git('switch', '-q', 'main');
      p.git('pull', '-q', '--ff-only', 'origin', 'main');
      p.git('merge', '-q', '--no-ff', '--no-edit', `feature/${id}`);
      p.git('push', '-q', 'origin', 'main');
    },
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };

  if (from) {
    const config = join(dir, '.git/config');
    writeFileSync(config, readFileSync(config, 'utf8').replaceAll(from.home, home));
    return p;
  }
  mkdirSync(origin, { recursive: true });
  exec('git', ['init', '-q', '--bare', '-b', 'main'], origin);
  exec('git', ['clone', '-q', origin, dir], home);
  p.write('architecture.md', ARCHITECTURE);
  p.write('lint.sh', 'test ! -e lint-fails\n');
  p.write('test/helpers/has.sh', 'has() { grep -qx "$1" product.txt || { echo "no line $1"; exit 1; }; }\n');
  p.write('product.txt', '');
  p.write('.github/workflows/godwit.yml', 'name: godwit check\n');
  p.git('checkout', '-q', '-B', 'main');
  p.commit('Setup');
  p.git('push', '-q', 'origin', 'main');
  p.hub(() => {});
  return p;
}

const INTENT = 'docs/features/intent.md';
/** One source of intent.md, and the file with some. */
export const source = (id, words, settles) => `### \`${id}\` What the human said\n\n- **From:** the human\n${settles ? `- **Settles:** \`${settles}\`\n` : ''}\n> ${words}`;
export const intent = (...sources) => `# Intent\n\n## Sources\n\n${sources.join('\n\n')}\n`;

/** decisions.md with these choices, in its form. */
export const choices = (...titles) => `# Decisions\n\n${titles.map((t) => `## ${t}\n\n- **Decision:** ${t}.\n- **Reason:** the spec names none.\n- **Rejected:** the other way.\n`).join('\n')}`;
export const verdict = (ac, value = 'pass', reason = `Saw ${ac}.`) => ({ ac, verdict: value, reason });
export const passAll = { verdicts: ['AC-01', 'AC-02', 'AC-03'].map((ac) => verdict(ac)) };
/** The same after a fix: each AC says how the diff can touch it. */
export const passAgain = { verdicts: passAll.verdicts.map((v) => ({ ...v, reach: 'It reads the changed line.' })) };
export const untouched = (ac, why = `${ac} reads another line.`) => ({ ac, why });
