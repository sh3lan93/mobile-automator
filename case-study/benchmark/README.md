# Benchmark (#524)

Measures what it costs an agent to author a test with Greenlight: tokens, dollars and wall time per scenario, a head-to-head against raw mobile-mcp on the same flow, and the time from `npm i -g glight-cli` to the first green `glight run`. The plan is `docs/plans/2026-12-11-benchmark-524-plan.md`.

## Files

| File | What it is |
|---|---|
| `bench.mjs` | The harness. Runs headless Claude Code on one arm and flow, N times, and writes one run file per repetition. |
| `lib.js` | Pure helpers the harness uses: flows, `claude` arguments, the stream-json reader, the isolation check, the raw arm's verdict, the glight call log. |
| `harness.js` | The I/O both scripts share: the child runner, the environment without `adb`, the device reset between repetitions, the scrubbed file write. |
| `aggregate.js` | Folds `<out>/runs/*.json` into `<out>/summary.json` and `<out>/summary.md`. |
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
