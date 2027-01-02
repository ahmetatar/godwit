import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { opening, stylesFor } from './banner.js';
import { builderBrief, evaluatorBrief } from './brief.js';
import { beforeChange, changeBrief, changeSpec, syncWords } from './change.js';
import { check } from './check.js';
import { EXIT, GodwitError, bullets, print, readInput, short, sleep, warn } from './core.js';
import { SCHEMAS, formatCard } from './docs.js';
import { failures, record } from './evidence.js';
import { currentBranch, git } from './git.js';
import { VIEWS, line, printGraph, viewOf } from './graph-view.js';
import { preTool, sessionStart } from './hook.js';
import { draftStanding, recordReview, reviewerBrief, stepFor, uncovered, wordsAt } from './intent.js';
import { jointBrief, jointStanding, jointStep, recordJoint } from './joint.js';
import { verdictsFrom } from './judge.js';
import { writeLock } from './lock.js';
import { nextStep, requireBranch } from './next.js';
import { draftedTogether, planBrief, planStep, showPlan, tryDraft } from './plan.js';
import { openProject, paths, requireBase, requireId } from './project.js';
import { showPull } from './pull.js';
import { resolveGraph } from './resolve.js';
import { runAcs, runGates, runner } from './run.js';
import { GRAPH_SCOPE, isScope, runStep, runTogether, scopeStatus, startRun } from './scope.js';
import { stateAt } from './state.js';
import { TRIAL_FORM } from './trial.js';

/** How long one `godwit wait` call lasts: less than the longest Bash call, 10 minutes. */
const WAIT = 9 * 60_000;
const POLL = 20_000;

/** The option of the commands that serve a feature's work and a plan alike. */
const OF_PLAN = { plan: { type: 'boolean' } };

const COMMANDS = {
  start: {
    usage: 'godwit start <feature or phase> | --graph   [--new]',
    summary: 'Start a run, or go on with one that did not end; --new: by the plan as it is approved now',
    options: { graph: { type: 'boolean' }, new: { type: 'boolean' } },
    run({ cwd, positionals, values }) {
      print(...startRun(openProject(cwd), selectorOf(positionals, values, this.usage), values.new));
      return EXIT.DONE;
    },
  },
  next: {
    usage: 'godwit next <feature or phase> | --graph | --plan',
    summary: 'The one step the run needs now, and who can take it; --plan: the plan being drafted',
    options: { graph: { type: 'boolean' }, ...OF_PLAN },
    run({ cwd, positionals, values }) {
      if (ofPlan(positionals, values, this.usage)) return showPlanStep(planStep(openProject(cwd)));
      const selector = selectorOf(positionals, values, this.usage);
      const step = runStep(openProject(cwd), selector);
      if (step.feature && step.feature !== selector) print(`Run of ${selector}`);
      return show(step.feature ?? selector, step, `godwit next ${selector}`);
    },
  },
  status: {
    usage: 'godwit status <feature or phase> | --graph',
    summary: 'Where it stands; only the exit code of this and of next says done',
    options: { graph: { type: 'boolean' } },
    run({ cwd, positionals, values }) {
      const id = selectorOf(positionals, values, this.usage);
      const project = openProject(cwd);
      if (isScope(project, id)) {
        const { nodes, code, problems = [] } = scopeStatus(project, id);
        print(...nodes.flatMap((n) => [`${n.id}: ${line(n)}`, ...n.reasons.map((r) => `  - ${r}`)]), ...problems);
        return code;
      }
      const { state, code, reasons, local } = nextStep(project, id);
      print(`${id}: ${state}`, ...unitLine(local), ...bullets(reasons));
      return code;
    },
  },
  graph: {
    usage: 'godwit graph [--summary | --phase <id> | --feature <id> | --eligible | --blocked] [--json]',
    summary: 'The approved graph with where every feature stands, which can start and why the others wait',
    options: { json: { type: 'boolean' }, ...VIEWS },
    run({ cwd, positionals, values: { json, ...views } }) {
      const [view, ...more] = Object.entries(views);
      if (positionals.length || more.length) throw new GodwitError(`Usage: ${this.usage}`, EXIT.USAGE);
      const project = openProject(cwd);
      const shown = viewOf(project, resolveGraph(project), view);
      if (json) print(JSON.stringify(shown, null, 2));
      else printGraph(shown);
      return EXIT.DONE;
    },
  },
  verify: {
    usage: 'godwit verify <id>',
    summary: 'Run every gate and the AC tests due so far on this commit and record the result',
    run: ({ project, id }) => verify(project, id),
  },
  brief: {
    usage: 'godwit brief <builder|evaluator|change|reviewer> <id> | plan   (reviewer also: --intent, --plan)',
    summary: 'What the builder, the evaluator, a plan, a change of the spec or its reviewer starts from',
    options: { intent: { type: 'boolean' }, ...OF_PLAN },
    run({ cwd, positionals: [role, ...rest], values }) {
      if (role === 'plan' && !rest.length && !values.intent && !values.plan) {
        const { step, text } = planBrief(openProject(cwd));
        if (step) return showPlanStep(step, 'godwit brief plan');
        print(text);
        return EXIT.DONE;
      }
      if (!['builder', 'evaluator', 'change', 'reviewer'].includes(role) || ((values.intent || values.plan) && role !== 'reviewer')) throw new GodwitError(`Usage: ${this.usage}`, EXIT.USAGE);
      if (ofPlan(rest, values, this.usage)) {
        const project = openProject(cwd);
        const { approved, nodes } = draftedTogether(project);
        const found = jointStanding(project, wordsAt(project), approved, nodes);
        if (found.state !== 'unjoined') return showJoint(project, found);
        print(jointBrief(project, approved, nodes));
        return EXIT.DONE;
      }
      const id = role === 'reviewer' ? reviewedOf(rest, values, this.usage) : requireId(rest, this.usage);
      const project = openProject(cwd);
      if (role === 'reviewer') {
        const found = draftStanding(project, id);
        if (!['unread', 'uncompared'].includes(found.state)) return showStanding(project, id, found);
        print(reviewerBrief(project, id, found));
        return EXIT.DONE;
      }
      if (role === 'change') {
        const first = beforeChange(project, id);
        if (first) return show(id, first, `godwit brief change ${id}`);
        print(changeBrief(project, id));
        return EXIT.DONE;
      }
      const step = nextStep(project, id);
      const states = role === 'builder' ? ['unbuilt', 'failing', 'decisions', 'ci-failed', 'conflict'] : ['unjudged'];
      if (!states.includes(step.state)) {
        warn(`There is nothing for the ${role} to do now. ${id} is ${step.state}.`, ...bullets(step.reasons));
        return EXIT.AGENT;
      }
      print(role === 'builder' ? builderBrief(project, id, step) : evaluatorBrief(project, id, step));
      return EXIT.DONE;
    },
  },
  change: {
    usage: 'godwit change <id>   (what the human asked for on stdin)',
    summary: 'Lock the spec and tests as they were changed on the feature\'s branch; merging its pull request approves them',
    run({ project, id }) {
      const { files, problem } = changeSpec(project, id, readInput('what the human asked for'));
      print(`Locked, with what the human asked for:`, ...bullets(files));
      if (problem) warn(`Committed, but not pushed: ${problem}`);
      return EXIT.DONE;
    },
  },
  review: {
    usage: 'godwit review <id> | --intent | --plan   (one pass of the review as JSON on stdin)',
    summary: 'The reviewer only: record what it expects from the human\'s words, then how a draft compares with that',
    options: { intent: { type: 'boolean' }, ...OF_PLAN },
    run({ cwd, positionals, values }) {
      if (ofPlan(positionals, values, this.usage)) {
        const project = openProject(cwd);
        const { approved, nodes } = draftedTogether(project);
        recordJoint(project, approved, nodes, readInput('the review as JSON'));
        return showJoint(project, jointStanding(project, wordsAt(project), approved, nodes));
      }
      const id = reviewedOf(positionals, values, this.usage);
      const project = openProject(cwd);
      const found = recordReview(project, id, readInput('the review as JSON'));
      if (!['unread', 'uncompared'].includes(found.state)) return showStanding(project, id, found);
      print(`Recorded. Go on: godwit brief reviewer ${id}`);
      return EXIT.DONE;
    },
  },
  sync: {
    usage: 'godwit sync <id>',
    summary: 'Take the base into a changed feature\'s branch when both added words of the human',
    run({ project, id }) {
      syncWords(project, id);
      print(`${id} has the words of the base and its own.`);
      return EXIT.DONE;
    },
  },
  judge: {
    usage: 'godwit judge <id>   (the verdicts as JSON on stdin)',
    summary: 'The evaluator only: record its verdicts',
    run: ({ project, id }) => judge(project, id),
  },
  pr: {
    usage: 'godwit pr <id> | --plan',
    summary: 'Open the pull request, or bring it up to date',
    options: OF_PLAN,
    run({ cwd, positionals, values }) {
      if (ofPlan(positionals, values, this.usage)) {
        print(showPlan(openProject(cwd)).url);
        return EXIT.DONE;
      }
      const id = requireId(positionals, this.usage);
      const project = openProject(cwd);
      const step = nextStep(project, id);
      if (!['passed', 'blocked'].includes(step.state)) {
        warn(`${id} is ${step.state}: there is nothing to show in a pull request yet.`, ...bullets(step.reasons));
        return EXIT.AGENT;
      }
      print(showPull(project, id, step).url);
      return EXIT.DONE;
    },
  },
  wait: {
    usage: 'godwit wait <id> | --plan',
    summary: 'Wait for the pull request\'s checks, for up to 9 minutes',
    options: OF_PLAN,
    run({ cwd, positionals, values }) {
      const id = ofPlan(positionals, values, this.usage) ? null : requireId(positionals, this.usage);
      const project = openProject(cwd);
      const ask = () => (id ? nextStep(project, id) : planStep(project));
      const end = Date.now() + WAIT;
      let step = ask();
      while (step.state === 'waiting-for-ci' && Date.now() + POLL < end) {
        sleep(POLL);
        step = ask();
      }
      return id ? show(id, step) : showPlanStep(step);
    },
  },
  together: {
    usage: 'godwit together <phase> | --graph',
    summary: 'Try the run\'s pull requests that are ready together, in a checkout that is thrown away',
    options: { graph: { type: 'boolean' } },
    run({ cwd, positionals, values }) {
      const results = runTogether(openProject(cwd), selectorOf(positionals, values, this.usage));
      print('', ...(results.length ? results.flatMap((r) => [`${Object.keys(r.heads).join(', ')}: ${r.result}`, ...bullets([...r.problems, ...r.notes])]) : ['Nothing to try together.']));
      return results.some((r) => r.result !== 'passed') ? EXIT.AGENT : EXIT.DONE;
    },
  },
  check: {
    usage: 'godwit check [--head <commit>] [--branch <name>] [--part <n>/<of>] [--wait <seconds>]',
    summary: 'CI: hold every rule again on the pull request merged with the base',
    options: { head: { type: 'string' }, branch: { type: 'string' }, part: { type: 'string' }, wait: { type: 'string' } },
    run({ cwd, values }) {
      const part = partOf(values.part ?? '1/1');
      if (!part) throw new GodwitError(`Usage: ${this.usage}, with n from 1 to of`, EXIT.USAGE);
      const wait = Number(values.wait ?? 0);
      if (!Number.isInteger(wait) || wait < 0) throw new GodwitError(`Usage: ${this.usage}`, EXIT.USAGE);
      const project = openProject(cwd);
      return check(project, { head: values.head ?? 'HEAD', branch: values.branch ?? currentBranch(project.root), part, wait });
    },
  },
  trial: {
    usage: 'godwit trial <id> <folder>',
    summary: 'Try the AC tests of a draft: they pass on a right stand-in for the product and fail on wrong ones',
    details: TRIAL_FORM,
    run({ cwd, positionals: [id, folder, ...more] }) {
      if (!folder || more.length) throw new GodwitError(`Usage: ${this.usage}`, EXIT.USAGE);
      const project = openProject(cwd);
      requireBase(project);
      const { problems, acs, wrong } = tryDraft(project, requireId([id], this.usage), resolve(cwd, folder));
      if (problems.length) {
        warn('', `${id}: nothing recorded:`, ...bullets(problems));
        return EXIT.AGENT;
      }
      print('', `${id}: ${acs.length} ACs tried, with ${wrong.length} wrong stand-ins. Recorded in ${paths(id).trial}.`);
      return EXIT.DONE;
    },
  },
  lock: {
    usage: 'godwit lock <id>',
    summary: 'Write lock.json for a finished spec and its AC tests; merging it approves them',
    run({ project, id }) {
      const lock = writeLock(project, id);
      print(`Wrote ${paths(id).lock} for:`, ...bullets(Object.keys(lock.files)), `Commit it with them on a branch such as spec/${id}. Merging its pull request approves the spec.`);
      return EXIT.DONE;
    },
  },
  card: {
    usage: 'godwit card <architecture|spec|intent|decisions>',
    summary: 'The format of a document, to read before writing one',
    run({ positionals: [kind] }) {
      if (!Object.hasOwn(SCHEMAS, kind ?? '')) throw new GodwitError(`Usage: ${this.usage}`, EXIT.USAGE);
      print(formatCard(kind));
      return EXIT.DONE;
    },
  },
  hook: {
    usage: 'godwit hook <session-start|pre-tool>',
    summary: 'For the plugin\'s hooks',
    run({ positionals: [event] }) {
      if (event === 'session-start') sessionStart(process.env);
      else if (event === 'pre-tool') {
        const answer = preTool(hookCall(readInput('the hook\'s call as JSON')));
        if (answer) print(JSON.stringify(answer));
      } else throw new GodwitError(`Usage: ${this.usage}`, EXIT.USAGE);
      return EXIT.DONE;
    },
  },
};

/** `2/4` as { number, of }, or null when there is no such part. */
function partOf(text) {
  const [, number, of] = text.match(/^(\d+)\/(\d+)$/)?.map(Number) ?? [];
  return number >= 1 && number <= of ? { number, of } : null;
}

/** What Claude Code gives a hook on stdin. */
function hookCall(text) {
  try {
    const call = JSON.parse(text);
    if (typeof call?.cwd === 'string') return call;
  } catch {
    // said below
  }
  throw new GodwitError('This is for Claude Code to call: stdin has to be a hook\'s call as JSON, with its cwd.', EXIT.USAGE);
}

/** The commands whose only argument is a feature's id. */
const WITH_ID = ['verify', 'change', 'sync', 'judge', 'lock'];

/** What a run is started with: a feature's or a phase's id, or --graph. */
function selectorOf(positionals, { graph }, usage) {
  if (!graph) return requireId(positionals, usage);
  if (positionals.length) throw new GodwitError(`Usage: ${usage}`, EXIT.USAGE);
  return GRAPH_SCOPE;
}

/** Whether a command is called for the plan that is being drafted. */
function ofPlan(positionals, { plan, graph, intent }, usage) {
  if (plan && (positionals.length || graph || intent)) throw new GodwitError(`Usage: ${usage}`, EXIT.USAGE);
  return Boolean(plan);
}

const showPlanStep = (step, again = 'godwit next --plan') => show('the plan', step, again);

/** Which unit is built now, when the feature has more than one. */
const unitLine = (local) => (local?.unit && local.units.length > 1 ? [`unit ${local.unit}, ${local.units.indexOf(local.unit) + 1} of ${local.units.length}`] : []);

function show(id, { state, code, reasons, steps, local }, again = `godwit next ${id}`) {
  print(`${id}: ${state}`, ...unitLine(local), ...bullets(reasons));
  if (steps.length) print('', code === EXIT.AGENT ? `Do this, then ask ${again} again:` : 'For the human:', ...steps.map((s, i) => `${i + 1}. ${s}`));
  return code;
}

/** What a review is of: a feature's id, or null with --intent, for the words the plan follows from. */
function reviewedOf(positionals, { intent }, usage) {
  if (!intent) return requireId(positionals, usage);
  if (positionals.length) throw new GodwitError(`Usage: ${usage}`, EXIT.USAGE);
  return null;
}

/** Where a review stands, for whoever drafts the plan. */
function showStanding(project, id, { state, reasons }) {
  const words = wordsAt(project);
  const left = state === 'reviewed' ? uncovered(words, [...words.reviews.keys()]) : [];
  print(`${id ?? 'the intent'}: ${state}`, ...bullets([...reasons, ...stepFor(id, state), ...left]));
  return state === 'reviewed' ? EXIT.DONE : state === 'open' ? EXIT.HUMAN : EXIT.AGENT;
}

/** Where the specs stand together: faults for whoever drafts, then the questions for the human. */
function showJoint(project, { state, reasons }) {
  const whole = state === 'reviewed' ? draftStanding(project, null) : null;
  if (whole && whole.state !== 'reviewed') return showStanding(project, null, whole);
  print(`the specs together: ${state}`, ...bullets(state === 'reviewed' ? [] : [...reasons, jointStep(state)]));
  return state === 'reviewed' ? EXIT.DONE : EXIT.AGENT;
}

/** The feature's state on its own branch, with its spec the approved one. */
function onBranch(project, id) {
  requireBase(project);
  requireBranch(project, id);
  const local = stateAt(project, 'HEAD', id);
  if (local.name === 'blocked') throw new GodwitError(`${id} needs a decision. godwit next ${id} says what to do.`, EXIT.HUMAN);
  if (['unlocked', 'broken'].includes(local.name)) throw new GodwitError(`${id} is ${local.name}. godwit next ${id} says what to do.\n${bullets(local.reasons).join('\n')}`);
  return { local, commit: git(project.root, 'rev-parse', 'HEAD') };
}

function save(project, id, result) {
  const problem = record(project, id, result);
  if (problem) warn(`Recorded and committed, but not pushed: ${problem}`);
  const failed = failures(result);
  print('', failed.length ? `${id}: ${failed.length} failed.` : `${id}: passed.`);
  return failed.length ? EXIT.AGENT : EXIT.DONE;
}

function verify(project, id) {
  const { local, commit } = onBranch(project, id);
  print(`Verifying ${id} on ${short(commit)}`, ...unitLine(local));
  const run = runner(project);
  const result = { kind: 'tests', commit, lock: local.lock.hash, units: local.due, gates: runGates(project, run), acs: runAcs(project, local.spec, run) };
  requireBranch(project, id); // a run that changed files did not run on this commit alone
  return save(project, id, result);
}

function judge(project, id) {
  const { local } = onBranch(project, id);
  if (local.name !== 'unjudged') {
    throw new GodwitError(`No verdicts taken: ${id} is ${local.name}. ${local.tests ? 'This code has its verdicts.' : 'There is no passing test result for this commit; run godwit verify first.'}`);
  }
  return save(project, id, verdictsFrom(project, local.spec, local, readInput('the verdicts as JSON')));
}

/** Every command takes these. */
const HELP = { help: { type: 'boolean', short: 'h' } };

function help() {
  const styles = stylesFor(process.stdout);
  const width = Math.max(...Object.keys(COMMANDS).map((n) => n.length));
  print(...opening(process.stdout), '',
    ...Object.entries(COMMANDS).map(([n, c]) => `  ${styles.bold(n.padEnd(width))}  ${c.summary}`), '',
    'godwit <command> --help shows how one is called.',
    'Exit codes: 0 done, 1 the agent can move it on, 2 only a human can, 64 called wrongly.');
}

/** Runs one command; returns the exit code. */
export async function main([name, ...args], cwd = process.cwd()) {
  if (!name || ['help', '--help', '-h'].includes(name)) {
    help();
    return name ? EXIT.DONE : EXIT.USAGE;
  }
  try {
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
    if (!command) throw new GodwitError(`There is no command ${name}. godwit help lists them.`, EXIT.USAGE);
    let parsed;
    try {
      parsed = parseArgs({ args, options: { ...command.options, ...HELP }, allowPositionals: true });
    } catch (e) {
      throw new GodwitError(`${e.message}\nUsage: ${command.usage}`, EXIT.USAGE);
    }
    const { positionals, values } = parsed;
    if (values.help) {
      print(`Usage: ${command.usage}`, '', command.summary, ...(command.details ? ['', command.details] : []));
      return EXIT.DONE;
    }
    if (!WITH_ID.includes(name)) return command.run({ cwd, positionals, values });
    const id = requireId(positionals, command.usage);
    return command.run({ cwd, project: openProject(cwd), id });
  } catch (e) {
    if (!(e instanceof GodwitError)) throw e;
    warn(e.message);
    return e.code;
  }
}
