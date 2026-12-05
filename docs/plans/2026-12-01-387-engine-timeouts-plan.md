# Engine timeouts on slow hosts (#387)

Refs #304. Status: approved 2026-12-01; D1 to D4 settled by the user as recommended.

## What the failing run shows

From the logs and artifacts of run 45865489360 (mauto 0.40.19, iOS simulator):

1. Both failures came through **one-shot** connections, not the daemon. Each scenario that ran logged its own engine start, and 60 s is the MCP SDK's default request timeout, which only a one-shot reaches: the daemon bounds a call at 25 s with its own error.
2. The launch did not fail. The engine log shows `Launched app` after `mobile_launch_app`, and the next call (the failure screenshot) worked. The engine was slow, and mauto gave up first.
3. Why one-shot (from the code, not reproduced): `ci/device-id.sh` runs `mauto devices`, which autostarts a daemon with no device pin. `mauto run --device <id>` then does not match a null pin (`deviceMatches` in `resolve-connection.js`), so each scenario starts its own engine and takes the 10 s connect bound again.
4. The daemon's 25 s bound is tighter than the 60 s that expired. Reusing the daemon alone would not have saved the launch.

The two paths also classify the same event differently: a daemon timeout carries `kind: 'timeout'` and a "may have partially executed" hint; a one-shot timeout carries neither.

## Decisions

| # | Decision | Decision taken |
|---|---|---|
| D1 | Scale knob | Yes: `MAUTO_TIMEOUT_SCALE` (environment variable only) |
| D2 | Step timeout verdict | Exit 2, `error.kind: "timeout"`, only when no app failure was recorded |
| D3 | Retry on -32001 | No |
| D4 | Unpinned daemon forces one-shot | Separate issue, not this PR |

### D1. `MAUTO_TIMEOUT_SCALE`

- A number from 1 to 10. Absent or invalid means 1, so behaviour is unchanged. Below 1 is refused because it breaks the connect/readiness invariant (10s + 2 s reap + 2 s boot < 15s).
- An environment variable, not a config key: slowness belongs to the host, and `config.json` is committed.
- Scales, from the existing constants: engine connect (10 s), daemon readiness (15 s), daemon call (25 s), client request (30 s), one-shot call (60 s, today the SDK's implicit default), and `session end`'s budget through the daemon call bound. Probes and kill graces do not scale.
- The hazard is a daemon at scale 3 (75 s) and a verb at scale 1 (30 s): the client gives up first and #149's double execution returns. So the daemon records `timeout_scale` in its handle, and the client and `session end` use the larger of that and their own.
- A running daemon keeps the scale it started with until `mauto session end`, as for `MOBILEMCP_*`. `session status` reports `timeout_scale` and `resolved_timeout_scale`.

### D2. Verdict

- One-shot timeouts get the daemon's typed error. The error construction moves out of `device-call.js` into one shared function; nothing parses message text.
- A run whose only failures are engine timeouts ends `error.kind: "timeout"`, exit 2, with the same `data` keys, a finalized result and the JUnit report. The timed-out step is recorded `error` (an existing status), so `data.status` is `error`.
- Any decided failure in the same run keeps exit 6. A timeout never hides an app failure.
- Covers a step's action, its condition, its sub-steps, an assertion's observation, and the device lookup before the first step (today `internal`, exit 1). A timed-out assertion stays recorded `failed`, since the schema has no assertion `error`; then `data.status` is `failed` and `error.kind` is what says it is not a verdict.
- Unchanged: `optional` / `on_failure: skip` still skip, `retry_policy` still retries. A wait that lapses (`timed out after N ms: target ...`) is an app failure and stays exit 6.
- The crash probe and the failure capture skip a run's outcome: the first would add keys to the frozen `data`, and the step already has its own screenshot. The run trace does not count it as a failed device call either. All three key on `runOutcome`, which `handleRun` sets on its results (`run_outcome` on `verb.end`, local only). A device lookup that timed out is not one: it is probed, photographed and counted like any device failure.
- Not covered: engine death mid-call (connection closed). It stays exit 6.

Backward compatibility:

| Who | Effect |
|---|---|
| CI that fails on any non-zero exit | None |
| CI that treats 6 as "app broken" and others as infrastructure | An engine timeout moves from 6 to 2 |
| CI that retries or alerts only on 6 | Misses timeouts until it also handles 2 |
| Code expecting no `data` on exit 2 | A timed-out run has `data`; a connect failure still has none |
| Result files | No schema change; the step is `error` instead of `failed`, and the run `error` instead of `failed` |
| JUnit | Still one `<failure>`; its type becomes `step_error` |
| `result finalize` on that run | Still exit 6 for an `error` status; unchanged |
| One-shot verbs (`mauto tap`, ...) | Same exit 2; `error.kind` becomes `timeout` instead of `device` |
| sample-app E2E | Already reports other kinds as a harness error |
| `showcase-app/ci/replay.sh` | Classes it `mauto_error` instead of `failed`; still re-run once |

### D3. No retry

The engine is synchronous and the timed-out call is not cancelled: it finished the launch. A retry would queue behind the slow call or repeat it (#149). Neither failure was an idempotent read. The scale waits longer once instead of acting twice.

### D4. Separate issue

Letting an unpinned daemon serve `--device X` changes what a pin means (#148) and deserves its own decision.

## Files

| File | Change |
|---|---|
| `src/device/timeout-scale.js` (new) | parse the variable, scale a constant, read a handle's scale (clamped 1 to 10) |
| `src/device/device-call.js` | shared typed timeout error |
| `src/device/mobile-mcp-client.js` | scaled connect; explicit per-call timeout; SDK `RequestTimeout` becomes the typed error; connect-timeout hint names the variable |
| `src/device/session-{daemon,spawn,client,end}.js`, `connection.js` | scaled bounds, handle field, status fields |
| `src/run/{step,tree,state,assertions,runner,handle,device}.js` | verdict; `device.js` (new) is the lookup before the run |
| `src/cli.js`, `src/observe/{trace,event}.js` | leave a run's outcome alone |
| `.github/workflows/showcase-replay.yml` | `MAUTO_TIMEOUT_SCALE: 3` on the iOS replay; keep the re-run |
| docs, execute guides, `TROUBLESHOOTING.md`, `CLAUDE.md`, changelogs | exit 2 on timeout, the variable |

## Tests (each seen red by mutation)

- `timeout-invariant.test.js`: every existing invariant at scales 1, 1.5, 3 and 10; daemon scale above the verb's; a floor below 1 fails.
- Scale parsing; handle clamp; real-SDK one-shot call timeout against the fixture server (`engine-lifecycle`).
- Verdict table: step, condition, sub-step, assertion, device lookup; timeout plus app failure is 6; optional, skip and retry unchanged; lapsed wait is 6; frozen `data` keys; result file schema-valid.
- Doc guards: `cli-verbs.md` and both execute guides state the exit-2 outcome, derived from `EXIT`.

## Release

0.42.0 (minor: new knob and a changed verdict), or the next free minor at merge. One PR, `Closes #387`, `Refs #304`. No device is needed for the tests. Proof on a hosted runner needs the published release, because the showcase workflow installs from npm; it stays unchecked in the test plan.
