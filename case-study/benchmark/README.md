# Benchmark (#524)

Measures what it costs an agent to author a test with Greenlight: tokens, dollars and wall time per scenario, a head-to-head against raw mobile-mcp on the same flow, and the time from `npm i -g glight-cli` to the first green `glight run`. A third arm (#528) has the agent author the same flow as a Maestro flow through Maestro's MCP server, which `maestro test` then replays with no agent. The plans are `docs/plans/2026-12-11-benchmark-524-plan.md` and `docs/plans/2026-12-12-maestro-arm-528-plan.md`.

## Files

| File | What it is |
|---|---|
| `bench.mjs` | The harness. Runs headless Claude Code on one arm and flow, N times, and writes one run file per repetition. |
| `lib.js` | Pure helpers the harness uses: flows, `claude` arguments, the stream-json reader, the isolation check, the raw arm's verdict, the glight call log, the Maestro pin and the maestro arm's first green flow run. |
| `replay.mjs` | Replays the glight arm's saved scenarios with `glight run`, or the maestro arm's saved flows with `maestro test`, no agent, and writes one replay file per scenario or flow. Spends no money. |
| `repeat-replay.mjs` | Calls `replay.mjs` many times in an interleaved order, killing any replay that runs past a hard timeout, and files one record per replay under `<results>/repeat-replays/`. Spends no money. |
| `harness.js` | The I/O both scripts share: the child runner, the environment without `adb`, the device probe, the device reset between repetitions, the project setup (`glight init`, `setup`, `devices use`), the scrubbed file write, the Maestro install, environment and `maestro test`, and the keep-awake guard. |
| `aggregate.js` | Folds `<out>/runs/*.json`, `<out>/replays/*.json` and `<out>/repeat-replays/*.json` into `<out>/summary.json` and `<out>/summary.md`. |
| `prompts/` | The fixed prompts, one per arm and flow. |

Tests: `tests/unit/case-study/benchmark-lib.test.js`, `benchmark-harness.test.js` and `benchmark-aggregate.test.js`.

## Prerequisites

- A booted Android emulator with both apps installed:
  - the showcase app (Reel Tracker), built from `showcase-app/` with your TMDB key (see `showcase-app/README.md`);
  - Notesnook, fetched with `case-study/notesnook/ci/fetch-apk.sh` and installed with `adb install`.
- `adb` and `claude` on PATH.
- `ANTHROPIC_API_KEY` set. The harness runs `claude --bare`, which reads no OAuth token or keychain.
- `npm ci` in this repo: the raw arm starts the pinned `@mobilenext/mobile-mcp` from `node_modules`.
- Maestro arm: `curl`, `unzip` and a Java runtime. Maestro itself is not needed on the host: each repetition installs its own copy (see [Maestro arm](#maestro-arm)).

## Cost

Every repetition is one paid `claude -p` call on `claude-sonnet-5-5`, capped at $5 by `--max-budget-usd`. The twelve runs below can cost up to $60. A capped run is recorded as a failure and not retried. Running `bench.mjs` with no arguments prints usage and spends nothing, and so does a [dry run](#dry-run).

## Running it

From the repo root, with the emulator's serial from `adb devices` (here `emulator-5554`) and today's date as the output folder:

```bash
OUT=case-study/benchmark/results/2026-12-11
node case-study/benchmark/bench.mjs --arm glight --flow watchlist --reps 3 --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/bench.mjs --arm raw    --flow watchlist --reps 3 --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/bench.mjs --arm glight --flow notesnook --reps 3 --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/bench.mjs --arm maestro --flow watchlist --reps 3 --device emulator-5554 --out $OUT
node case-study/benchmark/aggregate.js $OUT
```

`--glight-version <v>` pins the glight-cli version the glight arm installs; the default is `latest`, and the run file records the version that was installed.

Each repetition writes `$OUT/runs/<arm>-<flow>-<rep>.json` as soon as it ends, plus `<arm>-<flow>-<rep>.scenario.json` (the scenario the agent saved) on the glight arm or `<arm>-<flow>-<rep>.flow.yaml` (the Maestro flow the agent saved) on the maestro arm. Run files hold no transcript and no local paths.

## Keeping the host awake

A host sleep freezes the emulator, and a run or replay that spans it stalls and is corrupted: during #528 one replay stalled for 19 minutes across a 10-minute macOS maintenance sleep. `bench.mjs` and `replay.mjs` therefore hold `harness.keepAwake` for their whole batch, from the first repetition or replay to the last. On macOS it runs `caffeinate -i -s -w <pid>`, which also exits with the script. On Linux it holds a `systemd-inhibit` idle and sleep lock when `systemd-inhibit` is installed; without it the scripts print one warning and run unguarded, so keep the host awake yourself. On any other platform it does nothing.

## Isolation

Each repetition starts from nothing:

- a fresh temp directory is the agent's working directory, so no repo `CLAUDE.md` or `.glight/` is visible;
- `CLAUDE_CONFIG_DIR` points at an empty temp directory, so no user settings, hooks, plugins, skills or memory load;
- `--bare` and `--strict-mcp-config` load only the MCP config the harness passes: the `.mcp.json` that `glight init` wrote (glight arm), one `mobile-mcp` server (raw arm) or one `maestro` server, `maestro mcp --working-dir <project>` (maestro arm). `--bare` also skips project-level skills, so the glight arm passes `--add-dir <project>` to load the ones `glight init` wrote;
- permissions: the glight and maestro arms run with `--permission-mode bypassPermissions`, an unrestricted shell, the same as a user approving every prompt. `adb` is removed from their PATH, and a run whose agent ran a Bash command naming `adb`, `xcrun` or `uiautomator` counts as failed, because the device was driven outside glight or Maestro. Maestro talks to the adb server over its socket, so it works with `adb` off PATH; `maestro test` from the agent's shell is allowed, as `glight run` is. The raw arm runs in don't-ask mode with only the mobile-mcp tools, `Read`, `Write`, `Glob` and `Grep`, and no shell;
- the app's data is cleared with `pm clear`, and any glight session and mobilecli daemon from the previous repetition is stopped;
- the glight arm installs glight-cli into its own npm prefix with an empty npm cache; the maestro arm installs Maestro into the temp root.

The harness reads Claude Code's init event as soon as it arrives. If it shows billing through anything but `ANTHROPIC_API_KEY`, any MCP server other than the expected one, the expected server with a status other than `connected`, a missing `glight-generate` skill on the glight arm, or any `glight` skill on the raw or maestro arm, the harness kills the run and records it as aborted.

## Pass conditions

- glight arm: a `glight run` of the saved scenario exits 0. The harness logs every `glight` call through a shim; if the agent never ran the scenario green, the harness replays it once itself.
- raw arm: the agent's last `RESULT: PASS` or `RESULT: FAIL` line.
- maestro arm: a run of the saved flow, `.maestro/watchlist_add_remove.yaml`, that succeeds: the agent's `run` tool call (Maestro MCP) or `maestro test` in its shell, read from Claude Code's stream with each line's arrival time. If the agent never ran the flow green, the harness runs `maestro test` on it once itself.

A run that hit the budget cap or was aborted never counts as passed.

## Maestro arm

The maestro arm pins Maestro **2.13.0** (`lib.MAESTRO`): every repetition downloads the release's `maestro.zip` with `curl` into its temp root, checks it against the pinned sha256, and unzips it there. The download, check and unzip are timed as `install`, so the arm's `first_green` runs from the start of the install to the first green flow run, as the glight arm's runs from `npm i -g glight-cli`. The run file records `maestro_version`.

JLine workaround: on a macOS 27 host every Maestro 2.13.0 command (`maestro mcp`, `maestro test`) hangs while the JVM loads the JLine native library that JLine extracts into `$TMPDIR`. `harness.maestroEnv` unzips that library for this platform from Maestro's own `lib/jline-native-*.jar` into the temp root and adds `-Dlibrary.jline.path=<that directory>` to `JAVA_OPTS`, which loads it in about a second. It also sets `MAESTRO_CLI_NO_ANALYTICS=1` and puts Maestro's `bin` first on PATH. The agent, the MCP server and the harness's own `maestro test` all get that environment.

### Dry run

`--dry-run <flow.yaml>` (maestro arm only) runs a repetition with no model call, so it costs nothing and needs no API key or `claude`. Everything else runs as for a real repetition: device reset, the timed install, the checksum, `maestroEnv`, the MCP config. The given file is copied to `.maestro/watchlist_add_remove.yaml` in the project in place of the agent's flow, and the harness replays it with `maestro test`. Agent fields stay null, and the run file carries `dry_run: true`; `aggregate.js` refuses such a file, so use a scratch `--out`:

```bash
node case-study/benchmark/bench.mjs --arm maestro --flow watchlist --reps 1 --device emulator-5554 --out /tmp/maestro-dry --dry-run path/to/flow.yaml
```

## Replay

`replay.mjs` measures what a saved scenario costs once it exists: an agent-free `glight run` of each `runs/glight-<flow>-<rep>.scenario.json`. It calls no model and needs no API key, so it spends no money. It needs `adb` on PATH and the booted emulator with the flow's app installed.

```bash
OUT=case-study/benchmark/results/2026-12-12
node case-study/benchmark/replay.mjs --flow watchlist --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/replay.mjs --arm maestro --flow watchlist --device emulator-5554 --out $OUT
node case-study/benchmark/aggregate.js $OUT
```

For each saved scenario, in rep order, it installs the `glight_version` that rep's run file records into a temp npm prefix (once per version), resets the device the way the measured runs did (ends the glight session, kills the mobilecli daemon, `pm clear` on the app), and sets up a fresh project with `glight init`, `glight setup --mode agnostic` and `glight devices use`. None of that is timed. It copies the scenario to `.glight/scenarios/<scenario id>.json` and times `glight run` on it.

Each scenario writes `$OUT/replays/<flow>-<rep>.json` (schema 1, `kind: "replay"`): the arm, the source run file, the glight, mobile-mcp and Maestro versions, the device, `replay_s` (wall seconds), the exit code, the run envelope's `ok` and `data.status`, and `passed` (exit code 0). Replay files written before the maestro arm carry no `arm` and read as glight.

With `--arm maestro`, `replay.mjs` replays each `runs/maestro-<flow>-<rep>.flow.yaml` instead. Every matching run file must record the pinned `maestro_version`. It installs that Maestro once (not timed), then per flow resets the device the same way, copies the flow to `.maestro/<scenario id>.yaml` in a fresh project and times `maestro test` on it. Each flow writes `$OUT/replays/maestro-<flow>-<rep>.json`; `envelope_ok` and `run_status` are null, since `maestro test` prints no envelope.

Exit 64 on bad usage, 1 when a precondition is missing, else 0.

## Repeat replays

`repeat-replay.mjs` checks whether a saved test replays reliably: it calls `replay.mjs` once per replay, in the order its plan gives, on a scratch copy of one rep's run file and saved test, in its own process group, and kills the group at a hard timeout (default 180 s).

```bash
node case-study/benchmark/repeat-replay.mjs --results case-study/benchmark/results/2026-12-12 \
  --device emulator-5554 --glight-device Pixel_9_Pro
```

The default plan (`lib.REPEAT_PLAN`) is the one the committed set used: 10 times (Maestro 2, Greenlight 2), then 5 times (Maestro 1, Greenlight 1, Maestro 3, Greenlight 3). `--plan '3x(glight:1,maestro:1)'` sets another. Each replay's file is copied unedited to `<results>/repeat-replays/<NN>-<arm>-<flow>-<rep>.json` (NN: its place in the run order); a replay killed at the timeout writes `<NN>-<arm>-<flow>-<rep>.hang.json` (`kind: "replay-hang"`) instead. Numbering starts at 01 on every call, so give each batch its own results directory. The 2026-12-12 set and what happened in it are in `results/2026-12-12/repeat-replays/README.md`.

## Summary fields

Besides the per-group stats and `time_to_first_test` (the glight/watchlist figure; the maestro arm's is `groups["maestro/watchlist"].first_green_s`), `summary.json` carries:

- `replays`, keyed `<arm>/<flow>`: `n`, `passed` and `replay_s` (median, min, max). Empty when no replay was measured.
- `repeat_replays`, keyed `<arm>/<flow>`, from `<out>/repeat-replays/`: `n` and `passed` (replays that wrote a record), `hangs` (replays killed at the timeout), `replay_s` (median, min, max), and `by_rep`, the same `n`, `passed` and `replay_s` per saved test. Empty when there is no such directory.
- `break_even`, keyed `<arm>/<flow>`, for each arm that replays (glight, maestro) measured on a flow the raw arm also ran. The model: that arm pays the agent once to author the test and replays it for free after that; the raw arm pays the agent on every run. It uses medians and counts model spend only, not device time.
  - `authoring_cost_usd`, `raw_cost_usd_per_run`, `replay_cost_usd` (always 0);
  - `cost_runs`: the first run count at which the authoring arm's total spend is no higher than raw's, `ceil(authoring / raw)`, at least 1;
  - `cumulative_cost_usd`: the authoring arm's (`authoring`) and raw's spend after 1, 2, 3 and 10 runs;
  - `authoring_agent_s`, `raw_agent_s`, `replay_s`: the median times used below;
  - `time_runs`: the first run count `k` at which `authoring_agent_s + (k - 1) * replay_s <= k * raw_agent_s`; null when no replay was measured or a replay is no faster than a raw run.

`aggregate.js` refuses a run file with `dry_run: true`, naming it.

`aggregate.js`'s header documents every field.
