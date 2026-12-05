# Subscenarios S2 (#446): `run_scenario`, schema 2.2, load-time expansion — plan

Refs #443. Builds on S1 (#445, PR 473). Release: `1.2.0-rc.1` (main is at `1.2.0-rc.0`).

## Shape

One resolver, one expansion path. `checkDoc` in `src/scenario/load.js` gains one step between the extra check and the findings: **expand**, the same call for both kinds. Findings then run on the expanded document. Every consumer of the loader (validate now, `mauto run` in S3, finalize in S7) gets the expansion without its own copy.

```
read → schema → extraCheck → expandCalls(doc, ctx) → findWarnings(expanded) → summarize
```

### Resolver — `src/scenario/expand.js` (new, pure apart from the injected reader)

```js
expandCalls(doc, { kind, read })
  -> { expanded, failure: null } | { failure }
```

- Walks `doc.steps` (including `sub_steps`). For each `run_scenario` step:
  - `kind === 'subscenario'` (a call inside a subscenario): refused, `invalid_input`, "a subscenario cannot call another subscenario yet" naming the subscenario, the call step and its path. S6 (#450) replaces this branch with depth/cycle checks and adds what they need.
  - `read(id)` returns a loaded subscenario (already checked and itself expanded through the same pipeline) or `{ failure }`. A failure (unknown id, invalid file, no workspace) is re-wrapped once: `call "<step_id>" (<path>) to subscenario "<id>": <cause>`, `data.call = { step_id, path, subscenario, file }`, `data.cause` = the inner error/data. All unresolvable calls are collected; the message names the first, `data.errors` lists all.
  - The expanded call step = the authored call step plus
    - `sub_steps`: the subscenario's steps, every id prefixed `<call_id>.`, recursively, plus `condition.step_id` of `previous_step_skipped`;
    - `expansion: { subscenario_id, sha256, variables }` — `variables` is the subscenario's readable names (inputs ∪ variables ∪ outputs, the view S1 already builds). S4/S5 add bindings here; S3's runner reads it to open the call's scope.
  - The subscenario's assertions are appended to the root `assertions` with `id` and `after_step` prefixed, so the runner's existing "assertion after its step" logic covers them in S3.
- A document with no call is returned as the **same object**: 2.0/2.1 scenarios load exactly as before.

### Scope in the reference checks (`references.js`)

The `.` separator cannot appear in an authored id, so an id's scope is everything before its last `.` (root when none). Lexical, no flag:

- A step or assertion in scope `S` reads the variables of the call step whose id is `S` (`expansion.variables`), or the root `variables`.
- An assertion's `after_step` and a `previous_step_skipped` condition's `step_id` must be in the referrer's own scope. A caller naming an inner step → new blocking finding **`cross_scope_reference`** ("names step `sign_in.tap_submit` inside call `sign_in`; a caller can anchor only to the call step"). The call step itself stays a valid anchor.
- `run_scenario` without `subscenario`, or with `target`/`sub_steps`: refused by the schema (`if action = run_scenario then required subscenario, not target/target_pattern/sub_steps`).

### Loader and store

- `readSubscenario` moves from `subscenario-store.js` into `load.js` (the store would otherwise require load and load the store: a cycle). The store keeps the pure part: id check (`idRefusal`), `subscenarioPath`, `SUBSCENARIOS_DIRNAME`.
- `loadScenario(validators, file, opts)` takes `{ scenario, subscenario }` like `loadValidatable`; callers `src/run/prepare.js`, `src/result/finalize-against-scenario.js` and cli wiring pass both. A null `projectRoot` (validate with no workspace) makes `read` refuse: "no workspace: cannot resolve subscenario …".
- The success's `scenario`/`subscenario` is the expanded document (the same object as the parsed file when it has no call), so findings and every consumer see one shape; `sha256` stays the authored file's hash. The validate envelope is unchanged.

### Schema 2.2 (additive over 2.1)

`$schema_version` enum gains `"2.2"`; step `action` enum gains `run_scenario`; step gains `subscenario` (scenario_id pattern); the conditional above. Description text says `mauto run` cannot replay it yet. New baseline fixture `tests/fixtures/scenario_schema_v2.2.json`; `schema-additive.test.js` adds the `v2.2` row.

### Catalog and run

`run_scenario: { requiresTarget: false, resolution: 'unsupported' }` — "not yet executable" is the catalog's existing marker, so: the runner maps it to the needs-agent handler (coverage guard passes), `mauto run` (strict load) refuses a scenario with a call `invalid_input` before any device work through the existing `unsupported_action` finding, and `mauto validate` passes with that advisory warning (fails under `--strict`). S3 flips the entry and adds the handler. No new CLI verb, flag or envelope field.

## Tests (TDD, each new guard mutated and seen red)

- `tests/unit/scenario/expand.test.js` (table over fixtures): one call; two calls of the same subscenario (distinct prefixes, no duplicate findings); nested `sub_steps` and `previous_step_skipped` prefixed; inner assertions prefixed and appended; call-free doc returned by identity; unknown id; invalid subscenario file (schema, blocking finding, wrong file name); linked file / traversing id refused; no workspace; call inside a subscenario refused.
- `references`/`replayability` tests: caller assertion on the call step OK; on an inner step → `cross_scope_reference`; condition likewise; inner variables resolve in the call's scope, caller variables do not leak in.
- Loader: 2.0 and 2.1 fixtures load unchanged (deep-equal, the success's `scenario` is the parsed object); `mauto run` prepare refuses a call `invalid_input`.
- CLI smoke (spawned): `mauto validate` passes a 2.2 caller of a valid subscenario (incl. two calls); unknown id and invalid file fail naming call step and file.
- Lint: schema-additive v2.2 row; action-coverage / run-action-coverage pass with the new catalog entry; docs guard for unsupported actions.

## Out of scope

Inputs/outputs (`with`, `outputs`), nesting, combined hash/provenance, runner handler, expanded view verb, guides, docs pages.

## Version / changelog

`package.json` → `1.2.0-rc.1` (next free rc at each sync), `[Unreleased]` changelog entry.
