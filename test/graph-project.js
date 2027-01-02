import { createHash } from 'node:crypto';
import { copyOf, makeProject } from './helpers.js';

/** The example graph of PLAN.md: two shared features and three others in a first phase, one feature in a second. */
export const example = () => ({
  version: 1,
  product: 'room-booking',
  phases: [
    { id: 'mvp', title: 'MVP', order: 1, budget_minutes: 240, features: ['settings', 'design-system', 'authentication', 'public-catalog', 'contact'] },
    { id: 'billing', title: 'Billing', order: 2, budget_minutes: 90, features: ['invoices'] },
  ],
  nodes: {
    settings: node('settings', 'shared', 1, ['language', 'time-zone']),
    'design-system': node('design-system', 'shared', 2, ['tokens']),
    authentication: { ...node('authentication', 'feature', 1, ['registration', 'login', 'forgot-password']), resources: ['database'] },
    'public-catalog': { ...node('public-catalog', 'feature', 2, ['listing', 'detail']), merge_policy: 'auto' },
    contact: node('contact', 'feature', 3, ['contact-form']),
    invoices: node('invoices', 'feature', 1, ['issue']),
  },
});

const node = (id, kind, priority, units) => ({ kind, priority, spec: `docs/features/${id}/spec.md`, areas: [id], units });
const hash = (text) => createHash('sha256').update(text).digest('hex');
const unitOf = (unit, i) => `### \`AC-0${i + 1}\` It has ${unit}

- **Unit:** \`${unit}\`
- **Check:** \`test\`
- **Tests:** \`test/acceptance/ID/${unit}.sh\`
- **Example:** the line ID-${unit}

**Given** the product

**When** it is read

**Then** it has the line ID-${unit}
`;

/** A spec with one tested AC for each unit. */
const spec = (id, units) => `# The ${id} feature

## Goal

A visitor uses it.

## Scope

- **In:** product.txt
- **Out:** the rest

## Units

${units.map((unit) => `- \`${unit}\` the product has ${unit}`).join('\n')}

## Contracts

One line for each unit.

## Edge cases and errors

None.

## Acceptance criteria

${units.map(unitOf).join('\n').replaceAll('ID', id)}`;

let approved;
process.on('exit', () => approved?.cleanup());

/** makeProject with the example graph approved on main, and shortcuts to where a feature can stand. */
export function makeGraphProject() {
  approved ??= approve(makeProject());
  return withShortcuts(copyOf(approved));
}

function approve(p) {
  const { nodes } = example();
  const ids = Object.keys(nodes);
  p.write('docs/features/graph.json', JSON.stringify(example(), null, 2));
  for (const id of ids) {
    p.write(`docs/features/${id}/spec.md`, spec(id, nodes[id].units));
    for (const unit of nodes[id].units) p.write(`test/acceptance/${id}/${unit}.sh`, `. ./test/helpers/has.sh\nhas ${id}-${unit}\n`);
  }
  p.commit('Plan');
  for (const id of ids) {
    p.tried(id);
    p.review(id);
    const r = p.godwit(['lock', id]);
    if (r.code !== 0) throw new Error(r.err);
  }
  p.commit('Lock');
  p.git('push', '-q', 'origin', 'main');
  return p;
}

function withShortcuts(p) {
  const { nodes } = example();
  const verdicts = (id) => nodes[id].units.map((_, i) => ({ id: `AC-0${i + 1}`, verdict: 'pass', reason: 'Seen.', commit: 'x' }));
  return Object.assign(p, {
    /** The JSON of godwit graph. */
    graph(...args) {
      const r = p.godwit(['graph', '--json', ...args]);
      if (r.code !== 0) throw new Error(r.err);
      return JSON.parse(r.out);
    },
    /** `feature: state code` of the step a run needs now. */
    turn(...args) {
      const r = p.godwit(['next', ...args]);
      return `${r.out.replace(/^Run of .*\n/, '').split('\n')[0] || r.err} ${r.code}`;
    },
    /** Adds events to the record of the runs, `minutes` ago. */
    log(minutes, event) {
      const at = new Date(Date.now() - minutes * 60_000).toISOString();
      p.git('fetch', '-q', 'origin');
      const parent = p.git('ls-remote', 'origin', 'godwit/runs').split('\t')[0];
      const commit = p.git('commit-tree', p.git('hash-object', '-w', '-t', 'tree', '/dev/null'), ...(parent ? ['-p', parent] : []), '-m', JSON.stringify({ at, ...event }));
      p.git('push', '-q', 'origin', `${commit}:refs/heads/godwit/runs`);
    },
    /** Takes the steps of a run as the driver and its agents would, until it stops. worked: the features it worked on. */
    drive(...selector) {
      const worked = new Set();
      for (let i = 0; i < 40; i += 1) {
        const r = p.godwit(['next', ...selector]);
        if (r.code !== 1) return { worked: [...worked], ...r };
        const [, id, state] = r.out.match(/^(\S+): (\S+)$/m);
        const unit = Number(r.out.match(/^unit \S+, (\d+) of/m)?.[1] ?? 1);
        const commands = [...r.out.matchAll(/^\d\. git (.*)$/gm)].map((m) => m[1].split(' '));
        if (state === 'together') p.together = p.godwit(['together', ...selector]);
        else worked.add(id);
        if (commands.length) commands.forEach((c) => p.git(...c));
        else if (state === 'unbuilt') {
          p.unit(id, unit);
          p.godwit(['verify', id]);
        } else if (state === 'unjudged') p.judge(id, unit);
        else if (state === 'passed') p.godwit(['pr', id]);
        else if (state === 'waiting-for-ci') p.ci('success');
        else if (state !== 'together') throw new Error(`the driver does not know ${r.out}`);
      }
      throw new Error('the run does not end');
    },
    /** Changes files on origin's main, whatever branch is checked out. */
    onMain(change) {
      const back = p.git('symbolic-ref', '--short', 'HEAD');
      p.git('switch', '-q', 'main');
      p.git('pull', '-q', '--ff-only', 'origin', 'main');
      change();
      p.commit('Approve');
      p.git('push', '-q', 'origin', 'main');
      p.git('switch', '-q', back);
    },
    /** Changes graph.json in the working tree. */
    regraph(change) {
      const graph = JSON.parse(p.read('docs/features/graph.json'));
      change(graph);
      p.write('docs/features/graph.json', JSON.stringify(graph, null, 2));
    },
    runs: () => p.git('log', '--reverse', '--format=%B', 'origin/godwit/runs').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    /** `id: state` of every node, in the graph's order. */
    states: () => p.graph().nodes.map((n) => `${n.id}: ${n.state}`),
    eligible: () => p.graph('--eligible').nodes.map((n) => n.id),
    /** Puts merged implementations on main, with their evidence, without building them on a branch. */
    land(...landed) {
      p.git('switch', '-q', 'main');
      p.write('product.txt', [...new Set([...p.lines(), ...landed.flatMap((id) => nodes[id].units.map((unit) => `${id}-${unit}`))])].map((l) => `${l}\n`).join(''));
      for (const id of landed) {
        const record = { kind: 'verdicts', commit: 'x', lock: hash(p.read(`docs/features/${id}/lock.json`)), units: nodes[id].units, acs: verdicts(id), faults: [], notes: [] };
        p.write(`docs/features/${id}/evidence/002-verdicts-x.json`, JSON.stringify(record));
      }
      p.commit('Merge');
      p.git('push', '-q', 'origin', 'main');
    },
    /** Starts the feature's branch, with a line that is of no use to any unit, and pushes it. */
    begin(id) {
      p.start(id);
      p.product(...p.lines(), `${id}-draft`);
      p.git('push', '-q', 'origin', `HEAD:refs/heads/feature/${id}`);
    },
    /** Commits the line of the feature's n-th unit, as its builder does. */
    unit: (id, n) => p.product(...p.lines(), `${id}-${nodes[id].units[n - 1]}`),
    /** Judges the units up to the n-th: `failed` fail, the n-th passes and the ones before it are kept. */
    judge(id, n, ...failed) {
      const acs = verdicts(id).slice(0, n).map((v) => v.id);
      const judged = acs.filter((ac, i) => i === n - 1 || failed.includes(ac));
      return p.godwit(['judge', id], { input: {
        verdicts: judged.map((ac) => ({ ac, verdict: failed.includes(ac) ? 'fail' : 'pass', reason: `Saw ${ac}.`, reach: 'It reads the new line.' })),
        untouched: acs.filter((ac) => !judged.includes(ac)).map((ac) => ({ ac, why: 'It reads another line.' })),
      } });
    },
    /** Builds and passes units from the first to the `to`-th, one after another. */
    passUnits(id, to = nodes[id].units.length, from = 1) {
      for (let n = from; n <= to; n += 1) {
        p.unit(id, n);
        for (const r of [p.godwit(['verify', id]), p.judge(id, n)]) if (r.code !== 0) throw new Error(r.all);
      }
    },
  });
}
