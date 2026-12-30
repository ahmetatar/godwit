import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { runShell } from '../src/core.js';
import { parseArchitecture, parsePlan, parseSpec } from '../src/docs.js';
import { isMerge, sessionStart } from '../src/hook.js';
import { manyCommand, testCommand } from '../src/project.js';
import { ARCHITECTURE, makeProject, spec } from './helpers.js';

test('architecture.md gives the base, the gates in order, the roots and the policy', () => {
  const text = ARCHITECTURE.replace('- **Lint:**', '- **Build:** `make`\n- **Lint:**');
  const a = parseArchitecture(text);
  assert.deepEqual([a.errors, a.base, a.gates, a.testRoots, a.oneFile], [[], 'main', ['make', 'sh lint.sh'], ['test/acceptance', 'test/helpers'], 'sh {path}']);
});

test('architecture.md with a misspelt field, no gate or no place for the test file is refused', () => {
  assert.match(parseArchitecture(ARCHITECTURE.replace('Lint', 'Lnt')).errors[0], /^6:\d+ .*Lnt/);
  assert.match(parseArchitecture(ARCHITECTURE.replace('- **Lint:** `sh lint.sh`\n', '')).errors[0], /at least one of Build/);
  assert.match(parseArchitecture(ARCHITECTURE.replace('{path}', 'all')).errors[0], /One test file must hold/);
  const many = (command) => parseArchitecture(ARCHITECTURE.replace('`sh {path}`', `\`sh {path}\`\n- **Many test files:** \`${command}\``));
  assert.equal(many('sh all.sh {paths}').manyFiles, 'sh all.sh {paths}');
  assert.match(many('sh all.sh {path}').errors[0], /Many test files must hold \{paths\}/);
});

test('a plan with an unknown dependency or a circle is refused', () => {
  const plan = (a, b) => `# Plan\n\n## Intent\n\nX.\n\n## Features\n\n### \`a\` A\n\n- **Depends:** \`${a}\`\n\nX.\n\n### \`b\` B\n\n- **Depends:** \`${b}\`\n\nX.\n`;
  assert.deepEqual(parsePlan(plan('c', 'a')).errors, ['a depends on c, which is not in the plan']);
  assert.deepEqual(parsePlan(plan('b', 'a')).errors, ['a depends on itself, directly or through others', 'b depends on itself, directly or through others']);
});

test('an AC must say how it is checked, with what that needs', () => {
  const errors = (from, to) => parseSpec(spec('x').replace(from, to)).errors.join('\n');
  assert.equal(errors('', ''), '');
  assert.match(errors('- **Tests:** `test/acceptance/x/find.sh`\n', ''), /needs \*\*Tests:/);
  assert.match(errors('- **Check:** `test`', '- **Check:** `property`'), /Inputs:/);
  assert.match(errors('- **Why:** the printer is in the office\n', ''), /Why:/);
  assert.match(errors('- **Check:** `test`', '- **Check:** `evaluator`'), /Tests:/);
  assert.match(errors('**Then** it has the line x-find\n', ''), /Then/);
  assert.match(errors('- **Example:** the line x-find\n', ''), /Example/);
  assert.match(errors('`AC-02`', '`AC-01`'), /more than one AC is called AC-01|AC-01/);
});

test('one test file\'s command names it by path, name or stem, quoted when it has to be', () => {
  const command = (oneFile, file) => testCommand({ oneFile }, file);
  assert.equal(command('node --test {path}', 'test/a.b.js'), 'node --test test/a.b.js');
  assert.equal(command('cargo test --test {stem}', 'tests/orders_find.rs'), 'cargo test --test orders_find');
  assert.equal(command('run {name}', 'a dir/it\'s $1.js'), 'run \'it\'\\\'\'s $1.js\'');
});

test('the command for many test files names them all, with a space between them', () => {
  assert.equal(manyCommand({ manyFiles: 'F="{paths}" make' }, ['test/a.js', 'test/b.js']), 'F="test/a.js test/b.js" make');
  assert.equal(manyCommand({ manyFiles: 'run {paths}' }, ['a dir/$&.js', 'b.js']), 'run \'a dir/$&.js\' b.js');
});

test('a merge is refused however it is written; other work is not', () => {
  const merges = [
    'gh pr merge 3 --squash', 'cd x && gh -R a/b pr merge 3', 'gh api -X PUT repos/a/b/pulls/3/merge', 'gh api repos/a/b/merges -f base=main',
    'curl -X PUT https://api.github.com/repos/a/b/pulls/3/merge', 'git push origin main', 'git push origin HEAD:main', 'git -C x push -f origin feature/a:refs/heads/main',
    'git push origin "+HEAD:main"', 'gh api graphql -f query="mutation { mergePullRequest(input: {}) { x } }"',
  ];
  for (const c of merges) assert.equal(isMerge(c, 'main', 'feature/a'), true, c);
  const fine = [
    'git push origin HEAD:refs/heads/feature/a', 'git push', 'git push origin HEAD', 'git merge --no-edit origin/main', 'gh api repos/a/b/pulls/3',
    'git push origin feature/main', 'git switch main', 'gh pr view 3; git log main',
  ];
  for (const c of fine) assert.equal(isMerge(c, 'main', 'feature/a'), false, c);
  assert.equal(isMerge('git push', 'main', 'main'), true);
  assert.equal(isMerge('git push origin HEAD', 'main', 'main'), true);
});

test('the hook answers only in a project set up for godwit, also from the folder above it', () => {
  const p = makeProject();
  try {
    const hook = (cwd, tool, input = {}) => p.godwit(['hook', 'pre-tool'], { input: { cwd, tool_name: tool, tool_input: input } }).out;
    const merge = { command: 'gh pr merge 1' };
    assert.equal(JSON.parse(hook(p.dir, 'Bash', merge)).hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(JSON.parse(hook(p.home, 'Bash', merge)).hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(JSON.parse(hook(p.dir, 'mcp__github__merge_pull_request')).hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(hook(p.dir, 'mcp__github__get_pull_request'), '');
    assert.equal(hook(p.dir, 'Bash', { command: 'ls' }), '');
    assert.equal(hook(p.origin, 'Bash', merge), '');
  } finally {
    p.cleanup();
  }
});

test('after the SessionStart hook, godwit is a command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'godwit-env-'));
  try {
    const file = join(dir, 'env');
    sessionStart({ CLAUDE_ENV_FILE: file });
    assert.match(readFileSync(file, 'utf8'), /^export PATH=/);
    assert.match(execFileSync('sh', ['-c', `. ${file}; godwit help`], { encoding: 'utf8' }), /^godwit builds/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('a command ends though it leaves a server running, and one that takes too long is stopped', { timeout: 20_000 }, () => {
  assert.deepEqual(runShell('sleep 60 & echo started', '.'), { code: 0, output: 'started\n' });
  assert.equal(runShell('sleep 60', '.', 300).code, 124);
});
