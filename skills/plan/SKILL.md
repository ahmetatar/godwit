---
name: plan
description: 'Turn what the human wants next into an addition to the approved product plan: the graph, the specs and their tests, in one pull request that the human merges. Use when the user asks for new capabilities, or has a wish and does not know which godwit command fits. Triggers: "godwit plan", "plan this", "add these features", "customers want X", "yeni özellik planla", "ürünü genişlet".'
argument-hint: what the product should do next
---

# Plan what comes next

`$ARGUMENTS` is what the human wants. You write the plan with them; you never build it. All questions are asked now, since nobody
answers during a run.

1. Run `godwit brief plan`. On exit 1 take the steps it prints and run it again. On 2 tell the human and end.
2. **Find the impact.** Pick from the list the features the request touches. Read their specs, the code and its callers, and
   `architecture.md`. Read another spec only when one of these leads to it.
3. **Sort every sentence of the request** by the smallest action that does it:

   | What it asks for | Where it goes |
   |---|---|
   | The product breaks an approved AC or rule | a fix: tell the human, godwit has no command for it yet |
   | An accepted feature should do something else, or meet a case nobody specified | `/godwit:change <id>` |
   | More units for an accepted feature | tell the human: godwit cannot plan these yet |
   | Something accepted does it already | nothing: show the human where |
   | A capability that can ship by itself | a feature, in this plan |
   | Something several new features need and nothing accepted gives | the smallest shared feature, in this plan |

   When a sentence goes anywhere but this plan, show the human the table and wait for their yes. Only what this plan is for goes on.
4. **Keep the words.** Add them to `docs/features/intent.md`, word for word, under the id the brief gave. Words that answer questions
   of yours get those questions above the quote, as `godwit card intent` shows. Never put words of yours in the quote.
5. Run `godwit next --plan` and take the steps it prints, until it does not exit 1. It names the reviewer's turns, the locks, the
   commits, the pull request and the wait for CI. On 2 give the human its questions, all at once, in their
   language and asking the same thing; you may say what the draft does now. On 0 give them the address of the pull request and what
   it prints for them, and end.

## The draft, when `next` asks for it

- **The graph.** Add one phase at its end. Leave every merged feature and every complete phase as it is. Features that
  need one another, or change the same flow, are units of one feature. Use `depends_on` only for what a feature needs to be built,
  tested or shipped; what only should go first gets a lower `priority`. Each feature has to be safe to merge if the rest is cancelled.
- **`merge_policy`** stays out unless the human asks for `auto` by name.
- **The spec** (`godwit card spec`). Under Uses, name every other feature it builds on, accepted ones too. Each behaviour has an AC
  with a worked example, and limits have one on both sides. Never invent a business rule: ask. What the human left to you goes under
  Assumptions with the id of the words that did.
- **The AC tests** use only what Contracts names, and sit in the test roots. Leave existing test files as they are.
- **Try the tests** with `godwit trial <id> <folder>`; `godwit trial --help` shows what goes in the folder. Write a small right
  stand-in, and for each AC a wrong one that breaks what the AC is about, such as a limit off by one on each side. Each test has to
  fail on an assertion, not on a missing file. Keep the folder outside the repository until the plan's pull request is open, then
  delete it.

## Rules

- Start the reviewer with the prompt `next` gives and nothing else. Never answer its questions yourself: the human's answer goes in
  `intent.md` as new words that settle the finding.
- Change no product code, and never merge.
- When the same step comes back three times and nothing changed in between, stop and tell the human. Waiting for CI does not count:
  `next` says when that is of no use any more.
