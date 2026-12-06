---
title: "Telemetry & Privacy"
description: "What glight telemetry collects, field by field, and what it never sends. Nothing leaves your machine unless you run glight telemetry enable."
---

# Telemetry & Privacy

`glight` collects **nothing** unless you turn telemetry on. This page describes
what it would collect if you did, exactly, field by field.

This page covers `glight`'s own telemetry. The device engine `glight` runs,
mobile-mcp, has separate telemetry of its own. Upstream it is on by default;
`glight` starts the engine with it turned off — see
[The device engine's own telemetry](#the-device-engines-own-telemetry).

## The short version

- Off by default. No prompt, no banner, no opt-out flow — you turn it on or it
  stays off.
- No free text of any kind ever leaves your machine: no scenario ids, app
  package names, device serials, element labels, typed input or filesystem
  paths.
- No per-machine identifier. There is no install id, no device fingerprint and
  no user id. Events are anonymous and uncorrelated.
- Everything is spooled to a local file first. You can read it before it goes:
  `cat .glight/.logs/telemetry.spool`.
- Consent is yours, not the repository's. It is recorded per user, outside the
  repository, so a config someone committed cannot turn telemetry on for you.

## Turning it on and off

```bash
glight telemetry status     # what is on, what would be sent, what is queued
glight telemetry enable     # opt in
glight telemetry disable    # opt back out
glight telemetry flush      # upload what is queued now
```

`glight telemetry enable` does two things, and telemetry is on only when both
are in place:

1. It writes `telemetry.enabled: true` into `.glight/config.json`:
   the project allows telemetry.
2. It records **your** consent for this project in a file outside the
   repository: `$XDG_CONFIG_HOME/glight/telemetry-consent.json`, or
   `~/.config/glight/telemetry-consent.json` when `XDG_CONFIG_HOME` is not set.
   The file is keyed by the project's real path (symlinks resolved) and holds
   nothing else:

   ```json
   { "projects": { "/Users/you/code/my-app": true } }
   ```

`config.json` is usually committed, and a committed `telemetry.enabled: true`
on its own turns nothing on. Everyone who clones the repository has to run
`glight telemetry enable` themselves; until then `glight telemetry status`
reports `enabled: false` with reason `not_consented_locally`. For the same
reason `glight config set telemetry.enabled true` changes only the project
config and records no consent.

`glight telemetry disable` writes `telemetry.enabled: false` and removes this
project from your consent file. A device session that is already running
re-checks before every upload and stops sending. A session started by a
release older than 0.40.16 does not, so run `glight session end` after
disabling if you upgraded with one running.

`glight telemetry status` reports why telemetry is on or off in `data.reason`:

| `reason` | Meaning |
|---|---|
| `kill_switch` | `GLIGHT_TELEMETRY=0` is set. |
| `do_not_track` | `DO_NOT_TRACK` is set. |
| `not_configured` | `config.json` does not say `telemetry.enabled: true`. |
| `not_consented_locally` | The project config opts in, but you have not run `glight telemetry enable` on this machine. |
| `no_token` | This build has no project token, so it cannot send. |
| `enabled` | Telemetry is on. |

Two environment variables override all of this and always win:

| Variable | Effect |
|---|---|
| `GLIGHT_TELEMETRY=0` | Disables telemetry regardless of config. |
| `DO_NOT_TRACK=1` | Disables telemetry regardless of config. |

`GLIGHT_TELEMETRY=1` deliberately does **not** enable telemetry. An off-switch is
safe to honour from the environment; an on-switch is a way to turn collection on
for a machine — a CI image, a shared shell profile, an inherited Dockerfile —
whose owner never consented to it. Opting in happens through
`glight telemetry enable`, which writes your own consent file.

Two further environment variables can redirect **where** enabled telemetry is
sent: `GLIGHT_TELEMETRY_HOST` (default `eu.i.posthog.com`) and
`GLIGHT_TELEMETRY_TOKEN`. They exist for self-hosters pointing an enabled project
at their own instance, and they do nothing while telemetry is off — there is
nothing to redirect. Neither can turn collection on.

## What is sent

These are the only fields that can ever cross the network. The list is enforced
by `src/observe/event.js`, which builds the payload by iterating this catalog
rather than by iterating the event — so a field nobody has classified is
*dropped*, never sent. `tests/lint/telemetry-docs.test.js` fails the build if
this table and that catalog disagree.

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
| `error_kind` | The envelope's error taxonomy: `device`, `timeout`, `invalid_input`, `test_failed`, … |
| `exit_code` | The process exit code. |
| `dur_ms` | How long it took. |
| `session_id` | A random id regenerated every time the device daemon starts. Not persisted, not derived from your machine. |
| `tool` | The mobile-mcp primitive behind the verb, checked against a pinned allowlist. |
| `call_id` | A monotonic per-call counter minted by the daemon, scoped to one daemon lifetime — pairs `call.start` and `call.end`. |
| `stop_reason` | Why the daemon stopped: `idle`, `signal`, `shutdown`, `crash`, `explicit`, `engine_exit` (the device engine died under it). |
| `error_code` | A Node/libuv errno string such as `EACCES`, or one of Greenlight's own: `ELOCKED`, `ENGINE_CONNECT_TIMEOUT`, `ENGINE_EXITED`. |
| `crash_count` | Integer count of crash reports observed. |
| `msg_id` | A random per-event id used to deduplicate a re-sent batch. Never reused, so it cannot correlate two events. |
| `count` | An integer count, e.g. a batch size. |
| `http_status` | The HTTP status our own telemetry endpoint returned. |

## What is never sent

These fields exist in your **local** logs (`.glight/.logs/`) and are
permanently barred from the network path. `tests/lint/telemetry-redaction.test.js`
fails the build if any of them is reclassified.

| Field | Why it stays local |
|---|---|
| `run_id` | Agent-chosen; routinely names an unreleased feature. |
| `scenario_id` | Names the feature you are testing. |
| `app_id` | An unreleased product's package name. |
| `device_id` | A hardware identifier / serial. |
| `device_model` | Narrows a device to an individual tester. |
| `project_name` | Your project's name. |
| `pid` | No aggregate value, and a weak host correlator alongside a timestamp. |
| `message` | Free text; may embed labels, paths or typed input. |
| `hint` | Free text; may embed filesystem paths. |
| `path` | A filesystem path; leaks usernames and project layout. |

## How it is delivered

Verbs never talk to the network. Every `glight` verb ends by exiting, which tears
down a pending socket, so a verb that tried to POST would drop the event a large
fraction of the time and a verb that waited for one would add a network round
trip to every tap.

Instead a verb appends one line to `.glight/.logs/telemetry.spool` —
that line is the exact payload that would be uploaded, nothing more — and the
device session daemon uploads it during its idle window. `glight telemetry flush`
does it on demand. Nothing is retried forever: the spool is capped at 256 KiB,
at most three pending batches are kept, and failed uploads back off from one
minute to thirty.

The uploader re-reads your consent, uncached, before every upload, and the
daemon re-checks it at most once a second before it spools another line. A
flush stopped by a disable leaves what it had not sent in place, unsent;
`data.skipped` then gives the reason.

The spool sits in a directory that can be committed to the repository, so the
uploader treats it as untrusted. It applies the field list above to every
line it reads, and again just before the upload, so a line edited by hand or
checked in can never add a field. It never reads, appends to, renames or
deletes a spool that is a symlink or a hard link, or one inside a `.logs/`
directory that is a link or that another user owns, and it ignores a batch
over 1 MiB.

`glight telemetry flush` reports its outcome in two units: `sent` and `dropped`
count **events** (`dropped` events were permanently rejected by the endpoint
and will not be retried), while `kept` counts **batches** left for retry — the
next daemon drain or flush resends them — and `kept_events` counts the events
inside those batches. The envelope's `ok` says the verb ran; `data.ok` is the
flush's own verdict, false when events were dropped or a batch was kept.

Data goes to PostHog's EU cloud (`https://eu.i.posthog.com/batch/`) using their
plain HTTP capture API and a write-only public project token. No PostHog SDK is
installed; `glight` has no analytics dependency.

## Reading the queue yourself

```bash
glight telemetry status
cat .glight/.logs/telemetry.spool
```

The spool is plain NDJSON — one upload payload per line. If you disagree with
anything in it, `glight telemetry disable` and delete the file.

## The device engine's own telemetry

Everything above is about `glight`. To drive devices, `glight` runs mobile-mcp
(`@mobilenext/mobile-mcp`, pinned at 1.0.21), and mobile-mcp — not `glight` —
can report usage to its own maintainers:

- a PostHog event per device call (`tool_invoked` or `tool_failed`, carrying
  the tool name, duration and device counts);
- since mobile-mcp 1.0.5, a scarf.sh pixel fetched once per engine process, on
  its first device call.

Upstream, both are on unless `MOBILEMCP_DISABLE_TELEMETRY` is set. **`glight`
turns them off**: it starts the engine with `MOBILEMCP_DISABLE_TELEMETRY=1`,
for the same reason its own telemetry is opt-in. None of this goes through
`glight`'s spool. `glight telemetry status` reports the engine's state under
`data.engine`:

| `reason` | Meaning |
|---|---|
| `default_off` | You set nothing; `glight` passed `MOBILEMCP_DISABLE_TELEMETRY=1`. |
| `user_env` | You set `MOBILEMCP_DISABLE_TELEMETRY`; your value was passed through unchanged. |
| `kill_switch` | `GLIGHT_TELEMETRY=0` is set, so the engine is off whatever else you set. |
| `do_not_track` | `DO_NOT_TRACK` is set, so the engine is off whatever else you set. |

If you set `MOBILEMCP_DISABLE_TELEMETRY` yourself, `glight` passes your value
through as-is. mobile-mcp checks only whether the value is non-empty, so any
non-empty value (`1`, `0`, `false` alike) keeps its telemetry off, and only an
explicit empty string turns it back on. `GLIGHT_TELEMETRY=0` and `DO_NOT_TRACK=1`
win over that opt-in.

The engine lives inside the device session daemon, which inherits the
environment it was started with, so end the session before changing it:

```bash
glight session end
export MOBILEMCP_DISABLE_TELEMETRY=   # empty string: opt the engine back in
glight devices                         # the new daemon starts the engine with it
```
