import { GodwitError, bullets } from './core.js';
import { mustJudge } from './brief.js';
import { judgedAcs } from './state.js';

/**
 * The evaluator's answer, checked and turned into a verdicts result:
 *   { "verdicts": [{ "ac", "verdict": "pass" | "fail", "reason" }], "untouched": ["AC-02"], "faults": [{ "rule", "what" }], "notes": ["..."] }
 * Every AC is judged, or passed before and is untouched by the diff since; an untouched one keeps its verdict and the
 * commit that was made on. A fault blocks only when it cites a rule of the quality policy word for word.
 */
export function verdictsFrom(project, spec, { lock, before, tests }, input) {
  const { commit } = tests; // the code the tests passed on is the code judged
  const { verdicts, untouched = [], faults = [], notes = [] } = parse(input);
  const ids = judgedAcs(spec);
  const must = mustJudge(before, ids);
  const judged = verdicts.map((v) => v.ac);
  const all = [...judged, ...untouched];
  const policy = plain(project.policy);
  const problems = [
    ...[...new Set(all)].filter((ac) => !ids.includes(ac)).map((ac) => `${ac} is not an AC you judge`),
    ...[...new Set(all.filter((ac, i) => all.indexOf(ac) !== i))].map((ac) => `${ac} is there more than once`),
    ...ids.filter((ac) => !all.includes(ac)).map((ac) => `${ac} is missing`),
    ...untouched.filter((ac) => must.includes(ac)).map((ac) => `${ac} has no passing verdict to keep: judge it`),
    ...faults.filter((f) => !plain(f.rule) || !policy.includes(plain(f.rule))).map((f) => `"${f.rule}" is not in the quality policy word for word: cite a rule, or make it a note`),
  ];
  if (problems.length) throw new GodwitError(`Nothing recorded:\n${bullets(problems).join('\n')}`);

  const acs = ids.map((id) => {
    const v = verdicts.find((x) => x.ac === id);
    return v ? { id, verdict: v.verdict, reason: v.reason, commit } : before.acs.find((x) => x.id === id);
  });
  return { kind: 'verdicts', commit, lock: lock.hash, acs, faults, notes };
}

const plain = (text) => text.replace(/\s+/g, ' ').trim();
const isText = (v) => typeof v === 'string' && v.trim() !== '';

function parse(input) {
  let answer;
  try {
    answer = JSON.parse(input);
  } catch (e) {
    throw new GodwitError(`Nothing recorded: the verdicts are not JSON (${e.message}).`);
  }
  const { verdicts, untouched = [], faults = [], notes = [] } = answer ?? {};
  const ok = Array.isArray(verdicts) && verdicts.every((v) => isText(v?.ac) && ['pass', 'fail'].includes(v.verdict) && isText(v.reason))
    && Array.isArray(untouched) && untouched.every(isText)
    && Array.isArray(faults) && faults.every((f) => isText(f?.rule) && isText(f.what))
    && Array.isArray(notes) && notes.every(isText);
  if (!ok) throw new GodwitError('Nothing recorded: give {"verdicts":[{"ac","verdict":"pass"|"fail","reason"}],"untouched":[],"faults":[{"rule","what"}],"notes":[]}.');
  return answer;
}
