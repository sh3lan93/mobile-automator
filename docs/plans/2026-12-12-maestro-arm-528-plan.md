# Benchmark plan: a Maestro MCP arm (#528)

Not a milestone issue; no PRD. Settled (issue body, 2026-12-12): a third arm
in `case-study/benchmark/`, an agent authors a Maestro flow through Maestro
MCP, then `maestro test` replays it with no agent; showcase watchlist flow
only, `claude-sonnet-5-5`, three authoring runs capped at $5 each, plus the
agent-free replays; publish as measured. Inherited from #524: `claude --bare`
with the key from the bench env file (sourced only inside the run command),
`bypassPermissions` on the agent arm, adb off the child PATH, a run whose
Bash commands name adb, xcrun or uiautomator fails, `pm clear` before every
run, a capped run fails, every published figure comes from `summary.json`
and is guarded by `tests/lint/benchmark-claims.test.js`.

Nothing under `src/` or `bin/`: no version bump.

## What the probes found (2026-12-12, no model calls)

1. **Maestro 2.1.0's MCP server has 14 tools:** `list_devices`,
   `start_device`, `launch_app`, `take_screenshot`, `tap_on`, `input_text`,
   `back`, `stop_app`, `run_flow`, `run_flow_files`, `check_flow_syntax`,
   `inspect_view_hierarchy`, `cheat_sheet`, `query_docs`. That is not the
   set `docs/vs/maestro.md` names (`inspect_screen`, `run`, cloud tools,
   `open_maestro_viewer`), which matches current Maestro. The latest release
   is **2.13.0** (2026-11-27); 2.1.0 is about 11 months older. See D1.
2. **Every Maestro command hangs on this host** (`maestro mcp` and
   `maestro test` alike, sandboxed or not): the JVM blocks in `dlopen` of the
   Jansi native library that Jansi extracts into `$TMPDIR`. Pointing
   `-Dlibrary.jansi.path` at a copy unzipped from Maestro's own
   `jansi-2.4.1.jar` fixes it (starts in about 1 s). The harness sets that
   `JAVA_OPTS` per run; the page names it as a limit. Not checked on 2.13.0.
3. **adb off PATH is fine for Maestro.** `list_devices`, `run_flow_files`
   and `maestro test` all worked with every directory holding `adb` removed
   from PATH: Maestro talks to the adb server over its socket, not through
   the `adb` binary.
4. **`run_flow_files` rejects absolute paths** (it resolves them under its
   working directory) and takes paths relative to `--working-dir`. Its
   result is JSON with `success` and `isError`, so a green run is readable
   from the stream.

## The adb guard on a Maestro arm

It fits as written, unchanged. `lib.deviceShellCommands` scans only the
agent's own Bash tool calls. Maestro's device traffic runs inside the MCP
server process and the harness's replay, never as an agent Bash command, so
it is not flagged; that is the same line the glight arm draws (glight drives
the device; the agent may not, around it). `maestro test` from the agent's
shell is allowed, as `glight run` is. adb stays off PATH for the agent and,
through it, for the MCP server (finding 3). One copy: the arm reuses
`baseEnv`, `deviceShellCommands` and the fail rule in `bench.mjs`.

## Changes

- **`lib.js`.** `ARMS` gains `maestro`; `EXPECTED_SERVER.maestro =
  'maestro'`; `FLOWS.watchlist.prompts.maestro`; the saved flow's path
  (`.maestro/<scenarioId>.yaml`) derived from `scenarioId`. `claudeArgs`:
  the maestro arm gets `bypassPermissions` (settled), no `--add-dir`.
  `isolationProblems`: every non-glight arm rejects glight skills (today
  only raw does). New pure `firstGreenFlow(timedEvents, flowPath)`: the
  arrival time of the first successful `run_flow_files` result naming the
  saved flow, or of a Bash `maestro test` on it that did not error.
  `replayRecord` gains `arm` and `maestro_version`; `source_run` uses the
  arm. `flowFileName` (`maestro-<flow>-<rep>.flow.yaml`).
- **`harness.js`.** `maestroEnv({ root, maestroHome })`: unzips libjansi
  from Maestro's jar into the temp root, returns env with `JAVA_OPTS` and
  `MAESTRO_CLI_NO_ANALYTICS=1`. `maestroTest({ cwd, env, device, flow })`.
  Both used by `bench.mjs` and `replay.mjs` (one copy).
- **`bench.mjs`.** Maestro branch: the Maestro install (D2), an MCP config
  `{ maestro: { command: <maestro>, args: ['mcp', '--working-dir',
  <project>] } }`, Maestro's `bin` on the agent's PATH. `runAgent` stamps
  each stdout line with its arrival time (used by `firstGreenFlow`). After
  the agent: if it never ran the saved flow green, the harness runs
  `maestro test` on it once. `first_green` from the install start, as on
  the glight arm. The flow is copied beside the run file. Run files stay
  schema 1, plus `maestro_version`.
- **`replay.mjs`.** `--arm glight|maestro` (default `glight`). Maestro:
  `resetDevice`, then timed `maestro test` on each saved flow.
- **`aggregate.js`.** `first_green_s` on the maestro group; `replays`
  keyed `<arm>/<flow>` (the three existing replay files carry no `arm` and
  read as glight); `break_even` per replaying arm against raw, keyed
  `<arm>/<flow>`; time to first test per arm. Markdown follows.
- **Prompt** `prompts/maestro-watchlist.md`: the same nine steps as the
  other two, a plain request (no slash command): use the Maestro MCP tools,
  save the flow as `.maestro/watchlist_add_remove.yaml`, run it and make
  sure it passes.
- **Docs.** `benchmark.md`: Method (third arm), Results row, the regression
  table's Maestro column, time to first test, Limits (Jansi workaround,
  Maestro version, Java preinstalled), Reproduce, and a Greenlight vs
  Maestro MCP section whose framing the user picks after seeing the raw
  numbers. `docs/vs/maestro.md`: the "No Maestro MCP benchmark" paragraph
  becomes the measured figures; the tool list names the version measured.
  `case-study/benchmark/README.md`.
- **Tests.** TDD unit tests for every new `lib`/`harness`/`aggregate`
  function (`tests/unit/case-study/benchmark-*.test.js`); the lint guard
  extended to every new figure; each new guard seen red once.

## Runs

1. One capped pilot rep into a scratch dir (not committed), on the user's go.
2. Three reps into `case-study/benchmark/results/2026-12-12/` beside the
   existing arms (same model, same Claude Code 2.1.346), then three free
   replays, then `aggregate.js` over the whole dir.
3. Raw numbers to the user before the Greenlight vs Maestro section is
   written.

**Estimate.** The other arms cost $0.09 (raw) and $0.14 (glight) median per
run; expect $0.10 to $0.50 per Maestro run, about $2 in all. Worst case,
every run capped: 4 x $5 = $20.

## Open decisions

- **D1. Maestro version.** Recommend **2.13.0**, pinned: benchmarking an
  11-month-old Maestro against the latest glight-cli would be unfair to
  Maestro, and the vs page already describes 2.13's tools. 2.1.0 (installed)
  needs no install but measures an old server. Either way the version goes
  in every run file and on the page.
- **D2. Maestro's install in time to first test.** Recommend timing a
  per-run install into the temp root (the pinned release zip, unzipped:
  what Maestro's installer does, minus its shell-profile edits), so both
  arms' clocks start at the install with a cold cache. Java is preinstalled
  and named as a limit. The alternative, the preinstalled Maestro with the
  clock from the agent's start, compares against glight's figure minus its
  install. (Auto mode blocked me from running Maestro's install script to
  check 2.13.0; the zip route runs no remote script.)
- **D3.** The pilot is not published (as in #524). Recommend yes.

## Approved (2026-12-12) and what the 2.13.0 check added

The user approved the plan with D1 (pin 2.13.0, installed only into each
run's temp root, the zip checked against its sha256), D2 (a timed per-run
install) and D3 (pilot not published). If the vs page's tool list does not
match 2.13.0 either, correct it from what 2.13.0 serves.

Checked on 2.13.0 (`maestro.zip`, 349,613,231 bytes, sha256
`ccc53667…dda5ff`, equal to the release's `checksums_sha256.txt` and the
GitHub asset digest; 5.5 s to download):

- **Ten tools:** `list_devices`, `take_screenshot`, `run`, `inspect_screen`,
  `cheat_sheet`, `open_maestro_viewer`, `list_cloud_devices`,
  `run_on_cloud`, `get_cloud_run_status`, `describe_cloud_run`. The vs page
  names nine; `describe_cloud_run` is missing. Fix it.
- **The hang moved:** 2.13.0 blocks in JLine's native loader, not Jansi's.
  `-Dlibrary.jline.path=<dir>` with `libjlinenative.jnilib` unzipped from
  the run's own `jline-native-*.jar` fixes it; the Jansi path is not
  needed. `maestroEnv` does that per run.
- **`run`** takes `files` (absolute paths work), `yaml` (needs the config
  section) or `dir`. A result is JSON with `success` plus MCP `isError`; the
  first `run` also returns a Maestro Viewer URL (local server on
  127.0.0.1:9999). `firstGreenFlow` matches `mcp__maestro__run` with the
  saved flow in `files`. `maestro test` took 7.7 s for a two-command flow;
  everything worked with adb off PATH.

**Free dry runs.** `bench.mjs --dry-run <flow.yaml>` runs a repetition with
no model call: install, checksum, `maestroEnv`, MCP config and PATH as for
a real run, then the given flow stands in for the agent's, and the harness
replays it with `maestro test`. Its run file says `dry_run: true`, and
`aggregate.js` refuses such a file, so a dry run can never reach the
summary. `isolationProblems` also requires the expected server's status to
be `connected` (a hung Maestro shows up before any paid turn).

`summary.json` keeps `time_to_first_test` as the glight figure the README
quotes; the Maestro clock is `groups['maestro/watchlist'].first_green_s`.
`replays` and `break_even` become keyed `<arm>/<flow>`, and the existing
summary is regenerated from the same files.
