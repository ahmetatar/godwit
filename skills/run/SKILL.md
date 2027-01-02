---
name: run
description: 'Build an approved feature, phase or the whole graph to pull requests whose CI has passed, without a human in between. Use when the user asks to build, run or continue one of them. Triggers: "godwit run", "build feature X", "run phase X", "run the graph", "continue feature X", "feature''ı geliştir".'
argument-hint: feature-id | phase-id | --graph [--new]
---

# Run a feature, a phase or the graph

You are the driver. `godwit next` names the one step to take now; you take it and ask again. The state is in git and on
the pull requests, so never keep a list of your own, and after a compaction just ask again.

1. Run `godwit start $ARGUMENTS`, once. Show the human what it prints. When it does not exit 0, tell them why and end.
   When it says that another session may be at work, ask the human before you go on.
2. Run `godwit next` with the same id or `--graph`, without `--new`.
3. By its exit code:
   - **1**: take the steps it prints, in order, exactly as printed. Then go back to 2.
   - **0**: the run is over. Give the human the addresses of the pull requests and end.
   - **2**: only the human can go on. Give them what it printed, with the addresses of the pull requests, and end.

## Rules

- The human who asks for a run asks for what it takes: pushes to `feature/<id>` of the features it covers and to `godwit/runs`,
  and one pull request for each feature. This holds in a cloud session that was given a `claude/` branch of its own too, so do
  not ask again. Anything else, such as another branch or a forced push, still needs their word.
- `--new` is the human's to give: it takes over what was approved since the run was started. Never add it yourself.
- Start an agent with the prompt `next` gives and nothing else: no advice, no model. Run it in the foreground if you can.
- Do not build, fix, judge or summarise yourself, and do not open the spec or the code. The agents read what they need.
- Your last message says nothing of your own about what was built, chosen or judged: the pull request has all of it.
- Run commands in the foreground, with the timeout `next` names: a cloud session that looks idle is paused.
- A command that fails is not yours to work around: ask `next` again.
- When `next` names the same step three times in a row and nothing changed in between, stop and tell the human.
- Never merge, and never edit anything under `docs/features/`.
