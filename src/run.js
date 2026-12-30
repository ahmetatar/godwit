import { print, runShell, tail } from './core.js';
import { testCommand } from './project.js';

/** Runs the project's commands, each once however many ACs need it; one line per command. */
export function runner(project) {
  const seen = new Map();
  return (label, command) => {
    if (!seen.has(command)) {
      const { code, output } = runShell(command, project.root);
      seen.set(command, { command, code, output: code === 0 ? '' : tail(output) });
    }
    const result = seen.get(command);
    print(`${result.code === 0 ? 'ok  ' : 'FAIL'}  ${label}  ${command}`);
    return result;
  };
}

export const runGates = (project, run) => project.gates.map((g) => run('gate', g));

/** Every AC with tests of its own: { id, runs }. */
export const runAcs = (project, spec, run, label = '') => spec.acs.filter((ac) => ac.tests.length)
  .map((ac) => ({ id: ac.id, runs: ac.tests.map((t) => run(`${label}${ac.id}`, testCommand(project, t))) }));
