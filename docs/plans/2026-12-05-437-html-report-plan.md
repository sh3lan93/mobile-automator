# #437 HTML report: plan

Issue: #437 (milestone `reporting`, no PRD; the issue body is the spec). Runs in parallel with #436 (richer JUnit, branch `feat/436-richer-junit`).

## Inherited decisions (from #436, via the orchestrator's context notes)

1. Every step is a report case: passed and skipped included.
2. Tags come from the result file's optional `tags` array (#436 writes it at finalize), never from re-reading the scenario.
3. No diff image: the result has no diff path yet (follow-up #458). A `screenshot_match` shows its actual and reference screenshots and the similarity score only.

## Shape

A pure renderer beside `junit.js`, plus a thin impure loader that reads the PNGs the renderer embeds.

```
src/result/html.js           toHtml(results, { images }) -> { html, suites, tests, failures, skipped }
                             pure: no fs, no clock; same input -> same bytes
src/result/report-images.js  loadReportImages(projectRoot, results) -> Map<path, {dataUri} | {unavailable: reason}>
                             reads every screenshot path the results name through
                             readPngBytes (src/run/screenshots.js), so a link in the
                             project is refused (#347, #363); checks the PNG signature
```

Both entry points call `loadReportImages` then `toHtml`, exactly as they call `toJUnit` today:

- `handleResultExport` (`src/cli.js`): `REPORT_FORMATS` becomes `['junit', 'html']`; a small `{ junit, html }` table picks the renderer. Without `--out`, `data.html` carries the document (as `data.xml` does for junit). Counts keep the same keys `{format, path, suites, tests, failures, skipped}`.
- `mauto run --html <path>` (`src/cli.js` option, `src/run/prepare.js`, `src/run/handle.js`): the `--junit` path checks are generalised to one `reportPathRefusal(flag, path)` used for both flags, so there is no second copy. Both flags may be given; each write failure is handled as `--junit`'s is today (environment, exit 5, still carrying the run's `data`).
- `RUN_DATA_KEYS` (`src/run/summary.js`) gains `html_path` right after `junit_path`, `null` when not given: a deliberate, additive change to the frozen list, its test, `docs/reference/stability.md` if it lists the keys, and the execute guide line that restates them (derived from `RUN_DATA_KEYS` already).

## Document content (per the issue)

- Optional summary table when there are several runs: scenario, run id, status, duration, step/assertion counts, each linking to `#run-<n>`.
- Per run: header (scenario id, run id, status, duration, tags, `metadata`, `executor`); step list (status, duration, retries, error message, the step's screenshot); assertion list (status, type, `judged_by`, expected, actual, message; for `screenshot_match` reference + actual images and the score); crashes with excerpt; observations.
- `needs_agent` steps and assertions render as **pending** (own colour and label), never passed or failed.
- A red result never renders green: the run's badge is its `status`, and the `junit.js` rule (a non-passed status with nothing failing recorded adds a "run status" failure row; `incomplete` with nothing pending adds a pending row) is reused, not restated.
- Self-contained: inline `<style>`, no script, no external URL. A `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">` makes that structural: even a missed escape cannot load or run anything.
- Every value from the result is HTML-escaped (`& < > " '`) and control characters are stripped; nothing from the result is ever emitted as markup, an attribute name, a URL or a class name. Images are only `data:image/png;base64,` URIs built from bytes whose PNG signature was checked.

## What I expect to take from #436

#436's branch is not pushed yet; its working tree keeps the shared helpers inside `junit.js`, and the context notes say they move to `src/result/report-context.js`. From that module I expect to import, not rewrite:

- step and assertion classification (passed / failed / errored / pending / skipped / unrecognised status → never green),
- the run-status fallback row ("red never renders green"),
- the crash/observation grouping by `step_id` (`runNotes`),
- `printable` / `objectsOf` value guards and the tags reader.

Order of work so this costs no rewrite: tasks 1–3 below touch nothing #436 owns. Before task 4 I merge `origin/feat/436-richer-junit` (or `main`, if #436 has merged) into this branch and build the renderer on `report-context.js`. If #436 has not pushed by then, I stop and tell you rather than copy its helpers. The PR states the dependency on #436 and is re-synced to `main` after #436 merges; the version is the next free one at each re-sync.

## Tasks (TDD, one commit each)

1. `report-images.js` + unit tests: reads via `readPngBytes`; missing file, link refused, non-PNG bytes, over-size → `unavailable` with a reason (the report still renders); de-duplicates paths; absolute and project-relative paths.
2. Generalise `prepareRun`'s `--junit` checks into `reportPathRefusal` and accept `--html`; tests for directory / missing parent / link refusal for both flags.
3. `RUN_DATA_KEYS` + `html_path`; `runData`; run-human output; the key-order test.
4. (after syncing #436) `html.js` pure renderer + fixtures: passed, failed, incomplete (needs_agent), crash + observations, screenshot_match with both images and with an unavailable image, multi-run summary, red-status-with-nothing-failing; an escaping test with the hostile-strings fixture (asserts no `<script`, no unescaped `<`/`"` from input, CSP meta present, no `http`/`//` URL in the output); determinism (same bytes twice).
5. `handleResultExport` html format + `mauto run --html` in `handle.js`; unit tests; cli-smoke for both entry points.
6. Docs: `docs/reference/cli-verbs.md`, README verb table, FAQ CI recipe, CHANGELOG, `docs/reference/stability.md` if it enumerates run data keys; version bump.
7. Verification: `npm test`, `npm run lint`, `npm run lint:guides`, `./scripts/pack-smoke.sh`; a mutation check on the escaping and red-never-green tests (break the code, see red, restore). Open the HTML from a smoke run in a browser to eyeball it.

No new dependency. No result-schema change (only reads #436's `tags`).

## Open decisions

1. **Images: embed (recommended) or link.** Embed as data URIs by default, no flag and no size cap beyond `readPngBytes`'s 64 MB per file: only step screenshots and `screenshot_match` captures are embedded, a few hundred KB each, and a portable CI artifact is the point. A `--link-images` flag can follow if size bites.
2. **`html_path` in `RUN_DATA_KEYS` (recommended) or leave the run envelope unchanged.** Adding it right after `junit_path` matches how `--junit` reports; it is additive but touches a frozen list.
3. **Syncing with #436: merge its branch before the renderer task (recommended), or wait until #436 merges to `main`.** Merging the branch keeps this moving; the PR then shows #436's commits until #436 merges.

## Decision log

- 2026-12-05, user: plan approved as written.
- 2026-12-05, user: images embedded as data URIs, no flag, no cap beyond readPngBytes's 64 MB per file.
- 2026-12-05, user: `html_path` added to `RUN_DATA_KEYS` right after `junit_path`.
- 2026-12-05, user: merge `origin/feat/436-richer-junit` before the renderer task, rather than wait for #436 on main.
- 2026-12-05, orchestrator context notes: every step is a report case; tags read from the result's `tags`; no diff image (#458).
