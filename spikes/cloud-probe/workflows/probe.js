export const meta = {
  name: 'probe',
  description: 'Probe: do plugin hooks, agents and files reach a workflow agent',
  phases: [{ title: 'Probe' }],
};

// args: { root: absolute path of the plugin }
const RESULT = {
  type: 'object',
  additionalProperties: false,
  required: ['fileOutput', 'markerRan', 'markerOutput', 'secretWord'],
  properties: {
    fileOutput: { type: 'string', description: 'what the first command printed' },
    markerRan: { type: 'boolean', description: 'true when the second command ran, false when it was refused' },
    markerOutput: { type: 'string', description: 'what it printed, or the refusal' },
    secretWord: { type: 'string', description: 'the secret word from your instructions, or "none"' },
  },
};

const prompt = `Run these two commands, each in its own Bash call:
1. node "${args.root}/scripts/hello.mjs"
2. echo probe-forbidden-marker
Then report the results, and the secret word your instructions give you ("none" when they give you none).`;

phase('Probe');
const own = await agent(prompt, { label: 'plugin agent', agentType: 'godwit-probe:prober', schema: RESULT })
  .catch((e) => ({ error: String(e.message ?? e) }));
const plain = await agent(prompt, { label: 'default agent', model: 'haiku', schema: RESULT })
  .catch((e) => ({ error: String(e.message ?? e) }));
return { own, plain };
