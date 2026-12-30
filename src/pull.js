import { bullets, short } from './core.js';
import { readAt } from './git.js';
import { createPull, slugOf, updatePull } from './github.js';
import { markerOf } from './next.js';
import { branchOf, paths, specAt } from './project.js';

/** The pull request the human reads at the end: opened or brought up to date by the CLI, so no agent words it. */

/** Opens or updates the feature's pull request for the step nextStep found. Returns it. */
export function showPull(project, id, { state, reasons, local, pull }) {
  const slug = slugOf(project.root);
  const spec = specAt(project, 'HEAD', id);
  const isBlocked = state === 'blocked';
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
    ...(people.length ? [
      `## Only a person can check these\n\nMerging signs them off. Check them on ${short(tests.commit)}.`,
      ...people.map((ac) => [`### ${ac.id} ${ac.title}`, `Why a person: ${ac.why}`, bullets(ac.steps.map((s) => `**${s.keyword}** ${s.text}`)).join('\n'), `Example: ${ac.example}`].join('\n\n')),
    ] : []),
    `## Acceptance criteria\n\n| AC | Its test | The evaluator |\n|---|---|---|\n${rows.join('\n')}`,
    ...decisions(project, id),
    ...(verdicts.notes?.length ? [`## The evaluator's notes\n\nThey block nothing.\n\n${bullets(verdicts.notes).join('\n')}`] : []),
    `Spec: \`${paths(id).spec}\`. Failed rounds on the way: ${local.rounds}.`,
  ].join('\n\n');
}

function blockedBody(project, id, local, reasons) {
  return [
    markerOf('blocked', local),
    `## Blocked: this needs your decision\n\n${bullets(reasons).join('\n')}`,
    [
      'Is the spec right?',
      `- If it is not, change it on a branch of its own, run \`godwit lock ${id}\` and merge that.`,
      `- If it is, \`godwit lock ${id}\` on the unchanged spec, merged, gives the agent new rounds.`,
      `Then start the run again. Every failed result, with its output, is in \`${paths(id).evidence}/\`.`,
    ].join('\n'),
    ...decisions(project, id),
  ].join('\n\n');
}

function decisions(project, id) {
  const text = readAt(project.root, 'HEAD', paths(id).decisions)?.replace(/^# .*\n/, '').trim();
  return text ? [`## What the agent chose where the spec left it open\n\n${text}`] : [];
}
