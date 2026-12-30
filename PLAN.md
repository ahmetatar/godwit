# godwit: plan

A Claude Code plugin that builds one feature at a time in the cloud, with the human's computer off. The human is there at
the start, to settle what "done" means, and at the end, to merge. In between a loop builds and checks the feature until
code, and an agent that did not write it, say it is done.

The bar-tailed godwit makes the longest known non-stop flight of any bird.

godwit succeeds [acproof](https://github.com/ahmetatar/acproof): a new repository and one plugin. acproof stays as it is
for the projects that use it.

## Goals

- One run builds one feature. It may take hours. Building a whole product in one run is not a goal.
- Features are built one after another by default. Only those on separate screens or modules run side by side.
- The human acts twice: approves the spec, merges the result. In between only a `blocked` feature needs them. Wanting
  something else at the end costs them one sentence, and no merge more.
- Going on to the next feature costs them nothing: the merge starts it.
- "Done" is precise before the work starts, and proven for the code that is merged.
- Works in Claude Code cloud sessions, and the same way on a local machine.
- No drift and no lost work: after a compaction, a lost VM or a usage limit, the run goes on from the last pushed slice
  towards the same locked goal.
- Hooks only enforce rules. They do not drive the process.
- One plugin for every project; each project states its own quality policy, commands and standards in `architecture.md`.
- Backend and web UI projects. No iOS.
- What the cloud cannot check, the human checks before merging.
- No token is spent twice on the same question: what code or an earlier round has settled, no agent checks again.
- As few parts as the job needs. A part is added when a real run fails without it, not before.

## Decisions

| Decision | By |
|---|---|
| A run is one feature and takes hours, not days. The human is there at the start and at the end. | human |
| A human approves a spec by merging its pull request. A rule keeps the agent from merging; approvals are not signed. | human |
| New repository, one plugin, no extension system. | human |
| The name is `godwit`. The npm name `godwit` is taken, so a published package needs another (scoped) name. | human |
| The CLI decides the next step, the main session carries it out, git is the memory. Dynamic workflows are optional. | human |
| State is computed from the files and the pull request's checks, never stored. | design |
| The next feature starts by itself: a session that ends a run takes the next ready one, and a merge starts a session. | human |
| No merge is automatic, not even with CI passed and nothing left for a person: what the evaluator is worth on real work is still open. | human |
| No feature is built on one that is not merged: a change below would undo all above it, and approvals and dependencies are read from the base. | human |
| Sequential is the default: of two features that touch the same screen or module, one depends on the other. | human |
| Features and dependencies are in one `docs/features/PLAN.md`: what touches the same place shows only side by side. | design |
| Merging another feature does not undo a verdict; CI proves the merged code with every feature's tests. | design |
| Three agents: spec reviewer, builder, evaluator. | human |
| The builder runs on Sonnet, the spec reviewer and the evaluator on Opus, each set in its agent definition. | human |
| The human opens the spec session on Opus. The driver names no model when it starts an agent: that would override the definition. | design |
| The evaluator judges an AC again only when it failed or a fix can touch it, and never tests the tests. | human |
| The run ends when the pull request's CI has passed: the agent waits for it and fixes what fails. | human |
| CI runs every finished feature's tests on every pull request: shared between jobs, and in each job by one command. Running only some of them waits until this is too slow. | human |
| The thinnest whole loop is built first; other parts wait until a real run needs them. | human |
| No `bin/` directory: claude.ai does not install a plugin that has one. | design |
| The plugin's SessionStart hook puts the CLI's folder on the PATH, so every agent types `godwit`. Works in a local session and in its agents; not measured in the cloud. | design |
| A feature is `blocked` after 5 failed rounds, or when CI has failed more than 3 times. The 5 is a first choice, to be set by the runs of step 2. | design |
| A change of an approved spec is made on the feature's branch and approved by the merge of its pull request, which shows it first. A spec pull request of its own for one sentence was too slow. | human |
| `decisions.md` never gets to the base: it is taken out before the pull request is shown, which keeps its text. | human |
| Setup works in a repository with code and in an empty one, from the first version. | human |
| Pull request previews are a separate, loosely coupled plugin that adds a workflow to the project's CI. | human |
| godwit does not know the preview plugin: they meet only on GitHub. `next` waits for every required check. | design |

What follows from approval by merge: every human decision is a merge, so nothing depends on a command typed in one session.
A spec is approved when its `lock.json` is on the remote base branch. A change of it is approved by the same merge as the
code ([A change at the end](#a-change-at-the-end)). Acceptance criteria (ACs) only a person can check are listed at the top of
the feature's pull request, and merging it signs them off.

## Setup

Once per project, with the human there. It is acproof's setup, in a repository with code and in an empty one: its
[setup skill](https://github.com/ahmetatar/acproof/blob/main/skills/setup/SKILL.md) and stack contracts are taken over as
they are. Only what a decision above rules out changes:

| acproof | godwit |
|---|---|
| `acproof` on the PATH through `bin/`, or installed from npm | the CLI's own short command, without `bin/` |
| `.acproof/config.json` and `REFERENCES.md` | `architecture.md` |
| the ui extension is installed and added | part of the core; setup asks only whether the product has screens |
| `regression` and `retest`: which AC tests a run leaves to CI | out: a run tests its whole feature, CI every finished one too |
| the setup is committed on the base branch | one pull request; merging it approves the setup |
| iOS and Android | out |

One thing is added: where the GitHub plan does not allow a required check, setup tells the human that a failed `check`
will not stop a merge.

## The start

Nobody answers questions during the run, so every question is asked here. The human and the spec skill write the spec;
its pull request can be merged when:

- **Every AC says how it is checked:** by a test, a property, the evaluator or a person, with a worked example. One
  that only a person can check says why.
- **Every AC test can tell right from wrong:** it fails on an assertion today, passes on a right stand-in and fails on
  a wrong one. This is settled here, once: the evaluator does not repeat it.
- **A fresh spec reviewer has read it** and lists the assumptions nobody stated, ACs that contradict each other or
  another spec, existing behaviour the feature touches without an AC, and places where two builders could build
  different things. The human answers each one, or leaves it to the agent in writing.
- **`preflight <id>` passed in the cloud environment the run will use:** the gates pass on the base, the product starts,
  the services, secrets and network it needs are there, a push works. An AC the cloud cannot check is one for a person.

The spec skill carries most of this work. The human says in a few sentences what they want; the skill writes the spec, the
tests and the stand-ins, and tries them. It asks only what changes the behaviour, each question with the answer it proposes.
What is left for the human is to answer, read and merge.

Merging approves the spec and starts the run ([The next feature](#the-next-feature)); until that works, the human starts a
cloud session with the feature's id. Days may pass between the merge and the run: a secret can expire, the base can change. So
the first step `next` names in a run is `preflight <id>` again, and nothing is built until it passes.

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

### The next feature

`next` without an id picks the first feature in the plan that is ready: its spec is approved, those it depends on are merged,
it is not finished, and it has no branch on origin. Creating the branch there claims it, before anything is built. That is a
REST call, which GitHub refuses when the branch exists; a push of the same commit would pass for both of two sessions. The one
that is refused asks again. A run that was lost keeps its claim and is continued by its id.

Two things ask it:

- **A session whose run has ended**, done or `blocked`. So features that do not depend on each other are built one after
  another with nobody there, and a `blocked` one holds up only those that depend on it.
- **A merge.** A cloud scheduled task of Claude Code [starts a session when a pull request is
  merged](https://code.claude.com/docs/en/routines). Merging a spec starts its run, and merging a feature starts the one that
  waited for it. When nothing is ready, the session ends.

Ten features in a chain then need the human's merges and no start by hand. The trigger is a research preview with an hourly
limit, needs the Claude GitHub App, and has not been tried with godwit (step 5 does). Without it the first way still works, and
the human starts a session after a merge.

## The end

The run ends with a pull request whose CI has passed. It shows at the top:

- each AC with its evidence
- the ACs only a person can check, with the commit, the steps and the expected result
- the choices the agent made that the spec left open (from `decisions.md`)
- for a `blocked` feature, a draft with the one decision it needs

### A change at the end

The human reads the pull request and wants something else. `/godwit:change <id> <what should change>`, as often as they like:

1. The session changes the spec and its AC tests on the feature's branch, and takes the choices it overrules out of
   `decisions.md`. `godwit change` locks them again with the human's words, commits and pushes.
2. The run goes on: the builder gets the change as its reason, every gate and AC test runs again, and the rounds count from zero.
   The evaluator judges the ACs whose text or test changed, and those the diff or the changed spec can touch.
3. The same pull request shows, before anything else, what was asked for and the whole difference from the spec on the base.
   Merging it approves both. After the merge, a change is a new pull request, made the same way.

What this gives up: the CLI cannot tell a change the human asked for from one an agent made up. `check` passes a changed spec only
when the pull request shows it, so the wall against an easier spec is the human who reads that part.

## Layers

| Layer | Does |
|---|---|
| Cloud session | builds one feature at a time, then takes the next ready one; started by a merge or by the human |
| Main session | the driver: asks `next`, starts the agent it names, asks again |
| CLI | computes the state, names the next step, runs gates and tests, checks locks; the only one that says "done" |
| Agents | spec reviewer; builder; evaluator, which checks what the product does, screens included, and the quality policy |
| Hooks | refuse three things: edits to locked files, merging, leaving an active run unfinished |
| CI | holds every rule again, also where no hook ran; runs no agent |
| Mods | display only (a status pane); never a rule or state; not in the first version |

## The loop

`next <id>` reads the state in git and prints the one step to take now: which agent to start, or which command to
run. Order, limits and the rules for a stuck feature are code in the CLI, tested like any other code.

The main session can try to break the order, but gets nowhere with it:

| It | Then |
|---|---|
| starts the evaluator before the tests passed | the CLI refuses its verdicts: no passing evidence for this commit |
| skips the evaluator and says "done" | `status` exits 1 and CI fails the pull request |
| changes code after the verdict | the evidence is for another commit; the tests run again and the evaluator judges the change |
| stops in the middle | the Stop hook sends it back; after a lost session a new one asks `next` |

The hooks are a brake, not a wall: the wall is CI.

The evaluator's instructions are in its agent definition, and the main session gives it only the feature's id. Nothing
stops the main session from adding words of its own; that is accepted.

### What the evaluator does

In four build sessions with acproof the evaluator took 14 to 26% of the tokens. Two things there were waste, and are out:

- **It does not test the tests.** acproof's evaluator broke a copy of the product for each AC to see whether the test
  noticed. Here the stand-ins settled that before the spec was approved. The evaluator does not run the AC tests again
  either; it tries what they do not: other inputs, other orders of events, the running product.
- **It does not judge everything again after a fix.** In `book-room` one AC of 19 failed, and the second round judged all
  19 again for as many tokens as the first. Here, after any change to the code:
  1. The CLI runs every gate and AC test on the new commit. That costs no tokens.
  2. The CLI gives the evaluator the ACs that failed and the diff since its last verdicts.
  3. The evaluator judges those ACs, and any other the diff can touch. For the rest it records that the diff cannot touch
     them, and their verdicts carry over to the new commit, with the commit they were made on.
  4. For each AC that passed before it gives its reason either way: how the diff can touch it, or why it cannot. The CLI
     refuses an answer without one, and the pull request shows why an AC was not judged again.
  5. An AC without a test is always judged again: nothing else would notice that it was wrong to keep it.

What the second can miss: a fix that breaks another AC in a way neither its test nor the evaluator's reading of the diff shows.

Every model call sends the whole context again: that was 83% of the first `book-room` evaluation's 515 thousand tokens.
So the evaluator also starts small:

- **A short report.** A test that passed is one line. Only one that failed brings its output.
- **A narrow input.** The CLI gives it the spec, the feature's diff and a list of what each AC test tries. It opens other
  files only when a doubt needs them, not all of them first.
- **Few tools.** Its agent definition allows only the tools it uses, so the others are not in its context.

A fault the evaluator finds becomes a test first and is fixed second, so CI goes on checking it after the merge.

Two rules end a loop that gets nowhere, both as `blocked`, with the decision it needs written down:

- the feature used up its rounds. A round is a failed result in `evidence/`, so a usage limit or a lost VM costs none
- a failure came back after a fresh builder, given its output, had tried to fix it

An approved AC test that is wrong ends the same way. The stand-ins stop most of them before the approval. The builder may not
touch one that got through: it leaves it failing and writes in `decisions.md` which test, and which sentence of the spec it
contradicts, since its last message is lost with its session. The failure comes back, the feature is `blocked` after about two
rounds instead of five, and the draft pull request shows the reason. `/godwit:change` with one sentence corrects the test.

Why not a dynamic workflow as the driver: its script sees no files or exit codes, and "done" rests on both. It was also
missing in a Project's thread. A thin one can call the same `next` later, if needed.

## CI and the pull request

`check` is one required check on the base branch. It passes when, on the pull request merged with the base:

1. the spec, its tests and the gates are as approved (`lock.json`), or as the pull request shows they were changed
2. the gates pass: build, lint, unit tests
3. the AC tests of this feature and of every finished one pass, ui-verify's measurements among them
4. every AC has a passing verdict for this code, made on it or carried over to it; those for a person are listed

To stay fast with many features:

- **Side by side.** `check --part 2/4` runs a share of the test files; the first part also holds 1, 2 and 4. The workflow runs
  one job for each part, and `godwit check`, the required one, passes when all of them did.
- **Together.** `architecture.md` can name a command that runs many test files at once (`Many test files`). It is for the
  finished features. When they do not pass together, each file runs by itself, which names the AC that fails. The feature the
  pull request builds always runs file by file.

The run does not end when the pull request opens. `next` waits for every check the base branch requires, `check` and any
the project adds, and goes on:

| CI | `next` says |
|---|---|
| running | wait: the CLI asks GitHub (`gh api`) until there is a result. No agent works meanwhile |
| failed | fix, verify, let the evaluator judge the diff, push to the same pull request |
| failed after 3 fixes | `blocked`. The CLI counts the failed results on GitHub, so no counter is kept |
| no result in time, or GitHub does not answer | the human's, and not counted as a failure |
| passed | the run is over; the human merges |

The wait runs in the foreground, in calls shorter than the shell's time limit: a cloud VM pauses when its session is idle,
and a background process is lost with it.

Not Claude Code's own auto-fix: it needs the Claude GitHub App, knows nothing of the limit, and is not there locally.

## Previews: a plugin of its own

The human often merges with the computer off, so a UI pull request needs an address that opens on a phone. A separate
plugin and npm package, in its own repository, deploys each pull request. It is written anew from
[acproof-preview](https://github.com/ahmetatar/acproof-preview), which is temporary.

godwit's setup does not mention it and godwit's code does not call it. The two meet only on GitHub:

- **In:** the project's check workflow passed on a pull request. Its name is a setting, so a project without godwit can
  use the plugin too.
- **Out:** the address on the pull request, and a commit status `preview`.
- **Settings:** a file of its own, outside `lock.json`, so it can be added after the first approved spec.

**Setup.** The docs name no hook that runs when a plugin is installed, so installing alone cannot write to the
repository. The plugin's setup skill asks for the platform and the made-up data a preview starts with, writes the
workflow and the `deploy` and `destroy` scripts, and opens a pull request. Merging it turns previews on; the human puts
the platform's credentials on GitHub. The check workflow is not touched. CI runs the package at an exact version.

**At the end of a run.** The pull request already lists the ACs only a person can check, with the steps and the expected
result. The preview adds where to try them; merging signs them off, so there is no "tested" command.

| From acproof-preview | |
|---|---|
| the `deploy` and `destroy` contract, the check that the address answers, the platform recipes | kept |
| acproof's sdk, `config.json`, `ext add`, the notes | out: nothing ties it to godwit or acproof |
| `preview tested`, the 48 hours and the new deploy after them | out: a preview goes when its pull request closes, and a nightly sweep takes down what was left |
| `release` | out: production is another job |
| `gh pr` | `gh api` REST calls |
| one deploy job | two: the one that runs the pull request's code never holds a token that can write to GitHub |

The preview credentials cannot reach production, and a preview never uses production's data: `deploy` runs the pull
request's own code.

A project that makes `preview` a required check has the agent fix a failed deploy like any failed check. The price: an
outage of the platform can use up the 3 fixes. Not required, a failed deploy is only shown on the pull request.

Proof: in a sample web project without godwit, a pull request gets an address that is updated by a new commit and gone
after the merge. In one with godwit and `preview` required, a deploy that fails is fixed by the run.

## State

```
architecture.md             the project's policy (locked after the first approved spec)
docs/features/PLAN.md       features and their dependencies
docs/features/<id>/
  spec.md                   ACs                                               (locked)
  lock.json                 hashes of the spec, its tests and the gates, and what was asked to change (written by the CLI)
  decisions.md              decision, reason, rejected option; on the branch only, until the pull request shows it
  evidence/                 test results and verdicts, failed ones too, per commit (written by the CLI)
```

`status <id>` says who can move a feature on:

| Exit | Meaning |
|---|---|
| 0 | done for this code |
| 1 | the agent can move it on |
| 2 | only a human can |

- Bringing the base into the branch without a conflict keeps the verdicts. After any other change to the code the tests
  run again and the evaluator judges what the change can touch.
- Nothing needed later lives in `.git/`, in a session or on one machine.
- Every slice is committed and pushed. At most the slice under way is lost.
- Every agent starts with a fresh context and reads its goal from the locked spec. The main session only follows
  `next` and reads short results, so a compaction loses nothing that matters.

## Moving a run

The state is in git, so any session, cloud or local, goes on from the last push: check the branch out and run `next <id>`.

- **Cloud to terminal, with the conversation:** `claude --teleport`. It makes a copy, so the cloud session is stopped first;
  otherwise two sessions write to one branch.
- **Terminal to cloud:** push, then `claude --cloud "<task>"`. The conversation stays behind; the run does not need it.

## architecture.md

Filled at [setup](#setup), read by the CLI. It is plain Markdown that the CLI reads against a schema with
[typed-markdown](https://github.com/ahmetatar/typed-markdown), so a misspelt field is an error with its line, never
skipped in silence. It holds:

- kind of project (backend or UI), layers and what may depend on what
- gates (build, lint, tests), test roots, how one test file is run, and if the project can, many at once
- quality policy: a rule a tool can check is a gate. The evaluator judges the rest, and blocks only when it can cite a
  rule; anything else is a note
- how to start, exercise and stop the product
- what the cloud cannot do here (VPN, internal services, special hardware), so its ACs are for a person

## Left out until a run needs it

| Part | What does the job now | Add it when |
|---|---|---|
| UI verifier, standards reviewer | the evaluator | it misses faults a separate agent finds |
| Swapping the approved test roots in for a run | `verify` and `check` refuse a branch that changed anything in them | a builder has to change a file inside a test root |
| Diagnostician | a fresh builder with the failure's output | features end `blocked` that a diagnosis would have solved |
| Hook on how the evaluator is started | its agent definition; the CLI refuses verdicts without evidence | the main session is seen steering it |
| A way for the builder to dispute an AC test, judged by the evaluator | the rule for a failure that comes back, with the reason in `decisions.md` | wrong tests still cost many rounds |
| Several specs approved by one pull request | one pull request for each spec. Nothing in the code seems to forbid more, but it has not been tried | to be discussed with the human |
| Local handoff (`handoff.md`, an exit code of its own) | an AC for a person | a project has local checks too many to do by hand |
| Machinery for side by side | two sessions, the dependency check, GitHub's "up to date" rule | that is not enough for two real features |
| Dynamic workflow | the main session follows `next` | it strays often, or a task is wide and parallel |
| Projects | a cloud session | row 9 below shows a run does not go on after a usage limit |

## From acproof

- **Kept:** tests written before the code and seen failing, the right and wrong stand-ins, the spec reviewer, locked
  ACs and tests, an independent evaluator, property ACs, overrules as
  examples for the evaluator, the CI check, ui-verify, the backend and web stack contracts.
- **Dropped:** iOS, the ledgers in `.git/`, the Stop hook as the loop, the extension system (`ui` and `pr` move into the
  core), `bin/`, `gh pr` (the cloud's GitHub proxy blocks GraphQL; `gh api` REST calls work).
- **Open:** acproof-design (the locked design system) comes in with step 6 or stays out.

## Steps

Each step ends with its proof, and the next one starts after it.

1. **Cloud probe.** Measure what the docs do not say (table below).
   Proof: every row has a measured answer for local and cloud, and this plan is changed where one contradicts it. The
   thread rows that need the Workflow tool stay open: the design no longer depends on it.
2. **The thinnest whole loop.** Spec and lock, `next`, `status`, `verify`, `check` with its CI job, the driver skill,
   the builder, the evaluator, the limit on rounds, the wait for CI, the hook against merging, and only the part of
   `architecture.md` these read. The spec is written, and its tests tried against the stand-ins, by hand.
   Proof: a real backend feature goes from an approved spec to a pull request in the cloud with the Mac off. CI refuses a
   branch with a weakened test, and every exit code is tested. A planted bug that the tests miss is refused by the
   evaluator; the next round judges only that AC and those the fix can touch, and costs fewer tokens than the first. A
   check that fails only in CI is fixed on the same pull request without a human.
   How long it ran, its rounds, its compactions, the tokens of the main session and of each agent per round, the evaluator's
   context at its start and end (18 and 76 thousand tokens in `book-room`), and where it went wrong are written down
   here: they decide what step 4 adds.
3. **The start.** The spec skill first, since its work comes back with every feature; then the spec reviewer, `preflight`, and
   setup with the backend and web stack contracts.
   Proof: setup runs in a repository with code and in an empty one; in both its pull request is merged and `preflight`
   passes in the cloud. Specs with a planted fault each (a vague AC, two that contradict, a test that passes on a wrong
   stand-in, a missing secret) are all stopped before approval. A secret removed after approval stops the run before the
   first agent.
4. **Hold without a human.** The rule for a failure that comes back, the builder's reason in `decisions.md` when an AC test
   is wrong, the other two hooks, and what the runs so far showed is missing.
   Proof: a run killed in the middle is finished by a new session in a fresh clone, once in the cloud and once in a local
   terminal. A feature that cannot be built ends `blocked`, with its question in a draft pull request. A session
   that skips steps on purpose never reaches "done". A planted wrong AC test ends `blocked` before the fifth round, and the
   draft pull request says what is wrong with it.
5. **The next feature by itself.** First a small trial of the merge trigger: does a merge start a session, does that session
   have the plugin with its hooks, and can it push `feature/<id>`? Then `next` without an id, the claim, and the driver skill
   asking again when a run has ended.
   Proof: of three approved features, two independent and one that depends on the first, the two are built in one session with
   nobody there, and merging the first starts the third. Two sessions started at once do not build the same feature.
6. **UI.** ui-verify in the AC tests, for projects with a Figma or Penpot design: the CLI and CI run it without tokens, and
   the evaluator measures nothing it already did. A status mod if it is still missed.
   Proof: a sample web feature whose design mismatch is found and fixed by the run.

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
| 10 | Can it read a pull request's check results over REST? | the human brings a failed check to the session | yes | yes, the failed job's log too | |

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

## Step 2: what was measured

Project: [link-shortener](https://github.com/ahmetatar/link-shortener), an HTTP API on .NET 10 and SQLite. All runs on 2026-12-30
in cloud sessions. The driver ran on the model of the session, the builder on Sonnet 5.6, the evaluator on Opus.

| Proof | Result |
|---|---|
| Approved spec to pull request in the cloud | yes, twice from nothing: `shorten-link` (9 ACs) and `link-expiry` (10 ACs), both without a failed round |
| With the Mac off | open: the Mac was on, though nothing ran on it |
| CI refuses a weakened test | yes, and a broken redirect of a finished feature; both planted, both kept from merging |
| The evaluator refuses a planted bug that the tests miss | yes: `link-stats` read only the newest 30 days, and all tests passed |
| The next round judges only what the fix can touch | not at first: after that fix it judged all 9 ACs, 2 of them for nothing. Since 0.3.2 each needs a reason. With only a document changed it then kept 9 of 10 and judged the one without a test. A fix in code has not been tried with it |
| The next round costs fewer tokens | yes, 9% fewer before 0.3.2 and 19% after, each with another change to judge |
| A check that fails only in CI is fixed on the same pull request | yes: `api docs`, a required check that no gate has. The builder had met it on its own in the first run, so its file was taken out again to see it fail |

Tokens, tool calls and seconds as the session gives them for each agent. Whether the tokens are all that were spent or the
context at the end is not known.

| Run | Builder | Evaluator | From start to CI passed |
|---|---|---|---|
| `shorten-link` | 46,504 / 7 / 178 | 45,599 / 7 / 116 | about 7 minutes |
| `link-stats`, from the planted bug | 32,644 / 6 / 87 | 46,707 / 13 / 149, then 42,546 / 6 / 65 | about 8 minutes |
| `link-expiry` | 61,954 / 13 / 171 | 58,181 / 10 / 321 | about 12 minutes |
| `link-expiry`, from the missing document | 39,640 / 7 / 104 | 46,945 / 10 / 299 | about 10 minutes |

Not measured: the tokens of the main session, the evaluator's context at its start, and compactions (none was seen in the
transcripts).

What went wrong or was not expected:

- claude.ai refused the plugin for angle brackets in the skill's header.
- `gh api` refuses a log with colours in it, so the first real failure in CI would have ended at the human. Fixed in 0.3.1.
- A file that another plugin's hook wrote into the repository stopped a run at its first step, and the human had to answer.
- The cloud image has no .NET. An agent installs it in each new session, inside its own time.
- An agent started in the foreground is moved to the background after a while, and the driver's turn ends. Its result woke
  the driver each time.
- After the document was put back, the code was the one judged before it went, so that older verdict held and no second
  evaluation ran. That is right, but `next` does not say so, and the driver told the human that an AC was not checked.
- The evaluator found nothing in the two features built from nothing. What it is worth on real work is still open.
