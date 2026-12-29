// Records every hook event in <project>/probe-out/hooks.jsonl and refuses a Bash command that holds the marker.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8'));
const out = join(process.env.CLAUDE_PROJECT_DIR ?? input.cwd, 'probe-out');
const refused = input.hook_event_name === 'PreToolUse' && input.tool_name === 'Bash'
  && String(input.tool_input?.command).includes('probe-forbidden-marker');

mkdirSync(out, { recursive: true });
appendFileSync(join(out, 'hooks.jsonl'), `${JSON.stringify({
  at: new Date().toISOString(),
  event: input.hook_event_name,
  source: input.source,
  tool: input.tool_name,
  agentId: input.agent_id,
  agentType: input.agent_type,
  refused: refused || undefined,
})}\n`);

if (refused) {
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'godwit-probe: refused by the plugin hook',
    },
  }));
}
