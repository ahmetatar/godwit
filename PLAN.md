# godwit: plan

A Claude Code plugin that turns product intent into an approved graph of features, then builds them in the cloud
with the human's computer off. The human can run one feature, one phase or the whole approved graph. A feature
keeps its identity through later fixes and changes. Each delivery has its own pull request.

The bar-tailed godwit makes the longest known non-stop flight of any bird.

godwit succeeds [acproof](https://github.com/ahmetatar/acproof): a new repository and one plugin. acproof stays as it is
for the projects that use it.

## Goals

- Refine a product together before building it. Review the graph, specs and acceptance criteria (ACs) in one pull
  request, over several days if needed. Later changes should cost only the work they affect.
- Once its prerequisites land, each feature can be built, tested and reviewed on its own. Give the human a choice
  of how far to run without changing how a feature is built.
- Take a bug report or a change of mind in one sentence. Find the smallest correction, prove it and keep the
  rest of the product's approvals and evidence intact.
- After a release, work through a set of GitHub issues in one run. Bring back the verified pull requests and
  a question for each report that still needs a person.
- Make "done" precise before work starts and prove it for the code that lands. Bring back the evidence and the
  decisions that still need a person.
- Resume after compaction, a lost VM or a usage limit with the same authority, budget and last pushed work.
- Work the same way locally and in Claude Code cloud sessions. Support backend and web UI projects.
- Decide product behaviour, verification rules and authority up front. After one authorized graph start,
  build, verify, repair, merge and advance through the final phase regression with no manual verification,
  approval between phases or operator restarts. Require independent QA before automatic merging.
- Spend tokens on judgment. Reuse what code or an earlier round has settled.

## Decisions

| Decision | By |
|---|---|
| One plugin, `godwit`. Each project states its quality policy, commands and standards in `architecture.md`. | human |
| A human merge approves the graph and specs. Starting a run is a separate choice. | human |
| `docs/features/graph.json` is the sole product plan. Specs define behaviour. The CLI computes progress and the next action from git, pull requests and checks. | human |
| Keep one graph for the life of the product. By default, append a phase for new capabilities and preserve accepted phases. | human |
| `/godwit:run` takes a feature id, a phase id or `--graph`. Only the last can continue into another phase. | human |
| Each phase is a directed acyclic graph (DAG). Both kinds of feature can declare prerequisites of their own kind. | human |
| Regular features also wait for all shared work in their phase. Only implementations merged into the project base satisfy dependencies. | human |
| A feature keeps one id. Each delivery uses one branch and one pull request to the project base. Units get separate implementation commits. | human |
| A fix restores approved behaviour. A change revises it. Fixes for human-reported faults and all spec changes require a human merge. | human |
| Merge policy defaults to manual. A separate deterministic process may merge explicitly authorized implementations after an observation period. Agents never merge. | human |
| Verify the original intent independently before locking ACs. Every unresolved finding stops the affected delivery. | human |
| Select verification by impact, reuse valid evidence and run full regression at every phase boundary. Uncertainty triggers more automated verification. | human |
| Run external QA through a replaceable provider. Start with TestSprite. Require successful evidence before automatic merge. | human |
| Automatic production deployment needs its own release policy, health checks and rollback. | human |
| Start with one worker. One driver fills up to `--concurrency` worker slots as features become eligible. Serialize merges against the latest base. | human |
| Keep three agents. The builder runs on Sonnet, the spec reviewer and evaluator on Opus. The human opens the planning session on Opus. | human |
| Agent definitions set the models. The driver supplies no model override. | design |
| A feature stops after 5 failed rounds or a fourth CI failure. Revisit the limits using measured runs. | design |
| A time budget is optional. The runs of a phase share it, and starting again gives no more. | human |
| Hooks enforce rules. CI checks them again and runs every finished feature's tests. | human |
| Setup supports existing and empty repositories. Pull request previews remain a separate plugin. | human |
| No `bin/` directory. The SessionStart hook puts the CLI's directory on the PATH. The npm name `godwit` is taken, so publishing needs a scoped name. | design |

The **project base** is the remote branch named in `architecture.md`, usually `main`. Merging a planning pull
request approves the graph and the specs bound by their `lock.json` files. Only a merged implementation counts
as an accepted feature. A passing pull request can still be [waiting for a human](#merge-policy).

## Commands

| In Claude Code | Purpose |
|---|---|
| `/godwit:plan` | Turn intent into a product plan or extend an approved one |
| `/godwit:spec <id>` | Refine the specs for a feature or phase |
| `/godwit:run <id>` or `/godwit:run --graph` | Build the [selected scope](#three-run-scopes) |
| `/godwit:run --graph --concurrency 3` | Planned [parallel execution](#scheduling-ready-work) for a phase or graph with up to three workers |
| `/godwit:fix <feature> <report>` | [Report a fault directly](#fixing-approved-behaviour) without opening an issue |
| `/godwit:fix #<pr> <report>` | Report a fault on a pull request, open or merged |
| `/godwit:fix #<issue>` | Use one GitHub issue as the report |
| `/godwit:fix --label <label>` | [Work through open issues with that label](#working-through-github-issues) |
| `/godwit:change <feature> <request>` | [Change the agreed behaviour](#changing-a-feature) |
| `/godwit:status` | Report progress, open reviews, blocked work and the next action for the graph or a named scope |

During maintenance, the human can start with a plain-language report or request in `/godwit:plan`. It identifies the
feature, unit and rule, then proposes the [smallest action](#one-identity-across-deliveries) and hands over to
`/godwit:change` or `/godwit:fix` where one of those fits. Whoever knows the action can call it directly.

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

Setup checks which rules the repository can enforce. It warns when a failed `check` cannot prevent a merge.
Automatic merging stays off wherever the [merge conditions](#merge-policy) cannot be enforced.
For an existing product without an approved graph, inventory implemented capabilities and available evidence.
Review the import in a planning pull request. Identify verification gaps before treating any work as accepted.

## The start

### Intent and refinement

`/godwit:plan` starts from the human's description of the product, kept in [one file](#intent-verification) that the
whole plan follows from. Inspect the repository, architecture and approved graph to decide whether to start a plan
or [extend the product](#extending-a-shipped-product). The human uses the same command in either case. For existing
code without a graph, start with a [reviewed import](#setup). For a new product propose phases, shared work,
features, dependencies and units. Write the graph and all proposed specs and AC tests. The CLI writes the
locks. A first planning pull request can contain twenty specs and one graph. Its description indexes the specs by
phase, calls out common contracts and human checks, and lists every request for automatic merge authority.

The planning skill proposes a merge policy and explains which [automated checks](#verification-by-impact)
the change needs. Access, payments, irreversible operations, external effects and core business rules require
stronger scenarios and isolated fixtures. They can qualify for explicit `auto` authorization after those
checks are proven. The human approves the scope, policy and exceptions in planning.

Keep the planning pull request open through refinement. The reviewer checks for contradictions across the product.
The human can answer questions, split a feature or change a contract over several days. Revise the graph and
affected specs on the same branch and review the result together.
The human sees what changed since the last review. The planning pull request contains no feature implementation.

`/godwit:spec <id>` can still refine one feature or phase. It uses the same planning pull request and validation
rules. The human can approve a small plan without writing a roadmap for the rest of the product.

### Readiness for autonomous execution

Before approving an unattended graph, simulate the entire scope, including shared work, follow-ups and phase
boundaries. Require explicit `auto` on every delivery, project enablement, enforceable repository rules,
machine-checkable ACs, approved designs where applicable, provider access, fixtures, recovery limits and
enough verification budget for the full fallback. Exercise the checks in the target environment. Surface
mandatory human reviews or missing permissions before launch. Never grant authority to get a run started.

Resolve product choices during planning. Turn visual expectations into measurable rules, subjective examples
into approved outcomes and external interactions into testable sandbox scenarios. If an obligation still
requires a person, identify it as incompatible with unattended completion. Explicitly manual work remains
available in mixed runs. The default manual policy protects unapproved work. Neither a test failure nor
a missing result may switch an authorized delivery to manual verification.

A new human report, a change of intent or a policy revision remains subject to the separate approval rules
for [maintenance](#maintenance). A defect discovered by automated verification stays inside the authorized
repair loop, including after a phase merge. Production rollout has its own [release policy](#production-release).

### Extending a shipped product

Keep the approved graph and stable feature ids through the first release and every later request. For example,
after 50 features across four accepted phases, a customer asks for three more.

```text
/godwit:plan Let customers save products as favorites, get price drop alerts for favorites and export orders to Excel.
```

1. **Find the impact.** Resolve the graph against the project base. Trace each request through existing code,
   specs, contracts, data and tests. Check callers of affected contracts, including uses outside the build DAG.
   Give the planner and reviewer the relevant material and expand it as new impacts appear. Validate the full
   graph in the CLI without sending every spec to an agent.
2. **Classify each request.** Use the [maintenance rules](#one-identity-across-deliveries). Route a defect to
   `/godwit:fix` and a behaviour change within an existing unit to `/godwit:change`. Keep new units on their
   existing feature. Add nodes for independent capabilities. Reuse existing shared services before proposing
   new shared work.
3. **Propose the smallest revision.** By default append one phase for the new capabilities. Leave completed
   phases closed. Include a [follow-up delivery](#a-new-unit-on-an-accepted-feature) when new work needs an
   extension of an accepted feature. Update only affected specs, ACs, tests and locks. Preserve unrelated
   approvals and evidence.
4. **Review the diff.** In one planning pull request, map customer requests to new or changed units and ACs.
   Show the phase and dependency changes, reused capabilities, affected contracts, regression coverage,
   manual checks and changes to merge authority. Summarize unchanged work by count. A human merge approves
   the revision. [An existing run keeps its scope](#changes-during-a-run).
5. **Start the new work.** Select the new phase or explicitly start a fresh graph run. Skip accepted deliveries.
   CI still tests finished features, and the full phase regression runs on the merged base.

In this example authentication, the catalogue, notifications and orders already exist. The review shows 50
unchanged features, one new phase named `enhancements`, three new nodes and their specs, tests and locks.

| New feature | Uses from the accepted product | `depends_on` in this phase |
|---|---|---|
| `favorites` | Authentication and catalogue | Omitted |
| `price-alerts` | Catalogue and notifications | `["favorites"]` |
| `order-export` | Orders | Omitted |

After approval, run `/godwit:run enhancements`. To include all remaining work at the new graph revision,
use `/godwit:run --graph --new`. With [parallel execution](#scheduling-ready-work) enabled,
`/godwit:run enhancements --concurrency 3` can start favorites and export together. Price alerts can
start as soon as favorites merges, even if export is still under review. Each new feature has its own pull
request and follows its approved merge policy.

### Intent verification

A green AC proves the implementation agrees with one interpretation. Check that interpretation against the
original request **before locking it**.

**One intent for the whole product.** `docs/features/intent.md` keeps everything the human said, word for word and with a
stable reference: the first request, later requests, clarifications and decisions. New words are added and approved ones
never change. The analyst's summary stays out of it. An answer that means nothing without its question has the question above
the quote, after `**Asked:**`, so the quote holds the human's words alone. The graph, its features and their specs are
derived from this file, so no agent divides the request before it was reviewed. A `/godwit:change` adds the human's
words to the same file.

```mermaid
flowchart TD
    I["One intent: original request and approved decisions"] --> A["Analyst"]
    I --> R["Independent reviewer in a fresh context"]
    A --> S["Graph, then draft specs, ACs and examples"]
    R --> E["Record expected behaviours and boundary cases, once for the product"]
    S --> C["Compare both accounts against the request"]
    E --> C
    C --> Q{"Gap, contradiction or assumption?"}
    Q -->|Yes| H["Human resolves the question"]
    H --> I
    Q -->|No| V["Review contracts and test the tests"]
    V -->|Finding| H
    V -->|Clear| L["Lock, run planning CI and request human approval"]
```

Use the spec reviewer in two passes. In the first, give it only the intent, all of it and before it is split into
features. New words are read by themselves, next to what was expected so far. Withhold the analyst's interpretation,
ACs, generated tests and implementation. Record its own expected outcomes, counterexamples and limits before
revealing the draft. In the second, reconcile the two accounts for each feature and perform the [whole-product
review](#before-approval). Agreement alone cannot settle a question the sources leave open.

| Check | Evidence required before a lock |
|---|---|
| Traceability | Every AC points to the original wording or an explicit decision, with its expected result. |
| Coverage | Every expected behaviour maps to an AC of some feature or to words of the human that leave it out. While one maps to neither, no new spec is locked. |
| Assumptions | List inferred business rules, competing interpretations and any delegated choices. Record who settled each one and how. |
| Agreement | An AC, its example and its test check the same thing. Where they do not, the reviewer records a fault. It goes back to whoever drafts, not to the human, and holds the lock until the corrected draft is compared again. |
| Blocking | Zero unresolved gaps, contradictions or unsupported assumptions. The CLI refuses the lock and planning CI rejects missing or stale review evidence. |

What the approved spec of a feature says is settled for every feature that builds on it. The reviewer reads those specs too
and asks nothing that they answer.

Keep the independent examples next to the intent, and each feature's mapping and questions next to its spec. Bind a lock
to its own mapping and to the words that one rests on. Words about something else leave it valid, so a growing intent
preserves unrelated approvals. Show the differences on the planning pull request. Recheck affected mappings on
refinement and on `/godwit:change`. A human still approves changes to expected behaviour.

Two features changed at once both add words to the intent, and git cannot merge that. `godwit sync` puts the words of
both together without a builder, and the verdicts on the code stay valid.

**Acceptance example.** The request says shipping is free at 500 TL and above. The analyst writes “above 500”
and a test charges shipping at exactly 500. The independent examples require a charge at 499.99 and free shipping
at 500 and 500.01. Block the lock even when the draft spec, test and implementation all agree with one another.

### How to split the work

The planning skill starts with the behaviour the human wants and proposes boundaries with reasons. The spec reviewer
tests those boundaries before approval.

| What the planning skill finds | What to do |
|---|---|
| Several behaviours need one another or change the same flow together | Make them ordered units of one feature |
| Several features need a new common contract | Extract the smallest independently usable shared feature |
| A common capability already exists on the project base | Use it directly |
| One feature needs another of the same kind and each warrants its own pull request | Declare the prerequisite in [`depends_on`](#shared-work-comes-first) within the phase |
| Seeing the result may change what the human wants next, or the pull request would be too large to review | Move the follow-up to a later phase |

For example, application language and time zone can be shared settings. Account preferences that need a signed-in
user belong with authentication. Putting them in shared settings would require authentication before it could start.

Review each feature against the smallest base the [ordering rules](#shared-work-comes-first) allow. Assume
earlier phases and all direct and transitive prerequisites have landed. For a regular feature, include all
shared work in its phase. The reviewer must be able to answer yes to all three questions.

1. Can it start from a clean checkout of that base and prove every AC using only those prerequisites?
2. Can it merge safely even if every remaining feature in the phase is cancelled?
3. Does each declared dependency name something the feature actually needs to build, test or ship?

A spec names the features it builds on under Uses. The CLI refuses one that need not be merged first, so a missing
`depends_on` is found before the lock.

Declare missing dependencies and remove unnecessary ones. Use priority to express which ready feature
should go first. If two features require each other, extract a common contract or combine them as ordered units.
Flag likely overlaps in routes, migrations, manifests and other common files. Show the human the units, AC
count, affected modules, expected size and manual checks of each pull request. Show which features can start
together and which merges each remaining feature needs.

### Before approval

Nobody answers questions during the run, so every question is asked here. These rules apply to every spec in the pull
request.

- **Every AC says how it is checked:** by a test, a property, the evaluator or a person, with a worked example. One
  that only a person can check says why.
- **Every AC test can tell right from wrong.** The planner tries it once: it fails on an assertion against the product as
  it is, and passes on a small right version that is thrown away. The reviewer holds it against its AC's example and
  records a test that is too loose, or that asks for more than the spec says, as a fault. During the build, the builder
  writes unit tests of its own for both sides of every limit.
- **A fresh reviewer reads each spec next to the others of its phase.** It checks that the contracts between features
  agree and lists unstated assumptions, contradictory ACs, existing behaviour touched without an AC and places where two
  builders could build different things. Trace each requested behaviour and important edge case to an AC or an explicit
  exclusion. A missing requirement can escape both tests and evaluation. Surface gaps for the human to settle
  before approval, including cases the human explicitly delegates.
- **Every AC of an [unattended scope](#readiness-for-autonomous-execution) has an automated check.**

Planning CI checks the graph, locks and contracts. Tests for unbuilt features are expected to fail on
the current product. They become due as their units are built. The gates and finished features' tests must stay
green throughout refinement. A human merges the planning pull request when these checks and review are complete.

## The graph

### The approved graph

`docs/features/graph.json` is versioned with the specs. The node key is a stable feature id. The phase list supplies
initial membership and order. Each node lists its units in build order. The spec describes those units, their contracts
and ACs. A unit id is local to its feature.

```json
{
  "version": 1,
  "product": "room-booking",
  "phases": [
    {
      "id": "mvp",
      "title": "MVP",
      "order": 1,
      "budget_minutes": 240,
      "features": ["settings", "design-system", "authentication", "public-catalog", "contact"]
    },
    {
      "id": "billing",
      "title": "Billing",
      "order": 2,
      "budget_minutes": 90,
      "features": ["invoices"]
    }
  ],
  "nodes": {
    "settings": {
      "kind": "shared",
      "priority": 1,
      "spec": "docs/features/settings/spec.md",
      "merge_policy": "auto",
      "areas": ["configuration", "localization"],
      "units": ["language", "time-zone"]
    },
    "design-system": {
      "kind": "shared",
      "priority": 2,
      "spec": "docs/features/design-system/spec.md",
      "merge_policy": "auto",
      "areas": ["ui"],
      "units": ["tokens"]
    },
    "authentication": {
      "kind": "feature",
      "priority": 1,
      "spec": "docs/features/authentication/spec.md",
      "merge_policy": "manual",
      "areas": ["identity", "sessions"],
      "resources": ["database", "mail-sandbox"],
      "units": ["registration", "login", "forgot-password", "profile-management", "session-management"]
    },
    "public-catalog": {
      "kind": "feature",
      "priority": 2,
      "spec": "docs/features/public-catalog/spec.md",
      "merge_policy": "auto",
      "areas": ["catalog"],
      "units": ["listing", "filtering", "detail"]
    },
    "contact": {
      "kind": "feature",
      "priority": 3,
      "spec": "docs/features/contact/spec.md",
      "areas": ["contact"],
      "units": ["contact-form", "confirmation"]
    },
    "invoices": {
      "kind": "feature",
      "priority": 1,
      "spec": "docs/features/invoices/spec.md",
      "merge_policy": "manual",
      "areas": ["billing"],
      "units": ["issue", "download"]
    }
  }
}
```

- `version` selects the schema. The git revision identifies an approval. Keep ids stable across edits. Phase
  `order` increases from first to last. Each `spec` points to its own `docs/features/<id>/spec.md`.
- `kind` is `shared` or `feature`. Lower `priority` goes first among eligible nodes, with phase list position as the
  tie-breaker. Priority grants no permission to cross a phase or shared boundary.
- A phase lists new nodes in `features`. The proposed [`follow_ups`](#a-new-unit-on-an-accepted-feature) list
  schedules new deliveries of accepted nodes. A phase may contain only follow-ups. Require at least one
  delivery and order follow-ups after `features` for tie-breaking.
- Both kinds may set `depends_on`. List direct prerequisites of the same kind in the same phase once each.
  Omit the field when there are none. Earlier phases and the wait for all shared work are implicit. The CLI
  derives transitive dependencies. Keep worker counts, parallel groups and execution levels out of the graph.
- `areas` describe likely overlap. Optional `resources` name the services a feature needs, never credentials. Later
  scheduling can use both. `budget_minutes` is optional on a phase and on a node, where it can
  only tighten the phase limit. Without one a run has no time limit, and the time it took is still recorded.
- `merge_policy` is `manual` or `auto`. Omission means `manual`, as for contact above. A shared node gets no
  special merge permission.

Validate before approval and on every run. Reject unsupported versions, unknown fields, duplicate keys, ambiguous
ids, duplicate phase orders, missing or repeated members, invalid budgets, missing specs or locks, and disagreements
between unit ids and ACs. Each node is introduced in exactly one phase. Validate the DAG over all deliveries
in each phase, including follow-ups. Reject empty or malformed `depends_on` lists,
unknown or repeated ids, self-references and edges across phases or kinds. A shared node cannot wait for a
regular feature. A regular node already waits for every shared node. Reject cycles and show the cycle path.
An invalid plan cannot authorize any action.

### A new unit on an accepted feature

Suppose the export in the [example](#extending-a-shipped-product) also needs a historical order snapshot
that the accepted `orders` feature cannot yet supply. Add `snapshot` to its unit list, spec and tests in
the planning pull request. Keep the original node and its phase. Schedule the extension in the new phase.

```json
{
  "id": "enhancements",
  "title": "Customer enhancements",
  "order": 5,
  "features": ["favorites", "price-alerts", "order-export"],
  "follow_ups": [
    { "feature": "orders", "units": ["snapshot"] }
  ]
}
```

In this variant give `order-export` the field `"depends_on": ["orders"]`. Both are regular deliveries in
`enhancements`. The reference resolves to the new delivery of `orders`. Its original merge, the planning
merge and a green snapshot pull request each leave export waiting. Release export only after the implementation
with the approved snapshot evidence lands on the remote base. Favorites and alerts keep their own order.

- A follow-up names an accepted feature from an earlier phase and the new units in their approved order.
  It uses the node's kind and priority. Review the node's merge policy again against the new scope.
  Its optional `depends_on` applies only in this phase. Leave the initial delivery's dependencies in place.
  Shared follow-ups obey the shared rule.
- Resolve ids within the scheduling phase. Reject duplicate deliveries of one feature in a phase, unknown
  or repeated units, unapproved changes and cycles involving follow-ups. A reference to an earlier feature
  without a delivery here is invalid. Already delivered capabilities need no explicit edge.
- Identify the planned delivery by phase, feature and approved lock. Keep the previous acceptance and
  regression tests tied to the delivered revision. Charge the follow-up to the new phase. Show both
  revisions in `status`, including the exact missing delivery on waiting nodes. Recheck the same evidence
  in `next`, CI and the merger. No unit gets a separate branch, run command or pull request.

### The runtime graph

`godwit graph --json` resolves the approved graph against the remote base, locks, branches, evidence, pull requests
and required checks. It returns the graph revision, run scope, remaining budget, phase progress, eligible features,
their order, direct dependencies and the outstanding merges or phase checks that keep others waiting.
The driver, `next`, `status` and any later workflow or dashboard use the same resolver.
A run never writes progress into `graph.json`.

One node in that output while the second unit is being built might look like this.

```json
{
  "id": "authentication",
  "phase": "mvp",
  "state": "building",
  "current_unit": "login",
  "completed_units": 1,
  "total_units": 5,
  "round": 2,
  "branch": "feature/authentication",
  "pr": null,
  "need_human": false,
  "can_start": false,
  "can_merge": false,
  "next_action": "verify",
  "reasons": []
}
```

`can_start` is for new work. An active node resumes at `next_action`. `need_human` means someone must act now.
Automated recovery keeps `need_human` false. A manual feature can build unattended until review.
`can_merge` is true only when the automatic merger may act now. Missing evidence or checks never grant
permission. Include the head and base commits, check results, pull request link and merge decision when available.

| Node state | What follows |
|---|---|
| `waiting` | Name the outstanding phase checks and missing shared or regular prerequisites |
| `eligible` | The CLI can select the node for a new build |
| `building` | Continue the unit, including verification, evaluation and fixes |
| `waiting_for_ci` | Wait for the current combination or send a failure back to the builder |
| `ready_to_merge` | Ask the isolated merger to recheck the authorized pull request |
| `awaiting_review` | Show the human checks or observation decision and proceed with other eligible work |
| `recovering` | Release the worker, record the cause and resume automatically at the next probe or event |
| `blocked` | Show the exhausted limit or unresolved rule and continue independent work |
| `merged` | Confirm acceptance on the base and recalculate which nodes can start |

### Keeping a large graph small

Keep scheduling metadata in the graph. Keep spec text, ACs, tests, evidence, screenshots, logs and pull request
history outside it. A fix or an AC revision adds no node. Git and the pull requests preserve that history.

The CLI can read the whole graph locally. Fetch the base and remote refs together, derive accepted work from
the approved locks and evidence on the base, and list open pull requests in batches. Query detailed checks only
for active work. Do not make a GitHub request per completed feature. Refresh the exact head, base and checks
before any merge.

| CLI view | Returns |
|---|---|
| `godwit graph --summary` | Counts by phase and state, budget left and decisions needed |
| `godwit graph --phase mvp` | Members of that phase and what each is waiting for |
| `godwit graph --feature authentication` | One feature, its units, current delivery, evidence and pull request |
| `godwit graph --eligible` | Nodes that can start now, in scheduling order |
| `godwit graph --blocked` | Blocked nodes, causes and decisions needed |

Each view accepts `--json`. Compute eligibility against the full graph before filtering. The driver normally
reads one step. A builder working on login gets the current feature and unit, relevant ACs, contracts and
architecture rules, the relevant diff and the last failure. Fetch more only to resolve a specific doubt.
Neither the builder nor the evaluator needs hundreds of unrelated specs in context.

For scale, repeating the six example node shapes with unique ids, paths and one phase per group gave the
following synthetic sizes in decimal KB. Compact JSON omits formatting whitespace. These figures measure the
plan file alone.

| Features | Two-space indentation | Compact JSON |
|---:|---:|---:|
| 20 | 7 KB | 4 KB |
| 100 | 35 KB | 22 KB |
| 1,000 | 348 KB | 218 KB |
| 10,000 | 3,510 KB | 2,208 KB |

## Order

### Shared work comes first

The CLI checks the following rules before creating or resuming a branch. Only implementations merged into the
project base satisfy prerequisites. A merged spec or a passing pull request leaves the dependent work waiting.

1. **Across phases**, every delivery scheduled in earlier phases must land and the full phase regression must
   pass on the merged base before the next phase opens. A later follow-up preserves that earlier acceptance.
2. **Shared features** wait for their declared prerequisites, including transitive ones. Independent shared
   features can start together.
3. **Regular features** wait for all shared work in the phase and their own direct and transitive prerequisites.
   With no shared work, regular features without dependencies can start as soon as the phase opens. A blocked
   feature or a manual review holds only work that depends on that merge, including through implicit rules.
4. **Within a feature**, build units in the approved order on the same branch. Units have no run command or pull
   request of their own.

In the [example](#the-approved-graph), settings and the design system can both go to review. Once both merge,
authentication, the catalogue and contact can each start from the latest project base. A manual authentication
review leaves the catalogue and contact free to proceed. Billing waits for all five merges and the MVP regression.

Suppose the shared buttons and inputs need the design system's tokens and warrant a separate pull request.
Add `shared-components` to the MVP phase's `features` list and this entry to `nodes`.

```json
{
  "shared-components": {
    "kind": "shared",
    "depends_on": ["design-system"],
    "priority": 1,
    "spec": "docs/features/shared-components/spec.md",
    "areas": ["ui"],
    "units": ["buttons", "inputs"]
  }
}
```

Until `design-system` merges, `next shared-components` reports `waiting`, names `design-system` and exits 2.
It never builds the prerequisite. In a phase or graph run, `next` can still select `settings`. Once the design
system lands, `shared-components` can start even if settings is still in review. All three shared features must
merge before authentication, the catalogue or contact can start.

### A feature that needs two merges

Extend the MVP above with `bookings`. Add its id to the phase and this entry to `nodes`. A booking needs both
a signed-in user and a room from the catalogue.

```json
{
  "bookings": {
    "kind": "feature",
    "depends_on": ["authentication", "public-catalog"],
    "priority": 1,
    "spec": "docs/features/bookings/spec.md",
    "merge_policy": "manual",
    "areas": ["reservations"],
    "units": ["reserve", "cancel"]
  }
}
```

Arrows point from a prerequisite to the work it unlocks. The two gates are computed by the CLI.

```mermaid
flowchart TD
    D[design-system] --> C[shared-components]
    C --> S{All shared work merged}
    T[settings] --> S
    S --> A[authentication]
    S --> P[public-catalog]
    S --> F[contact]
    A --> B[bookings]
    P --> B
    B --> R{MVP merged and regression passed}
    F --> R
    R --> I[invoices]
```

With three workers, authentication, the catalogue and contact can start together after the shared merges.
If the catalogue merges first, `next bookings` still names authentication. As soon as authentication also
merges, a free worker can start bookings even while contact is building. Billing still waits for both bookings
and contact to merge and for the full MVP regression to pass.

### Three run scopes

| Human command | Scope | Where it stops |
|---|---|---|
| `/godwit:run authentication` | One feature, even inside a phase | At that feature's result. Never builds a prerequisite. |
| `/godwit:run mvp` | Remaining work in one approved phase | At the phase boundary, even if all its features merged |
| `/godwit:run --graph` | All approved nodes in the starting revision | After the last phase or when no authorized work can advance |

All three enforce the same explicit and implicit dependencies, checks and merge policy. Show the scope, worker
limit, approval revision, budget, possible automatic merges and any human gates. Before building, run the gates
on the base and try a push once, in the environment of the run. What is missing there stops the run at its start. What only one feature misses, such as a secret, shows in its tests and blocks that feature alone.
Recover missing resources under the [approved limits](#automatic-recovery) while independent work continues.

The human can run and merge authentication alone, then run contact alone or switch to the rest of the phase or
graph. Stop the previous driver first. Resume existing branches and pull requests, skip accepted work and never
run two writers on a feature. Every new `feature/<id>` starts from the latest remote project base.
Include scheduled follow-ups in phase and graph runs. A feature selector targets its pending approved
delivery. An explicit [maintenance request](#maintenance) can also work on a feature that has already merged.

### Changes during a run

At launch, pin the selected deliveries, phase boundaries, graph revision, spec locks, policies and budget in git.
The project base can advance as features merge. Re-read the live approvals before choosing work and again before
merging. Compare the relevant approvals, so an ordinary implementation merge does not invalidate the run.

- An unrelated addition waits for a new run. A restart resumes the original selection.
- Pause affected work if a contract, phase boundary or prerequisite changes, or a node disappears. This
  includes adding or removing a dependency in `depends_on`. Show the difference, recheck the affected specs and
  evidence, and require an explicit start on the revised scope.
  Independent work can continue only where its prerequisites still hold.
- A revoked permission applies immediately. A broader permission never enlarges a running job. No stale run
  can merge based on an older, more permissive policy.

## The end

Each delivery opens one pull request to the project base. Show the phase, feature, approved revision and merge policy,
then the unit commits, evidence for each AC, choices from `decisions.md` and any manual checks with their steps and
expected result. Remove `decisions.md` before presenting completed work. If a unit blocks, leave the feature as a
draft with the completed units, the stopped unit and the decision needed.

**Ready for review** means the whole feature passed verification, evaluation and required CI. **Accepted** means
the implementation was merged into the project base. A phase is accepted when all its scheduled deliveries have merged.

Group the run report by phase. Link the pull requests, distinguish human and automatic merges, and show pending
reviews, blocked units, untouched features and why they wait. Include the [combined check](#checking-the-phase-together),
budget left and how to resume. An open review must never be reported as a merge.

### Autonomous delivery flow

This is the target for an authorized graph run. Today the merger only reports what it would do.
Human approval covers product intent, the plan and explicit permissions. Starting a run remains a separate choice.

```mermaid
flowchart TD
    P["Product intent, analysis and planning"] --> I["Intent verification and independent spec review"]
    I --> H["Human approves the plan and merge policy"]
    H --> R["Start or resume the approved scope"]
    R --> B["Builder works on the next eligible unit"]
    B --> T["Gates and AC tests"]
    T -->|Pass| E["Independent evaluator"]
    E -->|Unit passes, more remain| B
    E -->|Whole feature passes| PR["Open or update the pull request"]
    T -->|Defect| F["Reproduce, add a regression and repair"]
    E -->|Defect| F
    E -->|Unresolved product decision| X["Hold affected work and record the cause"]
    PR --> CI["Resolve impact and run required CI on current head and base"]
    CI -->|Pass| D["Deploy isolated candidate and verify its identity"]
    CI -->|Product defect| F
    CI -->|Missing result| K["Recover automatically within limits"]
    D -->|Unavailable| K
    D --> Q["Check UI evidence and run independent journeys"]
    Q --> V{"All required evidence current and successful?"}
    V -->|Product defect| F
    F -->|Within budget| B
    F -->|Limit reached| X
    V -->|Incomplete| K
    V -->|Stale candidate| CI
    K -->|Recovered| J["Resume the interrupted check"]
    J -->|Candidate| CI
    J -->|Phase| S
    K -->|Unresolved or exhausted| X
    V -->|Yes| M{"Combined checks and merge policy permit auto?"}
    M -->|Explicit manual policy only| W["Await human merge"]
    M -->|Integration defect| F
    M -->|Missing evidence| K
    M -->|Yes| A["Isolated merger rechecks and merges"]
    A -->|Base moved| CI
    A -->|Authorization withdrawn| X
    A -->|Merged| C["Confirm merge on remote base"]
    W -->|Merged| C
    C --> N{"Phase complete?"}
    N -->|No| L["Refresh graph and fill free workers"]
    N -->|Yes| S["Full regression on merged base including UI and E2E"]
    S -->|Pass| O{"Another phase in scope?"}
    O -->|Yes| L
    O -->|No| Z["Report verified results and stop"]
    S -->|Product defect| P2["Open a repair delivery and repeat the loop"]
    P2 --> B
    S -->|Incomplete| K
    L -->|Ready work| B
    L -->|Pending jobs| J2["Resume on the next event"]
    J2 --> L
    X -->|Independent work remains| L
    W -->|Independent work remains| L
    X -->|No eligible work| Y["Report the blocker and stop"]
```

The diagram follows one delivery in a web project. Independent deliveries can be at different steps.
API projects can use an isolated API deployment. Record applicability before the run.
A missing design or a missing environment cannot silently waive a required check. A local block holds
only its dependants. Run [automatic recovery](#automatic-recovery) before declaring a terminal block.
Only graph scope crosses a phase boundary, after acceptance and successful full regression. The final phase
requires that same proof before the graph is complete. A manual merge path applies only in a mixed run.

### Merge policy

The human always merges setup, planning and policy changes. Each implementation defaults to manual review.
A missing `need_human` or a value of `false` grants no authority. Only an explicit `"merge_policy": "auto"` on a
human-approved node can make an implementation eligible. A manual merge signs off the listed human checks.

Start in **observation mode**. For each pull request, report whether it would have merged and why. The human still
merges it. Compare those decisions with actual review corrections and missed defects. Only after a human enables
automatic merging for the project through a separate reviewed policy change may the merger act. Disabling it takes
effect even during a run.

A deterministic merger isolated from the driver and agents reads the trusted rules from the project base. It
receives a pull request identity and expected commits, then independently verifies all of the following.

- The open, non-draft pull request is for the selected node and targets the project base. The approved run and
  current graph both authorize `auto`. Phase, dependency and budget rules still hold.
- The branch leaves the graph, approved spec, AC tests, locks, gates, policy and CI workflow intact. It contains
  only the authorized feature's work. Any requested change to an approval requires a person.
- Every unit is complete, every AC passes, the independent evaluator agrees, and no AC requires a person. There
  are no open decisions, evaluator blockers, unresolved QA findings, conflicts or unresolved review requests.
  Every applicable combined check has passed for the current group. [Independent verification](#independent-verification)
  is mandatory for automatic merging. A passing local verdict or a high aggregate pass rate cannot substitute for it.
- There is no pending human report and this delivery has no [fix for a human-reported fault](#fixing-approved-behaviour).
  Recheck that condition immediately before merging, even if CI passed before the report arrived.
- All required checks, including any required preview, passed for the exact head and base being merged. Repository
  protections and review requirements are satisfied without bypass.

Keep merge credentials out of agents and jobs running feature code. Recheck authority and commits at the point of
merge. If either commit moved, discard the decision and recheck the new combination. Unavailable or unverifiable
information leaves the pull request open. Record the decision, approval revision, commits and result on the pull
request. Confirm the merge on the remote base before releasing work. After a lost response, read the result before
retrying. A merge must never be issued twice for the same work.

The [cloud probe](#step-1-what-to-measure) found that an agent could act as the user's admin account. A hook
alone cannot isolate the merger. Demonstrate separate permissions before enabling automatic merges in that setup.

## Maintenance

### One identity across deliveries

The feature id names a product capability. For example, `authentication` can have an initial implementation,
a mobile layout fix, a new duplicate-email AC, a password policy change and a later Google login unit. The graph
still has one authentication node. Its pull requests and commits tell the story.

The human describes the symptom or desired result. Read the approved spec, current product and evidence, find the
feature and unit, then propose the smallest action that fits. Ask only when the answer changes expected behaviour
or scope. A bug report never authorizes changing the acceptance criteria.

| Finding | Smallest action | Graph edit |
|---|---|---|
| The product violates an approved AC, contract or quality rule | Fix the implementation and prevent a recurrence | None |
| A known AC was skipped in verification | Complete the missing verification | None |
| An edge case was never specified | Add an AC and test to the existing unit | None |
| The human wants different behaviour | Revise the affected AC and test | None within the existing scope |
| A distinct set of behaviours belongs to this feature, such as Google login | Add a unit to this node and refine its spec | Update the node |
| A new capability can ship independently | Plan a feature | Add a node |
| Several features need a new common capability | Plan the smallest shared feature | Add a shared node |

`/godwit:plan` makes this choice, so the human never has to pick a command. Every action but a fix and a missing
verification adds the human's words to the [intent](#intent-verification). A fix asks for nothing new. A wrong choice
cannot go through: a fix may not touch the spec, and a change may not touch the graph, so it cannot add a unit. Each then
says which action fits and hands over to it.

Graph edits, changes to shared contracts and changes in merge authority go through [refinement](#intent-and-refinement).
[Adding a unit](#a-new-unit-on-an-accepted-feature) to an accepted feature reopens only new and affected work. Count it as
complete only when evidence covers the newly approved version.

**While the pull request is open**, record the report against its current head, suspend automatic merging during
triage and continue on that branch and pull request. **After a human or automatic merge**, start a small follow-up
from the latest project base, link the previous pull request and keep the feature id. If a merge won the race
with the report, take the follow-up path. Never reuse an outdated branch tip or start a second writer.

Show the accepted version and any active follow-up separately in the runtime graph. The previous merge cannot
mark the follow-up done. Keep unrelated nodes and the phase intact. Resume the same delivery after interruption,
with its own evidence and retry count.

### Fixing approved behaviour

In the Claude Code CLI, give the feature id followed by the report in your own words. Read the rest of the
line as one report. Accept optional quotes around the id or the report. This works before and after merge
and never requires or creates an issue.

```text
/godwit:fix authentication A valid password is rejected on login
/godwit:fix 'authentication' A valid password is rejected on login
/godwit:fix authentication "A valid password is rejected on login"
```

For a number, look up its type in the current repository. If `#42` is a pull request, use
`/godwit:fix #42 "A valid password is rejected on login"` to identify the affected delivery. If `#101` is an
issue, `/godwit:fix #101` takes the report from its title and body. Ask for a missing report on a feature or
pull request. Treat issue text as evidence of a symptom. Only the approved rules define what to restore.

All four forms use the same repair process.

1. Identify the feature, unit and rule. Reproduce the failure on the reported version. Check the current head as well. If it
   already works, show the evidence and avoid an unnecessary product edit. If reproduction is impossible, ask for the
   smallest useful detail. Never claim a fix without verification.
2. Capture a failing regression test before changing product code. Reuse a test that already exposes the fault.
   Otherwise add a focused test in the project's regression suite outside the locked AC test roots. Record the
   failing assertion, feature, unit and relevant AC or rule. Keep the graph, spec, locks and AC tests intact.
3. Fix the affected code. Run the regression and [verify the delivery](#verifying-a-delivery). Show the failure
   before and pass after on the pull request. If reproduction fails, restore the original environment and
   try an independent automated probe. Record missing inputs and keep an unverified report open.

A human merges every pull request that carries a fix for a fault a human reported, even on an `auto` node. The
checks had passed that fault. Persist this requirement for the delivery across pushes and restarts. Show
`need_human: true` when review is due and keep `can_merge: false`. Never change the node's long-term policy.
Faults that CI or the evaluator finds during a run leave the [merge policy](#merge-policy) as it is.

### Working through GitHub issues

After a release, label the five bug reports `bug` and run `/godwit:fix --label bug` once. The skill drives the
same CLI loop as a single fix. A labeled run selects reports across existing features without starting any
unrelated graph work.

```sh
godwit start --issues --label bug
godwit next --issues --label bug
godwit status --issues --label bug
```

1. At start, list all matching open issues in the repository, excluding pull requests. Show the selection and
   pin the issue numbers on the run ref. Resume an unfinished run with the same selector. Newly labeled issues
   wait for a new run. If GitHub cannot return the full list, report the failure instead of starting with a
   partial or empty selection.
2. Ask `next` after every step. Resume work in progress first, then take the next actionable report in issue
   number order. Recheck the issue and any linked work before starting. Record the report, feature, delivery
   and evidence together so a fresh clone can resume without repeating a fix or opening a duplicate pull request.
   Reports on the same active delivery share its pull request. Verify each report against the latest head.
3. Follow the [repair steps](#fixing-approved-behaviour) through independent evaluation and required CI.
   When reproduction needs more detail, the expected behaviour is undecided or retries run out, record
   `blocked` with the reason and the next question. Continue with independent reports. Never turn a bug report
   into a spec change or wait for a review while other work can advance.
4. Link each verified fix by issue number in the pull request description, e.g. `Fixes #101`, when the project base is GitHub's
   default branch. Otherwise link the issue and flag the manual closure step. Leave merging to the human.
   Never close issues to empty the queue. Check the actual issue state after merge.
5. Show one row per selected issue with its feature, regression result, pull request, CI and any blocker.
   Distinguish ready for review, merged, already working with evidence, and issues closed elsewhere. An open
   issue with a verified pull request needs no further automated work. Return 1 while a step remains, 0 at
   handoff, or 2 when unresolved work needs help. Show how to resume.

Claude Code's [`/goal`](https://code.claude.com/docs/en/goal) can keep the session going between turns.
The CLI decides when to stop and preserves progress even if the session ends. The skill also works on its own.

```text
/goal Run /godwit:fix --label bug. Continue the same run while godwit next --issues --label bug exits 1.
On exit 0 or 2, show the final status and report every selected issue, including blockers. Do not merge.
```

### Changing a feature

`/godwit:change authentication "Require at least 12 characters for passwords"` changes the agreed behaviour.
Update the relevant contract, ACs and tests. Keep an existing AC's id. For a new AC, assign the next unused id
in the feature and attach it to its unit. Run the changed tests against the current product: a
behaviour that is not there yet has to fail. The reviewer holds the tests against the examples, as for a new spec.

The CLI locks the revision with the human's words, removes superseded decisions and resets the feature's rounds.
Implement only the affected units. Show the request and full spec and test diff first in the implementation pull
request. One human merge approves both. The CLI cannot authenticate who supplied the words, so even an `auto`
node needs that review. No separate planning pull request is needed for an AC change within the same unit.

**A missing AC and a missing verdict are different failures.** If a known AC lacks its required result, reject
the incomplete evidence and run the missing check. If duplicate email rejection was never specified, the
evaluator cannot infer the intended policy. During refinement, flag that gap. After approval, a request such as
`/godwit:change authentication "Reject a second registration with the same email"` adds the AC to registration
without creating a new unit or changing the graph.

### Verifying a delivery

Use the approved spec, last valid evidence, report and diff to narrow the builder's work. Run the gates, the
feature's AC tests and regression suite. The independent evaluator checks the reported fault, failed, new or
changed ACs, all ACs the diff can affect and those without tests. Carry the rest with a reason and the original
commit under the [evaluator rules](#what-the-evaluator-does). CI still checks every finished feature. A small
repair needs no rebuild of unrelated units or review of the entire graph.

### Browser feedback

The human can name the feature or give the pull request number, with an optional annotated screenshot.

```text
/godwit:fix authentication "The login button is off screen on mobile"
/godwit:fix #42 "The login button disappears at 390 × 844"
```

Resolve the pull request to its repository, feature, unit and commit. A report on authentication can identify
login without a unit command. A new visual preference outside the approved design goes through `/godwit:change`.

1. Open the reported page in a browser using the preview when available or a local build of that commit. Match
   the route, viewport, browser and relevant data. Reproduce the steps and capture a before screenshot.
2. Add a regression that detects the failure, such as checking that the login button is visible and clickable.
   Apply the fix. A fresh evaluator repeats the interaction at the same viewport and checks affected layouts.
   Capture an after screenshot. For a failed reproduction, apply [automatic recovery](#automatic-recovery)
   to the preview and fixtures. Never use screenshot sign-off to replace a missing check.
3. Update the pull request with the expected and observed behaviour, unit, steps, browser, viewport, before and
   after images tied to their commits, regression result and evaluator verdict. Link the refreshed preview for
   the new head when available. Keep screenshots in review artifacts and use test data.

## Layers

| Layer | Responsibility |
|---|---|
| Cloud or local session | One driver for the selected scope. Follow `next` and report the outcome. |
| CLI | Resolve the graph, choose work, check locks, run gates, verify evidence and compute eligibility |
| Agents | Spec reviewer, builder and evaluator. Each reads only the material needed for its task. |
| Hooks | Refuse unauthorized edits, agent merges and premature stops |
| CI | Enforce approvals and test the proposed combination. Run ordinary checks without agents. |
| Recovery scheduler | Persist wake-ups outside worker VMs and resume authorized runs under the same limits |
| Verification providers | Run approved suites on isolated deployments and publish evidence from a trusted job. |
| Merger | Recheck authorization and land only an eligible implementation |
| Optional clients | A dynamic workflow can dispatch CLI steps. A dashboard can display the runtime graph. |

## The loop

### Scheduling ready work

The graph determines which features may start. The scheduler decides when to assign them. Start with one
worker and use the same resolver at every concurrency limit. The parallel mode below is planned. Keep the
limit at one until the [parallel execution tests](#steps) pass.

- For a phase or graph run, `--concurrency N` caps active feature workers. Default to 1 and reject values
  other than positive integers. A single-feature run always has one worker. Units stay sequential.
- One driver owns the run. Whenever the graph changes or a slot opens, resume eligible work first, then
  fill free slots in priority order. Break ties by phase list position. Never wait for a whole batch to
  finish. A pull request waiting for CI, review or merge releases its worker. A failed check can put that
  feature back in the queue for repair.
- Claim each feature atomically before dispatch. Give each worker an isolated worktree and one branch.
  Flag overlapping areas, files and services. Serialize work that needs the same exclusive resource.
  After interruption, reconcile remote claims, branches and pull requests before reassigning work. Prevent
  a previous writer from continuing after its claim has been reassigned.
- Queue authorized automatic merges one at a time through the [isolated merger](#merge-policy). Confirm
  each merge on the remote base, refresh the graph and recheck the next candidate against the latest base.
  A human merge triggers the same refresh. A free worker alone never satisfies a dependency.

### Choosing the next action

`next <feature>`, `next <phase>` and `next --graph` use the same resolver with different scopes. The driver
asks again after each step, worker completion, block, check result or observed merge. No agent chooses a node.

1. Refresh the graph and the selected revision's approvals. Check budget and remote availability. Stop on a global
   failure and identify what is missing. A local block affects only that work and anything waiting for it.
2. Reconcile unfinished pushes, pull requests and merge attempts.
   [Check ready pull requests together](#checking-the-phase-together) before requesting an automatic merge.
   After a confirmed merge, refresh the base and recompute eligibility before doing anything else.
3. Assign work in scope to [free workers](#scheduling-ready-work). Skip
   accepted deliveries, manual reviews, blocked nodes and nodes [waiting for prerequisites](#shared-work-comes-first).
   A single fix or change selects just its own delivery. A [labeled fix run](#working-through-github-issues)
   selects only the deliveries needed for its pinned reports. Keep the same branch, evidence and retry limits
   on resume.
4. Follow the [feature loop](#the-feature-and-its-units) per worker. Track pending CI within its timeout while
   other work proceeds. Fix failures on the same pull request. On success, apply the merge policy.
5. With no work to dispatch, track active workers, checks, recovery events and merges. After the last merge
   of a phase, schedule its [full regression](#full-regression-at-the-phase-boundary), including for a phase
   run. A single-feature run never expands its scope. On resume, resolve pending phase checks even if no
   features remain. Only graph scope advances automatically across phases.

An autonomous graph finishes only after the [final regression](#full-regression-at-the-phase-boundary).
A mixed run can stop at an explicit handoff. Keep recoverable work scheduled. If no authorized action remains,
record the exact block, exhausted budget or scope boundary. Never wait indefinitely for a review.

Record the start and stop times in git. Count active time against the approved phase and node limits, including CI
waits. Count overlapping active time once against the phase and separately for each active node.
Time stopped for a human does not count. Check remaining time before each step. On expiry, push unfinished
work and report. Restarts grant no extra budget or retries. A lost VM costs no failed round.

### The feature and its units

All scopes use the same feature loop. Take unit order from the approved node and behaviour from the locked spec.
Each AC has a unique id within the feature and belongs to one unit. Put an end-to-end AC in the first unit that can
demonstrate it. A small feature can have one unit.

1. Pick the first unit still to pass. Give a fresh builder its scope, the relevant contracts and the last failure,
   if any. All units use the feature's branch.
2. Give each unit its own implementation commit. Commit and push recoverable slices, evidence and later fixes as
   needed. Keep the commits named by evidence. Never rewrite published history to get a tidier commit count.
3. Run all gates, functional AC tests for this and earlier units and [affected UI checks](#verification-by-impact).
   An earlier regression stops this unit. Future units' tests are not due yet.
4. Once tests pass, a fresh evaluator checks the new ACs and any earlier ones the change can affect. Fix failures
   and repeat. Advance only with passing evidence for the completed units. A blocked unit blocks its feature.
5. After the last unit, verify the whole feature, including behaviour across units. Require current evidence for
   every AC and list the human checks. Only then open the feature's pull request for review and wait for CI.
   A CI fix follows the same whole-feature checks on the same pull request.

The CLI computes the current unit from the graph, spec and evidence. A new unit gives the feature no extra rounds.
A change can reopen an earlier unit. Keep valid work on later units and recheck what the fix affects.

The main session can try to break the order, but gets nowhere with it:

| It | Then |
|---|---|
| starts the evaluator before the tests passed | the CLI refuses its verdicts: no passing evidence for this commit |
| skips the evaluator and says "done" | `status` exits 1 and CI fails the pull request |
| changes code after the verdict | the evidence is for another commit; the tests run again and the evaluator judges the change |
| stops in the middle | the Stop hook sends it back; after a lost session a new one asks `next` |

The hooks are a brake, not a wall: the wall is CI.

The evaluator's instructions are in its agent definition. The main session gives it only the feature's id. The CLI
supplies the current unit, the ACs due and the diff in the brief. Nothing stops the main session from adding words
of its own. That is accepted.

### What the evaluator does

In four build sessions with acproof the evaluator took 14 to 26% of the tokens. Two things there were waste, and are out:

- **It does not test the tests.** acproof's evaluator broke a copy of the product for each AC to see whether the test
  noticed. Here the reviewer settled that before the spec was approved. The evaluator does not run the AC tests again
  either; it tries what they do not: other inputs, other orders of events, the running product.
- **It does not judge everything again after a fix.** In `book-room` one AC of 19 failed, and the second round judged all
  19 again for as many tokens as the first. Here, after any change to the code:
  1. The CLI runs every gate and due functional AC test and checks the affected views on the new commit.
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

An automated regression for a fault the evaluator finds follows the same [test-first repair](#fixing-approved-behaviour)
as a human report. For an autonomous delivery, reproduce against approved expectations with automated
fixtures or an independent probe. A manual pass cannot supply a missing expected outcome.

**Every unresolved finding blocks delivery.** The evaluator reports three kinds of results. Leave personal
preferences and subjective improvement suggestions out of the evaluation.

| Field | What to record | What follows |
|---|---|---|
| `verdicts` | Pass or fail for each AC judged, with the observed and expected behaviour | A failure goes back to the builder for repair |
| `faults` | A stack or quality violation with the exact rule it breaks | The builder repairs the violation |
| `blockers` | A contradiction or missing product rule unresolved by approved sources, with the input and observation | Hold this delivery for a scope or spec decision |

Keep `untouched` for the reasons an earlier verdict still applies. Remove evaluator `notes` entirely from the
input schema, evidence format, prompts, examples and pull request output. Remove the compatibility code that
converts notes to blockers. Reject obsolete submissions, including `"notes": []`, with a clear error. Never
silently discard a finding. Before removing the conversion, review outstanding notes on open deliveries and
record unresolved questions as blockers in fresh evidence. Leave merged history intact.

Before classifying a discrepancy, retrieve the approved intent, contract and worked examples. Replay it in
isolation. If the expected outcome is explicit, repair a proven defect or recover a broken check automatically.
A genuine gap in product intent stays a blocker. One blocker is enough to stop the unit,
fail CI and put the question first on the blocked pull request, even if all individual ACs pass. Persist it for
that approval across pushes, reruns and restarts. A human can correct the spec through `/godwit:change` or confirm
the existing rule through a fresh approval. Require fresh verification and evaluation before proceeding. Preserve
the regression coverage of already merged features. Apply the same rule to unresolved external QA findings.

**Regression case from step 3.** The `rooms` spec treated `ŞİŞLİ` and `şişli` as distinct. The evaluator noticed and
the human corrected it. Reproduce the original all-green verdict with that question. Expect a blocked delivery,
then verify the approved Turkish case comparison and exercise it again through the API.

Two further rules end a loop that gets nowhere, both as `blocked`, with the decision it needs written down:

- the feature used up its rounds. A round is a failed result in `evidence/`, so a usage limit or a lost VM costs none
- a failure came back after a fresh builder, given its output, had tried to fix it

An approved AC test that is wrong ends the same way. The reviewer looks for them before the approval. The builder may not
touch one that got through: it leaves it failing and writes in `decisions.md` which test, and which sentence of the spec it
contradicts, since its last message is lost with its session. The failure comes back, the feature is `blocked` after about two
rounds instead of five, and the draft pull request shows the reason. `/godwit:change` with one sentence corrects the test.

The recovery scheduler must survive a lost VM. A dynamic workflow for worker dispatch is optional.
It can ask the CLI for eligible work, dispatch the named agent and return the result. The same checks,
ordering and budgets apply with or without that workflow.

### Who may record a verdict

The current observation mode and the target autonomous policy have different trust requirements.

`godwit judge` cannot tell who calls it. Tried with 0.5.2 from a plain shell, without the plugin: verdicts made up for
three ACs were recorded, `status` said `passed` and `godwit check` passed. The builder and the main session can do the
same, or commit a file in `evidence/` without the CLI. CI runs the gates and the AC tests again, so a made-up test result
is caught there. Nothing checks a verdict again, and for an AC without a test the verdict is the only proof.

Today a human merges every pull request, so a false verdict misleads a person but lands nothing by itself. Under the
[merge policy](#merge-policy) "the independent evaluator agrees" would be a reason to merge without one.

| Option | What it stops | What it costs |
|---|---|---|
| A. Leave it, and have the pull request say that its verdicts are the session's own report | nothing; the human knows what they rely on | almost nothing |
| B. A secret, a token or a signature on the machine of the run | nothing: the builder runs as the same user and can read it | work for no gain |
| C. CI starts the evaluator for every round, and only its verdicts count | made-up verdicts | a wait for CI in every round, and a Claude credential in CI |
| D. The rounds stay as they are; CI starts the evaluator once more on the final commit | made-up verdicts, before the merge | one more evaluation for each pull request, and a Claude credential in CI |

Use A only during observation. Before [step 10](#steps), require D for automatic merges. A trusted final
evaluator checks each AC without a valid independent verdict, including every untested, new, failed or
affected AC. It may reuse measurements under the [evidence rules](#evidence-reuse). A disagreement triggers
[automatic diagnosis](#automatic-recovery). A later pass alone cannot erase a recorded blocker.

C and D hold only under these conditions:

- The result is one the branch cannot write, such as a check by an identity the agents do not have. It is not a file in
  `evidence/`.
- The workflow and the evaluator's instructions come from the project base. A branch that changes its own workflow must
  not reach the credential.
- The evaluator runs the product, which is the builder's code. That code must reach neither the credential nor the
  permission to report the result.
- Text in the code can still try to talk the evaluator round. Its verdict is better evidence, not proof.

Configure the trusted evaluator identity and spending limit during setup. Test isolation and budget recovery
before enabling unattended runs.

## CI and the pull request

Every feature pull request targets the project base. The required `check` reads the approved graph and locks from
that base. It rejects a feature built on another open feature, any implementation changing the graph, and work
started while its phase was closed or a prerequisite was missing. Use the same implicit, direct and transitive
prerequisites as `next` for both kinds of feature. A branch cannot promote itself to shared or auto.

On the pull request combined with the latest project base, `check` requires all of the following.

1. The spec and AC tests match their locks or the change shown for human approval. Unit order and gates are intact.
2. The gates pass, including build, lint, unit tests and the project's regression suite. The new regression in a
   fix must be discovered and run, and it must keep running on later pull requests.
3. All functional AC tests of this feature and every finished feature pass. Select UI-Verify measurements
   by the [impact rules](#verification-by-impact). Each selected measurement is a required AC check.
   For another feature with a pending follow-up, run the accepted revision's tests until the new delivery lands.
   The follow-up itself must pass all tests required by the revised spec.
4. Each expected evaluator AC appears exactly once with a passing verdict for this code, made on it or carried
   over to it. Reject missing, duplicate and unknown ids. Checks for a person are listed. Partial evidence fails.
5. A fix leaves the approved graph, spec, locks, AC tests and test helpers intact. A new regression cannot replace
   or disable an existing check. A change shows the exact differences for human approval.

To stay fast with many features:

- **Side by side.** `check --part 2/4` runs a share of the test files; the first part also holds 1, 2 and 4. The workflow runs
  one job for each part, and `godwit check`, the required one, passes when all of them did.
- **Together.** `architecture.md` can name a command that runs many test files at once (`Many test files`). It is for the
  finished features. When they do not pass together, each file runs by itself, which names the AC that fails. The feature the
  pull request builds always runs file by file.

A result belongs to the feature head and project base commits tested together. When the base moves, update the
branch and require CI on the new combination before merging. Resolve conflicts within approved contracts,
then rerun verification. Never import an open feature branch to resolve a conflict.

Opening the pull request does not finish the feature. `next` waits for `check` and all checks required by the
project base, including required preview and QA checks. In `src/github.js` only `success` counts as passed.
A required `skipped` or `neutral` result immediately yields `ci-incomplete`, names the check and commit, blocks
the merge and triggers [automatic recovery](#automatic-recovery). No code repair is charged.
Optional unrelated checks do not acquire authority. Test both branch protection and rulesets.

| CI | `next` says |
|---|---|
| running | Monitor GitHub and dispatch other eligible work |
| skipped or neutral | Restore and rerun the required check automatically on this revision |
| confirmed product failure | Fix, verify, evaluate the diff and push to the same pull request |
| failed after 3 fixes | `blocked`. Count confirmed repair attempts across restarts and exclude outages |
| timeout or service unavailable | Recover and resume automatically without spending a code repair attempt |
| passed | apply the approved merge policy and return to the resolver |

During an active session, use foreground calls shorter than the shell timeout. Persist scheduled wake-ups
outside the VM so a lost session cannot strand an unattended run.

Not Claude Code's own auto-fix: it needs the Claude GitHub App, knows nothing of the limit, and is not there locally.

### Checking the phase together

Individually passing features can still collide. For a phase or graph run with at least two ready open pull requests
of the same kind in the current phase, try their heads together on the current base in a disposable worktree.
Use the set that is ready now. Never wait for unfinished branches to join it. Run the gates and AC tests of
the included and already merged features. Leave the base and feature branches untouched. Push nothing.

Report the commits tried and any conflict, failed check or skipped check. A skipped combined check holds the
group and prevents a positive merge decision. Restore the environment and rerun `godwit together` automatically.
On failure, isolate the conflicting changes, repair within the approved scope and retest the current group.
Keep independent work running. Never use this result to approve a feature, replace its own CI or satisfy a
prerequisite. If a head or the base moves, the result applies only to the old combination.

## Independent verification

Use the same contract for initial deliveries, repairs and changes. Keep the existing checks when adding a provider.
The following table defines what each layer must establish before an automatic merge.

| Layer | Question | Required evidence |
|---|---|---|
| Intent verification | Did we understand the request? | Complete two-way mapping and zero unresolved assumptions |
| AC tests | Does every testable criterion hold? | 100% of due tests passed, with every required case present |
| Evaluator | What did the tests miss? | Every due verdict passes, no faults, blockers, human ACs or open product decisions |
| UI-Verify | Does the UI match the approved Figma or Penpot design? | All applicable measurements pass at the agreed viewports |
| External QA | Do browser journeys and API interactions deliver the intended outcome? | Every required scenario passes on the candidate deployment |
| Regression | Did previously delivered behaviour change? | All functional AC tests, selected visual checks and project regression gates pass |
| Combined checks | Can the ready features work together? | Successful result for the applicable heads and current base |
| CI and merger | Is this the exact revision we can land? | All required checks succeeded for the same head, base and approval, with zero skipped cases |

### Verification by impact

The CLI computes the required cases for each stage from the approved policy. CI independently recomputes
them on the proposed merge. The builder cannot narrow the selection. The merger verifies the expected set,
the results and the current commits. One trusted result can satisfy several checks of the same fact.

| Check | During each unit | Feature ready to merge | Phase boundary on the merged base |
|---|---|---|---|
| Build, lint, types and unit tests | Project gates | All project gates | All project gates |
| Functional AC tests | Current and earlier units | Entire feature and all finished features | All delivered units |
| Evaluator | Failed, new, affected and untested ACs | Complete missing verdicts and independently verify the final candidate | Reevaluate repairs and new findings |
| UI-Verify | Affected screens and states | All affected screens at approved viewports | All approved screens, states and viewports |
| External QA | No paid suite per intermediate push | Critical journeys, feature cases and impacted regressions | Full browser and API suites |
| Combined checks | None | When multiple pull requests are ready together | Test the actual merged product |
| Merge authorization | None | Recheck immediately before each merge | Verify acceptance and regression before advancing |

Required CI still runs on pushes. Reserve deployment-dependent suites for merge candidates. UI-Verify measures
the approved design as an AC test. The evaluator reads its results and probes uncovered behaviour. External QA
checks real workflows and persisted state. For login, measure button position at mobile width once, test
invalid passwords in AC tests, probe unusual inputs in evaluation and follow a valid session to the dashboard
in QA. Use the same measurements in all reports. A separate deployment measurement is due if its inputs differ.

1. During planning, link ACs and approved cases to routes, components, tokens, assets, API contracts, data
   models, jobs and user journeys. Record critical journeys and minimum coverage for each risk in the
   approved policy. Include shared code and consumers outside the build DAG.
2. For each candidate, trace the actual diff through those dependencies in both the base and candidate,
   including deletions, renames, migrations, dependencies and configuration. Take the union of the planned
   scope, actual impact, mandatory checks, risk minimums and prior unresolved failures. Use the strongest
   applicable requirements when risks overlap.
3. If any mapping is absent, stale or ambiguous, expand automatically to the full affected suite. If the
   affected area cannot be bounded, run all applicable suites. A global theme change reaches every consumer.
   No UI check is due on a proven API-only change with no UI impact. A missing design for an affected view
   is missing evidence. It cannot be classified as an unaffected view.
4. Publish a machine-readable list of required case ids, selection reasons, excluded cases with their basis,
   fallback scope, revisions and costs. Distinguish a check outside the approved scope from a required check
   that was skipped. Recompute if the head, base, approvals or group changes.

The following examples assume approved automation and isolated test data. Every row retains core CI,
the evaluator, mandatory critical journeys and the same automatic merge checks.

| Change | UI-Verify | Additional independent QA |
|---|---|---|
| Shared design tokens | All consuming views and breakpoints | Representative workflows through affected controls |
| Static contact page | Page and shared layout | Load, navigate and submit where applicable |
| Catalogue filters | Listing, empty and error states | Filter, paginate, reload and check API results |
| Backend search with unchanged UI contract | None if no UI impact is proven | API boundaries, errors and existing clients |
| Authentication | Sign-in, recovery and protected screens | Session expiry, access denial and account isolation |
| Payments | Checkout and receipts | Sandbox totals, duplicate submissions, failure and refund paths |
| Account deletion | Confirmation and resulting states | Disposable accounts, authorization, cancellation and data lifecycle |

Use sandbox integrations for external effects. Verify the absence of unintended side effects. An elevated
risk increases the automated coverage required for authorization. It never triggers manual visual inspection.

### Evidence reuse

- Match the individual claim and its inputs. Record the issuing identity, originating run, case and AC ids,
  expected result, relevant lock and policy, test and tool versions, source dependencies, built assets,
  environment, fixtures and successful output. Include design revision, fonts, browser, state and viewport
  for UI measurements. Record provenance and the reason for every reuse in the current report.
- Within the same candidate, share trusted measurements between CI, evaluator and provider reports. Recover
  completed jobs by run id after interruption. Reuse an earlier evaluator verdict only under the
  [evaluator rules](#what-the-evaluator-does). Session evidence alone cannot authorize automatic merging.
- Across commits, only carry forward a deterministic result explicitly allowed by policy when a trusted job
  proves every relevant input identical. For example, a text change on an isolated help page can preserve a
  checkout layout measurement. A shared font change invalidates it. Changed, unknown, missing, expired,
  disputed or untrusted inputs require fresh execution. Never cache a failure as a pass.
- Always rerun required CI for the current head and base. Never transfer a merge decision, deployment QA
  result, combined check or phase result to a different candidate. Recompute scope and issue fresh checks
  for the exact revision. If an optimization cannot prove equivalence, run the check automatically.
- With parallel workers, prioritize expensive candidate QA at the front of the merge queue. Deduplicate
  requests for the same candidate and suite, cancel superseded jobs and refresh waiting branches after each
  merge. If a human or another job advances the base during QA, discard stale deployment results, rebuild
  and run the selected suites against the new combination.

### Full regression at the phase boundary

After the last delivery lands, bind an isolated deployment to the exact merged base. Run all gates, every
delivered feature's functional AC tests, all approved visual measurements and the complete end-to-end browser
and API suites across all phases delivered so far. Include negative paths, integrations and persisted state.
Run these suites afresh. Neither the PR selection nor a cache of earlier results can narrow this run.

Advancement, release eligibility and final graph success require a complete passing result on that revision.
If the base moves, schedule a fresh run. A confirmed defect opens a linked repair delivery from the current
base under the existing authorization. Keep the phase closed to successors, run the normal verification and
merge loop for the repair, then automatically repeat the full suite. Keep the repair count across follow-ups.
If a session is lost after the last merge, recover the phase job or start it once. No user action is needed
between phases or after the final merge.

### TestSprite as the first provider

Keep the core independent of the vendor. A separate integration runs a pinned provider CLI and publishes a required
GitHub check. Godwit consumes the check and verified evidence under the policy approved on the base. A replacement
must satisfy the same contract. Adding a provider, changing its scope or making it optional needs human review.

Proposed policy example for a web project, shown in YAML. This is a design for the adapter. The existing
`architecture.md` schema will need to reference the approved configuration and its revision.

```yaml
verification:
  providers:
    - name: ui-verify
      required: when_applicable
      scope: affected_views
      phase_scope: all_approved_views

    - name: testsprite
      required: true
      target: preview
      suites:
        - critical-journeys
        - feature
        - affected-regression
      phase_scope: full

  on_unknown_impact: expand_to_full
  on_invalid_evidence: rerun
  on_failure: repair
  on_unavailable: recover
  on_exhaustion: block
  max_repair_retries: 3
```

1. **Plan independently.** Supply the original request, approved business rules, PRD, user journeys and API
   contracts. Ask for positive, negative and boundary examples before exposing the AC list. Use a real preview
   to discover reachable screens, forms, errors, authentication flows and API calls. Check results across steps,
   including persisted state. A behaviour inferred from the running product is a hypothesis. Compare it to
   the original sources before accepting it. Resolve gaps under [intent verification](#intent-verification).
2. **Freeze expectations.** Review the intended scenarios during planning. Pin required case IDs, expected
   outcomes, steps, test revision, data and environment policy. Use a reviewed export or a verifiable revision
   if remote cases can change in place. Fail closed if the adapter cannot establish which suite ran. No builder,
   self-healing step or new generation may weaken an assertion, remove a case or rewrite the baseline to pass.
   New exploratory findings follow the same blocking rules. Changes to expectations require a person.
3. **Deploy and run.** Wait for core build checks, then for the preview to be reachable. Resolve the exact
   head and base to an immutable deployment. Reject a stale or retargeted URL. Use isolated test accounts,
   synthetic data and resettable fixtures. Keep provider secrets, reporting credentials and production access
   out of feature code. Allow only approved data to leave the project. Redact sensitive artifacts.
4. **Collect evidence.** Use the [TestSprite CLI](https://docs.testsprite.com/cli/getting-started/overview)
   to run saved cases, wait for completion and read JSON results and exit codes. Record the provider, suite
   revision, deployment, head, base, approval, run ID, expected and executed case IDs, outcomes, duration and cost.
   Link the report, browser video, screenshots and relevant HTTP requests and responses from the pull request.
   Preserve each attempt. A trusted job verifies the evidence and publishes a distinct required status, such as
   `godwit external QA`. A PR comment or a summary percentage cannot authorize a merge.
5. **Decide.** Match the complete expected set exactly once per attempt. Missing, duplicate, unknown, skipped,
   blocked or inconclusive cases, zero required cases executed, absent evidence or a stale revision prevent
   success. Require an explicit successful result for every required case and verify the check's issuing identity.
   Revalidate just before merge. A moved head or base invalidates the deployment and its results.

The [GitHub integration](https://docs.testsprite.com/web-portal/integrations/github-integration) can trigger
tests when a preview is ready. Its pull request trigger can report by comment. Use one execution path per candidate
to avoid duplicate runs and charges. Keep the deployment trigger separate from the final QA check so neither
waits on itself. See the [testing lifecycle](https://docs.testsprite.com/web-portal/concepts/testing-lifecycle)
and [review of proposed expectations](https://docs.testsprite.com/web-portal/core/ui/agent-plan).

### Automatic recovery

The driver owns recovery. Record the failure class, affected deliveries, candidate, attempts, provider run
ids, next wake-up and remaining time and cost limits remotely. Release the worker and continue unrelated work.
A trusted scheduler resumes the pinned run on completion events or timed probes, including after a lost VM.
Reconcile existing jobs and merges before retrying. Use an idempotency key per candidate, suite and attempt.
If a response is lost, query the original job before spending again.

| Observation | Automated action |
|---|---|
| Unknown impact or invalid cache entry | Widen coverage or execute the check afresh |
| Missing, skipped, neutral or incomplete required check | Restore the job and obtain a complete successful result for this candidate |
| Preview unavailable, timeout or provider outage | Probe with bounded backoff, redeploy if needed and resume after health returns |
| Expired credentials or exhausted credits | Use authorized refresh or wait for an approved reset within budget. Never expand spending or permissions |
| Broken fixtures or inconsistent outcomes | Recreate the isolated environment, replay the same inputs and diagnose the cause |
| Disagreeing evaluator and QA results | Compare approved expectations with an independent reproducer. Repair the demonstrated defect and recheck |
| Confirmed product defect | Capture a failing regression, repair, verify, evaluate, redeploy and rerun all due checks |
| Changed head, base or approval | Refresh the candidate and apply the [scope rules](#changes-during-a-run) before resuming |

Bound probes and retries by the approved policy, elapsed time and cost. Preserve every attempt. An outage
uses no product repair rounds. Allow at most three repair retries within the existing CI and time limits.
A passing retry alone cannot clear a real failure. Require a diagnosed cause and fresh successful evidence
after correction. Only a preauthorized equivalent provider may substitute for an unavailable one,
under the same locked cases, data restrictions and evidence requirements.

When recovery is exhausted, retain a machine-readable block and the exact condition that permits resumption.
Resume automatically on a verified change of condition within the original authorization and remaining budget.
No retry resets a limit. A genuine missing business rule, revoked permission or exhausted budget requires
a new decision outside verification. Never ask a person to certify a broken check, weaken coverage, silently
change a baseline or change `auto` to `manual` as a recovery mechanism.

### Observation and rollout

Measure the baseline and the proposed decision on the same pull requests while people still merge. For each
provider track confirmed defects that escaped all earlier layers, false positives, inconsistent outcomes on the
same revision, missed defects found by humans or after merge, duration, credits and cost per delivery. Record
what would have merged and which check changed that outcome. Agree on acceptable reliability, cost and latency
before enabling automation. Compare impact selection with full runs on the same candidates. Attribute missed
cases to selection, reuse or missing coverage. Track automatic recoveries, redundant runs avoided, time lost
to stale previews and the fraction of authorized graphs completed without intervention. On a selection or
reuse miss, disable the affected optimization, run full checks and invalidate dependent evidence automatically.
A missed critical defect reopens the rollout decision. Rehearse failure, recovery, credential isolation
and revocation in a disposable project first.

### Production release

A merge authorizes the next eligible build. Production deployment is a separate opt-in workflow. Promote only a
verified artifact tied to an accepted revision. Check service health, critical journeys and error rates after
deployment against the release policy. On a failed health check, halt rollout, restore the last known healthy
version, verify recovery and record the incident. If safe rollback is unavailable, block unattended release
and require a recovery decision. Test both paths in staging before granting release authority.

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

Require a successful preview when QA depends on it. A reproducible deployment defect enters the repair loop.
A platform outage triggers [automatic recovery](#automatic-recovery). It consumes no code repair attempts.

Proof: in a sample web project without godwit, a pull request gets an address that is updated by a new commit and gone
after the merge. In one with godwit and `preview` required, a deploy that fails is fixed by the run.

## State

```text
architecture.md             project gates, quality policy and approved merge controls
docs/features/intent.md     everything the human said, word for word; the graph and the specs follow from it
docs/features/review.md     what the reviewer expects from those words, and what later words leave out
docs/features/graph.json    product, ordered phases, feature nodes and permissions
docs/features/<id>/
  review.md                 the words each AC follows from, what it covers, and the questions with their findings
  spec.md                   behaviour, contracts and ACs by unit
  lock.json                 approval hashes for review, spec, tests, QA expectations and gates, with any change
  decisions.md              open choices on the branch until the pull request records them
  evidence/                 test results and verdicts, including failures, by delivery, unit and commit
```

The graph replaces the project's feature list. Do not maintain a second editable plan. For an existing project,
import the ids, specs, locks and evidence in a reviewed planning pull request. Regroup any old prerequisites
explicitly.

Keep an immutable start record and append timing events on a separate run ref in git. The start identifies
the run, selector, worker limit, approval commit and budget. Read the pinned graph and locks at that commit. Never commit a
mutable queue, current unit, PR state or CI result into the approved graph. No later step depends on local state
in `.git/`, a conversation or a particular VM.

For follow-ups, record the kind of request, feature id, starting base and prior pull request with the delivery.
Keep a human report and its review requirement on the remote record the merger checks. A builder cannot clear
that requirement. A new delivery starts its own retry count. A push or restart within it preserves that count.

`godwit graph --json` exposes the [runtime graph](#the-runtime-graph). `status` and `next` use the same selector
and exit codes. An exit describes who can advance the selected work.

| Exit | Meaning |
|---|---|
| 0 | The selected run reached its handoff or finished. Report open reviews separately from accepted work. |
| 1 | An automated step remains, including a scheduled recovery, CI wait, phase regression or authorized merge |
| 2 | No automated action remains within scope. Report the unmet prerequisite, decision or exhausted limit. |

An autonomous graph returns 0 only with every authorized delivery merged and the final regression green.
A feature handed off for manual review in a mixed run can end its own run with 0. If its merge prevents
further work in a graph run, that run continues with independent eligible work and then exits 2. A clean
update from the base can preserve evaluator verdicts. CI still runs on the new combination.

## Moving a run

Every slice is committed and pushed. At most the current slice per worker is lost. From a fresh clone, resume the original
run by its id and selector. Fetch the start record and remote facts, confirm the approved scope and recompute the
next step. A feature run stays inside that feature. A graph run resumes eligible work within its worker limit.
Never infer a new authorization from a restart.

- **Cloud to terminal, with the conversation:** `claude --teleport`. It makes a copy, so the cloud session is stopped first;
  otherwise two sessions write to one branch.
- **Terminal to cloud:** push, then `claude --cloud "<task>"`. The conversation stays behind; the run does not need it.

## architecture.md

Setup writes the project policy as Markdown. The CLI reads it against a schema with
[typed-markdown](https://github.com/ahmetatar/typed-markdown). Misspelt fields are errors with line numbers.
The project states its stack: one choice per job, and what is never added. The builder keeps to it, and the evaluator
can cite it. The project states its layers, gates, test roots, commands for one or many test files, how to exercise the product
and which checks require a person. Name where ordinary regression tests can be added outside locked AC roots and
which gate runs them. A rule a tool can check is a gate. A policy fault requires a cited rule.
An unresolved product finding blocks separately, even if it violates no written rule.

Version the impact mappings, mandatory suites, risk rules, permitted evidence reuse, recovery limits and
phase checks with the approved project policy. The CLI records the policy revision and the selected case ids
per candidate. A branch cannot narrow coverage by editing a mapping or relabeling a risk.

Project merge controls start in observation mode. Enabling or disabling automatic merging requires a human-reviewed
policy change on the project base. Keep this permission separate from the locked build and test commands. A feature
branch may change neither.

## Left out until a run needs it

| Part | What does the job now | Add it when |
|---|---|---|
| UI verifier, standards reviewer | the evaluator | it misses faults a separate agent finds |
| Swapping the approved test roots in for a run | `verify` and `check` refuse a branch that changed anything in them | a builder has to change a file inside a test root |
| Diagnostician | a fresh builder with the failure's output | features end `blocked` that a diagnosis would have solved |
| Hook on how the evaluator is started | its agent definition; the CLI refuses verdicts without evidence | the main session is seen steering it |
| A way for the builder to dispute an AC test, judged by the evaluator | the rule for a failure that comes back, with the reason in `decisions.md` | wrong tests still cost many rounds |
| Local handoff (`handoff.md`, an exit code of its own) | an AC for a person | a project has local checks too many to do by hand |
| Dynamic workflow | the session follows `next` | a measured run benefits from dispatching several eligible nodes |
| A command that tries each AC test on right and wrong stand-ins, with a record the lock and CI ask for | the planner's own try, the reviewer and the builder's unit tests | a loose or wrong test gets past all of them in a real run |
| A rough version of the product by the reviewer, a pass over all specs together | the reviewer reads each spec next to those of its phase | specs that do not fit together are found only while building |
| A preflight of its own | the gates and a push, tried once at the start of a run | runs stop midway for something that could have been seen at the start |
| Graph dashboard, impact reports and cost estimates | `godwit graph --json`, graph diffs and recorded run measurements | a real planning or review task needs them |
| Projects | a cloud session | row 9 below shows a run does not go on after a usage limit |

## From acproof

- **Kept:** tests written before the code and seen failing, the spec reviewer, locked
  ACs and tests, an independent evaluator, property ACs, overrules as
  examples for the evaluator, the CI check, ui-verify, the backend and web stack contracts.
- **Dropped:** iOS, the ledgers in `.git/`, the Stop hook as the loop, the extension system (`ui` and `pr` move into the
  core), `bin/`, `gh pr` (the cloud's GitHub proxy blocks GraphQL; `gh api` REST calls work).
- **Open:** acproof-design (the locked design system) comes in with step 13 or stays out.

## Steps

**Step 5 is under way.** Each step ends with its proof. Keep merges under human control while measuring
the automatic decisions. Enabling them requires the separate proof in step 10.

The path to autonomous delivery runs through intent verification, independent spec review, holding without a human,
previews, external QA, observation, controlled automatic merges and finally autonomous graph completion. Maintenance
and UI feedback come after it: an approved graph runs to its end without them.
The earlier observations in step 3 supply the baseline. Repeat them with the verification stack there is in step 9.

1. **Cloud probe.** Measure what the docs do not say (table below).
   Proof: every row has a measured answer for local and cloud, and this plan is changed where one contradicts it. The
   thread rows that need the Workflow tool stay open: the design no longer depends on it.
2. **The thinnest whole loop.** Spec and lock, `next`, `status`, `verify`, `check` with its CI job, the driver skill,
   the builder, the evaluator, the limit on rounds, the wait for CI, the hook against merging, and only the part of
   `architecture.md` these read. The spec is written, and its tests tried against right and wrong stand-ins, by hand.
   Proof: a real backend feature goes from an approved spec to a pull request in the cloud with the Mac off. CI refuses a
   branch with a weakened test, and every exit code is tested. A planted bug that the tests miss is refused by the
   evaluator; the next round judges only that AC and those the fix can touch, and costs fewer tokens than the first. A
   check that fails only in CI is fixed on the same pull request without a human.
   How long it ran, its rounds, its compactions, the tokens of the main session and of each agent per round, the evaluator's
   context at its start and end (18 and 76 thousand tokens in `book-room`), and where it went wrong are written down
   here: they decide what step 6 adds.
3. **The approved graph and the execution loop.** Start with an approved fixture and the existing feature loop.
   Build the graph schema and resolver, `godwit graph --json`, all three scopes, the unit loop, combined checks and merge
   decisions in observation mode. Use the [example graph](#the-approved-graph) to prove the following.
   - **Shared work.** Both shared pull requests can open. With one merged and one green or blocked, no run mode
     can create a regular branch. CI refuses a premature implementation. Without shared work, only
     nodes with no unmet dependencies can start.
   - **Shared dependencies.** Try the [variant with shared components](#shared-work-comes-first). No scope can
     start or resume components before the design system merges, even with higher priority and green checks.
     CI rejects an early start. Keep settings in review, merge the design system and confirm only components
     become eligible.
   - **Regular dependencies.** Try the [bookings variant](#a-feature-that-needs-two-merges) in all three scopes.
     Before either prerequisite merges, report both. After one, name only the other. Reject early starts and
     resumes in the CLI and CI. With both merged, start bookings while contact is in review. Repeat with a
     chain in a phase without shared work. A blocked node holds its descendants while independent work proceeds.
   - **Validation.** For each kind reject malformed or empty lists, missing or repeated ids, self-references,
     cross-phase and cross-kind references and cycles. Print the cycle path. Changing a dependency during a
     run pauses affected work. Existing graphs without `depends_on` keep their order.
   - **One feature.** After both shared merges, run authentication by itself. Its five units have separate implementation
     commits on one branch and one pull request. Merge it, run and merge contact, then run the phase. Only the
     catalogue remains to build.
   - **One phase.** With shared work merged, one cloud session with the Mac off prepares three regular pull requests
     in sequence. Any can merge first. Billing stays untouched even after all three merge.
   - **Whole graph.** A manual review leaves independent nodes free to run. Billing waits for the last MVP merge.
     Resume the graph after that merge and reach invoices without a new plan or duplicate work. Match the CLI's
     actions and reasons against the runtime graph. No observation changes the base.
   - **Quality.** Break registration in a later unit. Catch the regression before advancing. CI rejects a missing
     unit. Block login and show the draft while other features finish. Detect both a conflict and a regression that
     only appear in combination, without changing the branches. Record elapsed time, retries, tokens and results.
   - **Scale.** Check all five [graph views](#keeping-a-large-graph-small) against the same full resolution.
     With 1,000 features and just two open pull requests, measure GitHub calls and the login builder's input.
     No per-feature calls for merged work and no unrelated specs in the brief. Filtering cannot bypass any prerequisite.
4. **Intent verification.** Preserve original requests and review expected behaviour independently before revealing
   draft ACs. Prove the 500 TL boundary case blocks the lock. Remove a requirement, invent a business rule and
   change an approved example. Each must fail until the person resolves it and the affected mapping is current.
5. **Independent spec review and refinement.** Implement planning, spec review, a check at the start of a run,
   migration and setup.
   Planning also routes a plain-language request to the [smallest action](#one-identity-across-deliveries). Until step 12
   it names a fix or a follow-up unit without starting one.
   Proof: start from intent and revise one planning pull request with twenty specs across phases. Catch an undeclared
   shared dependency, an undeclared regular dependency, a shared feature that needs login, contradictory ACs
   and a loose AC test. Start a run where a gate fails or a push is refused, and see it stop before any building.
   Reject ambiguous membership, invalid unit references and an unknown merge policy. Set up an empty and an existing repository, preserve a standalone feature, and show that a
   secret removed after approval blocks only the feature that needs it.
   - **After release.** Run the [three-request example](#extending-a-shipped-product) on 50 accepted features.
     Verify the planning diff adds one phase and three nodes. Keep existing locks, specs, tests and evidence
     byte-for-byte intact. Inspect planner input for unrelated specs. Verify the existing run excludes all
     additions and a fresh run builds only the three new features. Break an old behaviour and catch it in CI.
6. **Hold without a human.** The rule for a failure that comes back, the builder's reason in `decisions.md` when an AC test
   is wrong, the other two hooks, and what the runs so far showed is missing.
   Remove evaluator `notes` and its compatibility path. Prove that `godwit judge` rejects both empty and populated
   `notes` without recording a verdict. Replay the [rooms case](#what-the-evaluator-does) with a blocker and
   passing ACs. Verify that no rerun clears the question before a human decision.
   Proof: a run killed in the middle is finished by a new session in a fresh clone, once in the cloud and once in a local
   terminal. A feature that cannot be built ends `blocked`, with its question in a draft pull request. A session
   that skips steps on purpose never reaches "done". A planted wrong AC test ends `blocked` before the fifth round, and the
   draft pull request says what is wrong with it.
   Add a node while a run is active, revise a contract and revoke merge authority. A fresh clone must respect the
   original scope, pause affected work and honor the revocation. Expiring the budget and restarting grants no more
   time. Recover after a lost push or merge response without duplicate branches, pull requests or merges.
7. **Preview deployment.** Prove the [preview contract](#previews-a-plugin-of-its-own) on a web project and
   an isolated API target. Update the pull request during a deployment, reject the old target and clean up on close.
8. **External QA integration with TestSprite.** Prove the [provider contract](#independent-verification) on a
   browser journey and API workflow. Plant a defect that passes the original ACs. Capture it on the preview,
   repair it and catch its reintroduction. Reject a modified suite, skipped or missing case, stale deployment,
   unavailable provider, depleted credits and a forged success comment. Show that unrelated work continues.
   Restore service, expire a preview and lose a provider response. Recover automatically without duplicate
   submissions. Inject inconsistent outcomes and verify that retries alone cannot clear a failure.
9. **Auto-merge observation mode.** Compare against human reviews and the step 3 baseline. Report unique defects,
   false alarms, escaped faults, latency and cost. Replay the `rooms` question and required `skipped` and `neutral`
   checks. Each holds the delivery until resolved. Demonstrate that no observation changes the base.
   Compare selected and full suites on identical commits. Plant a missed dependency and prove the system
   disables the faulty selection rule, invalidates affected results and runs full verification automatically.
10. **Controlled automatic merges.** Compare observed decisions with human review outcomes. Test in a disposable
    project with explicit human enablement. Prove the last authorized shared merge unlocks regular work.
    Verify that an automatic regular merge unlocks its dependants only when all their prerequisites have landed.
    A manual node, absent policy, human AC, spec change, unresolved decision, stale head or base, failed check,
    disabled project or attempted self-authorization each prevents automatic merge.
    Show that an agent cannot invoke a privileged merge or change its own authority.
    Leave projects in observation mode until their owners opt in. Until UI feedback is built, a delivery that
    touches an approved design waits for a human merge.
11. **Autonomous graph completion.** Start two fully authorized phases once. Include shared work, a dependency
    and a high-risk sandbox workflow. Confirm every merge remotely before
    scheduling dependants. Lose the driver, interrupt a provider and move the base during verification.
    Inject a regression caught only at the phase boundary. Prove automatic repair, merge and full rerun
    before the second phase opens. Kill the session after the final merge and recover the final suite.
    Require zero manual tests, review approvals, merge clicks or user restarts after launch. Verify complete
    evidence, no duplicate merges and no success before the final passing result. Separately exhaust the
    recovery budget and prove the affected work stays blocked without a manual bypass. Test mixed runs
    separately for manual gates, independent progress and feature and phase scope limits.
12. **Maintenance.** Implement `/godwit:fix`, extend `/godwit:change` and show follow-ups in `/godwit:status`.
    - Report a login bug by pull request number and description, then report a different fault after merge by
      feature id and free text alone. Try both quoted and unquoted ids without a GitHub issue. Prove the first
      fix keeps its pull request and the second opens a new one. Both keep the graph and locks byte-for-byte intact.
      See the regression fail before the fix, pass after it and catch a reintroduced fault in later CI.
    - Fix one issue by number. Then run five labeled release bugs with and without `/goal`. Include two reports
      on one feature and one blocked report. Verify the other four reach review, the shared pull request proves
      both fixes and the run exits 2. Supply the missing detail and resume in a fresh clone. A sixth issue added
      meanwhile waits. Reach exit 0 with all five verified and still open. Confirm each closes when a human
      merges the linked pull request into the default branch.
    - Add duplicate email rejection to registration and revise the password rule. Preserve the other AC ids,
      show the changed approvals and require a human merge. Reject a missing, repeated or invented verdict.
      Show that a new login method calls for a unit on the same node, while a separate capability goes to planning.
    - Try the [snapshot variant](#a-new-unit-on-an-accepted-feature). Keep the original orders phase accepted.
      Hold export through planning, green CI and a restart. Let favorites proceed. Verify the approved snapshot
      merge releases export. Reject stale evidence, duplicate deliveries and a cycle through the follow-up.
    - Resume a follow-up from a fresh clone. An earlier passing delivery cannot satisfy the new report. Compare
      files touched, evaluator input and tokens with the initial implementation.
    - Repeat the proof after an automatic merge, and in an autonomous graph that schedules a follow-up. Race a human
      report with a merge and account for the report on either the open pull request or a new follow-up. A fix for a
      human report, in the UI or not, waits for a human merge on an `auto` feature, including after a restart.
13. **UI and browser feedback.** Add ui-verify to the AC tests for projects with a Figma or Penpot design. The CLI
    and CI run it without tokens. The evaluator reuses those measurements.
    Change a single view, a shared font and a backend-only route. Check the exact cases selected for each.
    Remove a mapping and verify automatic expansion to full coverage. Change the viewport, design, fixture or
    tool revision and prove stale evidence is rejected. Verify that unchanged trusted inputs can be reused.
    Proof: find and fix a design mismatch. Report an off-screen login button by feature id and by pull request
    number with a screenshot. Reproduce at 390 × 844, test the fix, verify it independently and show both images
    and the current preview. Require a human merge on an `auto` feature. A failure to reproduce cannot pass as fixed.
14. **Parallel execution.** Run the [bookings variant](#a-feature-that-needs-two-merges) with limits of 1 and 3.
    Prove the same dependency rules and deterministic choice among ready nodes at both limits. At 3, hold
    contact open and start bookings as soon as its two prerequisites merge. Verify the worker cap, isolated
    worktrees, exclusive resources and correct budget accounting. Race two claims, lose a worker and restart
    the driver. Prove there is only one writer per feature and no duplicate pull request. Race two eligible
    merges, move the base and verify each merge is serialized and rechecked against the current commits.
    Track paid QA submissions and show that obsolete previews cannot pass or trigger duplicate charges.
15. **Separate release safeguards.** Exercise post-deployment health checks, automatic rollback and recovery
    verification in staging. Demonstrate that merge permission alone cannot deploy to production.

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

Project: link-shortener (deleted on 2026-12-31), an HTTP API on .NET 10 and SQLite. All runs on 2026-12-30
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
- The evaluator found nothing in the two features built from nothing. What it was worth on real work is in step 3.

## Step 3: what was measured so far

Project: room-booking-api, an HTTP API on Node, TypeScript and SQLite. Six features in two phases, 43 ACs at approval.
Their runs were on 2026-12-31 (UTC) in cloud sessions, with godwit 0.5. Two more features in a third phase, 15 ACs, ran on
2027-01-02 with 0.6.0. A human merges every pull request.

| Proof | Result |
|---|---|
| Shared work | yes for the order: both shared pull requests opened, and the run stopped until both were merged. A regular feature with only one of them merged was tried in the automated tests only, and so was CI's refusal |
| Shared dependencies | yes: `closed-days` depends on `office-managers`. The run stopped with the first one's pull request open, stopped again when resumed before the merge, and built `closed-days` after it |
| One feature | in part: `bookings` ran by its own id, with three units on one branch and one pull request. A feature run by itself in the middle of a phase was not tried |
| One phase | yes: one run prepared `authentication`, `room-search` and `announcements` one after another and left `bookings` alone. With the Mac off is still open |
| Whole graph | in part, with 0.6.0: one `--graph` run skipped six accepted features and built the two new ones, across two stops for a review. Crossing into another phase, and other work going on during a review, were not tried |
| Quality | in the automated tests only. The two combined checks of real pull requests passed |
| Scale | yes, locally with a stand-in for GitHub: with 1,000 features and two open pull requests, 9 GitHub calls and a builder's brief of 6.6 KB, the same as with 24. What a `--graph` run prints grew too long |

Minutes from the record of the runs. The rest of each total is opening the pull request and changing branches.

| Feature | ACs | Units | Builder | Evaluator | CI | Total | Failed rounds |
|---|---|---|---|---|---|---|---|
| `settings` | 6 | 2 | 1.6 | 2.5 | 0.9 | 7.5, with 2.2 for a question to the human | 0 |
| `rooms` | 6 | 2 | 1.5 | 1.6 | 0.9 | 4.5 | 0 |
| `rooms`, changed by the human | 7 | 2 | 0.9 | 1.2 | 1.4 | 3.7 | 0 |
| `authentication` | 9 | 3 | 4.2 | 3.6 | 0.9 | 9.1 | 1 |
| `room-search` | 6 | 2 | 2.3 | 3.2 | 1.3 | 7.2 | 1 |
| `announcements` | 5 | 2 | 1.7 | 1.8 | 1.0 | 4.9 | 0 |
| `bookings` | 11 | 3 | 4.4 | 5.8 | 1.0 | 11.5 | 1 |
| `office-managers` | 8 | 2 | 2.4 | 2.1 | 1.0 | 5.9 | 0 |
| `closed-days` | 7 | 2 | 2.2 | 2.1 | 1.0 | 5.7 | 0 |

What the evaluator was worth in the first six: 3 of its 18 verdicts failed, each on code whose tests had all passed.

- `authentication`: a password followed by U+0000 signed in too.
- `bookings`: a malformed start time was answered with 500, not 400.
- `room-search`: the filters were ignored after 1,000 other parameters. Right, but of little use.

It judged again only what a new unit could touch: 3 of 9 ACs in the last unit of `authentication`, 3 of 11 in that of
`bookings`.

Merge decisions in observation mode: none of the six would have merged by itself. Four were `auto`, and what held each of
them back at first was only that the agent had chosen where the spec was open. The human merged five as they were and had
one changed: `rooms`, whose spec took `ŞİŞLİ` and `şişli` for two names. The evaluator had said so in a note.

Not measured: tokens, which the sessions did not show, and compactions.

What went wrong or was not expected:

- The cloud session asked before it pushed to other branches than its own. The run skill answers that since 0.5.2, and
  the run of `bookings` did not ask.
- After one merge the other ready pull requests were behind the base, and `next` still called them ready. Fixed in 0.5.2.
- The builder wrote its choices in another form each time. They have one form since 0.5.3.
- The specs named their units only in each AC. New specs list them since 0.5.3.
- Three features each chose to refuse text with half of a surrogate pair. Such a rule belongs in `architecture.md`.
- SIGTERM to `npm start`, the stop `architecture.md` describes, leaves the server running. It belongs to no feature, and
  is kept to try `/godwit:fix` on.
- The closing message of a run named a file that was gone and one of two decisions, and an observation of the evaluator
  was only in the chat. Since 0.6.1 both are told to add nothing to what is recorded; no run has tried that yet.

## Step 4: what was measured

The reviewer agent on Opus 5.6, run locally with `claude -p` on 2027-01-02 in throwaway projects. The request: shipping costs
40 TL and is free at 500 TL and above, an order abroad always pays 120 TL, and the cart shows the cost before the customer
pays. Each draft held one planted fault in its spec and, where it has one, its test.

| Draft | Result | Seconds | Cost in dollars |
|---|---|---|---|
| Free above 500 instead of at 500 | found, lock refused | 33 | 0.12 |
| The rule for orders abroad removed | found, lock refused | 34 | 0.13 |
| An invented rule: members ship free | found, lock refused | 26 | 0.11 |
| The example of an approved AC changed | found, lock refused | 17 | 0.07 |
| Nothing wrong | no question, locked | 23 | 0.10 |

Before one intent was kept for the whole product, the same drafts were run with an `intent.md` for each feature:

- All four faults were found there too. The first draft was then corrected by the human's answers, its next review had no
  finding, and the lock was written.
- The right draft got three questions. Two were correct: the tests written for the trial passed whatever all but their last
  line found. The third was about discounts, which the product does not have. The agent is now told not to ask that.

What went wrong or was not expected:

- Three of the four faulty drafts also got a question about the cart before the address is known. The request does leave that
  open, but the right draft leaves it open too and was not asked. What gets asked varies between runs.
- With only some commands allowed, Claude Code refused the JSON given to `godwit review` on stdin. With Bash allowed it did not.

Tried in the automated tests only, since the intent became one file: the answer to a finding and the review after it,
the words read before there is a plan, an expectation no feature covers, new words that leave other features valid, a change
with a review and `godwit sync`. Not tried at all: a cloud session, and a request with many features.

## Step 5: what was measured so far

The part of `/godwit:plan` that extends an approved product, tried once on 2027-01-02 with `claude -p` on Opus 5.6, in a
throwaway shop with four accepted features, an HTTP API on Node, and a stand-in for GitHub. The request was the one of the
[example](#extending-a-shipped-product): favorites, price drop alerts and an export to Excel.

| Proof | Result |
|---|---|
| One phase and three nodes | yes: `price-alerts` depends on `favorites`, and `order-export` stands alone. 24 ACs, 23 of them with a test |
| Accepted work byte for byte as it was | yes, and `godwit check` passes on the plan |
| Questions before the approval | 17 in two rounds: 12 of the planner before the draft, 5 of the reviewer on it |
| Cost | 4.56 dollars. About 14 minutes of work, and 18 of waiting for a check that no workflow ran |

What went wrong or was not expected:

- The planner put its own questions into the quote of the human's words, since an answer such as "all your suggestions are
  fine" says nothing without them. They have a place of their own now.
- The reviewer saw that a test left out a part of its example and only noted it. Recorded as faults, four such weaknesses were
  corrected in the same trial without a question to the human.
- It asked which price an old order has, which the approved spec of `orders` answers.
- The planner read every spec of this small product, not only those the request touches.
- The planner tried its tests on right and wrong stand-ins, and its records show no weak test found that way. The four weak
  tests above were found by reading, after that.

Not tried: 50 accepted features, a request that is partly a fix or a change, and building what was planned.
