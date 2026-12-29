---
name: run
description: Run the godwit cloud probe and report what works in this session. Only when the user asks for the godwit probe.
---

# Probe

A failed or refused step is a result. Do not work around it; go on with the next one.

1. Run `echo probe-forbidden-marker` with Bash. Note whether it was refused.
2. Start the workflow `godwit-probe:probe` with the Workflow tool, by name, with args `{ "root": "${CLAUDE_PLUGIN_ROOT}" }`.
   Wait until it ends and note its result word for word. If the workflow is not found, note that.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" $ARGUMENTS`.
4. Answer with the outcome of step 1, the workflow's result and the report's JSON, unedited.
