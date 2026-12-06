# Privacy Policy

**Effective date: 2026-12-05**

`glight` (the `glight-cli` npm package) collects **nothing** unless you
explicitly turn telemetry on. There is no prompt, banner or opt-out flow: the
default is off, and it stays off until you run `glight telemetry enable`.

This policy summarizes what the CLI sends when opted in. The authoritative
field-by-field reference is
[docs/reference/telemetry.md](docs/reference/telemetry.md), enforced by
`src/observe/event.js` and `tests/lint/telemetry-docs.test.js`.

## Turning it on and off

```bash
glight telemetry status     # what is on, what would be sent, what is queued
glight telemetry enable     # opt in
glight telemetry disable    # opt back out
glight telemetry flush      # upload what is queued now
```

`glight telemetry enable` writes `telemetry.enabled: true` into
`.glight/config.json` **and** records your consent outside the
repository at `$XDG_CONFIG_HOME/glight/telemetry-consent.json`, or
`~/.config/glight/telemetry-consent.json` when `XDG_CONFIG_HOME` is unset.
Telemetry is on only when both are in place, so a committed project config
cannot opt you in.

`glight telemetry disable` removes the project setting and your local consent.
Two environment variables override everything and always disable telemetry:
`GLIGHT_TELEMETRY=0` and `DO_NOT_TRACK=1`. `GLIGHT_TELEMETRY=1` deliberately does
**not** enable it.

To inspect the queue before anything leaves your machine:
`cat .glight/.logs/telemetry.spool`. Each line is the exact upload
payload.

## What is collected when you opt in

Exactly these fields, and no others:

| Field | What it is |
|---|---|
| `ts` | ISO timestamp of the event. |
| `v` | Event schema version. |
| `mauto_version` | The `glight` version that produced the event. The field keeps its 1.x name. |
| `node` | Node runtime version. |
| `os` | `process.platform` — `darwin`, `linux`, `win32`. |
| `level` | `debug`, `info`, `warn` or `error`. |
| `src` | `cli` or `daemon`. |
| `event` | The event name, e.g. `verb.end`, `call.end`, `daemon.start`. |
| `verb` | The `glight` verb, taken from commander's resolved command — never from your command line. |
| `ok` | Whether the operation succeeded. |
| `error_kind` | The error taxonomy: `device`, `timeout`, `invalid_input`, `test_failed`, … |
| `exit_code` | The process exit code. |
| `dur_ms` | How long the operation took. |
| `session_id` | A random id regenerated every time the device daemon starts. Not persisted, not derived from your machine. |
| `tool` | The mobile-mcp primitive behind the verb, checked against a pinned allowlist. |
| `call_id` | A monotonic per-call counter minted by the daemon, scoped to one daemon lifetime. |
| `stop_reason` | Why the daemon stopped: `idle`, `signal`, `shutdown`, `crash`, `explicit`, `engine_exit`. |
| `error_code` | A Node/libuv errno string such as `EACCES`, or one of Greenlight's own: `ELOCKED`, `ENGINE_CONNECT_TIMEOUT`, `ENGINE_EXITED`. |
| `crash_count` | Integer count of crash reports observed. |
| `msg_id` | A random per-event id used to deduplicate a re-sent batch. Never reused, so it cannot correlate two events. |
| `count` | An integer count, e.g. a batch size. |
| `http_status` | The HTTP status the telemetry endpoint returned. |

## What is never collected

No free text of any kind ever leaves your machine: no scenario ids, app
package names, device serials, element labels, typed input or filesystem
paths. These fields exist in local logs but are permanently barred from the
network path:

`run_id`, `scenario_id`, `app_id`, `device_id`, `device_model`, `project_name`,
`pid`, `message`, `hint`, `path`.

There is also **no per-machine identifier**: no install id, no device
fingerprint and no user id. Events are anonymous and uncorrelated.

## Where it goes and how it is delivered

When enabled, data goes to PostHog's EU cloud at
`https://eu.i.posthog.com/batch/` using PostHog's plain HTTP capture API and a
write-only public project token. No PostHog SDK is installed; `glight` has no
analytics dependency.

`GLIGHT_TELEMETRY_HOST` (default `eu.i.posthog.com`) and
`GLIGHT_TELEMETRY_TOKEN` can redirect where enabled telemetry is sent, for
self-hosters. They do nothing while telemetry is off and cannot turn
collection on.

Verbs never talk to the network. Each verb appends one line to
`.glight/.logs/telemetry.spool`, and the device-session daemon
uploads it during an idle window; `glight telemetry flush` does it on demand.
The spool is capped at 256 KiB, at most three pending batches are kept, and
failed uploads back off from one minute to thirty. Consent is re-read,
uncached, before every upload. The spool is treated as untrusted: the field
list above is applied when it is read and again just before upload.

Because events carry no install id or user id, we cannot look up or delete the
events from one particular machine after they are sent. The reliable control
is to disable telemetry before those events are uploaded.

## The device engine's telemetry

To drive devices, `glight` runs mobile-mcp (`@mobilenext/mobile-mcp`, pinned at
1.0.21), which has separate telemetry of its own: a PostHog event per device
call, and since 1.0.5 a scarf.sh pixel fetched once per engine process.
Upstream, both are on unless `MOBILEMCP_DISABLE_TELEMETRY` is set. **`glight`
turns them off** by starting the engine with
`MOBILEMCP_DISABLE_TELEMETRY=1`. If you set that variable yourself, your value
is passed through unchanged; any non-empty value keeps the engine's telemetry
off. `glight telemetry status` reports the engine's state under `data.engine`.

## Contact

For privacy questions, open an issue at
[github.com/sh3lan93/mobile-automator/issues](https://github.com/sh3lan93/mobile-automator/issues/new)
and ask for a private channel. Do not include personal data, device
identifiers, logs or screenshots in the public issue itself. Security
vulnerabilities go through [SECURITY.md](SECURITY.md).
