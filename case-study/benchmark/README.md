# Benchmark (#524)

Measures what it costs an agent to author a test with Greenlight: tokens, dollars and wall time per scenario, a head-to-head against raw mobile-mcp on the same flow, and the time from `npm i -g glight-cli` to the first green `glight run`. The plan is `docs/plans/2026-12-11-benchmark-524-plan.md`.

## Files

| File | What it is |
|---|---|
| `bench.mjs` | The harness. Runs headless Claude Code on one arm and flow, N times, and writes one run file per repetition. |
| `lib.js` | Pure helpers the harness uses: flows, `claude` arguments, the stream-json reader, the isolation check, the raw arm's verdict, the glight call log. |
| `replay.mjs` | Replays the glight arm's saved scenarios with `glight run`, no agent, and writes one replay file per scenario. Spends no money. |
| `harness.js` | The I/O both scripts share: the child runner, the environment without `adb`, the device probe, the device reset between repetitions, the project setup (`glight init`, `setup`, `devices use`), the scrubbed file write. |
| `aggregate.js` | Folds `<out>/runs/*.json` and `<out>/replays/*.json` into `<out>/summary.json` and `<out>/summary.md`. |
| `prompts/` | The fixed prompts, one per arm and flow. |

Tests: `tests/unit/case-study/benchmark-lib.test.js`, `benchmark-harness.test.js` and `benchmark-aggregate.test.js`.

## Prerequisites

- A booted Android emulator with both apps installed:
  - the showcase app (Reel Tracker), built from `showcase-app/` with your TMDB key (see `showcase-app/README.md`);
  - Notesnook, fetched with `case-study/notesnook/ci/fetch-apk.sh` and installed with `adb install`.
- `adb` and `claude` on PATH.
- `ANTHROPIC_API_KEY` set. The harness runs `claude --bare`, which reads no OAuth token or keychain.
- `npm ci` in this repo: the raw arm starts the pinned `@mobilenext/mobile-mcp` from `node_modules`.

## Cost

Every repetition is one paid `claude -p` call on `claude-sonnet-5-5`, capped at $5 by `--max-budget-usd`. The nine runs below can cost up to $45. A capped run is recorded as a failure and not retried. Running `bench.mjs` with no arguments prints usage and spends nothing.

## Running it

From the repo root, with the emulator's serial from `adb devices` (here `emulator-5554`) and today's date as the output folder:

```bash
OUT=case-study/benchmark/results/2026-12-11
node case-study/benchmark/bench.mjs --arm glight --flow watchlist --reps 3 --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/bench.mjs --arm raw    --flow watchlist --reps 3 --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/bench.mjs --arm glight --flow notesnook --reps 3 --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/aggregate.js $OUT
```

`--glight-version <v>` pins the glight-cli version the glight arm installs; the default is `latest`, and the run file records the version that was installed.

Each repetition writes `$OUT/runs/<arm>-<flow>-<rep>.json` as soon as it ends, plus `<arm>-<flow>-<rep>.scenario.json` (the scenario the agent saved) on the glight arm. Run files hold no transcript and no local paths.

## Isolation

Each repetition starts from nothing:

- a fresh temp directory is the agent's working directory, so no repo `CLAUDE.md` or `.glight/` is visible;
- `CLAUDE_CONFIG_DIR` points at an empty temp directory, so no user settings, hooks, plugins, skills or memory load;
- `--bare` and `--strict-mcp-config` load only the MCP config the harness passes: the `.mcp.json` that `glight init` wrote (glight arm) or one `mobile-mcp` server (raw arm). `--bare` also skips project-level skills, so the glight arm passes `--add-dir <project>` to load the ones `glight init` wrote;
- permissions: the glight arm runs with `--permission-mode bypassPermissions`, an unrestricted shell, the same as a user approving every prompt. `adb` is removed from its PATH, and a run whose agent ran a Bash command naming `adb`, `xcrun` or `uiautomator` counts as failed, because the device was driven outside glight. The raw arm runs in don't-ask mode with only the mobile-mcp tools, `Read`, `Write`, `Glob` and `Grep`, and no shell;
- the app's data is cleared with `pm clear`, and any glight session and mobilecli daemon from the previous repetition is stopped;
- the glight arm installs glight-cli into its own npm prefix with an empty npm cache.

The harness reads Claude Code's init event as soon as it arrives. If it shows billing through anything but `ANTHROPIC_API_KEY`, any MCP server other than the expected one, a missing `glight-generate` skill on the glight arm, or any `glight` skill on the raw arm, the harness kills the run and records it as aborted.

## Pass conditions

- glight arm: a `glight run` of the saved scenario exits 0. The harness logs every `glight` call through a shim; if the agent never ran the scenario green, the harness replays it once itself.
- raw arm: the agent's last `RESULT: PASS` or `RESULT: FAIL` line.

A run that hit the budget cap or was aborted never counts as passed.

## Replay

`replay.mjs` measures what a saved scenario costs once it exists: an agent-free `glight run` of each `runs/glight-<flow>-<rep>.scenario.json`. It calls no model and needs no API key, so it spends no money. It needs `adb` on PATH and the booted emulator with the flow's app installed.

```bash
OUT=case-study/benchmark/results/2026-12-12
node case-study/benchmark/replay.mjs --flow watchlist --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/aggregate.js $OUT
```

For each saved scenario, in rep order, it installs the `glight_version` that rep's run file records into a temp npm prefix (once per version), resets the device the way the measured runs did (ends the glight session, kills the mobilecli daemon, `pm clear` on the app), and sets up a fresh project with `glight init`, `glight setup --mode agnostic` and `glight devices use`. None of that is timed. It copies the scenario to `.glight/scenarios/<scenario id>.json` and times `glight run` on it.

Each scenario writes `$OUT/replays/<flow>-<rep>.json` (schema 1, `kind: "replay"`): the source run file, the glight and mobile-mcp versions, the device, `replay_s` (wall seconds), the exit code, the run envelope's `ok` and `data.status`, and `passed` (exit code 0). Exit 64 on bad usage, 1 when a precondition is missing, else 0.

## Summary fields

Besides the per-group stats and `time_to_first_test`, `summary.json` carries:

- `replays`, per flow: `n`, `passed` and `replay_s` (median, min, max). Empty when no replay was measured.
- `break_even`, per flow measured on both arms. The model: the glight arm pays the agent once to author the scenario and replays it for free after that; the raw arm pays the agent on every run. It uses medians and counts model spend only, not device time.
  - `authoring_cost_usd`, `raw_cost_usd_per_run`, `replay_cost_usd` (always 0);
  - `cost_runs`: the first run count at which glight's total spend is no higher than raw's, `ceil(authoring / raw)`, at least 1;
  - `cumulative_cost_usd`: glight and raw spend after 1, 2, 3 and 10 runs;
  - `glight_agent_s`, `raw_agent_s`, `replay_s`: the median times used below;
  - `time_runs`: the first run count `k` at which `glight_agent_s + (k - 1) * replay_s <= k * raw_agent_s`; null when no replay was measured or a replay is no faster than a raw run.

`aggregate.js`'s header documents every field.
