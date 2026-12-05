# #438 — Run several scenarios in one invocation with one merged report

Milestone `reporting` (no PRD; the issue body is the spec). Branch `feat/438-multi-scenario-run`. Builds on #436 (richer JUnit) and #437 (HTML report).

## Verb

A new verb, `mauto suite <path...>`. `mauto run` and its frozen `RUN_DATA_KEYS` stay untouched.

```
mauto suite <path...> [--include-tags <a,b>] [--exclude-tags <a,b>] [--fail-fast]
                      [--device <id>] [--timeout-ms <ms>] [--update-references] [--judge none]
                      [--junit <path>] [--html <path>] [--app-version <v>] [--environment <v>]
```

- **Selection.** Each `<path>` is a scenario file or a directory. A directory contributes its `*.json` files, top level only (not recursive, so a future `subscenarios/` directory under it is not swept in), sorted by name. Inputs keep the order given; a file named twice runs once (deduped by resolved path).
- **Tags.** `--include-tags a,b` keeps scenarios that carry any listed tag; `--exclude-tags` drops scenarios that carry any listed tag, and exclude wins. Matched against the scenario's `tags`.
- **No `--run-id`.** Ids are minted per scenario (below); `MAUTO_RUN_ID` is ignored by `suite`.
- **Every refusal before the device**, as `mauto run` does: options, report paths, every selected scenario loaded strict. Any refusal fails the whole suite `invalid_input` (exit 3) and runs nothing. An empty selection (nothing left after the tag filter) is `invalid_input` too.

## Envelope (frozen `SUITE_DATA_KEYS`)

```
data: {
  status,            // passed | failed | incomplete | no_verdict   (mirrors the exit code)
  duration_seconds,
  totals: { scenarios, passed, failed, incomplete, no_verdict, not_run },
  scenarios: [ { scenario_id, file, run_id, status, result_path, error_kind } ],
  junit_path, html_path,   // one key per REPORTS entry (dataKey), null when not written
}
```

Per scenario: `status` is the result file's status, or `not_run` (with `run_id` / `result_path` null) for a scenario the suite never started. `error_kind` is the kind `mauto run` would have exited with (`test_failed`, `incomplete`, `timeout`), null when it passed. `file` is the scenario path relative to the project root.

## Exit code (combination across scenarios)

`6` if any scenario failed (`test_failed`); else `2` (`timeout`) if any had no verdict; else `7` if any is incomplete; else `0`. The envelope's `error.kind` is the same kind. App failures outrank tooling trouble because they are the signal CI must not miss; no-verdict outranks incomplete because nothing an agent judges can make the suite green.

## Failure policy

- Continue after a failed or incomplete scenario (default).
- `--fail-fast`: stop after the first failed scenario; the rest are `not_run`.
- A scenario with no verdict (engine timeout, #387) stops the suite: the rest are `not_run`, never reported as app failures.
- A thrown (unexpected) error propagates as it does in `mauto run` (bug path).

## Run ids

Each scenario mints `run_YYYYMMDD_HHMMSS` from the clock when it starts. If that id was already used by this suite or a result file with that name exists, it advances one second until free. Ids stay valid against the result schema's `^run_\d{8}_\d{6}$` and are never merged into an earlier run.

## Isolation

No implicit terminate between scenarios. A scenario's `launch_app` is a cold start already (`src/run/actions/launch.js`, #255), and its preconditions run as in `mauto run`, so `mauto suite a b` behaves like `mauto run a; mauto run b`. Documented.

## Reports

One merged report per requested format through the existing registry (`REPORTS[].render(projectRoot, results)`): JUnit with one `<testsuite>` per scenario, HTML with its multi-run summary. Written once, after the last scenario. Per-scenario reports are not written.

## Reuse, not second copies

- `src/run/prepare.js`: split `prepareRun` into `prepareRunOptions` (judge, timeout, report paths) and the per-scenario load; `mauto run` and `suite` both call them.
- `src/run/handle.js`: extract `writeReports(results, requested)` from `writeRunReports`; both verbs write through it. `replayAndFinalize` is called per scenario with no report paths.
- `src/run/run-id.js`: `makeRunId` stays the only formatter; a `nextFreeRunId` beside it.
- Reports, counts and classification stay in `src/result/reports.js` / `report-context.js`.
- Exit kinds stay the envelope's `KIND_TO_CODE`.

## New / changed files

| File | Change |
|---|---|
| `src/run/suite/select.js` | paths + dirs + tag filter → ordered scenario files |
| `src/run/suite/summary.js` | `SUITE_DATA_KEYS`, `suiteData`, `suiteExitKind` |
| `src/run/suite/handle.js` | `handleSuite`: loop, policy, reports, envelope |
| `src/run/prepare.js`, `src/run/handle.js`, `src/run/run-id.js` | the splits above |
| `src/output/suite-human.js` | `--human` table |
| `src/cli.js` | register `suite` (report options via `addReportOptions`) |
| telemetry verb vocabulary, `cli-surface-additive` baseline | the new verb |
| `docs/reference/cli-verbs.md`, `README.md`, `docs/faq.md` CI recipe, `docs/reference/stability.md`, `CHANGELOG.md` | docs |
| `package.json` | 0.46.0 → 0.47.0 (next free at re-sync) |

## Tests

- Unit: selection (file, dir, dedupe, order, non-recursive, include/exclude, exclude wins, empty → refusal); run-id bumping (same second, existing file); exit-kind combination table; `suiteData` key order and shape; fail-fast and timeout-stop policies with a fake replay.
- `tests/unit/run/suite-summary.test.js` freezes `SUITE_DATA_KEYS`; `docs-run-contract` lint extended to the suite keys in `cli-verbs.md`.
- cli-smoke: two scenarios on the fake bridge, one passing, one failing → exit 6, two result files, one JUnit with two `<testsuite>`s.
- Each new guard seen red once (mutation), per CLAUDE.md step 8.

## Out of scope

Parallel runs across devices, sharding, turning the E2E harness into a `suite` caller (follow-up issue).
