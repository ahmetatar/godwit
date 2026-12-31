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
  p.write('docs/features/PLAN.md', `# Plan\n\n## Intent\n\nRooms.\n\n## Features\n\n${ids.map((id) => `### \`${id}\` ${id}\n\nIt is there.\n`).join('\n')}`);
  for (const id of ids) {
    p.write(`docs/features/${id}/spec.md`, spec(id, nodes[id].units));
    for (const unit of nodes[id].units) p.write(`test/acceptance/${id}/${unit}.sh`, `. ./test/helpers/has.sh\nhas ${id}-${unit}\n`);
  }
  p.commit('Plan');
  for (const id of ids) {
    const r = p.godwit(['lock', id]);
    if (r.code !== 0) throw new Error(r.err);
  }
  p.commit('Lock');
  p.git('push', '-q', 'origin', 'main');
  return p;
}

function withShortcuts(p) {
  const { nodes } = example();
  const verdicts = (id, value = 'pass') => nodes[id].units.map((_, i) => ({ id: `AC-0${i + 1}`, verdict: value, reason: 'Seen.', commit: 'x' }));
  return Object.assign(p, {
    /** The JSON of godwit graph. */
    graph(...args) {
      const r = p.godwit(['graph', '--json', ...args]);
      if (r.code !== 0) throw new Error(r.err);
      return JSON.parse(r.out);
    },
    /** `id: state` of every node, in the graph's order. */
    states: () => p.graph().nodes.map((n) => `${n.id}: ${n.state}`),
    eligible: () => p.graph('--eligible').nodes.map((n) => n.id),
    /** Puts the evidence of a merged implementation on main, without building it. */
    land(...landed) {
      p.git('switch', '-q', 'main');
      for (const id of landed) {
        const record = { kind: 'verdicts', commit: 'x', lock: hash(p.read(`docs/features/${id}/lock.json`)), acs: verdicts(id), faults: [], notes: [] };
        p.write(`docs/features/${id}/evidence/002-verdicts-x.json`, JSON.stringify(record));
      }
      p.commit('Merge');
      p.git('push', '-q', 'origin', 'main');
    },
    /** Starts the feature's branch and pushes the lines of the first `n` units, and one that is of no use. */
    build(id, n = nodes[id].units.length) {
      p.start(id);
      p.product(...p.lines(), `${id}-draft`, ...nodes[id].units.slice(0, n).map((unit) => `${id}-${unit}`));
      p.git('push', '-q', 'origin', `HEAD:refs/heads/feature/${id}`);
    },
    judge: (id, ...failed) => p.godwit(['judge', id], { input: { verdicts: verdicts(id).map((v) => ({ ac: v.id, verdict: failed.includes(v.id) ? 'fail' : 'pass', reason: 'Seen.' })) } }),
  });
}
