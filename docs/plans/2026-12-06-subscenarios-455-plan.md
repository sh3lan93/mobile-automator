# Subscenarios S11 (#455): graduation plan

Refs #443. Last slice: every other slice (#445–#454) is merged.

## 1. Sample-app fixture (real-device proof)

Targets reuse only what `smoke_nav` already proves on every leg: taps on `More`
and `Tab 1 of 3`. No `element_text` assertion (those fail on iOS, #415) and no
Semantics-identifier labels (dropped on mobilecli, #251/mobilecli#534).

- `sample-app/scenarios/subscenarios/open_tab.json` (leaf): input `tab`
  (string); variable + output `header`; steps `tap ${tab}` (retry 2×),
  `capture_value` of `${tab}` into `header`.
- `sample-app/scenarios/subscenarios/visit_tab.json` (nested): input `tab`,
  output `header`; one `run_scenario open_tab` with `{tab: "${tab}"}`, mapping
  `header` back.
- `sample-app/scenarios/subscenario_tabs.json` (schema 2.2, agnostic): launch,
  wait `Tab 1 of 3`, call `visit_more` (`visit_tab`, `{tab: "More"}`, output
  → root `more_header`), `tap_home`. Assertion after `visit_more`:
  `value_matches_variable` target `More`, variable `more_header` — proves an
  input went in two levels and an output came back two levels, and holds on
  iOS where the first `More` match is the nav label (same element read twice).

Exercises: input, output, nested call (depth 2), expanded ids, nested result.

## 2. Harness (`sample-app/scripts/run-e2e.mjs`)

- Copy `sample-app/scenarios/subscenarios/*.json` into the scratch
  workspace's `subscenarios/` and `mauto validate --strict` each, before the
  scenarios.
- Scenario discovery stays top-level `*.json`, so subscenarios are never run
  standalone; `mauto suite` gets the explicit scenario files as today.
- Any leg gap found in CI gets a `known-failures.json` entry with reason/exit,
  scoped by engine + platform. None expected.

## 3. Pre-flight tests (no device)

- `tests/unit/e2e-harness/scenarios.test.js`: the scenario-discovery and
  `2.1` checks accept 2.2; the new scenario is validated through
  `mauto validate --expanded`-equivalent loader (expanded tree) and its
  targets resolve on the probe fixtures (`homeElements`, `moreElements`).
- `tests/lint/e2e-agnostic.test.js`: subscenario files are covered by the
  on-screen-strings / no-OS-id checks too.
- Suite skip (#438 AC): a `mauto suite .mobile-automator/scenarios` and a
  `mauto suite .mobile-automator` style test proving a `subscenarios/` file is
  never selected (extends `tests/unit/run/suite/select.test.js` / suite-verb).

## 4. pack-smoke

New step in `scripts/pack-smoke.sh`: in the packed install's scratch
workspace, write one subscenario + one 2.2 scenario calling it; assert
`mauto subscenario list` lists it valid and `mauto validate --strict
--expanded` answers ok with the expanded call (no device).

## 5. Stability (`docs/reference/stability.md`) + guards

| New frozen surface | Guard |
|---|---|
| Scenario schema 2.2 | existing `schema-additive.test.js` v2.2 baseline (row updated) |
| Subscenario schema | **new** baseline `tests/fixtures/subscenario_schema_v1.json` + case in `schema-additive.test.js` |
| `subscenarios/` directory (optional, not scaffolded) | **new** case in `workspace-layout-frozen.test.js`: the store resolves `.mobile-automator/subscenarios/<id>.json` |
| `mauto subscenario list`, `validate --expanded` | existing `cli_surface_v1.json` (already contains both) |
| `executor.subscenarios` result field | add to `result_schema_v1.json` baseline (additive, as the page allows) |

`data` keys of `subscenario list` / `validate --expanded` stay "by review",
matching the page's current wording for non-run verbs. Each new guard is
mutated and seen red.

## 6. Docs

- `docs/reference/subscenarios.md` (reference: file kind, inputs/outputs,
  scope, nesting cap 5, cycles, expanded ids, validation codes, result
  provenance) + nav entry.
- `docs/examples/subscenarios.md` (short how-to: extract a flow, call it,
  validate, run) + nav entry.
- README mention, FAQ entry, cross-links from `schema.md` / `cli-verbs.md`.
- `mkdocs build --strict` run locally.
- No doc states the current version (`docs-version-claim` guard).

## 7. Graduation

- `package.json`/lockfile `1.2.0-rc.9` → `1.2.0`; `[Unreleased]` →
  `## [1.2.0] - 2026-12-06` (+ `docs/changelog.md` if it mirrors), with an S11
  entry.
- CLAUDE.md milestone row `subscenarios` → complete.

## Verification

`npm test`, `npm run lint`, `npm run lint:guides`, `./scripts/pack-smoke.sh`,
`mkdocs build --strict`; CI Android E2E (both engines) and iOS E2E run on the
PR (both trigger on `sample-app/**`). Local device run only if exactly one
device is active.

## Commits

One per section above; draft PR after section 2.
