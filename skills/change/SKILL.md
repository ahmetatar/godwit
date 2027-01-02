---
name: change
description: 'Change what an approved or merged feature should do, from one sentence of the human, and build it again on the same pull request. Use when the user wants a feature to behave differently, or rejects a choice the builder made. Triggers: "godwit change", "change feature X", "X should do Y instead", "feature''ı değiştir", "bu kararı değiştir".'
argument-hint: feature-id what should change
---

# Change a feature

`$ARGUMENTS` is the feature's id and what the human wants instead. You change the spec and its tests, never the product: the
builder does that. The human approves both with the one merge of the pull request, which shows your change first.

1. Run `godwit brief change <id>`. By its exit code:
   - **0**: go on with 2.
   - **1**: take the steps it prints, exactly as printed, and run it again.
   - **2**: only the human can go on. Tell them what it printed and end.
2. When the words can mean two behaviours, ask which one now: nobody answers during the run.
3. Edit the spec: only what the human asked for, in every place that says it (contracts, edge cases, ACs). An AC keeps its id;
   a new one gets the next number and names the unit it belongs to.
4. Edit the AC tests to match. A behaviour the change adds or settles has a test, unless only a person can check it. Run each
   test you changed: it fails on an assertion, unless the product already does what it says.
5. Remove from `decisions.md` the choices the change overrules. Leave the others word for word.
6. When the brief named `intent.md`: add the human's words at its end, word for word, under the id it gave. Then start the
   `godwit:reviewer` agent with the id as the whole prompt, and no advice. When it ends with a finding, ask the human, add the
   answer under the next id of this feature as a source that settles it, correct the draft and start the reviewer again. Never answer a finding yourself.
7. Record it, with the human's own words and nothing added. It locks, commits and pushes:

   ```
   godwit change <id> <<'ASKED'
   the human's words
   ASKED
   ```

8. Go on with the `godwit:run` skill for the same id.

Several wishes in one message are one change. Never start this skill for a change the human did not ask for: a spec that looks
wrong is something to tell them.
