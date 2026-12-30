---
name: run
description: 'Build one approved feature to a pull request whose CI has passed, without a human in between. Use when the user asks to build, run or continue a feature by its id. Triggers: "godwit run", "build feature X", "run the feature", "continue feature X", "feature''ı geliştir".'
argument-hint: feature-id
---

# Run a feature

You are the driver. `godwit next <id>` names the one step to take now; you take it and ask again. The state is in git and on
the pull request, so never keep a list of your own, and after a compaction or in a new session just ask again.

1. Run `godwit next $ARGUMENTS`.
2. By its exit code:
   - **1**: take the steps it prints, in order, exactly as printed. Then go back to 1.
   - **0**: the run is over. Give the human the pull request's address and end.
   - **2**: only the human can go on. Tell them what it printed and end.

## Rules

- Start an agent with the prompt `next` gives and nothing else: no advice, no model. Run it in the foreground if you can.
- Do not build, fix, judge or summarise yourself, and do not open the spec or the code. The agents read what they need.
- Run commands in the foreground, with the timeout `next` names: a cloud session that looks idle is paused.
- A command that fails is not yours to work around: ask `next` again.
- When `next` names the same step three times in a row and nothing changed in between, stop and tell the human.
- Never merge, and never edit anything under `docs/features/`.
