import { GodwitError, bullets, short } from './core.js';
import { commitsRemoving, forkPoint, git, push, readAt } from './git.js';
import { createPull, slugOf, updatePull } from './github.js';
import { changeAt, lockAt } from './lock.js';
import { markerOf } from './next.js';
import { INTENT, branchOf, paths, specAt } from './project.js';

/** The pull request the human reads at the end: opened or brought up to date by the CLI, so no agent words it. */

/** Opens or updates the feature's pull request for the step nextStep found. Returns it. */
export function showPull(project, id, { state, reasons, local, pull }) {
  const slug = slugOf(project.root);
  const spec = specAt(project, 'HEAD', id);
  const isBlocked = state === 'blocked';
  if (!isBlocked) takeOutDecisions(project, id);
  const title = isBlocked ? `Blocked: ${spec.title}` : spec.title;
  const body = isBlocked ? blockedBody(project, id, local, reasons) : passedBody(project, id, spec, local);
  if (pull && (isBlocked || !pull.draft)) return updatePull(slug, pull.number, { title, body });
  // REST cannot turn a draft into a pull request that can be merged, so a new one takes its place
  if (pull) updatePull(slug, pull.number, { state: 'closed' });
  return createPull(slug, { title, body: pull ? `${body}\n\nTakes the place of #${pull.number}.` : body, branch: branchOf(id), base: project.base, draft: isBlocked });
}

const cell = (text) => text.replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ');

function passedBody(project, id, spec, local) {
  const { tests, verdicts } = local;
  const people = spec.acs.filter((ac) => ac.check === 'person');
  const rows = spec.acs.filter((ac) => ac.check !== 'person').map((ac) => {
    const v = verdicts.acs.find((x) => x.id === ac.id);
    return `| ${ac.id} ${cell(ac.title)} | ${ac.tests.length ? `passed on ${short(tests.commit)}` : 'none'} | ${cell(v.reason)} (${short(v.commit)}${v.untouched ? `; not judged again: ${cell(v.untouched)}` : ''}) |`;
  });
  return [
    markerOf('passed', local),
    ...changePart(project, id),
    ...(people.length ? [
      `## Only a person can check these\n\nMerging signs them off. Check them on ${short(tests.commit)}.`,
      ...people.map((ac) => [`### ${ac.id} ${ac.title}`, `Why a person: ${ac.why}`, bullets(ac.steps.map((s) => `**${s.keyword}** ${s.text}`)).join('\n'), `Example: ${ac.example}`].join('\n\n')),
    ] : []),
    ...unitsPart(local),
    `## Acceptance criteria\n\n| AC | Its test | The evaluator |\n|---|---|---|\n${rows.join('\n')}`,
    ...decisions(project, id),
    `Spec: \`${paths(id).spec}\`. Failed rounds on the way: ${local.rounds}.`,
  ].join('\n\n');
}

function blockedBody(project, id, local, reasons) {
  return [
    markerOf('blocked', local),
    `## Blocked: this needs your decision\n\n${bullets(reasons).join('\n')}`,
    [
      'Is the spec right?',
      `- If it is not, say what it should be: \`/godwit:change ${id} <what should change>\`. The run goes on from there.`,
      `- If it is, \`godwit lock ${id}\` on the unchanged spec, on a branch of its own and merged, gives the agent new rounds. Then start the run with \`--new\`, since it goes by the older approval.`,
      `Every failed result, with its output, is in \`${paths(id).evidence}/\`.`,
    ].join('\n'),
    ...unitsPart(local),
    ...changePart(project, id),
    ...decisions(project, id),
  ].join('\n\n');
}

/** The units in build order, each with the commit it first passed on. */
function unitsPart({ units = [], unit, passedOn }) {
  if (units.length < 2) return [];
  const line = (u) => (passedOn.has(u) ? `${u}: passed on ${short(passedOn.get(u))}` : u === unit ? `${u}: **stopped here**` : `${u}: not started`);
  return [`## Units\n\n${units.map((u, i) => `${i + 1}. ${line(u)}`).join('\n')}`];
}

function decisions(project, id) {
  const text = decisionsAt(project, id);
  // each choice is a part of this section, not one beside it
  return text ? [`## What the agent chose where the spec left it open\n\n${text.replace(/^## /gm, '### ')}`] : [];
}

/**
 * The choices the pull request shows: those in decisions.md, and those that were in it when it was taken out. A change of
 * the spec put back the ones it left standing, so older ones do not count after it.
 */
export function decisionsAt(project, id, ref = 'HEAD') {
  const { root, baseRef } = project;
  const path = paths(id).decisions;
  const from = changeAt(project, ref, id)?.commit ?? forkPoint(root, baseRef, ref);
  const texts = [...commitsRemoving(root, from, ref, path).map((sha) => `${sha}^`), ref]
    .map((at) => readAt(root, at, path)?.replace(/^# .*\n/, '').trim())
    .filter(Boolean);
  return texts.filter((text, i) => !texts.slice(i + 1).some((later) => later.includes(text))).join('\n\n');
}

/** decisions.md is for the human who merges: the pull request keeps it, the base never gets it. */
function takeOutDecisions(project, id) {
  const { root } = project;
  const path = paths(id).decisions;
  if (readAt(root, 'HEAD', path) === null) return;
  git(root, 'rm', '-q', '--', path);
  git(root, 'commit', '-q', '-m', `Take out the decisions of ${id}: the pull request shows them`, '--', path);
  const problem = push(root, branchOf(id));
  if (problem) throw new GodwitError(`${path} is taken out, but that is not pushed: ${problem}`);
}

/** The line that says a pull request shows the spec as this lock changes it. */
export const changeMarker = (lock) => `<!-- godwit:change:${lock.hash} -->`;

/** GitHub takes a body of 65,536 characters. */
const DIFF_ROOM = 20_000;

/** First of all, what differs from the spec the human approved: merging approves it. */
function changePart(project, id) {
  const change = changeAt(project, 'HEAD', id);
  if (!change) return [];
  const { root, baseRef } = project;
  const lock = lockAt(project, 'HEAD', id);
  const point = forkPoint(root, baseRef, 'HEAD');
  const { spec, review } = paths(id);
  const tests = [...new Set([...Object.keys(lock.files), ...Object.keys(lockAt(project, baseRef, id).files), ...Object.keys(change.files)])].filter((p) => p !== spec && p !== review);
  const show = (files) => {
    const text = files.length ? git(root, 'diff', '--no-renames', point, 'HEAD', '--', ...files) : '';
    if (text.length > DIFF_ROOM) return `**Too long to show here.** Read it before you merge: \`git diff ${short(point)} ${short(change.commit)} -- ${files.join(' ')}\``;
    const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length + 1)));
    return text && `${fence}diff\n${text}\n${fence}`;
  };
  const specText = show([spec]);
  const testText = show(tests);
  const intentText = review in lock.files ? show([INTENT, review]) : '';
  return [
    changeMarker(lock),
    `## Changed in the spec you approved\n\nMerging approves this too. You asked for:\n\n${bullets(change.asked).join('\n')}`,
    specText || 'The text of the spec is as you approved it; only its tests changed.',
    ...(testText ? [`<details><summary>Its tests</summary>\n\n${testText}\n\n</details>`] : []),
    ...(intentText ? [`<details><summary>What it follows from</summary>\n\n${intentText}\n\n</details>`] : []),
  ];
}
