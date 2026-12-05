# Subscenarios S1 (#445): subscenario file kind — plan

Refs #443. Slice S1 of the subscenarios ladder: a subscenario file can exist in
`.mobile-automator/subscenarios/<id>.json` and be checked on its own. Nothing
calls one yet (S2, #446, adds `run_scenario` and builds on the loader and
checks defined here).

## Shape of the file

```json
{ "$schema_version": "2.2", "subscenario_id": "login",
  "description": "…",
  "inputs":    { "email": { "type": "string" }, "remember": { "type": "boolean", "default": false } },
  "variables": { "otp": { "type": "string", "description": "…" } },
  "outputs":   { "display_name": { "type": "string", "description": "…" } },
  "steps": [ … ], "assertions": [ … ] }
```

- Required: `$schema_version` (enum `["2.2"]`), `subscenario_id` (same
  snake_case pattern as `scenario_id`, so no `.` and no `/`), `steps`.
- `inputs`: `{ type, description?, default? }`; `type` is the scenario
  variable type enum; a `default` must match `type` (schema `oneOf` per type).
  An input with no default is required (enforced by callers from S4).
- `variables`: internal captures, same shape as the scenario's `variables`.
- `outputs`: `{ type, description? }`; each must be captured by some step.
- `steps` / `assertions`: `$ref` into the scenario schema's `definitions.step` /
  `definitions.assertion`. No second copy of the step grammar.
- `additionalProperties: false`, so `platform`, `app_package`, `metadata`,
  `preconditions` are refused.

## Modules

| File | Change |
|---|---|
| `src/schemas/subscenario_schema.json` | new schema (above), `$ref`s the scenario schema |
| `src/scenario/validator.js` | `ScenarioValidator` gains an option to register referenced schemas; `SubscenarioValidator` (or a factory) reuses the class and `createCliAjv` |
| `src/scenario/load.js` | split the read+hash+parse prefix of `loadScenario` into one internal helper; `loadScenario` keeps its exact output. New `loadSubscenario(validator, file, { projectRoot })` uses the same helper, then schema, file-name/id match, and checks |
| `src/scenario/subscenario-checks.js` (new, small) | builds a scenario-shaped view (`variables` = inputs ∪ variables ∪ outputs) and runs the existing `findReplayWarnings`; adds `uncaptured_output` and `name_clash` (same name in two of inputs/variables/outputs) via the existing finding constructor in `replayability.js` / `references.js` |
| `src/scenario/subscenario-store.js` (new, thin) | `subscenarioPath(projectRoot, id)` built from `workspaceDir()`; `readSubscenario(validator, projectRoot, id)` refuses a bad id with `pathSegmentRefusal` + the id pattern, then calls `loadSubscenario` (reads through `readUserFile`, so a linked file is refused like a linked scenario). Absent directory → absent id, nothing else |
| `src/cli.js` | `handleValidate` parses once and dispatches on an own `subscenario_id` key: subscenario path or the unchanged scenario path; `handleSchema` hint lists `subscenario` |
| `src/guide/emitter.js` | `SCHEMA_FILES.subscenario` |

`mauto validate <subscenario>`: success `{ valid: true, kind: "subscenario" }`
(+ advisory `warnings`); failure `invalid_input` with `data.errors` (schema) or
`data.warnings` (blocking findings). Scenario envelopes are byte-identical to today.

## Docs, release

- `docs/reference/schema.md`: subscenario section; workspace layout pages
  (`docs/reference/index.md`, `docs/concepts/architecture.md`, README layout
  block where present) name `subscenarios/` as optional; `cli-verbs.md`
  (`schema` names, `validate` kinds); replay-warning docs for the new codes.
- `package.json` → `1.2.0-rc.0`, lockfile synced, `CHANGELOG.md` `[Unreleased]` entry.
- No CLI surface baseline change: `schema <name>` already takes a free positional.
  The frozen-layout guard is untouched (see decision on scaffolding).

## Tests (TDD, subagent per task)

1. Schema: valid file; each forbidden scenario-only key refused; default of the
   wrong type refused; `subscenario_id` with `.`, `/`, uppercase refused;
   steps/assertions take the scenario step grammar (a bad action refused).
   `schemas-valid` lint compiles the new schema.
2. Checks: duplicate step id, dangling `after_step`, `uncaptured_output`,
   `name_clash`, capture into an input-only name, a reference to an input passes.
3. Loader/store: file name ≠ id refused; linked file inside the checkout
   refused `environment`; `../x`, `a/b`, `.` ids refused before any read;
   missing `subscenarios/` dir → not-found, no side effect; a scenario still
   loads with the same `sha256` and envelope.
4. CLI (spawned): `mauto schema subscenario` prints the schema;
   `mauto validate` on valid / invalid subscenario files; scenario validate unchanged.
5. Lint: `schema-additive` untouched (scenario schema unchanged); docs guards
   (version claim, replay-warning docs) pass.

Each new guard is mutated and seen red, then restored. Full `npm test`,
`npm run lint`, `npm run lint:guides` output in the PR.

## Out of scope

`run_scenario`, scenario schema 2.2, expansion, input binding at call sites,
listing, result changes (S2–S11).
