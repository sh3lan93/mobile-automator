# Real-app case study (#374) — implementation plan

Issue #374, gate #267. Branch `docs/374-case-study`.

## Settled before planning

| Decision | By | When |
|---|---|---|
| Target app: **Notesnook** (streetwriters/notesnook, React Native 0.82, GPL-3.0), Android x86_64 release APK `3.4.18-android`, downloaded by pinned URL + SHA-256, never built | user | 2026-12-03 |
| Flake method: full suite **5 runs × 2 engines** (mobilecli, legacy), retries off | user | 2026-12-03 |
| CI cost: **`workflow_dispatch` only**, never on PRs, never required | user | 2026-12-03 |
| No `sample-app/` use; measurements only after #419 (mobile-mcp 1.0.21 / mobilecli 1.0.25) is on main | orchestrator notes | 2026-12-03 |
| Ask before creating AVDs, booting iOS simulators or system-wide installs; use the existing API 36 AVD | orchestrator notes | 2026-12-03 |

## Layout

```
case-study/notesnook/
  README.md                 how to reproduce: fetch APK, setup, replay, aggregate
  app.env                   APK_URL, APK_SHA256, APP_PACKAGE (one source for CI + README)
  scenarios/*.json          8–12 scenarios, schema 2.1, platform-agnostic, cross-platform
  ci/fetch-apk.sh           download + sha256 verify (fails closed on mismatch)
  ci/aggregate.mjs          many replay out-dirs → per-scenario pass/flake/time tables (md + json)
  authoring-log.md          every manual correction to generated scenarios, with cause
  results/<run-id>/         committed summary.json + summary.md from the recorded dispatch
.github/workflows/case-study-notesnook.yml
docs/case-studies/notesnook.md   (+ mkdocs nav "Case Studies")
tests/lint/case-study-workflow.test.js
tests/lint/case-study-scenarios.test.js
tests/unit/case-study/aggregate.test.js
```

Reuse, no second copy: the workflow calls `showcase-app/ci/replay.sh` and `showcase-app/ci/device-id.sh` as they are (already generic and guarded), with `REPLAY_RETRIES=0`. Scenario checks reuse `tests/lint/scenario-targets.js` and `loadScenario` from `src/scenario/load.js`. Workflow checks go through `tests/lint/workflow-guard.js`.

## Workflow (`case-study-notesnook.yml`)

- Trigger: `workflow_dispatch` (input `runs`, default 5); top-level `MAUTO_VERSION` pinned to the exact npm version measured (the first release carrying #419), so the write-up names what was measured and a reader can rerun it.
- `replay` job, matrix `engine: [mobilecli, legacy]` × `run: [1..5]` = 10 parallel ubuntu jobs, `fail-fast: false`: fetch APK → `npm i -g mobile-automator@$MAUTO_VERSION` → `mauto setup --mode agnostic` → `mauto config set engine $engine` → emulator (API 36, `pixel_6`, animations off) → `adb install` → `replay.sh` over the scenario glob, suite wall-clock timed in the step → upload artifact `if: always()`. A failed scenario does not fail the job (the run is a measurement, the aggregate decides).
- `aggregate` job (`needs: replay`, `if: always()`): downloads every artifact, runs `ci/aggregate.mjs`: per scenario × engine pass count / 5, flaky = mixed outcomes across runs, median and p90 seconds from each JUnit `time`, per-suite wall-clock; writes the step summary and a `case-study-results` artifact.

## Guards (each seen red before green)

- `case-study-workflow.test.js`: triggers exactly `workflow_dispatch`; no job in `required-checks.json`; replay goes through `showcase-app/ci/replay.sh` with `REPLAY_RETRIES: '0'`; the matrix holds both config-schema engines; `MAUTO_VERSION` is an exact semver (not `latest`); `fetch-apk.sh` is called and `app.env` has a 64-hex SHA-256; upload steps are `if: always()`; scenario glob resolves to exactly `scenarios/*.json`.
- `case-study-scenarios.test.js`: every scenario passes `loadScenario` strict, is 2.1 / platform-agnostic, uses only `MECHANICAL_TYPES` assertions, names no OS element id, launches `APP_PACKAGE` from `app.env`; every scenario is listed in the docs page's results table and the README.
- `aggregate.test.js`: TDD for the aggregator (pass, flaky, all-fail, missing JUnit = harness error, timing percentiles).

## Authoring (now, before #419)

1. Install the pinned APK on the existing API 36 AVD; check first-run screens, element-tree quality, WebView editor reach.
2. Author the suite by following `mauto guide generate` (agent-driven, the normal path): onboarding/skip, create note, edit title, search, notebooks create/delete, tags, pin/favourite, move to trash + restore, sort order, settings toggle, empty-state search. Target 10.
3. Log every manual correction in `authoring-log.md` (scenario, what changed, why: tool bug / app quirk / scenario fault). Tool defects → one GitHub issue each, linked from #374.
4. Local replays here are authoring checks only, never published numbers.

## Measurement (after #419 merges and publishes)

1. `node scripts/sync-branch.js`; pin `MAUTO_VERSION` to the published version.
2. Dispatch the workflow; commit the aggregated `results/<run-id>/`.
3. Classify every failure: tool bug, upstream bug, app flake, scenario fault; file issues for tool defects; list 1.0 blockers on #267.

## Write-up (`docs/case-studies/notesnook.md`)

What was tested and why Notesnook; method (5×2, retries off, versions, emulator profile); per-scenario table (pass rate, flaky, median/p90 s) per engine; suite wall-clock; authoring effort (corrections per scenario); every failure with cause and issue link; limits (Android only: iOS needs a CocoaPods build, declined; WebView editor content; release APK not debug). Links to scenarios, workflow, and the dispatch run. No "latest/current vX" phrasing (#416 guard).

## Release handling

No `src/`, `bin/` or `package.json` change → no version bump. `CHANGELOG.md` `[Unreleased]` gets a docs line if the changelog guard expects one.

## Open decision

**The workflow cannot be dispatched from this branch.** GitHub only dispatches workflows whose file exists on the default branch, and this workflow is new. Options:

- **A (recommended): two PRs.** PR 1 (this branch): scenarios, workflow, guards, aggregator, authoring log; `Refs #374`. Merge it, dispatch on main, then PR 2 publishes the numbers and the write-up with `Closes #374`. Keeps the workflow dispatch-only throughout.
- B: one PR with a temporary `pull_request` trigger scoped to this branch, removed before merge. Faster, but the guard would have to tolerate it mid-PR and a PR run is not what readers reproduce.
- C: one PR, measurements run locally on the API 36 AVD. Breaks the issue's "run it in CI".

**Resolved 2026-12-03 (user):** option A, two PRs. PR 1 = scenarios, workflow, guards, aggregator, authoring log (`Refs #374`); PR 2 = recorded numbers + write-up (`Closes #374`).
