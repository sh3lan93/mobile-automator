# Benchmark plan (#524)

Not a milestone issue; no PRD. Settled decisions (issue body, 2026-12-11) are
taken as given: scripted headless Claude Code, one Sonnet-class model, three
repetitions, showcase app plus one Notesnook flow, a head-to-head against raw
mobile-mcp on the showcase watchlist flow (Android emulator), time-to-first-test
from `npm i -g glight-cli` to the first green `glight run`, a new docs page with
the raw data beside `case-study/notesnook`.

## Layout (nothing under `src/` or `bin/`, so no version bump)

```
case-study/benchmark/
  README.md              what each file is, how to reproduce, cost warning
  bench.mjs              the harness (Node, no new deps)
  aggregate.js           folds runs/*.json into summary.json + summary.md
  prompts/
    glight-watchlist.md    showcase watchlist flow, glight arm
    raw-watchlist.md       same flow, raw mobile-mcp arm
    glight-notesnook.md    Notesnook create_note flow, glight arm
  results/<date>/
    runs/<arm>-<flow>-<rep>.json   one per run: claude's result JSON + harness meta
    summary.json, summary.md       aggregate output, unedited
docs/case-studies/benchmark.md     the page (nav: Case Studies)
tests/unit/case-study/benchmark-aggregate.test.js
tests/lint/benchmark-claims.test.js
```

## The harness (`bench.mjs`)

`node bench.mjs --arm glight|raw --flow watchlist|notesnook --reps 3 --device <id> --out results/<date>`

Per run:

1. **Clean start.** Fresh temp dir as the agent's cwd (no repo CLAUDE.md,
   no `.glight/`). `adb shell pm clear <package>` for the flow's app,
   `glight session end`, `pkill -f 'mobilecli.* daemon'` (the #470 hold).
2. **Install (glight arm only).** `npm i -g --prefix <tmp>/npm glight-cli@<pinned>`,
   timed: this is the first leg of time-to-first-test. That prefix's `bin`
   goes first on PATH, behind a thin logging shim that appends
   `start, end, exit, argv` per `glight` call to `calls.tsv`; it changes no behaviour.
3. **Agent.** The glight arm follows the quick-start (amended 2026-12-11):
   `glight init --agent claude`, `glight setup --mode agnostic`,
   `glight devices use <id>`, then `claude -p "/glight-generate <flow>"`;
   all of it inside the time-to-first-test clock. The raw arm sends the plain
   request. Both: `--model claude-sonnet-5-5 --output-format stream-json --verbose
   --bare --no-session-persistence --strict-mcp-config --max-budget-usd 5`, with
   - glight arm: `--mcp-config <project>/.mcp.json` (written by init),
     `--add-dir <project>`, `--permission-mode bypassPermissions` (user
     decision 2026-12-11, after allow-lists failed in the pilot: the agent's
     compound shell commands were denied and it stopped). `adb` is kept off
     the child PATH, and a run whose stream shows a Bash command naming
     `adb`, `xcrun` or `uiautomator` counts as failed.
   - raw arm: a per-run MCP config for the pinned mobile-mcp in `node_modules`,
     `--permission-mode dontAsk --allowedTools "mcp__mobile-mcp__*" Read Write Glob Grep`
   - `CLAUDE_CONFIG_DIR` set to a temp dir, so user-level settings, hooks,
     plugins, skills and memory are off; project-level skills from `init`
     stay on. The run is aborted as soon as the stream's init event shows a
     missing `glight-generate` or an unexpected MCP server. A 45-minute
     wall-clock cap aborts a hung agent.
4. **Record.** Claude's JSON (`total_cost_usd`, `usage`, `duration_ms`,
   `num_turns`, `is_error`) plus: arm, flow, rep, model id, claude version,
   glight-cli version, mobile-mcp version, device, wall seconds, install
   seconds, and for the glight arm `first_green_run_s` (first `glight run` in
   `calls.jsonl` with exit 0, measured from the start of `npm i`) and the
   authored scenario file. Raw arm: the agent's reported pass/fail.
   Transcripts are not committed (they carry local paths).

Done conditions (in the prompts): glight arm, a scenario saved under
`.glight/scenarios/` that `glight run` replays green; raw arm, the flow
completed once and pass or fail reported (issue decision).

## Measurements

| Arm | Flow | Reps | Gives |
|---|---|---|---|
| glight | showcase `watchlist` | 3 | authoring cost, head-to-head glight side, **time-to-first-test** |
| raw mobile-mcp | showcase `watchlist` | 3 | head-to-head raw side |
| glight | Notesnook `create_note` | 3 | authoring cost on an app we did not write |

9 paid runs, Android emulator only. Time-to-first-test comes from the
glight-watchlist runs (install + agent time to first green replay), so it
costs no extra runs.

## Docs

- `docs/case-studies/benchmark.md`: method, results table (tokens, dollars,
  wall time per scenario: median and range over 3), head-to-head (framing left
  for the user after the numbers, reported to the orchestrator first), limits,
  reproduce. Nav entry under Case Studies.
- Replace "5 minutes" in `quick-start.md`, `installation.md` and `docs/index.md`
  (it is there too) with the measured median.
- README line, **last**, after re-syncing with `main` (#523 edits its top).

## Tests and guards

- `aggregate.test.js`: medians/ranges, missing-field and `is_error` runs
  reported not dropped, rejection of a run file from another model.
- `benchmark-claims.test.js`: the minute figure in quick-start, installation,
  index and README equals `summary.json`'s time-to-first-test median (rounded
  as the page rounds it); the page's results table matches `summary.json`.
  Seen red by mutating `summary.json`.
- `npm test`, `npm run lint`, `npm run lint:guides`, `mkdocs build --strict`.

## Order

1. Harness, prompts, aggregate + unit test (TDD), dry run with `--reps 1` on
   one flow as a **pilot** (paid, capped at $5) to confirm the plumbing and
   get a real per-run cost.
2. Ask before the full paid run with an estimate from the pilot.
3. Full 9 runs, commit raw data, report raw numbers to the orchestrator.
4. Docs page (head-to-head section after the user frames it), quick-start/installation/index
   edits, lint guard.
5. Re-sync with `main`, README edit, verify, PR.

## Open decisions (recommendation first)

1. **Showcase flows: `watchlist_add_remove` only** (shared with the head-to-head),
   rather than adding a second showcase flow. Keeps it at 9 runs.
2. **Model id `claude-sonnet-5-5`**, pinned by id, not the `sonnet` alias, so the
   data says exactly what ran.
3. **Time-to-first-test taken from the glight-watchlist runs** (install timed in a
   fresh npm prefix + shim timestamp of the first green `glight run`), not a
   separate run.
4. ~~Minimal prompts~~ **Amended by the user:** the glight arm follows the
   quick-start (`glight init --agent claude`, then `/glight-generate` with the
   flow), project-level skills on; the raw arm keeps the plain request.
5. **`pm clear` before every run**, so Notesnook walks onboarding every time and
   every rep starts equal.
6. **$5 cap per run** (`--max-budget-usd`); a capped run is recorded as a
   failure, not retried.
