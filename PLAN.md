# godwit: plan

A Claude Code plugin that builds one feature at a time in the cloud, with the human's computer off. The human is there at
the start, to settle what "done" means, and at the end, to merge. In between a loop builds and checks the feature until
code, and agents that did not write it, say it is done.

The bar-tailed godwit makes the longest known non-stop flight of any bird.

godwit succeeds [acproof](https://github.com/ahmetatar/acproof): a new repository and one plugin. acproof stays as it is
for the projects that use it.

## Goals

- One run builds one feature. It may take hours. Building a whole product in one run is not a goal.
- Features are built one after another by default. Only those on separate screens or modules run side by side.
- The human acts twice: approves the spec, merges the result. In between only a `blocked` feature needs them.
- "Done" is precise before the work starts, and proven for the code that is merged.
- Works in Claude Code cloud sessions, and the same way on a local machine.
- No drift and no lost work: after a compaction, a lost VM or a usage limit, the run goes on from the last pushed slice
  towards the same locked goal.
- Hooks only enforce rules. They do not drive the process.
- One plugin for every project; each project states its own quality policy, commands and standards in `ARCHITECTURE.md`.
- Backend and web UI projects. No iOS.
- Work the cloud cannot do is handed to a local machine, and its evidence comes back.

## Decisions

| Decision | By |
|---|---|
| A run is one feature and takes hours, not days. The human is there at the start and at the end. | human |
| A human approves a spec by merging its pull request. A rule keeps the agent from merging; approvals are not signed. | human |
| New repository, one plugin, no extension system. | human |
| The name is `godwit`. The npm name `godwit` is taken, so a published package needs another (scoped) name. | human |
| The CLI decides the next step, the main session carries it out, git is the memory. Dynamic workflows are optional. | human |
| State is computed from files, never stored. | design |
| A run never picks up the next feature: it ends done or `blocked`. The human starts each feature. | design |
| Sequential is the default: of two features that touch the same screen or module, one depends on the other. | human |
| Features and dependencies are in one `docs/features/PLAN.md`: what touches the same place shows only side by side. | design |
| Merging another feature does not undo a verdict; CI proves the merged code with every feature's tests. | design |
| No `bin/` directory: claude.ai does not install a plugin that has one. | design |

What follows from approval by merge: every human decision is a merge, so nothing depends on a command typed in one session.
A spec is approved when its `lock.json` is on the remote base branch. Changing an approved spec is a new spec pull
request. Acceptance criteria (ACs) only a person can check are listed at the top of the feature's pull request, and
merging it signs them off.

## The start

Nobody answers questions during the run, so every question is asked here. The human and the spec skill write the spec;
its pull request can be merged when:

- **Every AC says how it is checked:** by a test, a property, the UI verifier or a person, with a worked example. One
  that only a person can check says why.
- **Every AC test can tell right from wrong:** it fails on an assertion today, passes on a right stand-in and fails on
  a wrong one.
- **A fresh spec reviewer has read it** and lists the assumptions nobody stated, ACs that contradict each other or
  another spec, existing behaviour the feature touches without an AC, and places where two builders could build
  different things. The human answers each one, or leaves it to the agent in writing.
- **`preflight <id>` passed in the cloud environment the run will use:** the gates pass on the base, the product starts,
  the services, secrets and network it needs are there, a push works. What only a local machine can do is listed now.

Merging approves the spec. The human then starts a cloud session with the feature's id. Days may have passed since the
merge: a secret can expire, the base can change. So the first step `next` names in a run is `preflight <id>` again, and
nothing is built until it passes. The human turns the computer off after that; if it fails, they are still there to fix it.

## Order

`docs/features/PLAN.md` lists the features and what each depends on. It changes at the start, with the human, never during
a run. A feature depends on another when:

- it needs the other's behaviour or data, or
- both change the same screen or module, even if neither needs the other. In room-booking, `calendar-file` and
  `cancel-booking` both add a button to the day view, so one depends on the other.

In doubt, it depends. `next` refuses a feature until those it depends on are merged, and its branch starts from the base
that has them. Features with no path between them may run side by side.

Side by side is never free of risk: which files an agent will touch is not certain beforehand. Two things keep a broken
merge out: git stops on a conflict, and a pull request merges only when it is up to date with the base and CI has run
every feature's tests on it. A conflict needs the human to start the agent again.

## The end

The run ends with a pull request, which shows at the top:

- each AC with its evidence
- the ACs only a person or a local machine can check
- the choices the agent made that the spec left open (from `decisions.md`)
- for a `blocked` feature, a draft with the one decision it needs

## Layers

| Layer | Does |
|---|---|
| Cloud session | one per feature, started by the human |
| Main session | the driver: asks `next`, starts the agent it names, asks again |
| CLI | computes the state, names the next step, runs gates and tests, checks locks; the only one that says "done" |
| Agents | spec reviewer, builder, AC evaluator, UI verifier, standards reviewer, diagnostician |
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

A fault the evaluator finds becomes a test first and is fixed second, so CI goes on checking it after the merge.

Rounds are limited per AC and per feature, so a loop that gets nowhere ends as `blocked`.

Why not a dynamic workflow as the driver: its script sees no files or exit codes, and "done" rests on both. It was also
missing in a Project's thread. If the main session strays often in practice, a thin workflow can call the same `next`.
For wide parallel work (a large migration) one can be added later.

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
| 0 | done for this code |
| 1 | the agent can move it on |
| 2 | only a human can |
| 3 | only a local machine can |

- Bringing the base into the branch without a conflict keeps the verdicts. Any other change to the code after them needs
  a new verification.
- Nothing needed later lives in `.git/`, in a session or on one machine.
- Every slice is committed and pushed. At most the slice under way is lost.
- Every agent starts with a fresh context and reads its goal from the locked spec. The main session only follows
  `next` and reads short results, so a compaction loses nothing that matters.
- A usage limit or a lost VM is `interrupted`: not a failure, and not counted as an attempt.
- The same failure twice starts the diagnostician. If that does not solve it, the feature is `blocked`, with the decision
  it needs written down, and the run ends.

## ARCHITECTURE.md

Filled at setup with the human, read by the CLI:

- kind of project (backend or UI), layers and what may depend on what
- gates (build, lint, tests), test roots, how one test file is run
- quality policy: the rules the standards reviewer may block on. It has to cite one; anything else is a note
- how to start, exercise and stop the product
- what the cloud cannot do here (VPN, internal services, special hardware)

## Local handoff

Each AC and gate runs in `cloud` (the default) or `local`. When only local ones are left the feature is at exit 3 and
`handoff.md` names the commit, the commands and the expected results. This belongs to the end: the human's local session
runs them, commits the evidence and pushes. If one fails, the run goes on in the cloud.

## From acproof

- **Kept:** tests written before the code and seen failing, the right and wrong stand-ins, the spec reviewer, locked
  ACs and tests, the approved test roots swapped in for a run, an independent evaluator, property ACs, overrules as
  examples for the evaluator, the CI check, ui-verify, the backend and web stack contracts.
- **Dropped:** iOS, the ledgers in `.git/`, the Stop hook as the loop, the extension system (`ui` and `pr` move into the
  core), `bin/`, `gh pr` (the cloud's GitHub proxy blocks GraphQL; `gh api` REST calls work).
- **Open:** acproof-design (the locked design system) comes in with step 5 or stays out.

## Steps

Each step ends with its proof, and the next one starts after it.

1. **Cloud probe.** Measure what the docs do not say (table below).
   Proof: every row has a measured answer for local and cloud, and this plan is changed where one contradicts it. The
   thread rows that need the Workflow tool stay open: the design no longer depends on it.
2. **Core.** `ARCHITECTURE.md` and its parser, spec, lock, `status`, `next`, `verify`, `check`, the CI job.
   Proof: a sample backend feature goes from spec to done with scripted agents, and every exit code is tested.
3. **The start.** The spec skill, the spec reviewer, `preflight`.
   Proof: specs with a planted fault each (a vague AC, two that contradict, a test that passes on a wrong stand-in, a
   missing secret) are all stopped before approval. A secret removed after approval stops the run before the first agent.
4. **One feature, unattended.** The driver skill, the agents, the hooks.
   Proof: a feature that takes hours is built in the cloud with the Mac off, and the human only merges the spec and the
   result. A planted bug that the tests miss is refused by the evaluator. A run killed in the middle is finished by a new
   session in a fresh clone. A session that skips steps on purpose never reaches "done".
5. **UI.** ui-verify and the UI verifier, the web stack contracts. A status mod if it is still missed.
   Proof: a sample web feature whose design mismatch is found and fixed by the run.
6. **Side by side.** Features on separate modules in parallel, the local handoff, and Projects if row 9 below calls for them.
   Proof: two features in parallel, one with a local AC, end in two pull requests without a human in between. After
   the first merges, the second merges once it is up to date and CI passes, without an agent.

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
| 8 | After the VM is gone, does the session go on from the pushed branch? | a new session does, as planned | not applicable | | |
| 9 | After the five-hour usage limit, does the run go on by itself? | the feature runs in a Project's thread, or the human restarts it | not applicable | | |

What the docs say on 8 and 9 (read 2026-12-29, not measured): a cloud session keeps running with the laptop closed, and
no longest duration is given. Files that were only on a lost VM are gone. A Project's thread goes on by itself when the
limit resets; for a cloud session outside a Project nothing is said. Parallel sessions share the account's limit.

Local run: 2026-12-29, Claude Code 2.1.358. It also showed two things the hooks have to allow for:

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
Two things for the CLI and the hooks:

- The plugin's path has a space in it (`~/Library/Application Support/...`), and the agent on Haiku ran the command with
  an unmatched quote, so it failed. Agents must not have to type the plugin's path: the CLI needs a short, fixed command.
- The agent's `gh` is the human's account with admin rights, so GitHub itself does not keep it from merging. Only the
  rule does, as decided.

Thread run: 2026-12-29. Hooks, push and REST calls work; the Workflow tool is missing although the repository has
`enableWorkflows`. The thread starts in `/home/claude`, one level above the clone, so the likely cause is that it does not
read the repository's settings. Not pursued: the main session is the driver.

For the CLI and the hooks: `CLAUDE_PROJECT_DIR` is not the repository in a thread. Hooks and CLI have to find the repository
themselves (the probe's report missed the hook log for this reason).
