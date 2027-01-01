import { print, runShell, tail, warn } from './core.js';
import { manyCommand, testCommand } from './project.js';

/** Runs the project's commands, each once however many ACs need it; one line per command, or per failed one when `quiet`. */
export function runner(project, { quiet = false } = {}) {
  const seen = new Map();
  return (label, command) => {
    if (!seen.has(command)) {
      const { code, output } = runShell(command, project.root);
      seen.set(command, { command, code, output: code === 0 ? '' : tail(output) });
    }
    const result = seen.get(command);
    if (!quiet || result.code !== 0) print(`${result.code === 0 ? 'ok  ' : 'FAIL'}  ${label}  ${command}`);
    return result;
  };
}

export const runGates = (project, run) => project.gates.map((g) => run('gate', g));

/** Every AC with tests of its own, or with `wanted` those with such a test file: { id, runs }. */
export const runAcs = (project, spec, run, label = '', wanted = () => true) => spec.acs
  .map((ac) => ({ id: ac.id, tests: ac.tests.filter(wanted) }))
  .filter((ac) => ac.tests.length)
  .map((ac) => ({ id: ac.id, runs: ac.tests.map((t) => run(`${label}${ac.id}`, testCommand(project, t))) }));

/**
 * Whether the test files pass when one command runs them all, which is much faster than one after another. When they do not,
 * or the project has no such command, each has to run by itself: that names the AC that fails.
 * `quiet`: without the names of those that pass.
 */
export function passTogether(project, files, { quiet = false } = {}) {
  if (!project.manyFiles || files.length < 2) return false;
  const { code, output } = runShell(manyCommand(project, files), project.root);
  if (code === 0) print(`ok    ${files.length} test files of finished features together${quiet ? '' : ':'}`, ...(quiet ? [] : files.map((f) => `        ${f}`)));
  else warn(`${files.length} test files of finished features do not pass together, so each runs by itself:`, tail(output), '');
  return code === 0;
}
