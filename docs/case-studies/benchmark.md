---
title: "Benchmark: what it costs an agent to write a mobile test"
description: "Measured cost, tokens and time for an AI agent to author a mobile test with Greenlight, head-to-heads against raw mobile-mcp and Maestro MCP, and the measured time from npm install to the first passing test."
---

# Benchmark: what it costs an agent to write a mobile test

An AI agent following the Greenlight Quick Start authored a replayable test
for a nine-step flow on a real app for a **median of $0.14 and 96 seconds of
agent time**. Every one of the 12 measured runs, on all three arms, ended
green. From `npm i -g glight-cli` to the first passing `glight run` took a **median of
1.6 minutes** (1.4 to 1.8). The numbers were measured on release 2.0.1 of
`glight-cli` and Maestro 2.13.0, on 2026-12-12, with `claude-sonnet-5-5` and
Claude Code 2.1.346 on an Android emulator.

For a single pass through the same flow, an agent with raw mobile-mcp was
cheaper ($0.09) and about three times faster (33 seconds), but its pass is
its own report and it kept nothing to rerun. Greenlight's saved scenario
replays green in 18 seconds with no model call, so from the second run of the
flow on it has cost less: see the [head-to-head](#head-to-head-greenlight-vs-raw-mobile-mcp).

The same flow authored as a Maestro flow through Maestro MCP came out close
to Greenlight. Maestro MCP was cheaper to author ($0.11 against $0.14), with
fewer tokens and turns. Time to first test was the same, 1.6 minutes each.
Greenlight's agent-free replay was about twice as fast (18 seconds against
35). With three runs per arm, cost and time do not decide between the two:
see [Greenlight vs Maestro MCP](#greenlight-vs-maestro-mcp).

The runs, the scripts and every per-run file are in
[`case-study/benchmark/`](https://github.com/sh3lan93/glight/tree/main/case-study/benchmark).
Tracked in [#524](https://github.com/sh3lan93/glight/issues/524) and, for the
Maestro MCP arm, [#528](https://github.com/sh3lan93/glight/issues/528).

## Method

A committed script,
[`bench.mjs`](https://github.com/sh3lan93/glight/blob/main/case-study/benchmark/bench.mjs),
runs Claude Code headless (`claude -p`) with a fixed prompt per flow, three
times each, on one model: `claude-sonnet-5-5`. Tokens, dollars, turns and time
come from Claude Code's own output for each run. Dollars are list prices as
Claude Code reports them.

**Flows.**

- **Showcase watchlist** (Reel Tracker, the Compose Multiplatform app in
  [`showcase-app/`](../examples/showcase.md)): search for a film, add it to
  the watchlist, restart the app, check it is still listed, remove it. Nine
  steps in the prompt, each with a check.
- **Notesnook create note** (the React Native app of the
  [Notesnook case study](notesnook.md), unmodified release APK): walk the
  first-run screens, create a note, replace the default title, check the list
  row, move the note to trash.

**Three arms.**

- **Greenlight.** The documented path from the
  [Quick Start](../getting-started/quick-start.md): `npm i -g glight-cli`
  (into an empty npm prefix with an empty npm cache), `glight init --agent
  claude`, `glight setup --mode agnostic`, `glight devices use <id>`, then
  `/glight-generate` with the flow written as numbered steps. The run passes
  when a `glight run` of the saved scenario exits 0; if the agent never ran
  it green, the harness replays it once itself.
- **Raw mobile-mcp.** The same flow, as a plain request, with only the
  mobile-mcp tools (the version Greenlight pins) and file read and write. The
  agent drives the flow once and ends with `RESULT: PASS` or `RESULT: FAIL`.
  It records nothing to replay.
- **Maestro MCP.** The same nine-step request in plain words, with Maestro
  2.13.0's own MCP server (`maestro mcp`) as the only MCP server. The agent
  saves the flow as `.maestro/watchlist_add_remove.yaml`. The run passes when
  that flow runs green: through the server's `run` tool or `maestro test` in
  the agent's shell, or, if the agent never ran it green, in one `maestro
  test` the harness runs itself. Maestro 2.13.0 is pinned: each run downloads
  Maestro's `maestro.zip`, checks its sha256 and unzips it into the run's
  temporary directory.

The comparisons use the watchlist flow on every arm.

**Time to first test** is measured on the Greenlight watchlist runs: from the
start of `npm i -g glight-cli` to the end of the first `glight run` that
exits 0, with the emulator already booted and the app already installed. A
logging shim in front of `glight` records every call's start, end and exit
code; it changes nothing else. On the Maestro MCP runs the clock starts at
the Maestro download, so the install is timed on both arms, and ends at the
first green run of the saved flow.

**Isolation.** Each run starts from a new temporary directory and clears the
app's data with `pm clear`. Claude Code runs with `--bare` and an empty
`CLAUDE_CONFIG_DIR`: no user settings, hooks, plugins, skills or memory, and
no `CLAUDE.md`. The only MCP server is the one the arm needs, and the only
skills are the ones `glight init` wrote. The harness reads Claude Code's
first event and aborts the run, before any request, if it shows anything else
or billing through anything but an API key.

**Permissions.** The Greenlight and Maestro MCP agents have an unrestricted shell
(`--permission-mode bypassPermissions`): the same as a user who approves every
prompt. A pilot with an allow-list failed: the agent writes compound shell
commands around `glight`, and one denied command makes a headless agent stop
and ask. `adb` is not on the agent's PATH, and a run in which the agent ran a
shell command naming `adb`, `xcrun` or `uiautomator` counts as failed,
because the device was driven outside Greenlight or Maestro. Maestro reaches
the device through the adb server's socket, so it works with `adb` off the
PATH. The raw arm has no shell at all, only the mobile-mcp tools.

**Device.** One Android emulator, Pixel 9 Pro AVD, API 36, arm64, on an
Apple-silicon Mac. Runs went one after another, with nothing else driving the
emulator.

## Results

Every run passed. No run hit the $5 cap, no tool call was denied, and no
agent ran `adb`, `xcrun` or `uiautomator`. Medians over 3 runs, with the
range in brackets. Tokens are all tokens Claude Code reports (input, output,
cache writes and cache reads).

| Arm | Flow | Passed | Cost | Tokens | Output tokens | Agent time | Turns |
|---|---|---|---|---|---|---|---|
| Greenlight | Showcase watchlist | 3/3 | $0.14 ($0.14–$0.14) | 296,027 (288,142–338,245) | 4,522 | 96 s (91–97) | 16 |
| Greenlight | Notesnook create note | 3/3 | $0.17 ($0.17–$0.22) | 482,071 (463,984–722,490) | 5,932 | 137 s (136–145) | 26 |
| Raw mobile-mcp | Showcase watchlist | 3/3 | $0.09 ($0.08–$0.12) | 280,260 (268,084–308,133) | 2,706 | 33 s (32–37) | 27 |
| Maestro MCP | Showcase watchlist | 3/3 | $0.11 ($0.10–$0.11) | 213,919 (182,199–237,909) | 2,013 | 92 s (88–103) | 10 |

Each Greenlight run saved a scenario that `glight run` replayed green: 25
steps and 6 to 9 assertions for the watchlist, 15 to 17 steps and 3 or 4
assertions for Notesnook. The targets are on-screen text, not coordinates.
The saved scenarios are committed next to the run files.

Each Maestro MCP run saved one YAML flow that ran green: 23 or 24 commands,
9 or 10 of them visibility checks or waits (`assertVisible`,
`extendedWaitUntil`). Every selector is on-screen text, with no ids and no
coordinates. The flows are committed next to the run files too.

Per run:

| Run | Cost | Tokens | Turns | Agent time | Result |
|---|---|---|---|---|---|
| Greenlight watchlist 1 | $0.145 | 288,142 | 16 | 97.3 s | green |
| Greenlight watchlist 2 | $0.137 | 296,027 | 16 | 91.2 s | green |
| Greenlight watchlist 3 | $0.143 | 338,245 | 18 | 96.3 s | green |
| Raw mobile-mcp watchlist 1 | $0.116 | 308,133 | 27 | 32.0 s | pass (reported) |
| Raw mobile-mcp watchlist 2 | $0.088 | 280,260 | 29 | 33.0 s | pass (reported) |
| Raw mobile-mcp watchlist 3 | $0.079 | 268,084 | 26 | 37.2 s | pass (reported) |
| Maestro MCP watchlist 1 | $0.107 | 237,909 | 11 | 102.9 s | green |
| Maestro MCP watchlist 2 | $0.107 | 213,919 | 10 | 92.1 s | green |
| Maestro MCP watchlist 3 | $0.103 | 182,199 | 10 | 87.9 s | green |
| Greenlight Notesnook 1 | $0.173 | 482,071 | 24 | 136.2 s | green |
| Greenlight Notesnook 2 | $0.222 | 722,490 | 34 | 145.2 s | green |
| Greenlight Notesnook 3 | $0.169 | 463,984 | 26 | 137.0 s | green |

The raw summary is
[`summary.md`](https://github.com/sh3lan93/glight/blob/main/case-study/benchmark/results/2026-12-12/summary.md)
and every run file is in
[`results/2026-12-12/runs/`](https://github.com/sh3lan93/glight/tree/main/case-study/benchmark/results/2026-12-12/runs).

## Head-to-head: Greenlight vs raw mobile-mcp

On a single pass through the watchlist flow, raw mobile-mcp wins. Its agent
finished in a median of **33 seconds for $0.09**; the Greenlight agent took
**96 seconds and $0.14**. For one run, raw mobile-mcp was cheaper and about
three times faster.

| One run of the watchlist flow | Greenlight | Raw mobile-mcp |
|---|---|---|
| Cost (median) | $0.14 | $0.09 |
| Agent time (median) | 96 s | 33 s |
| Passed | 3/3 | 3/3 |
| What the pass is | `glight run` of the saved scenario exited 0 | the agent's own `RESULT: PASS` |
| Left behind | a scenario that replays with no agent | nothing reusable |

The two passes are different evidence. Greenlight's pass is a replay of the
saved scenario, with an exit code. The raw arm's pass is the agent's own
report at the end of its run: nothing checks it afterwards, and the raw arm
left nothing to run again. To run the flow a second time, it pays the agent
a second time.

**Over repeated runs.** A saved scenario replays with no model call, so the
Greenlight arm pays for the agent once. The raw arm pays for every run.
Median model spend:

| Runs of the flow | Greenlight (author once, then replay) | Raw mobile-mcp (agent every run) |
|---|---|---|
| 1 | $0.14 | $0.09 |
| 2 | $0.14 | $0.18 |
| 3 | $0.14 | $0.27 |
| 10 | $0.14 | $0.88 |

The break-even is at **run two**: from the second run of the flow on,
Greenlight has cost less. Only model spend is counted; a replay still takes
the device for its run.

**Agent-free replay.** Each of the three saved watchlist scenarios was
replayed with `glight run` on the same emulator, after the same `pm clear`,
with no agent
([`replay.mjs`](https://github.com/sh3lan93/glight/blob/main/case-study/benchmark/replay.mjs)).
All three passed, in a **median of 18 seconds** (17 to 20), with no model
call. Counted in time the same way (96 seconds once, then 18 seconds per
replay, against 33 seconds per raw run), Greenlight takes no longer from
**run six**.

## Greenlight vs Maestro MCP

The Maestro MCP arm had the agent write the same flow as a Maestro flow,
which `maestro test` replays with no agent. Both arms leave a test to rerun,
so this comparison is between two ways of authoring one.

| Watchlist flow (median) | Greenlight | Maestro MCP |
|---|---|---|
| Cost | $0.14 | $0.11 |
| Tokens | 296,027 | 213,919 |
| Output tokens | 4,522 | 2,013 |
| Turns | 16 | 10 |
| Agent time | 96 s | 92 s |
| Time to first test | 1.6 minutes | 1.6 minutes |
| Agent-free replay | 18 s | 35 s |
| Passed | 3/3 | 3/3 |
| Left behind | a JSON scenario that `glight run` replays | a YAML flow that `maestro test` replays |

Maestro MCP was cheaper to author: a median of $0.11 against $0.14, under
4 cents less per test, with fewer tokens, fewer output tokens and fewer
turns (10 against 16). Agent time (92 seconds against 96) and time to first
test (1.6 minutes each) were a tie. Greenlight's agent-free replay was about
twice as fast: a median of 18 seconds against 35. Both arms passed 3/3, and
both left a test that replays with no agent.

Against raw mobile-mcp, both arms have cost less from run two on: two raw
runs cost $0.18, against $0.11 for Maestro MCP and $0.14 for Greenlight. In
total time the two differ. Greenlight takes no longer than raw mobile-mcp
from run six. Maestro MCP never does, because a replay of its flow (35
seconds) is no faster than a raw agent run (33 seconds).

With three runs per arm, cost and time do not decide between Greenlight and
Maestro MCP. What separates them is the test each leaves: its format, what it
can express and how it reports. Those differences are on the
[Maestro comparison page](../vs/maestro.md).

## As a regression check

The head-to-head counts what one pass costs. A test is usually run again:
after a change, in CI on every pull request, or locally before a release, to
check that the flow still works. That second check is where raw mobile-mcp
differs most from the two arms that save a test. This section uses the same
runs; nothing new was measured.

| To check the flow again | Greenlight (saved scenario) | Maestro MCP (saved flow) | Raw mobile-mcp |
|---|---|---|---|
| An agent | No | No | Yes, every run |
| A model API key | No | No | Yes, every run |
| Model spend | $0 per run | $0 per run | the agent's cost every run, a median of $0.09 per run as measured |
| The verdict | `glight run`'s [exit code](../reference/cli-verbs.md#error-kinds-and-exit-codes) | `maestro test`'s exit code | the agent's own `RESULT: PASS` or `RESULT: FAIL` |
| Reports | JUnit (`--junit`) and HTML (`--html`) | JUnit and HTML (`--format junit`, `html`, `html-detailed`) | none |
| The same test each time | yes, the same saved scenario | yes, the same saved flow | no, a fresh agent interpretation of the request |
| Left in the repo | the scenario JSON | the YAML flow | nothing |

The Greenlight column comes from the measured replays. The three saved
watchlist scenarios were replayed with `glight run` and no agent: they
replayed 3/3, in a median of 18 seconds, with no model call. Any machine with the device and
`glight` can run the same files again, and the repository's weekly
[showcase replay](https://github.com/sh3lan93/glight/blob/main/.github/workflows/showcase-replay.yml)
does so in CI with no model key.

The Maestro MCP column comes from its replays the same way. The three saved
flows were replayed with `maestro test` and no agent, after the same
`pm clear`: they replayed 3/3, in a median of 35 seconds (31 to 38), with no
model call.

Raw mobile-mcp leaves nothing that can run in CI or locally to check that
nothing broke. To check the flow again, an agent drives it again from the
request, with a model key and the model spend of a new run, and the verdict
is again its own report. That pass may well be right: the three raw runs
here all reported a pass, and nothing suggests they were wrong. The point is
that nothing can rerun it the same way, so two raw passes are two separate
interpretations, not the same test run twice.

### Repeat replays

After the measured runs, the saved watchlist tests were replayed 40 more
times, with no agent and no model call, to see whether a replay ever hangs
or fails. Maestro and Greenlight replays alternated: 10 rounds on the second
saved test of each, then 5 rounds on the first and third. The host was kept
awake, and a replay still running after 3 minutes would have been killed and
counted as a hang.

| Saved test | Greenlight (`glight run`) | Maestro (`maestro test`) |
|---|---|---|
| 1 | 5/5, median 21 s (19 to 24) | 5/5, median 32 s (31 to 38) |
| 2 | 10/10, median 18 s (16 to 21) | 10/10, median 37 s (34 to 48) |
| 3 | 5/5, median 18 s (15 to 21) | 4/5, median 31 s (20 to 32) |
| All | 20/20 | 19/20 |

Greenlight replayed 20 of 20 and the Maestro flows 19 of 20. No replay hung.
The Maestro failure, the 20 s in flow 3's range, ran no command of the flow:
Maestro's on-device driver failed to start, and `maestro test` gave up. The
emulator's storage was 93% full at the time; whether that caused the failure
is unproven. One failure in twenty supports no reliability claim either way.
The records and the details of the failure are in
[`repeat-replays/`](https://github.com/sh3lan93/glight/tree/main/case-study/benchmark/results/2026-12-12/repeat-replays).

## Time to first test

From the start of `npm i -g glight-cli` to the end of the first `glight run`
that exited 0, on the three Greenlight watchlist runs:

| Run | Install | `init` + `setup` + `devices use` | First green `glight run` |
|---|---|---|---|
| 1 | 11.2 s | 2.1 s | 106.4 s |
| 2 | 8.3 s | 2.2 s | 96.5 s |
| 3 | 9.3 s | 2.0 s | 83.8 s |

**Median 1.6 minutes** (1.4 to 1.8). The install, with an empty npm cache,
took 8 to 11 seconds of it; the rest is the agent recording the flow. On
Notesnook, an app with first-run screens and a pre-filled title to clear, the
same clock read 2.4 minutes (140.1 to 148.6 seconds).

On the three Maestro MCP runs, from the start of the Maestro download to the
end of the first green run of the saved flow:

| Run | Install | First green flow run |
|---|---|---|
| 1 | 8.4 s | 106.5 s |
| 2 | 9.0 s | 96.4 s |
| 3 | 8.9 s | 92.5 s |

Median 1.6 minutes (1.5 to 1.8), the same as Greenlight's. The install
(download, checksum and unzip) took 8 to 9 seconds. Maestro has no setup
step to time; Greenlight's `init`, `setup` and `devices use` took about 2
seconds of its clock.

The clock starts with the emulator booted and the app installed, and it does
not include a person reading the Quick Start or typing the request.

## Limits

- **Three runs per flow, one model, one device.** The ranges are shown next to
  every median; three runs show the spread, not a distribution.
- **The agent had an unrestricted shell on the Greenlight and Maestro MCP
  arms.** That matches a user approving every prompt, not a locked-down CI
  runner. The check for `adb`, `xcrun` and `uiautomator` catches the device
  being driven around Greenlight or Maestro, not every other shell command.
- **The arms do different work.** The Greenlight and Maestro MCP agents each
  record a test that replays with no agent; the raw arm's agent drives the
  flow once and keeps nothing. The head-to-head with raw mobile-mcp compares
  the cost of each, not the same output.
- **Java was preinstalled.** Maestro needs a Java runtime, which was already
  on the host. The Maestro clock includes downloading Maestro, not installing
  Java.
- **Maestro has no setup step.** Greenlight's clock includes `glight init`,
  `setup` and `devices use`, about 2 seconds per run; Maestro's has nothing
  in their place.
- **A workaround on this host.** On this macOS 27 host, every Maestro 2.13.0
  command hangs while the JVM loads JLine's native library. The harness
  extracts that library from Maestro's own jar and passes
  `-Dlibrary.jline.path` to the JVM, so it loads in about a second. Without
  it, no Maestro command ran on this host.
- **Time to first test leaves out the person.** It starts with the emulator
  booted and the app installed, and it does not count the time someone takes
  to read the Quick Start or type the request.
- **The host is kept awake.** A sleeping host freezes the emulator, and a
  run or replay that spans the sleep stalls and is corrupted: a replay that
  stalled during development was traced to host sleep. The harness now keeps
  the host awake for every run and replay (`caffeinate` on macOS,
  `systemd-inhibit` on Linux). The repeat replays ran with it; the measured
  runs and their first replays ran before it existed.
- **Android only.** iOS was not measured.
- **Dollars are list prices** as Claude Code reports them, with prompt caching
  on (its default). Another model or price list changes them; the token
  counts are in every run file.

## Reproduce it

You need an Android emulator with the showcase app (built with a
[TMDB key](../examples/showcase.md)) and Notesnook
(`case-study/notesnook/ci/fetch-apk.sh`) installed, `adb` on your PATH, and
`ANTHROPIC_API_KEY` set. The Maestro MCP arm also needs a Java runtime,
`curl` and `unzip`; each run downloads its own Maestro. Every run spends money, capped at $5 by
`--max-budget-usd`.

```bash
OUT=case-study/benchmark/results/$(date +%F)
node case-study/benchmark/bench.mjs --arm glight --flow watchlist --reps 3 \
  --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/bench.mjs --arm raw --flow watchlist --reps 3 \
  --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/bench.mjs --arm glight --flow notesnook --reps 3 \
  --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/bench.mjs --arm maestro --flow watchlist --reps 3 \
  --device emulator-5554 --out $OUT
node case-study/benchmark/replay.mjs --flow watchlist \
  --device emulator-5554 --glight-device Pixel_9_Pro --out $OUT
node case-study/benchmark/replay.mjs --arm maestro --flow watchlist \
  --device emulator-5554 --out $OUT
node case-study/benchmark/aggregate.js $OUT
```

`replay.mjs` makes no model call and spends nothing; it replays the scenarios
the Greenlight watchlist runs saved, or with `--arm maestro` the flows the
Maestro MCP runs saved.

`--device` is the adb serial; `--glight-device` is the id `glight devices`
lists for the same emulator (on an emulator, its AVD name). The
[benchmark README](https://github.com/sh3lan93/glight/blob/main/case-study/benchmark/README.md)
has the full setup.
