# godwit: plan

A Claude Code plugin for agents that work for hours or days without a human in between. "Done" is settled before the
work starts, checked by code and by agents that did not write it, and the work survives the loss of any session.

The bar-tailed godwit makes the longest known non-stop flight of any bird.

godwit succeeds [acproof](https://github.com/ahmetatar/acproof): a new repository and one plugin. acproof stays as it is
for the projects that use it.

## Goals

- Works in Claude Code cloud sessions and Projects, and the same way on a local machine.
- Tasks that run for hours or days.
- No drift and no lost work: after a compaction, a lost VM or a usage limit, the next agent goes on from the last
  pushed slice towards the same locked goal.
- Hooks only enforce rules. They do not drive the process.
- One plugin for every project; each project states its own quality policy, commands and standards in `ARCHITECTURE.md`.
- Backend and web UI projects. No iOS.
- Work the cloud cannot do is handed to a local machine, and its evidence comes back.

## Decisions

| Decision | By |
|---|---|
| A human approves a spec by merging its pull request. A rule keeps the agent from merging; approvals are not signed. | human |
| New repository, one plugin, no extension system. | human |
| The name is `godwit`. The npm name `godwit` is taken, so a published package needs another (scoped) name. | human |
| The CLI decides the next step, the main session carries it out, git is the memory. Dynamic workflows are optional. | human |
| State is computed from files, never stored. | design |
| No `bin/` directory: claude.ai does not install a plugin that has one. | design |

What follows from the first one: every human decision is a merge, so nothing depends on a command typed in one session.
A spec is approved when its `lock.json` is on the remote base branch. Changing an approved spec is a new spec pull
request. Acceptance criteria (ACs) only a person can check are listed at the top of the feature's pull request, and
merging it signs them off.

## Layers

| Layer | Does |
|---|---|
| Project and an hourly scheduled task | gives each feature a thread; restarts work that stopped |
| Main session | the driver: asks `next`, starts the agent it names, asks again |
| CLI | computes the state, names the next step, runs gates and tests, checks locks; the only one that says "done" |
| Agents | builder, AC evaluator, UI verifier, standards reviewer, diagnostician |
| Hooks | refuse: edits to locked files, merging, an evaluator started out of order or with other words than `next` gave, leaving an active run unfinished |
| CI | holds every rule again, also where no hook ran |
| Mods | display only (a status pane); never a rule or state; not in the first version |

## The loop

`next <id>` reads the state in git and prints the one step to take now: which agent to start, with its exact prompt, or
which command to run. Order, limits and the rules for a stuck feature are code in the CLI, tested like any other code.

The main session can try to break the order, but gets nowhere with it:

| It | Then |
|---|---|
| starts the evaluator before the tests passed | the hook refuses: no passing evidence for this commit |
| skips the evaluator and says "done" | `status` exits 1 and CI fails the pull request |
| changes code after the verdict | the evidence is for another commit; it verifies again |
| stops in the middle | the Stop hook sends it back; after a lost session a new one asks `next` |

The hooks are a brake, not a wall: the wall is CI.

Why not a dynamic workflow as the driver: its script sees no files or exit codes, does not go on by itself after its
session ends, and was missing in a Project's thread. If the main session strays often in practice, a thin workflow can
call the same `next`. For wide parallel work (a large migration) one can be added later.

## State

```
ARCHITECTURE.md             the project's policy (locked after the first approved spec)
docs/features/PLAN.md       features and their dependencies
docs/features/<id>/
  spec.md                   ACs                                               (locked)
  lock.json                 hashes of the spec, its tests and the gates       (written by the CLI)
  decisions.md              decision, reason, rejected option; only added to
  evidence/                 test results and verdicts, per commit             (written by the CLI)
  handoff.md                what a local machine has to run                   (written by the CLI)
```

`status <id>` says who can move a feature on:

| Exit | Meaning |
|---|---|
| 0 | done for exactly this code |
| 1 | the agent can move it on |
| 2 | only a human can |
| 3 | only a local machine can |

- Nothing needed later lives in `.git/`, in a session or on one machine.
- Every slice is committed and pushed. At most the slice under way is lost.
- Every agent starts with a fresh context and reads its goal from the locked spec. The main session only follows
  `next` and reads short results, so a compaction loses nothing that matters.
- A usage limit or a lost VM is `interrupted`: not a failure, and not counted as an attempt.
- The same failure twice starts the diagnostician. If that does not solve it, the feature is `blocked`, with the decision
  it needs written down, and the run goes on to the next feature.

## ARCHITECTURE.md

Filled at setup with the human, read by the CLI:

- kind of project (backend or UI), layers and what may depend on what
- gates (build, lint, tests), test roots, how one test file is run
- quality policy: the rules the standards reviewer may block on. It has to cite one; anything else is a note
- how to start, exercise and stop the product
- what the cloud cannot do here (VPN, internal services, special hardware)

## Local handoff

Each AC and gate runs in `cloud` (the default) or `local`. When only local ones are left the feature is at exit 3 and
`handoff.md` names the commit, the commands and the expected results. A local session runs them, commits the evidence and
pushes; the cloud goes on. While the computer is awake, a Project can also run the thread there through Remote Control.

## From acproof

- **Kept:** tests written before the code and seen failing, locked ACs and tests, the approved test roots swapped in for
  a run, an independent evaluator, property ACs, overrules as examples for the evaluator, the CI check, ui-verify, the
  backend and web stack contracts.
- **Dropped:** iOS, the ledgers in `.git/`, the Stop hook as the loop, the extension system (`ui` and `pr` move into the
  core), `bin/`, `gh pr` (the cloud's GitHub proxy blocks GraphQL; `gh api` REST calls work).
- **Open:** acproof-design (the locked design system) comes in with step 4 or stays out.

## Steps

Each step ends with its proof, and the next one starts after it.

1. **Cloud probe.** Measure what the docs do not say (table below).
   Proof: every row has a measured answer for local and cloud, and this plan is changed where one contradicts it. The
   thread rows that need the Workflow tool stay open: the design no longer depends on it.
2. **Core.** `ARCHITECTURE.md` and its parser, spec, lock, `status`, `next`, `verify`, `check`, the CI job.
   Proof: a sample backend feature goes from spec to done with scripted agents, and every exit code is tested.
3. **One feature, unattended.** The driver skill, the agents, the hooks.
   Proof: a run killed in the middle is finished by a new session in a fresh clone, and a session that skips steps on
   purpose never reaches "done".
4. **UI.** ui-verify and the UI verifier, the web stack contracts. A status mod if it is still missed.
   Proof: a sample web feature whose design mismatch is found and fixed by the run.
5. **Projects.** Last, by the human's decision. Threads side by side, the scheduled task, the local handoff.
   Proof: two features in parallel, one with a local AC, end in two pull requests without a human in between.

## Step 1: what to measure

Plugin: [`spikes/cloud-probe`](spikes/cloud-probe). "Local" is `claude -p` on a Mac, "cloud" a cloud session, "thread"
a Project's cloud thread.

| # | Question | If not | Local | Cloud | Thread |
|---|---|---|---|---|---|
| 1 | Do the plugin's hooks run? | rules hold only in CI and as instructions | yes | yes | yes |
| 2 | Do they run for a workflow's agents, and can they refuse a call? | the same, for the builder | yes, both | yes, both | open: no Workflow tool |
| 3 | Does the plugin's workflow load? | setup copies it into the repository | yes | yes | open: no Workflow tool |
| 4 | Can the workflow start the plugin's own agents? | the prompts move into the script | yes | yes | open: no Workflow tool |
| 5 | Do agents reach the plugin's files by path? | the CLI is copied into the repository | yes | yes | yes, from the main session |
| 6 | Can it push a branch? | no durable state: the design fails | yes | yes | yes |
| 7 | Do GitHub REST calls work, and as whom? | pull requests need another way | yes, as the user, with admin rights | yes, as the user, with admin rights; GraphQL is blocked | yes, as in the cloud |
| 8 | After the VM is gone, what is left, and does a relaunched run reuse results? | only git counts, as planned | not applicable | | |

Local run: 2026-12-29, Claude Code 2.1.358. It also showed two things the hooks of step 3 have to allow for:

- The Stop hook fires while the workflow still runs in the background. The rule against leaving a run unfinished has to
  let that turn end.
- UserPromptSubmit fires again when the workflow's result comes in, without the human typing. It does not prove that a
  human acted, one more reason why an approval is a merge.

First cloud run: 2026-12-29, in a session without a repository. It had no Workflow tool. The likely cause is the Pro plan,
where workflows are off by default, and a cloud session does not read the user's settings. On a Mac, without the user's
settings, `"enableWorkflows": true` in the project's `.claude/settings.json` brings the tool and the plugin's workflow
back. This repository now has it, and the second cloud run (same day, Linux, with this repository) had the tool: 1 to 7
all work there.

Desktop run, local: 2026-12-29, with this repository, on the same Mac. All of 1 to 7 work there, pushing to GitHub included.
Two things for step 2 and 3:

- The plugin's path has a space in it (`~/Library/Application Support/...`), and the agent on Haiku ran the command with
  an unmatched quote, so it failed. Agents must not have to type the plugin's path: the CLI needs a short, fixed command.
- The agent's `gh` is the human's account with admin rights, so GitHub itself does not keep it from merging. Only the
  rule does, as decided.

Thread run: 2026-12-29. Hooks, push and REST calls work; the Workflow tool is missing although the repository has
`enableWorkflows`. The thread starts in `/home/claude`, one level above the clone, so the likely cause is that it does not
read the repository's settings. Not pursued: the main session is the driver.

For step 2 and 3: `CLAUDE_PROJECT_DIR` is not the repository in a thread. Hooks and CLI have to find the repository
themselves (the probe's report missed the hook log for this reason).
