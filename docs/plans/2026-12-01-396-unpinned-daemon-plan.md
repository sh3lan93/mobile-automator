# #396: an unpinned session daemon serves a verb that names a device

Closes #396. Refs #387, #148.

## Reproduced (0.42.0, iPhone 17 Pro simulator)

- `devices`, then 3x `screenshot --device X`: three one-shots (0.93-0.98 s warm), the daemon (`device: null`) unused.
- `devices`, `devices use X`, then `elements`: one-shot too. This is the documented pinning flow.
- No `devices` first: all on a daemon pinned to X (0.55 s warm).
- One engine process, two booted simulators, alternating calls: each answers with its own screen. Calls nearly serialize (execFileSync).

Root cause: `deviceMatches('X', null)` is false. It cannot simply become true: a call frame carries no device, so the daemon would drive the one it auto-resolved (#148).

## Decided (user, 2026-12-01)

An unpinned daemon serves a verb that names a device. Each call carries the device, and the daemon stays unpinned. A daemon pinned to A never serves B, and refuses a call that names B. `session start --device X` against an unpinned daemon still fails. A daemon from an older mauto keeps today's one-shot.

Also decided (user): the verb re-checks the pin after connecting and runs one-shot on a mismatch; the daemon refusal is the backstop.

## Design

1. `src/device/mobile-mcp-client.js` `makeCall`: the target is the pin, else the call's own `device`, else auto-resolve. A pinned connection throws on a call naming another device. A named call never takes the `Device not found` re-resolve: only an auto-resolved device may change.
2. `src/device/resolve-connection.js`, still the only strategy:
   - `deviceMatches(requested, handleDevice, perCallDevice)`: an unpinned daemon fits a named device only when its handle says it honours one.
   - `daemonBacked` sends the requested device on every call through the existing `injectDeviceArg`. No new frame type or field.
   - `daemonBacked` re-checks the pin once connected, because a concurrent verb may have spawned the daemon it reached. On a mismatch it returns null, so the verb runs one-shot. Today that verb drives the other device. (1) covers what is left of the window.
   - The stale-engine restart respawns with the handle's pin, not the verb's device, so an unpinned session stays unpinned.
3. `src/device/session-daemon.js` writes `per_call_device: true` in the handle. One decoder in `session-handle.js`; anything but `true` (older daemon, malformed or missing handle) means one-shot, as today.
4. Messages: `devices clear` and `session start --device X` say "pinned to auto" for an unpinned session. Say it is not pinned and that a verb can name a device. Fields, kinds and exit codes unchanged.
5. Docs: `docs/faq.md` device precedence, `docs/reference/cli-verbs.md`, `docs/concepts/architecture.md`, `TROUBLESHOOTING.md` where they describe session pinning; CLAUDE.md only if it states the old rule. No change to `showcase-app/ci/device-id.sh`.
6. Version and CHANGELOG in the same PR.

No new dependency, no CI change, no schema, envelope or guide change. Action/result catalogs untouched.

## Compatibility

| Client / daemon | Named device, unpinned daemon |
|---|---|
| new / new | daemon, device per call |
| new / old | one-shot (no marker) |
| old / new | one-shot (old client decides) |

Unchanged: unnamed verbs, pinned daemons, autostart by a named verb (pins to it), no-workspace one-shots.
Changed for a named verb on an unpinned daemon: 25 s call bound instead of 60 s (`MAUTO_TIMEOUT_SCALE` applies); engine env is the daemon's; two devices driven at once share one engine, whose calls nearly serialize; a stale engine is restarted instead of bypassed.
Accepted: two mauto versions racing in the instant between the handle read and the connect.

## Tests (red first, each guard mutated and seen red)

- `mobile-mcp-client-inject`: named device used unpinned with no listing; two names alternate; unnamed still auto-resolves after a named call; a named `not found` rethrows with no re-resolve; pinned refuses another name and accepts its own; listing never refused.
- `resolve-connection`: chooser matrix (marker x pin x request); device on every call; no device when none is named; old or malformed handle is one-shot; re-check mismatch after connect and after spawn is one-shot; restart keeps the pin (null stays null).
- `session-daemon` and `session-handle`: the marker is written; the decoder accepts only `true`.
- Daemon round trip over the real socket with the real `makeCall` and a fake engine: two clients name A and B, each call reaches its own device.
- `cli`: the two messages.
- Real devices: the repro above shows 0 one-shots; two simulators on one daemon, each verb reads its own screen; `mauto run` with `--device` after `devices`; a planted old-style handle is one-shot. Android emulator (Pixel_9_Pro) too.
- `npm test`, `npm run lint`, `npm run lint:guides`, `npm run test:integration`, `./scripts/pack-smoke.sh`.

## Commits (subagent TDD)

1. per-call device in `makeCall` 2. handle marker and decoder 3. connection strategy 4. messages 5. docs, version, changelog.

Version 0.43.0 (user), re-checked as next free at merge.
