import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { EXIT, GodwitError, bullets, fit, short } from './core.js';
import { parseSpec } from './docs.js';
import { branchesOf, changedFiles, commitOf, conflicted, currentBranch, dirtyPaths, fetchBranches, forkPoint, isAncestor, push, readAllAt, readAt } from './git.js';
import { checksOn, createPull, failureLog, openPull, requiredChecks, slugOf, updatePull } from './github.js';
import { parseGraph, placeProblems } from './graph.js';
import { coverageOf, draftFiles, faultsIn, nextSource, sourcesOf, standing, stepFor, uncovered, unsettled, wordsAt } from './intent.js';
import { jointStanding, jointStep } from './joint.js';
import { inside, isLocked, lockAt, lockProblemsOf, needsTrial } from './lock.js';
import { brokenBase, whySilent } from './next.js';
import { some } from './order.js';
import { FEATURES, GRAPH, INTENT, REVIEW, draftSpec, paths, testCommand } from './project.js';
import { finishedAt } from './state.js';
import { trialLines, trialOf, trialStep, tryTests, untried } from './trial.js';

/**
 * A plan is drafted on a branch plan/<name> and approved by merging its one pull request: graph.json, and the specs,
 * reviews, locks and AC tests of what is new. It builds nothing, and it leaves alone what is accepted, which is every
 * feature that is merged. What those should do differently is a change of their own (godwit change).
 */

export const PLAN = 'plan/';
export const isPlan = (branch) => Boolean(branch?.startsWith(PLAN));

const agent = (state, reasons, steps) => ({ state, code: EXIT.AGENT, reasons, steps });
const human = (state, reasons, steps) => ({ state, code: EXIT.HUMAN, reasons, steps });

/** The approved plan on the base, or an empty one: { phases, nodes, finished }. */
function approvedPlan(project) {
  const text = readAt(project.root, project.baseRef, GRAPH);
  if (text === null) return { phases: [], nodes: [], finished: new Set() };
  const { errors, ...graph } = parseGraph(text);
  if (errors.length) throw new GodwitError(`The plan on ${project.baseRef} cannot be used:\n${bullets(errors).join('\n')}`, EXIT.HUMAN);
  return { ...graph, finished: finishedAt(project, project.baseRef, graph.nodes.map((n) => n.id)) };
}

/** What a plan may not do to the approved one, whoever asks: CI holds this again. */
function trespasses(project, approved, graph, changed) {
  const { root, baseRef, testRoots } = project;
  const done = approved.nodes.filter((n) => approved.finished.has(n.id));
  const closed = approved.phases.filter((p) => p.features.every((id) => approved.finished.has(id)));
  const now = new Map(graph.nodes.map((n) => [n.id, n]));
  const firstNew = graph.phases.findIndex((p) => !approved.phases.some((old) => old.id === p.id));
  const inRoots = inside(testRoots);

  const owners = new Map();
  if (changed.some(inRoots)) {
    const locks = readAllAt(root, baseRef, done.map((n) => paths(n.id).lock));
    done.forEach(({ id }, i) => Object.keys(JSON.parse(locks[i]).files ?? {}).forEach((file) => owners.set(file, id)));
  }
  const ownerOf = (path) => owners.get(path) ?? done.find((n) => path.startsWith(`${paths(n.id).dir}/`))?.id;
  const isWork = (path) => /^[^/]+\/(evidence\/|decisions\.md$)/.test(path.slice(FEATURES.length + 1));
  return [
    ...changed.flatMap((path) => {
      const owner = ownerOf(path);
      if (owner) return [`${path} belongs to ${owner}, which is merged: /godwit:change ${owner} is the way to change it`];
      const fits = inRoots(path) || (path.startsWith(`${FEATURES}/`) && !isWork(path));
      return fits ? [] : [`${path} does not belong in a plan: it holds the graph, the specs and their tests`];
    }),
    ...done.filter((n) => !isDeepStrictEqual(n, now.get(n.id))).map((n) => `node ${n.id} is merged and was ${now.has(n.id) ? 'changed' : 'removed'}`),
    ...closed.filter((p) => !isDeepStrictEqual(p, graph.phases.find((x) => x.id === p.id))).map((p) => `phase ${p.id} is complete and was changed: new work goes in a phase after it`),
    ...(firstNew >= 0 ? graph.phases.slice(firstNew).filter((p) => closed.some((c) => c.id === p.id)).map((p) => `phase ${graph.phases[firstNew].id} is new and comes before ${p.id}, which is complete`) : []),
  ];
}

/**
 * For CI, where HEAD is the plan's branch at `head` merged with the base: why its pull request may not be merged. The rest
 * of the plan is held by the rules for every pull request.
 */
export function planProblems(project, head) {
  const point = forkPoint(project.root, project.baseRef, head);
  const text = readAt(project.root, 'HEAD', GRAPH);
  const { errors, ...graph } = text === null ? { errors: [`${GRAPH} is not there`] } : parseGraph(text);
  if (errors.length) return errors;
  const approved = approvedPlan(project);
  const words = wordsAt(project, 'HEAD');
  const joint = words.missing || words.errors.length ? [] : jointStanding(project, words, approved, graph.nodes, 'HEAD').reasons;
  return [...trespasses(project, approved, graph, changedFiles(project.root, point, head)), ...joint];
}

/** What the draft in the working tree does to the approved plan. */
function draftOf(project) {
  const { root, baseRef } = project;
  const approved = approvedPlan(project);
  const changed = [...new Set([...changedFiles(root, forkPoint(root, baseRef, 'HEAD'), 'HEAD'), ...dirtyPaths(root)])];
  const text = existsSync(join(root, GRAPH)) ? readFileSync(join(root, GRAPH), 'utf8') : null;
  const { errors, phases = [], nodes = [] } = text === null ? { errors: [] } : parseGraph(text);
  const old = new Map(approved.nodes.map((n) => [n.id, n]));
  const open = nodes.filter((n) => old.has(n.id) && !approved.finished.has(n.id));
  const hasNewFiles = ({ id }) => changed.some((p) => p.startsWith(`${paths(id).dir}/`)) || testsOf(project, id).some((t) => changed.includes(t));
  return {
    approved, changed, open, hasNewFiles,
    graph: { phases, nodes },
    added: nodes.filter((n) => !old.has(n.id)),
    revised: open.filter((n) => !isDeepStrictEqual(n, old.get(n.id)) || hasNewFiles(n)),
    removed: approved.nodes.filter((n) => !nodes.some((x) => x.id === n.id)),
    errors: errors.map((e) => `${GRAPH}: ${e}`),
  };
}

/** The AC tests of a feature in the working tree; none while its spec cannot be read. */
function testsOf({ root }, id) {
  const file = join(root, paths(id).spec);
  return existsSync(file) ? (parseSpec(readFileSync(file, 'utf8')).acs ?? []).flatMap((ac) => ac.tests) : [];
}

/** The step that brings a planning branch up to date here, or null when there is one that is. */
function branchStep(project) {
  const { root, base, baseRef } = project;
  const offline = fetchBranches(root, base, PLAN);
  if (offline) return human('offline', [offline], ['The approved plan is on origin: bring it back, then ask again.']);
  const branch = currentBranch(root);
  if (!isPlan(branch)) {
    const dirty = dirtyPaths(root);
    if (dirty.length) return agent('elsewhere', [`uncommitted: ${some(dirty)}`], ['Commit it where it belongs, or ask the human.']);
    const open = branchesOf(root, PLAN).filter((b) => !isAncestor(root, `origin/${b}`, baseRef));
    return agent('elsewhere', ['a plan is drafted on a branch of its own', ...open.map((b) => `${b} is not merged yet`)], [
      ...(open.length ? [`When the human goes on with one of those plans: git switch ${open.length > 1 ? '<that branch>' : open[0]}`] : []),
      `${open.length ? 'For a new plan: ' : ''}git switch --no-track -c ${PLAN}<name> ${baseRef}   (a short name for what was asked)`,
    ]);
  }
  const clash = conflicted(root);
  if (clash.length) {
    const words = clash.filter((p) => p === INTENT || p === REVIEW);
    return agent('conflict', [`a merge was not finished: ${some(clash)}`], [
      ...(words.length ? [`git checkout ${baseRef} -- ${words.join(' ')}   (then add this plan's words again under the next ids: the reviewer reads them anew)`] : []),
      'Keep what both sides do in the other files, and commit the merge.',
    ]);
  }
  const remote = commitOf(root, `origin/${branch}`);
  for (const [ref, what] of [[remote && `origin/${branch}`, 'has commits this branch does not'], [baseRef, 'has moved since the plan was begun']]) {
    if (!ref || isAncestor(root, ref, 'HEAD')) continue;
    return agent('outdated', [`${ref} ${what}`], [...(dirtyPaths(root).length ? ['Commit the draft as it is.'] : []), `git merge --no-edit ${ref}`]);
  }
  return null;
}

/**
 * The one step the plan on this branch needs now; nothing remembers the last one.
 * @returns {{ state: string, code: number, reasons: string[], steps: string[] }} as nextStep
 */
export function planStep(project) {
  const { root, baseRef } = project;
  const first = branchStep(project);
  if (first) return first;

  // the words come before the plan, and are read before anybody sees one
  const words = wordsAt(project);
  const whole = standing(words, null);
  // a question between the specs waits for those on each of them
  if (!['reviewed', 'open'].includes(whole.state)) return agent(whole.state, whole.reasons, stepFor(null, whole.state));
  const draft = draftOf(project);
  const { approved, graph, added, revised, removed, changed } = draft;
  const touched = changedByWords(project, words, approved);
  if (touched.length) {
    return agent('not-a-plan', touched.map((id) => `the new words change what ${id} does, and it is merged`), [
      `Tell the human that this is a change: ${touched.map((id) => `/godwit:change ${id}`).join(', ')}, which keeps their words by itself.`,
      `Take the words of this plan back (git checkout ${baseRef} -- ${INTENT} ${REVIEW}) and add only what the plan is for.`,
    ]);
  }

  const wrong = draft.errors.length ? draft.errors : [
    ...trespasses(project, approved, graph, changed),
    ...removed.filter(({ id }) => existsSync(join(root, paths(id).dir))).map(({ id }) => `${paths(id).dir} is still there, and ${id} is not in the graph`),
  ];
  if (wrong.length) return agent('unusable', wrong, ['Correct the draft.']);
  if (!added.length && !revised.length && !removed.length && isDeepStrictEqual(approved.phases, graph.phases)) {
    return newWords(project, words).length
      ? agent('undrafted', ['the words were read, and the plan is as it was approved'], [`Draft it: ${GRAPH}, then the spec and the AC tests of each feature.`])
      : agent('unsaid', ['there are no new words of the human, and the plan is as it was approved'], stepFor(null, 'missing'));
  }
  const faults = [...added, ...revised].flatMap((node) => specProblems(project, graph, node, added.includes(node) || draft.hasNewFiles(node)));
  if (faults.length) return agent('unusable', faults, ['Correct the draft.']);

  // what is approved and not merged goes stale with the words it follows from, as a new draft does
  const isStale = ({ id }) => words.reviews.has(id) && standing(words, id, draftFiles(project, id)).state !== 'reviewed';
  const due = [...added, ...draft.open.filter((n) => draft.hasNewFiles(n) || isStale(n))];

  const blind = due.filter(({ id }) => needsTrial(lockAt(project, baseRef, id), draftFiles(project, id), id))
    .map(({ id }) => ({ id, why: untried(project, id, draftSpec(project, id)) })).filter((f) => f.why);
  if (blind.length) return agent('untried', blind.map((f) => f.why), blind.map((f) => trialStep(f.id)));

  // all that the reviewer can do comes before the questions, so that the human gets them at once
  const found = due.map(({ id }) => ({ id, ...standing(words, id, draftFiles(project, id)) }));
  const unread = found.filter((f) => ['unread', 'uncompared'].includes(f.state));
  if (unread.length) return agent('uncompared', unread.flatMap((f) => f.reasons), unread.flatMap((f) => stepFor(f.id, f.state)));
  const faulty = due.map(({ id }) => ({ id, reasons: faultsIn(words, id, draftFiles(project, id)) })).filter((f) => f.reasons.length);
  if (faulty.length) return agent('faulty', faulty.flatMap((f) => f.reasons), faulty.flatMap((f) => stepFor(f.id, 'faulty')));
  const joint = jointStanding(project, words, approved, graph.nodes);
  if (joint.state !== 'reviewed') return agent(joint.state, joint.reasons, [jointStep(joint.state)]);
  const open = [...found, whole].filter((f) => f.state === 'open');
  if (open.length) return human('open', open.flatMap((f) => f.reasons), stepFor(null, 'open'));
  const unclear = [
    ...due.flatMap(({ id }) => unsettled(words, id, draftFiles(project, id), draftSpec(project, id))),
    ...uncovered(words, graph.nodes.map((n) => n.id)),
  ];
  if (unclear.length) return agent('unsettled', unclear, ['Correct the draft, or ask the human and add their answer to the words.']);

  const unlocked = due.filter(({ id }) => !isLocked(project, id)).map(({ id }) => `godwit lock ${id}`);
  const dirty = dirtyPaths(root);
  const commit = 'Commit all of the draft.';
  // a lock is for a graph that is committed
  if (unlocked.length) return agent('unlocked', [], [...(dirty.includes(GRAPH) ? [commit] : []), ...unlocked, commit]);
  if (dirty.length) return agent('uncommitted', [`uncommitted: ${some(dirty)}`], [commit]);
  return pullStep(project);
}

/** The approved plan and the nodes of the draft, for the reviewer's look at all specs together; throws while the draft is not ready for it. */
export function draftedTogether(project) {
  const { graph, approved, errors } = draftOf(project);
  const open = graph.nodes.filter((n) => !approved.finished.has(n.id));
  const problems = errors.length ? errors : open.flatMap((n) => specProblems(project, graph, n, false));
  if (problems.length) throw new GodwitError(`The draft cannot be read together yet:\n${bullets(problems).join('\n')}`);
  return { approved, nodes: graph.nodes };
}

/** Runs the AC tests of a drafted feature against its stand-ins. Returns what is wrong with them, and what was seen. */
export function tryDraft(project, id, folder) {
  const { graph, approved, errors } = draftOf(project);
  const node = graph.nodes.find((n) => n.id === id);
  const problems = errors.length ? errors : node ? specProblems(project, graph, node, !approved.nodes.some((n) => n.id === id)) : [`${id} is not in ${GRAPH}`];
  if (problems.length) throw new GodwitError(`Nothing was tried:\n${bullets(problems).join('\n')}`);
  return tryTests(project, { nodes: graph.nodes, finished: approved.finished }, id, folder);
}

/** The human's words that are not approved yet. */
function newWords(project, { sources }) {
  const approved = sourcesOf(readAt(project.root, project.baseRef, INTENT)).map((s) => s.id);
  return sources.filter((s) => !approved.includes(s.id));
}

/** The merged features whose review rests on words that the new ones change. */
function changedByWords(project, words, { nodes, finished }) {
  const ids = nodes.map((n) => n.id).filter((id) => finished.has(id) && words.reviews.has(id));
  const locks = readAllAt(project.root, project.baseRef, ids.map((id) => paths(id).lock));
  return ids.filter((id, i) => {
    const { files = {} } = JSON.parse(locks[i]);
    return paths(id).review in files && standing(words, id, files).state !== 'reviewed';
  });
}

/** What is wrong with the draft of one feature before anybody reviews it. */
function specProblems(project, graph, node, isNew) {
  const { spec: path } = paths(node.id);
  const file = join(project.root, path);
  if (!existsSync(file)) return [`${path} does not exist; godwit card spec shows its form`];
  const spec = parseSpec(readFileSync(file, 'utf8'));
  if (spec.errors.length) return spec.errors.map((e) => `${path}:${e}`);
  return [...lockProblemsOf(project, node, spec, isNew), ...placeProblems(graph, node, spec)];
}

/** From the locked draft to the pull request the human merges. */
function pullStep(project) {
  const { root, base, baseRef } = project;
  const head = commitOf(root, 'HEAD');
  const slug = slugOf(root);
  const pull = openPull(slug, currentBranch(root));
  if (!pull?.body.includes(markerOf(head)) || pull.head !== head) return agent('unshown', [], ['godwit pr --plan']);
  const checks = checksOn(slug, head, requiredChecks(slug, base));
  const at = (c) => `CI: ${c.name} ${c.state === 'incomplete' ? `was ${c.result}` : 'failed'} on ${short(head)} (${c.url ?? 'no address'})`;
  const failed = checks.filter((c) => c.state === 'failed');
  if (failed.length) {
    const reason = brokenBase(project, slug);
    if (reason) return human('base-broken', [reason], [`Put ${baseRef} right in a pull request of its own and merge that.`]);
    return agent('ci-failed', failed.map(at), failed.map((c) => `Correct what ${c.name} names:\n\n${failureLog(slug, c)}`));
  }
  const incomplete = checks.filter((c) => c.state === 'incomplete');
  if (incomplete.length) return human('ci-incomplete', incomplete.map(at), [`Make the required checks run on ${pull.url}.`]);
  const running = checks.filter((c) => c.state === 'running').map((c) => c.name);
  if (running.length) {
    const silent = whySilent(project, 'HEAD', pull, checks);
    if (silent) return human('ci-silent', [silent], [`Look at ${pull.url}: is the workflow there, and does it run?`]);
    return agent('waiting-for-ci', [`running: ${running.join(', ')}`], ['godwit wait --plan   (with a Bash timeout of 600000 ms)']);
  }
  const { added, graph } = draftOf(project);
  const phases = graph.phases.filter((p) => added.some((n) => n.phase === p.id)).map((p) => `/godwit:run ${p.id}`);
  return { state: 'done', code: EXIT.DONE, reasons: [], steps: [`Read and merge ${pull.url}: that approves the plan.`, ...(phases.length ? [`Then start the work: ${phases.join(', ')}`] : [])] };
}

/* What the planner starts from */

/** The approved plan in one line for each feature, never the specs themselves. Returns a step instead when there is one to take first. */
export function planBrief(project) {
  const step = branchStep(project);
  if (step) return { step };
  const { root, baseRef } = project;
  const { phases, nodes, finished } = approvedPlan(project);
  const words = wordsAt(project);
  const specs = readAllAt(root, baseRef, nodes.map((n) => paths(n.id).spec));
  const index = nodes.map((n, i) => `- ${n.id} (${[n.phase, n.kind, finished.has(n.id) ? 'merged' : 'not merged', `areas: ${n.areas.join(', ')}`].join('; ')}): ${parseSpec(specs[i] ?? '').title ?? 'its spec cannot be read'}. Units: ${n.units.join(', ')}`);
  const closed = (p) => p.features.every((id) => finished.has(id));
  return { text: fit([
    phases.length ? '# Extend the approved plan' : '# The first plan of this product',
    bullets([
      `The human's next words go in ${INTENT} as \`${nextSource(words, null)}\`; \`godwit card intent\` prints its form.`,
      `A new phase goes at the end of ${GRAPH}, with order ${(phases.at(-1)?.order ?? 0) + 1}.`,
      `Test roots: ${project.testRoots.join(', ')}. One test file runs with: ${testCommand(project, `${project.testRoots[0]}/<file>`)}`,
      'The stack and the quality policy are in architecture.md.',
    ]).join('\n'),
    ...(phases.length ? [
      `## Phases\n\n${phases.map((p) => `- ${p.id}: ${p.title}, ${closed(p) ? 'complete, and closed to new work' : `${p.features.filter((id) => finished.has(id)).length} of ${p.features.length} merged`}`).join('\n')}`,
      { title: '## Approved features', text: index.join('\n'), command: `search ${GRAPH} for the areas the request is about, and read those specs` },
    ] : []),
  ]) };
}

/* The pull request */

const markerOf = (head) => `<!-- godwit:plan:${head} -->`;
const cell = (text) => String(text).replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ');
/** GitHub takes a body of 65,536 characters. */
const BODY_ROOM = 60_000;

/** Pushes the plan and opens its pull request, or brings it up to date. Returns it. */
export function showPlan(project) {
  const { root, base } = project;
  const step = planStep(project);
  if (!['unshown', 'waiting-for-ci', 'ci-failed', 'ci-incomplete', 'ci-silent', 'done'].includes(step.state)) {
    throw new GodwitError(`The plan is ${step.state}: there is nothing to show yet. godwit next --plan says what to do.`, step.code);
  }
  const branch = currentBranch(root);
  const problem = push(root, branch);
  if (problem) throw new GodwitError(`The plan is not pushed: ${problem}`);
  const draft = draftOf(project);
  const slug = slugOf(root);
  const before = approvedPlan(project).phases.map((p) => p.id);
  const fresh = draft.graph.phases.filter((p) => !before.includes(p.id));
  const title = `Plan: ${fresh.map((p) => p.title).join(', ') || [...draft.added, ...draft.revised, ...draft.removed].map((n) => n.id).join(', ') || 'the phases'}`;
  const body = bodyOf(project, draft, fresh);
  const pull = openPull(slug, branch);
  return pull ? updatePull(slug, pull.number, { title, body }) : createPull(slug, { title, body, branch, base, draft: false });
}

function bodyOf(project, { approved, graph, added, revised, removed, changed }, fresh) {
  const { root, baseRef } = project;
  const specs = new Map([...added, ...revised].map(({ id }) => [id, draftSpec(project, id)]));
  const old = new Map(approved.nodes.map((n) => [n.id, n]));
  const shared = (phase) => graph.nodes.filter((n) => n.phase === phase && n.kind === 'shared').map((n) => n.id);
  const waits = (n) => [...(n.kind === 'feature' ? shared(n.phase) : []), ...n.depends_on];
  const rows = (nodes) => nodes.map((n) => {
    const { acs, uses, title } = specs.get(n.id);
    return `| [${n.id}](${spot(root, n.id)}) ${cell(title)} | ${n.units.join(', ')} | ${acs.length} | ${cell(uses.map((u) => u.feature).join(', ') || 'nothing')} | ${waits(n).join(', ') || 'nothing in its phase'} |`;
  });
  const table = (nodes) => `| Feature | Units | ACs | Uses | Waits for |\n|---|---|---|---|---|\n${rows(nodes).join('\n')}`;
  const people = [...specs].flatMap(([id, { acs }]) => acs.filter((ac) => ac.check === 'person').map((ac) => `${id} ${ac.id} ${ac.title}: ${ac.why}`));
  const untested = [...specs].flatMap(([id, { acs }]) => acs.filter((ac) => ac.check === 'evaluator').map((ac) => `${id} ${ac.id} ${ac.title}: ${ac.example}`));
  const tried = [...specs.keys()].flatMap((id) => trialLines(trialOf(project, id) ?? { acs: [], wrong: [] }).map((l) => `${id} ${l}`));
  const policy = [...added, ...revised].filter((n) => n.merge_policy !== (old.get(n.id)?.merge_policy ?? 'manual')).map((n) => `${n.id}: ${n.merge_policy === 'auto' ? 'asks to be merged without you, once godwit may do that' : 'needs your merge again'}`);
  const kept = approved.nodes.filter((n) => ![...revised, ...removed].some((x) => x.id === n.id));
  const helpers = changed.filter((p) => inside(project.testRoots)(p) && readAt(root, baseRef, p) !== null && !revised.some(({ id }) => specs.get(id).acs.some((ac) => ac.tests.includes(p))));
  const text = [
    markerOf(commitOf(root, 'HEAD')),
    'Merging approves this plan and every spec in it. It builds nothing.',
    ...askedPart(project),
    ...graph.phases.filter((p) => added.some((n) => n.phase === p.id)).map((p) => `## ${fresh.includes(p) ? 'New phase' : 'Added to phase'}: ${p.title} (\`${p.id}\`)\n\n${table(added.filter((n) => n.phase === p.id))}${p.budget_minutes ? `\n\nTime for the phase: ${p.budget_minutes} minutes.` : ''}`),
    ...(revised.length ? [`## Changed since you approved them, and not merged yet\n\n${table(revised)}`] : []),
    ...(removed.length ? [`## Taken out of the plan\n\n${bullets(removed.map((n) => n.id)).join('\n')}`] : []),
    ...(policy.length ? [`## Who merges\n\n${bullets(policy).join('\n')}`] : []),
    ...(people.length ? [`## Only a person can check these\n\n${bullets(people).join('\n')}`] : []),
    ...(untested.length ? [`## No test checks these, only the evaluator does\n\n${bullets(untested).join('\n')}`] : []),
    ...(tried.length ? [`<details><summary>How each test failed when it was tried without the feature and on a wrong version of it</summary>\n\n${bullets(tried).join('\n')}\n\n</details>`] : []),
    ...(helpers.length ? [`## Test files that other features may use too\n\n${bullets(helpers).join('\n')}`] : []),
    `## Stays as it is\n\n${kept.length} approved features, ${kept.filter((n) => approved.finished.has(n.id)).length} of them merged. CI runs the AC tests of the merged ones on every pull request.`,
  ].join('\n\n');
  return text.length > BODY_ROOM ? `${text.slice(0, BODY_ROOM)}\n\n**Cut here: GitHub takes no more.** The rest is in the files of this pull request.` : text;
}

/** Where the spec of a feature is for a reader of the pull request. */
const spot = (root, id) => `https://github.com/${slugOf(root)}/blob/${commitOf(root, 'HEAD')}/${paths(id).spec}`;

/** What the human said for this plan, with what does each part of it. */
function askedPart(project) {
  const words = wordsAt(project);
  const fresh = newWords(project, words);
  const isNew = (id) => fresh.some((s) => s.id === id);
  if (!fresh.length) return [];
  const questions = new Map([...words.reviews.values()].flatMap((r) => r.findings.map((f) => [f.id, f.question])));
  const quote = (s) => [`### ${s.id} ${s.title}`, ...s.settles.map((f) => `You were asked: ${questions.get(f)}`), ...(s.asked ? [`You were asked:\n\n${s.asked}`] : []), s.words.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')].join('\n\n');
  const expected = coverageOf(words).filter((e) => e.from.some(isNew) || isNew(e.leftOut?.by));
  const [gone, asked] = [expected.filter((e) => e.leftOut), expected.filter((e) => !e.leftOut)];
  const folded = (title, lines) => (lines.length ? [`<details><summary>${title}</summary>\n\n${bullets(lines).join('\n')}\n\n</details>`] : []);
  return [
    `## What you asked for\n\n${fresh.map(quote).join('\n\n')}`,
    ...(asked.length ? [`| What is expected from that | Done by |\n|---|---|\n${asked.map((e) => `| ${e.id} ${cell(e.title)} | ${cell(e.by.map(({ id, acs }) => `${id}: ${acs.join(', ')}`).join('; '))} |`).join('\n')}`] : []),
    ...folded('The examples of each', asked.map((e) => `${e.id}: ${e.examples}`)),
    ...folded('Expected at first, and replaced or left out by what you said later', gone.map((e) => `${e.id} ${e.title}. By ${e.leftOut.by}: ${e.leftOut.why}`)),
  ];
}
