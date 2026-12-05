# Subscenarios S6 (#450): nesting — plan

Refs #443. A subscenario may call another; depth and cycle checks replace the
refusal S2 (#446) put in place.

1. `src/scenario/expand.js`: drop the nested-call refusal. `expandCalls(doc,
   { read, chain })`, `chain` the subscenario ids enclosing `doc` (its own id
   last when it is a subscenario, `[]` for a scenario). Before each read, a
   call to an id already in the chain is a cycle; else a chain already
   `MAX_DEPTH` (5) long is too deep. Both `invalid_input`, naming the call,
   its path and the chain (`a -> b -> a`), `data.chain`; collected with read
   failures so every call is named. Outer levels wrap them as any
   unresolvable call. Nested ids are re-prefixed (`C.D.x`); a nested call's
   `expansion` block keeps a top-level call's shape.
2. `src/scenario/load.js`: thread `chain` from checkDoc through the reader
   (`readSubscenario(…, id, chain)` -> `loadSubscenario({ chain })`). A
   subscenario validated alone starts its own chain, so it is valid when a
   scenario calls it directly; each subscenario above it uses one more level.
3. `src/scenario/subscenario-checks.js`: the checks run over the expanded
   subscenario, so `uncaptured_output` and `capture_into_input` read only
   own-scope steps (`scopeOf(id) === ''`) and count a call's `outputs`
   mapping as a capture; the message names the field (`capture_to` or
   `outputs.<output>`).
4. Runner (`src/run/tree.js`): a call's capture scope is its (already fully
   prefixed) step id, so a nested call records `outer.inner.<name>`.
5. Tests: expand/loader (nesting, cycles of 1–3 files, depth 5 vs 6, level-2
   unknown id, inputs/outputs across levels), subscenario-checks, runner
   (two levels down and back), JUnit/report-context (deepest stopped step),
   CLI `validate` smoke. Each new guard mutated and seen red.
6. Docs: schema.md nesting paragraph, cli-verbs.md finding rows,
   result-schema.md capture keys, CHANGELOG entry; the next release-candidate version bump.
