import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { currentBranch } from './git.js';
import { findRoot, openProject } from './project.js';

/** The plugin's hooks. They are a brake: CI and the merge itself are the wall. */

const CLI_DIR = fileURLToPath(new URL('../cli', import.meta.url));

/** SessionStart: puts `godwit` on the PATH of every later Bash command, so nobody types the plugin's path. */
export function sessionStart(env) {
  if (env.CLAUDE_ENV_FILE) appendFileSync(env.CLAUDE_ENV_FILE, `export PATH='${CLI_DIR.replaceAll('\'', '\'\\\'\'')}':"$PATH"\n`);
}

/** PreToolUse: refuses a merge in a godwit project. Returns the hook's answer, or null to let the call go on. */
export function preTool({ cwd, tool_name: tool, tool_input: input }) {
  if (!findRoot(cwd)) return null;
  const merges = tool === 'Bash' ? isMerge(String(input?.command ?? ''), baseOf(cwd), currentBranch(cwd)) : /merge_pull_request|auto_?merge/i.test(tool);
  if (!merges) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'godwit: a merge is a human\'s approval, so it is not yours to make. Give the human the pull request\'s address and stop.',
    },
  };
}

function baseOf(cwd) {
  try {
    return openProject(cwd).base;
  } catch {
    return 'main'; // an architecture.md with an error in it
  }
}

/** Whether a command merges a pull request or pushes to the base; `branch` is the checked-out one. */
export function isMerge(command, base, branch) {
  const commands = command.replace(/\\\n/g, ' ').split(/&&|\|\||[;|\n]/);
  return commands.some((c) => {
    if (/\bgh\b.*\bpr\s+merge\b/.test(c)) return true;
    if (/\b(gh|curl)\b/.test(c) && /\/pulls\/[^/\s]+\/merge\b|\/repos\/\S+\/merges\b|\brepos\/\S+\/merges\b|mergePullRequest|enablePullRequestAutoMerge/.test(c)) return true;
    const push = c.match(/\bgit\b.*?\spush\b(.*)/)?.[1];
    if (push === undefined) return false;
    const words = push.split(/\s+/).map((w) => w.replace(/^["'+]+|["']+$/g, '')).filter((w) => w && !w.startsWith('-'));
    const targets = words.slice(1).map((w) => w.split(':').pop().replace(/^refs\/heads\//, ''));
    return targets.length ? targets.some((t) => t === base || (t === 'HEAD' && branch === base)) : branch === base;
  });
}
