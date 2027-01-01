import { GodwitError, bullets } from './core.js';
import { mustJudge } from './brief.js';
import { judgedAcs } from './state.js';

/**
 * The evaluator's answer, checked and turned into a verdicts result:
 *   { "verdicts": [{ "ac", "verdict": "pass" | "fail", "reason", "reach" }], "untouched": [{ "ac", "why" }], "faults": [{ "rule", "what" }], "blockers": ["..."] }
 * Every AC is judged, or passed before and is untouched by the diff since; an untouched one keeps its verdict and the
 * commit that was made on. For an AC that may be kept, both answers need their reason: `reach`, how the diff can touch it,
 * or `why` it cannot. So neither judging everything again nor waving an AC through is the easy way out.
 * A fault blocks only when it cites the stack or a rule of the quality policy word for word.
 */
export function verdictsFrom(project, spec, { lock, before, tests, due }, input) {
  const { commit } = tests; // the code the tests passed on is the code judged
  const { verdicts, untouched = [], faults = [], blockers = [], notes = [] } = parse(input);
  const ids = judgedAcs(spec);
  const must = mustJudge(before, spec.acs.filter((ac) => ids.includes(ac.id)));
  const kept = untouched.map((u) => u.ac);
  const all = [...verdicts.map((v) => v.ac), ...kept];
  const rules = [project.stack, project.policy].map(plain);
  const problems = [
    ...[...new Set(all)].filter((ac) => !ids.includes(ac)).map((ac) => `${ac} is not an AC you judge`),
    ...[...new Set(all.filter((ac, i) => all.indexOf(ac) !== i))].map((ac) => `${ac} is there more than once`),
    ...ids.filter((ac) => !all.includes(ac)).map((ac) => `${ac} is missing`),
    ...kept.filter((ac) => must.includes(ac)).map((ac) => `${ac} has no passing verdict to keep, or no test that would notice a mistake: judge it`),
    ...verdicts.filter((v) => ids.includes(v.ac) && !must.includes(v.ac) && !isText(v.reach)).map((v) => `${v.ac} passed before: say in "reach" how the diff can touch it, or list it as untouched with the reason why it cannot`),
    ...faults.filter((f) => !plain(f.rule) || !rules.some((text) => text.includes(plain(f.rule)))).map((f) => `"${f.rule}" is not in the stack or the quality policy word for word: cite a rule or put the unresolved issue in blockers`),
  ];
  if (problems.length) throw new GodwitError(`Nothing recorded:\n${bullets(problems).join('\n')}`);

  const acs = ids.map((id) => {
    const v = verdicts.find((x) => x.ac === id);
    if (v) return { id, verdict: v.verdict, reason: v.reason, ...(must.includes(id) ? {} : { reach: v.reach }), commit };
    return { ...before.acs.find((x) => x.id === id), untouched: untouched.find((u) => u.ac === id).why };
  });
  // Older evaluators send notes. They must stop the delivery too.
  return { kind: 'verdicts', commit, lock: lock.hash, units: due, acs, faults, blockers: [...blockers, ...notes] };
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
  const { verdicts, untouched = [], faults = [], blockers = [], notes = [] } = answer ?? {};
  const ok = Array.isArray(verdicts) && verdicts.every((v) => isText(v?.ac) && ['pass', 'fail'].includes(v.verdict) && isText(v.reason))
    && Array.isArray(untouched) && untouched.every((u) => isText(u?.ac) && isText(u.why))
    && Array.isArray(faults) && faults.every((f) => isText(f?.rule) && isText(f.what))
    && [blockers, notes].every((list) => Array.isArray(list) && list.every(isText));
  if (!ok) throw new GodwitError('Nothing recorded: give {"verdicts":[{"ac","verdict":"pass"|"fail","reason","reach"}],"untouched":[{"ac","why"}],"faults":[{"rule","what"}],"blockers":[]}.');
  return answer;
}
