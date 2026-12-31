import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inPhase, lastRun, minutesOf } from '../src/runs.js';

const at = (minute) => new Date(Date.UTC(2026, 0, 1) + minute * 60_000).toISOString();
const now = Date.parse(at(1000));
const step = (minute, more) => ({ run: 'a', do: 'step', at: at(minute), feature: 'x', phase: 'mvp', ...more });
const stop = (minute, run = 'a') => ({ run, do: 'stop', at: at(minute) });
const all = () => true;

test('a step takes until the next event of its run, and the wait for a human takes nothing', () => {
  const log = [step(0), step(10), stop(25), { run: 'a', do: 'resume', at: at(500) }, step(501), stop(505)];
  assert.equal(minutesOf(log, all, now), 29);
});

test('a session that was lost costs an hour at most, and one still at work counts up to now', () => {
  assert.equal(minutesOf([step(0), { run: 'a', do: 'resume', at: at(600) }], all, now), 60);
  assert.equal(minutesOf([step(990)], all, now), 10);
  assert.equal(minutesOf([step(100)], all, now), 60);
});

test('runs side by side are counted each by its own events, and all of them together', () => {
  const log = [step(0), step(5, { run: 'b', phase: 'billing' }), stop(20), stop(30, 'b')];
  assert.equal(minutesOf(log, all, now), 45);
  assert.equal(minutesOf(log, inPhase('mvp'), now), 20);
  assert.equal(minutesOf([step(0, { change: true }), stop(20)], inPhase('mvp'), now), 0);
});

test('the last run of a selector is the one that goes on', () => {
  const start = (run, selector) => ({ run, do: 'start', selector, revision: run, at: at(0) });
  const log = [start('a', 'mvp'), start('b', '--graph'), start('c', 'mvp'), stop(1, 'c'), stop(2)];
  assert.deepEqual([lastRun(log, 'mvp').run, lastRun(log, 'mvp').events.length], ['c', 2]);
  assert.equal(lastRun(log, 'billing'), null);
});
