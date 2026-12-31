import { randomUUID } from 'node:crypto';
import { EXIT, GodwitError } from './core.js';
import { commitEmpty, fetchBranches, messagesOf, pushCommit } from './git.js';

/**
 * What was started and how long it took, for all runs of the project: a branch of its own on origin with one empty commit
 * for each event, its message the event as JSON. It is only ever added to, and no feature's branch ever holds it.
 *   start    { run, at, do, selector, revision }  revision: the commit of the base whose approvals the run goes by
 *   resume   { run, at, do }                      the human started it again
 *   step     { run, at, do, feature, phase, approval, change, state }  what an agent was sent to do
 *   together { run, at, do, phase, base, heads, result, problems, notes }  open pull requests tried together
 *   stop     { run, at, do, state }               only a human can go on
 *   end      { run, at, do, state }               it did what it was started for
 */
const LOG = 'godwit/runs';
/**
 * The most one step counts for, in milliseconds. A session that was lost says nothing, so the time until the next event may
 * be a night; a step that really takes longer counts for less than it took.
 */
export const LONGEST_STEP = 60 * 60_000;
const ATTEMPTS = 5;

/** Every event, oldest first. */
export function readLog({ root, base }) {
  const offline = fetchBranches(root, base, LOG);
  if (offline) throw new GodwitError(`origin does not answer, and the record of the runs is there: ${offline}`, EXIT.HUMAN);
  return messagesOf(root, `refs/remotes/origin/${LOG}`).flatMap((text) => {
    try {
      const event = JSON.parse(text);
      return Number.isFinite(Date.parse(event.at)) && event.run ? [event] : [];
    } catch {
      return [];
    }
  });
}

/** Adds an event and pushes it; another session may have added one meanwhile. Returns it. */
export function addEvent(project, event) {
  const { root, base } = project;
  const whole = { ...event, at: new Date().toISOString() };
  let why;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const commit = commitEmpty(root, `refs/remotes/origin/${LOG}`, JSON.stringify(whole));
    why = pushCommit(root, commit, LOG);
    if (!why) return whole;
    fetchBranches(root, base, LOG);
  }
  throw new GodwitError(`The run cannot be recorded, so its time cannot be kept: ${why}`, EXIT.HUMAN);
}

/** The last run started with a selector: its start event with `events`, all of its own, or null. */
export function lastRun(log, selector) {
  const start = log.findLast((e) => e.do === 'start' && e.selector === selector);
  return start ? { ...start, events: log.filter((e) => e.run === start.run) } : null;
}

export const newRun = (selector, revision) => ({ run: randomUUID().slice(0, 8), do: 'start', selector, revision });

/** The minutes the steps that `counts` picks took, over all runs: starting again gives no new time. */
export function minutesOf(log, counts, now = Date.now()) {
  const next = new Map();
  let total = 0;
  for (const e of log.toReversed()) {
    const at = Date.parse(e.at);
    if (e.do === 'step' && counts(e)) total += Math.min(Math.max((next.get(e.run) ?? now) - at, 0), LONGEST_STEP);
    next.set(e.run, at);
  }
  return total / 60_000;
}

/** Work on a feature that is merged is a later delivery, with a time of its own. */
export const inPhase = (phase) => (e) => e.phase === phase && !e.change;
