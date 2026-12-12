# Repeat replays (2026-12-12)

40 agent-free replays of the saved watchlist tests in
[`../runs/`](../runs/): 20 of the Maestro flows with `maestro test` and 20 of the Greenlight
scenarios with `glight run`. They were run after the measured set, from 19:22
to 19:46 local time (UTC+4) on 2026-12-12, on the same emulator, by
the driver committed as [`repeat-replay.mjs`](../../../repeat-replay.mjs);
its default plan and timeout are the ones used here. `aggregate.js` reads
them into `summary.json`'s `repeat_replays`.

## Conditions

- The host was kept awake for the whole batch (`caffeinate`).
- Each replay was one call of `replay.mjs`, with the device reset and a fresh
  project as for the measured replays, and was to be killed at a hard
  timeout of 3 minutes. None reached it: all 40 wrote their replay file (a
  killed replay writes none), and the longest `replay_s` was 47.8 seconds.
  The driver as run logged a hang instead of writing a `*.hang.json`
  (`repeat-replay.mjs` writes one); there was none to write.
- Interleaved order: 10 times (Maestro flow 2, Greenlight scenario 2), then 5
  times (Maestro 1, Greenlight 1, Maestro 3, Greenlight 3).
- Free: no model was called.

## Files

`<NN>-<arm>-watchlist-<rep>.json`: NN is the replay's place in the run order;
arm and rep name the saved test. Each is the replay file `replay.mjs` wrote
(schema 1, `kind: "replay"`), copied unedited. A replay killed at the timeout
would have written `<NN>-<arm>-watchlist-<rep>.hang.json` instead.

## Results

Maestro 19 of 20 (flow 1: 5/5, flow 2: 10/10, flow 3: 4/5); Greenlight 20 of
20. No hangs.

## The one failure

`39-maestro-watchlist-3.json` (19:45:45 local, `replay_s` 20, exit 1). No
command of the flow ran. Maestro reinstalled its on-device driver
(`dev.mobile.maestro`) and picked port 50392; the emulator's adbd logged
`failed to connect to socket 'tcp:50392': Connection refused` 131 times, and
Maestro gave up. Its debug log
(`~/.maestro/tests/2026-12-12_194556/maestro.log`) ends at the line that
selects the device and port.

At the time the emulator's `/data` was 93% full (457 MB free). Whether that
contributed is unproven.

## Before this batch

An earlier extra replay of a Maestro flow during development stalled for 19
minutes. That was host sleep, not the replay: macOS entered a maintenance
sleep for about 10 minutes, the emulator froze (its logcat was silent for
those 10 minutes, then Android logged `Time changed by 599 seconds`), and the
replay resumed afterwards. Hence the keep-awake guard
(`harness.keepAwake`), which `bench.mjs`, `replay.mjs` and
`repeat-replay.mjs` now hold for their whole batch.
