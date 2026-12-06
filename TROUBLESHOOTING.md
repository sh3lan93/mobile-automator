# 🐛 Troubleshooting

## Setup Issues

### ❌ "Platform could not be detected"
- Ensure you're in the root directory of a mobile project
- `glight` supports: Android, iOS, Flutter, React Native, KMP, CMP
- If your project structure is non-standard, setup will ask you to specify manually

### ❌ "Package ID not found"
- **For Android:** Check `app/build.gradle` for `applicationId`
- **For iOS:** Check Xcode project or `Info.plist` for bundle identifier
- Setup will prompt you to enter it manually if auto-detection fails

### ❌ "Skills not installed"
- Skills are installed per host by `glight init`. Check that the skill files for your
  agent exist — e.g. `.claude/skills/glight-*/SKILL.md` for Claude Code,
  `.gemini/skills/glight-*/SKILL.md` for Gemini CLI, and likewise under
  `.cursor/skills/`, `.github/skills/`, or `.agents/skills/`.
- Re-run `glight init --agent <claude|cursor|gemini|copilot|agents|all>` to (re)install them.

### ❌ "no .glight/ workspace found" (exit 5)
- `glight` walks up from the current directory to the nearest `.glight/config.json`,
  stopping at the repository root (the directory holding `.git`). The hint lists every
  directory it checked.
- If the list stops short of your project, you are in a different repository (e.g. a
  submodule or nested checkout) — `cd` into the project that has the workspace.
- If no workspace exists yet, run `glight setup` from the project root.
- `session start` and `devices use` also fail this way: they persist the session
  daemon and the device selection under `.glight/.session/`, so they need
  a workspace to write into. The other device verbs run without one (one-shot
  connection, nothing written).
- Running `glight setup` in a subdirectory creates a *nested* workspace that shadows the
  ancestor one for everything run below it; `setup`'s hint warns when that happens.

### ❌ "found a 1.x workspace …/.mobile-automator/" (exit 5)
- The project was set up with `mobile-automator` 1.x. 2.0 renamed the workspace folder to
  `.glight/` and never reads the old one, so every verb that needs a workspace, and
  `glight setup`, stop here rather than start a second, empty workspace beside yours.
- Stop a daemon that 1.x left running (`pkill -f mauto-session-daemon`; 2.0 cannot find
  or stop it), then run `glight migrate` in the project. It renames the folder, carries
  the telemetry consent over and replaces the agent files 1.x `init` generated.
- `glight doctor` lists what is left afterwards: `.gitignore` lines that name
  `.mobile-automator` and `MAUTO_*` variables that are still set. It only reports them.
- "both .mobile-automator/ and .glight/ exist" from `glight migrate`: verbs already use
  `.glight/`. Keep the folder that has your scenarios, remove or rename the other, and
  run `glight migrate` again if the one you kept is the old one.
- The steps, and every old name with its new one, are in
  [Upgrade to 2.0](docs/guides/upgrade-to-2.md).

### ❌ "Refusing to use workspace path …" or "Refusing to use path …" (exit 5)
- Greenlight reads and writes `.glight/` only when every directory and file in it
  is real (not a symlink), owned by you, and inside the workspace. A checked-in
  workspace is untrusted input, so Greenlight refuses rather than follows (#345). The
  reason in parentheses says which rule failed.
- "Refusing to use path …" is the same check for a file Greenlight writes elsewhere in the
  project (#347). This covers the host files `glight init` installs (`.claude/`, `.cursor/`,
  `.gemini/`, `.github/`, `.agents/`, `.mcp.json`), a reference screenshot outside the
  workspace, and a report or screenshot path you name inside the project
  (`result export --out`, `run --junit`, `run --html`, `crash get --out`,
  `glight screenshot <path>`, #362). Every directory below the project root is checked, as well as the file itself.
  A path outside the project (for example `/tmp/r.xml`) is not checked.
- A project directory owned by root or writable by everyone (for example a `build/`
  a Docker container created) is refused too: `chown` it, `chmod o-w` it, write the
  report outside the project, or set `GLIGHT_TRUST_WORKSPACE_OWNER=1` for the owner case.
- The same checks cover the files Greenlight reads at a path you name (#363): the scenario
  `validate`, `run` and `result finalize --scenario` read, and a reference screenshot.
  Inside the project a link is refused, for example a committed
  `flows -> /elsewhere`. Outside the project the file is yours and is read as named.
  The run trace is read the way it was written: checked in `.glight/.logs/`,
  used as given in a `GLIGHT_LOG_DIR` anywhere else.
- `(symlink)` / `(escape)`: replace the link with a real directory or file. For
  example, `rm .glight/memory && mkdir .glight/memory`, or
  `rm .claude/skills && mkdir .claude/skills` before re-running `glight init`.
- `(foreign_owner)`: the path belongs to another uid. Fix it with
  `chown -R "$(id -u)" .glight`. In a CI container that runs as root over a
  checkout owned by another uid, set `GLIGHT_TRUST_WORKSPACE_OWNER=1` instead. It skips
  the owner check only, never the symlink checks, and only inside the checkout: a file
  outside the project (an `--out`, `--junit` or `--html` target, a `GLIGHT_LOG_DIR` outside the
  workspace, the telemetry consent file) must still be yours.
  For the session socket directory (the per-user `glight-<uid>` directory in the temp
  directory), remove it, and Greenlight recreates it 0700. Its owner or root may have to
  remove it. The override does not apply there.
- `(world_writable)`: `chmod o-w <path>`. Group-writable directories are fine.
- `(not_private)`: the session socket directory (`.glight/.session/`, or the
  per-user `glight-<uid>` directory in the temp directory) must be
  mode 0700. Run `chmod 700 <path>`. Greenlight never changes the mode of the fallback
  directory for you. `GLIGHT_TRUST_WORKSPACE_OWNER=1` does not apply to it.
- `(not_regular)` / `(not_directory)` / `(hardlink)` / `(too_large)`: delete the path and
  let Greenlight recreate it.

### ❌ "… .glight … owned by uid N" (exit 5)
- Before any verb runs, Greenlight vets the `.glight/` it finds (#346). It refuses
  one that is a symlink, owned by another uid, or world-writable, and a `config.json`
  that is a symlink. It does not fall back to a parent workspace. Verbs that need a
  workspace fail `environment`. Other verbs get no workspace,
  so a device verb runs one-shot with no daemon.
- Owner mismatch, such as `owned by uid 1001; you are uid 0`: run
  `chown -R "$(id -u)" .glight`. In a CI container that runs as root over a
  checkout owned by another uid, set `GLIGHT_TRUST_WORKSPACE_OWNER=1`. It skips the owner
  check only. It never skips the symlink or mode checks, and it never applies to the
  session socket.
- Symlink: replace the link with a real directory or file.
- World-writable: `chmod o-w .glight`.

### ❌ Device verbs pause ~15 s after upgrading
- After upgrading to 0.40.15 or later, a daemon started by an older version in the
  old `<tmpdir>/glight-<key>.sock` location is ignored. This only happens when the
  project path is too deep for a socket in `.glight/.session/`. The old
  daemon still holds the session lock, so each device verb waits about 15 s for a new
  daemon, then runs one-shot. It ends when the old daemon idles out (5 minutes) or
  after `glight session end`, which you need to run only once.
- For that 0.40.15 change, with the socket in `.session/` there is nothing to do: the first device verb
  tightens it to 0700 and finds the old daemon again.
- After upgrading to 0.40.18 or later, a daemon started by an older version no longer
  answers the client's handshake, wherever its socket is. Each device verb waits about
  15 s, then runs one-shot, until the old daemon idles out (5 minutes) or after
  `glight session end`, which you need to run only once.

### ❌ glight refuses to run on Windows
- **At install**, npm stops with:
  ```
  npm ERR! code EBADPLATFORM
  ```
  (newer npm prints `npm error code EBADPLATFORM`). `package.json` declares `os: ["darwin", "linux"]`,
  so npm refuses the install on Windows.
- **At runtime** (an install forced past that with `--force`, or a source checkout via `npm link`),
  every device verb and `session start|status|end` fails with an `environment` envelope, exit 5:
  ```
  glight's device session needs a POSIX host (macOS or Linux); "win32" is not supported
  ```
- **Why:** the session layer is POSIX-only. The daemon binds a Unix domain socket, and the CLI
  identifies and reaps it with `ps`, process-group kill and POSIX signals — none of which exist on Windows.
- **Fix:** install and run `glight` inside WSL2 (a Linux distribution). The device must be reachable from
  inside WSL — USB passthrough via `usbipd-win`, or `adb connect` to an emulator on the Windows side.
- Device-free verbs (`validate`, `schema`, `guide`, `bootstrap`, `init`, `setup`, `config`, `memory`,
  `result …`) still work on a forced Windows install; only verbs that need the device session are refused.
- **Note the two layers**: npm's refusal is the primary gate and it cannot carry the WSL2 hint (npm does
  not let a package customize `EBADPLATFORM`); the runtime envelope above is the secondary gate for
  installs forced past npm. Reaching the runtime error at all means you are on a forced or linked install.

---

## Device Connection Issues

### ❌ "No devices found"

First, ask `glight` what it can see:

```bash
glight devices              # lists connected devices/emulators
glight devices use <id>     # pin a specific device
```

If the list is empty, bring a device up:

**Android:**
```bash
# Check connected devices
adb devices

# Start emulator
emulator -avd Pixel_6_API_33
```

**iOS:**
```bash
# List available simulators
xcrun simctl list devices

# Boot simulator
xcrun simctl boot "iPhone 15 Pro"
```

Then re-run `glight devices` to confirm it now appears.

### ❌ "App not installed"
- The generate/execute workflows will offer to build and install
- Or install manually before running tests

### ❌ "mobilecli is not available or not working properly"

Every device verb fails with this message. The device engine (mobile-mcp
1.0.21) drives devices through `mobilecli`, a native binary installed as a
per-platform optional dependency (`@mobilenext/mobilecli-<os>-<arch>`). If
that package is missing — an install with `--omit=optional`, or some pnpm
layouts — the engine has nothing to run.

```bash
npm i -g glight-cli                     # reinstall WITHOUT --omit=optional
export MOBILECLI_PATH=/path/to/mobilecli      # or point at a working binary
glight session end                             # the next verb picks it up
glight devices
```

### ❌ Text-field labels are missing, or `elements` lists a hidden tab's content

On the default engine (`mobilecli`), Flutter apps on Android lose the label of
a `TextField` (and of a child that shares its parent's bounds) in
`glight elements`, and content from an offstage `IndexedStack` tab is listed as if it
were on screen. Fields cannot be targeted by their label, and a target such as
`Home` can match a tile on a hidden tab before the visible one. Other apps
that draw their own UI can show the same symptoms, but do not always. The
legacy engine hides offstage tab content on every Android version tested, and
recovers the labels from Android 16 / API 36. On API 35 or older (measured on
API 33, 34 and 35) its uiautomator dump carries no field label either, so
labels stay missing on both engines, though legacy still fixes the hidden-tab
content ([#251](https://github.com/sh3lan93/mobile-automator/issues/251),
upstream [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534)).
When `glight elements` shows these symptoms, switch the workspace to it — see
the next entry. On an iOS simulator the labels can be missing too: it depends
on the version of Flutter the app was built with (listed on
Flutter 3.35.6, missing on Flutter 3.47.7, [#440](https://github.com/sh3lan93/mobile-automator/issues/440),
the same upstream [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534#issuecomment-7422819546)), and
the legacy engine does not drive simulators, so target the field by
coordinates there. The gap on the default engine closes when the mobilecli that
Greenlight pins fixes mobilecli#534.

### ❌ Swipes, element lists or gestures behave differently after upgrading to 0.27

0.27 moved the device engine to mobile-mcp 1.0.5, which drives every device
through `mobilecli` instead of the previous robots (adb on Android, WDA +
go-ios on real iOS devices). Since 0.32 the workspace `engine` key selects the
previous robots — `mobilecli` (default) or `legacy`:

```bash
glight config set engine legacy                # clears the pinned device, prints a hint
adb -s <serial> shell pkill -f com.mobilenext.mobilecli.DeviceServer   # Android only
glight devices                                 # restarts the session on the legacy robot
glight devices use <id>                        # ids change between robots
```

The next device verb restarts a session daemon that is running the other
engine, so no `glight session end` is needed; `glight session status` reports
the running `engine` next to the `resolved_engine` the workspace asks for. On
Android, release the `mobilecli` agent first (see the "`uiautomator dump` is
killed" entry below), or the legacy robot's `elements` fails with `Cannot read
properties of undefined (reading 'node')`. `glight config set engine mobilecli`
switches back.

An exported `MOBILEMCP_LEGACY_ROBOT` overrides the key (`1` selects legacy,
any other value `mobilecli`), and `config set engine` warns when it does.
The engine reads that variable once per session daemon, so after changing it
run `glight session end` before the next verb.

Switching robots changes Android emulator ids (AVD name vs adb serial — see
the next entry), which is why `config set engine` clears a device pinned with
`glight devices use`. On an Android emulator in legacy mode, crash reports are
unavailable: they still go through `mobilecli`, which does not know the
adb-serial id. `glight crash list` and `crash get` fail `device` (exit 2) with
`The device engine's crash tools cannot find device "emulator-5554"` and a hint
to switch engines, and a failed device verb carries no `crashes` key ("could not
check"). The failure probe logs this once per verb at info
(`crash.probe_unavailable` in the event log), not as a warning on stderr.

iOS simulators use `mobilecli` either way. If the legacy robot behaves
correctly and the default does not, please report the difference — with the
verb, platform and both envelopes — on a
[new issue](https://github.com/sh3lan93/mobile-automator/issues/new) referencing
[#199](https://github.com/sh3lan93/mobile-automator/issues/199).

### ❌ `Device "emulator-5554" not found` after upgrading to 0.27

Every verb fails with this even though the emulator is running. The 0.27
engine lists Android emulators by AVD name (`Pixel_9_Pro`), while the legacy
engine (`engine: legacy` or `MOBILEMCP_LEGACY_ROBOT=1`) and releases before 0.27
used the adb serial (`emulator-5554`); each rejects the other's id. A device pinned with
`glight devices use` (or a `--device` in a script) from before the upgrade is
now unknown. Re-select it — iOS simulator UDIDs are the same either way:

```bash
glight devices                  # ids as the current engine sees them
glight devices use Pixel_9_Pro  # or pass that id to --device
```

### ❌ "failed to install agent" (iOS simulator)

The engine drives a simulator through an on-device agent (a "Device Kit"
app; that is the engine's agent, not your app under test). Since mobile-mcp
1.0.11 the engine installs it by itself on first use
([mobile-mcp#459](https://github.com/mobile-next/mobile-mcp/issues/459)),
which needs network and takes a few seconds. If that automatic install
fails, every device verb fails with a message like `Command failed:
…/mobilecli-… agent install --device <udid>` followed by `failed to install
agent: …`. Install it manually once per simulator (Greenlight's error hint prints
this command with your simulator's id filled in):

```bash
npx -y mobilecli@1.0.25 agent install --device <udid>   # udid from `glight devices`
```

### ❌ `uiautomator dump` is killed, Appium dies, or `elements` fails with "reading 'node'"

On Android, `mobilecli` pushes `/data/local/tmp/mobilecli.dex` (no package is
installed) and starts `com.mobilenext.mobilecli.DeviceServer` via
`app_process`. That server holds the device's single UiAutomation connection,
so while it runs `uiautomator dump` is killed (exit 137), Appium/UiAutomator2
sessions on that device are killed, and the legacy robot's `elements` fails
with `Cannot read properties of undefined (reading 'node')`.

Since mobile-mcp 1.0.7 the DeviceServer stops by itself when the host-side
`mobilecli daemon` exits, or after 30 idle minutes
([mobilecli#470](https://github.com/mobile-next/mobilecli/issues/470), partly
fixed). But that host daemon runs detached and outlives `glight session end`,
so right after a session on the default engine the device is usually still
held. Release it when you are done with Greenlight or before using another
UiAutomator tool — stopping the host daemon is enough, the DeviceServer then
exits on its own:

```bash
pkill -f 'mobilecli.* daemon'                                   # on the host
adb -s <serial> shell pkill -f com.mobilenext.mobilecli.DeviceServer   # or on the device
```

Or wait 30 minutes.

Since 0.43.8 a verb that fails with `Cannot read properties of undefined
(reading 'node')` carries this remedy in its error hint
([#422](https://github.com/sh3lan93/mobile-automator/issues/422)), in place of
the generic "Ensure a device or simulator is connected".

### ❌ `glight open-url myapp://…` fails with "Only http:// and https:// URLs are allowed"

The device engine only accepts non-web URLs when `MOBILEMCP_ALLOW_UNSAFE_URLS=1`.
Since 0.28.1 Greenlight sets that for the engine it spawns
([#212](https://github.com/sh3lan93/mobile-automator/issues/212)), so deep links
work by default. If you still see this error, `MOBILEMCP_ALLOW_UNSAFE_URLS` is
set to something other than `1` (e.g. `0`) in the environment the session
daemon started from. Unset it and restart the session — the variable is read
only when the daemon spawns its engine:

```bash
unset MOBILEMCP_ALLOW_UNSAFE_URLS
glight session end
glight open-url myapp://path
```

If the verb succeeds but the deep link opens nothing, no installed app has
registered that scheme — check the app's intent-filter (Android) or URL types
(iOS).

### ❌ "failed to start the device session daemon"

Device verbs share one background daemon per workspace. When it cannot start,
the verb waits out a 15s readiness window (longer under
[`GLIGHT_TIMEOUT_SCALE`](docs/reference/cli-verbs.md#slow-hosts)) and then falls back to a one-shot
connection — so the failure is often silent. The daemon writes everything it
knows, including uncaught exceptions with stack traces and mobile-mcp's own
output, to a log inside the workspace:

```bash
glight session status                          # reports log_path and session_id
tail -50 .glight/.session/daemon.log # raw daemon + mobile-mcp output
```

The log is appended across spawns. When a daemon starts and the log has reached
1 MiB, it rotates to `daemon.log.1`, so a crash loop cannot fill the disk.

The log also holds the engine output of one-shot connections, such as a verb
whose `--device` is not the one the running session is pinned to, or one that
names a device while an unpinned session from a release before 0.43.0 is still
running (`glight session end` replaces it). Each writer
starts with a banner: `=== glight daemon <time> pid=<pid> ===` for a daemon and
`=== glight one-shot <time> pid=<pid> ===` for a one-shot verb. A one-shot never
rotates the log, because a running daemon may still be writing to it. Without a
workspace there is no log, and a one-shot's engine output is discarded.

**There are two log artifacts, and they answer different questions.**
`.session/daemon.log` is raw process output — the daemon's own stderr plus the
mobile-mcp engine's own stderr (its tool invocations and device tooling), from
the daemon and from one-shot verbs — meant for a human to read top to bottom. `.logs/daemon.ndjson` is one JSON object per line, carrying per-call
latencies, timeout counts, mobile-mcp error kinds, and the daemon's lifecycle
events (`daemon.start`, `daemon.lock_conflict`, `daemon.connect_failure`,
`daemon.listen_failure`, `daemon.engine_exit`, `daemon.stop`, `daemon.crash`). It answers "how long
do taps take on this device", "how often does mobile-mcp time out" and "did the
daemon die and respawn mid-run" — none of which the raw log can. Both
rotate at 1 MiB with a single `.1` generation.

```bash
# What did the daemon do, most recent last?
cat .glight/.logs/daemon.ndjson

# Only the failures
grep -E '"level":"(warn|error)"' .glight/.logs/daemon.ndjson

# CLI and daemon on one timeline — both files carry an ISO `ts` and a `src`
jq -s 'sort_by(.ts) | .[]' .glight/.logs/*.ndjson
```

Every event from one daemon lifetime shares a `session_id`, so when a daemon
died and respawned mid-run the two lifetimes stay separable — and
`glight session status` tells you which one is live.

Within a lifetime, each device call carries its own `call_id`, and that is what
pairs a `call.start` to its `call.end`. Pair on `call_id`, never on
`session_id`: the daemon serves several sockets at once, so calls overlap and
finish out of order, and every call in the lifetime shares the one `session_id`.
A `call.start` whose `call_id` never appears in a `call.end` is a call that
never returned — correlate its `ts` against `daemon.log` to see what the engine
was doing.

```bash
# Calls that started and never returned (needs GLIGHT_LOG_LEVEL=debug — see below)
jq -s '(map(select(.event == "call.end") | .call_id)) as $returned
       | map(select(.event == "call.start" and (.call_id as $id | $returned | index($id) | not)))' \
  .glight/.logs/daemon.ndjson
```

`GLIGHT_LOG_LEVEL` (`silent|error|warn|info|debug`) raises the detail in both
logs; `call.start` is recorded at `debug`, so hung-call diagnosis needs it. One
catch: **the daemon captures its log level at spawn time.** Nothing can export
a variable into an already-running detached process, so setting the variable on
a later verb changes only that verb's own events. End the session first:

```bash
glight session end
GLIGHT_LOG_LEVEL=debug glight devices   # respawns the daemon at debug
```

To start clean, remove the session directory and re-run any device verb:

```bash
glight session end                    # ask a live daemon to stop
rm -rf .glight/.session     # clear a wedged socket/pidfile/lock
glight devices                        # respawns the daemon
```

### ❌ `session status` reports `reason: "engine_exited"`

The daemon is reachable but its mobile-mcp engine has died, so it can no longer
drive the device. It is already shutting itself down; the next device verb
starts a fresh session. The cause is in the engine's own output in
`.glight/.session/daemon.log`; the structured record is a
`daemon.engine_exit` event followed by `daemon.stop` with
`stop_reason: "engine_exit"` in `.glight/.logs/daemon.ndjson`.

### ❌ `session end` reported `forced: true`, or failed with a `pid`

The daemon acknowledged the shutdown but was still alive 35 seconds later
(longer when the daemon runs with a timeout scale) —
usually a device call that never returned, or an engine that would not exit.
`forced: true` means Greenlight terminated it. A failure with `pid` means it could
not be stopped (or could not be confirmed as this workspace's daemon, so it was
left alone): check it with `ps -p <pid>` and stop it with `kill -9 <pid>`. Its
stale lock and socket are cleaned automatically by the next session start.

A daemon's command line ends in `--workspace-key <key>`. The key is derived from
the project root and a random per-workspace secret in
`.glight/.session/marker.salt`, readable only by you, so another user
who runs `ps` cannot confirm a guessed path by hashing it. Leave that file in
place: the key is how `session end` recognises this workspace's daemon. Daemons
started by 0.28.0–0.35.0 end in `--project-root <root>` instead, and are still
recognised.

Daemons started by release 0.27 and earlier carry no marker at all, so
`session end` cannot prove one is this workspace's and never signals it,
whether or not it answers the shutdown. It fails with its `pid` rather than
reporting it stopped (it may still hold the workspace lock). Check it with
`ps -p <pid>`. If it is this workspace's daemon, stop it with `kill <pid>`; if
it is still alive a few seconds later, run `kill -9 -- -<pid>`, which reaches
its whole process group, engine included.

When Greenlight is installed inside your project (a devDependency or a
source checkout), Greenlight passes its daemon, the mobile-mcp engine and `mobilecli`
by paths relative to the project root, so none of their command lines show the
root either. One process Greenlight does not control still does: `mobilecli` starts
its own background `mobilecli … daemon start` by the binary's absolute path,
and that process stays up for up to 30 minutes after the session ends. If
other users on the machine must not see your project path, install
Greenlight globally (`npm i -g glight-cli`) so that path names no
project.

### ❌ A verb failed with "mobile-mcp did not finish initializing within 10000ms"

The engine started but never completed its MCP handshake. Nothing is left
running — the engine is terminated before the error is reported. The
structured record is `daemon.connect_failure` with
`error_code: "ENGINE_CONNECT_TIMEOUT"`. Check `daemon.log` for the engine's
own output.

If the host is only slow (a hosted iOS CI runner, for example), wait longer:

```bash
glight session end
GLIGHT_TIMEOUT_SCALE=3 glight devices
```

The bound scales, so with `3` the message reads 30000ms. The scale is a number
from 1 to 10; [the reference](docs/reference/cli-verbs.md#slow-hosts) lists every
wait it stretches.

### ❌ "the mobile-mcp call did not respond within …ms" (`error.kind: "timeout"`, exit 2)

The engine was running but did not answer one device call in time: 25000ms
through the session daemon, 60000ms on a one-shot connection, each times
`GLIGHT_TIMEOUT_SCALE`. `session daemon request timed out` is the same thing seen
from the verb. The call is not cancelled, so the action may still happen: look
at the screen before repeating it.

- **A one-shot verb:** check the screen, then run it again.
- **`glight run`:** the run ends `error.kind: "timeout"`, exit 2, when nothing else
  failed. That is not a verdict about the app, although `data.status` reads
  `error` or `failed`. Run the scenario again under a new run id: under the old
  one the earlier timeout stays recorded, and the run ends `test_failed`. If the
  run also has a failure that is not a timeout, it stays `test_failed`, exit 6.
- **It keeps happening:** the host is slow. Set the scale where `glight` runs, and
  end the session first, because a running daemon keeps the scale it started
  with:

  ```bash
  glight session end
  export GLIGHT_TIMEOUT_SCALE=3        # 1 to 10; anything else means 1
  glight session status                # timeout_scale, resolved_timeout_scale
  ```

A wait step that lapses (`timed out after N ms: …`) is not this: the engine
answered, and the element was not there.

### ❌ "engine returned zero elements after a successful launch"

Reported by `glight run` (and so by the sample-app E2E,
`sample-app/scripts/run-e2e.mjs`, which calls it) when a launch step
succeeded but the element list stayed empty for the whole wait. That is never "the target is missing" — no
target was looked for. It means one of:

- **The engine's element response changed shape.** A new mobile-mcp or
  mobilecli can return elements in a form the parser no longer reads; this
  is how #199 first looked like an app bug. Check that the installed
  `@mobilenext/mobile-mcp` is the version `package.json` pins and run
  `npm run test:integration` (`mobile-mcp-contract.test.js`).
- **The app did not render.** Take a screenshot (`glight screenshot /tmp/s.png`)
  and check `glight crash list`.

Run the harness with `E2E_ARTIFACTS_DIR=<dir>` to keep the failure screenshot,
the result file and `.session/daemon.log` for the run.

### ❓ "Element not found" — but did the app crash?

`glight` cannot tell you from the error alone: a missing element and a dead app
produce the same message. A failed device verb carries the answer in its
envelope, and you can ask directly:

```bash
glight crash list                  # scoped to the current device session
glight crash get <id> --out /tmp/crash.txt
```

Read the envelope carefully — `crashes: []` and no `crashes` key are different
answers. The empty array means the device was asked and reported none. A missing
key means `glight` could not ask: the device engine's crash helper was
unavailable, the lookup exceeded its 3-second budget, or there was no device
session to scope the reports against. In the last case, `glight session start`
first and re-run.

`crash get --out` writes only where the device engine writes its own files: the
project, the OS temp directory, or on macOS `/tmp` (#347). The project does not
count when it is your home directory or contains it. Any other path fails
`invalid_input` before the device is asked, and the hint lists the allowed
directories. A path inside `.glight/` is always allowed, under the
workspace rules above.

Structured detail for any of those is in the event log:

```bash
grep -E '"event":"crash\.' .glight/.logs/glight.ndjson
```

### ❌ `clear_text` fails

`glight press clear_text` (also a scenario step) empties the focused text field
and reports ok only after seeing it empty. Otherwise it fails with kind
`device` (exit 2):

- `no focused text field is visible`: nothing was sent. Tap the field and retry.
  On the default engine a Flutter field on Android (a debug build was tested)
  exposes neither its focus nor its contents, so this fails even with the field
  focused. So do fields in a Chrome page on Android, which the engine did not
  list at all.
- `N text fields report focus`: nothing was sent, or it stopped part-way. In a
  web page on iOS with no field focused, the engine reports every field as
  focused. Tap the field and retry.
- `Button "BACKSPACE" is not supported`: the legacy engine on Android has no
  delete key. Switch to the default engine with
  `glight config set engine mobilecli`.
- `the field holds 512 characters or more`: nothing was sent. On iOS the engine
  reports only the first 512 characters of a field.
- `the field was not seen empty`: the app may refuse or rewrite edits, or focus
  left the field. Read the screen before going on; some of the text may be gone.
  On Android each character is a key press, so when the app moves focus during
  a pass (one-digit code boxes, for example), up to 100 of them can delete
  in the field that got focus.

So a Flutter field holding text on Android cannot be cleared on either engine.
Not verified: Flutter on iOS, Flutter release builds, secure and multi-line
fields outside iOS web pages, and real iOS devices.

### ❌ `glight crash list` fails on an iOS simulator

On an iOS simulator, `glight crash list` can fail (kind `device`, exit 2) with
`The device engine cannot confirm the absence of crashes on an iOS
simulator`, and a failed device verb carries no `crashes` key. On macOS 27
hosts the engine's crash lookup returns nothing for a simulator even right
after the app crashed: its filter expects a field those simulator crash
reports no longer carry (upstream
[mobilecli#539](https://github.com/mobile-next/mobilecli/issues/539)). An
empty list there would be a false "no crash", so Greenlight reports "could not
check" instead. A list that does contain reports is returned as usual, and
Android and real iOS devices are unaffected.

Treat the crash status as unknown. To find out whether the app is still
running, look at the screen (`glight elements`, or `glight screenshot <path>`),
or read the simulator's crash reports on the host directly:

```bash
ls -t ~/Library/Logs/DiagnosticReports/*.ips | head    # newest first
```

### ❔ "Is Greenlight sending anything anywhere?"

Two separate answers: Greenlight's own telemetry, and the device engine's.

**Greenlight's own telemetry** is opt-in — nothing is sent unless you turned it on.

```bash
glight telemetry status                          # on/off, endpoint, exact field list
cat .glight/.logs/telemetry.spool      # every payload waiting to be sent
```

The spool is deliberately not named `*.ndjson`, so it stays out of the
`cat .glight/.logs/*.ndjson` merged-timeline recipe above — it is a
queue that gets renamed mid-flush, not part of the event log.

If it is growing and never draining, the daemon is not running (it is what
uploads) or the network is unreachable. `glight telemetry flush` drains it
synchronously and reports what happened. `glight telemetry disable` stops it
being written at all. A device session started by a release older than 0.40.16
keeps its old decision until it ends, so run `glight session end` after
disabling if one was running when you upgraded.

`reason: "not_consented_locally"` means the project's `config.json` opts in
but you have not run `glight telemetry enable` on this machine. Consent is
recorded per user, outside the repository
(`$XDG_CONFIG_HOME/glight/telemetry-consent.json`, else
`~/.config/glight/telemetry-consent.json`), so a committed opt-in turns nothing
on. Expect this reason on a fresh clone of a repository whose config opts in,
and in projects you opted in to before 0.40.16. Run `glight telemetry enable`
if you want telemetry on.

**The device engine** (mobile-mcp, which Greenlight runs to drive devices) has its
own telemetry, independent of the above: a PostHog event per device call
(`tool_invoked` / `tool_failed` — tool name, duration, device counts), and
since mobile-mcp 1.0.5 a scarf.sh pixel fetched once per engine process.
Upstream it is on by default; **Greenlight turns it off** by starting the engine
with `MOBILEMCP_DISABLE_TELEMETRY=1`. Check what the engine was handed:

```bash
glight telemetry status | jq .data.engine      # {"enabled":false,"reason":"default_off"}
```

If you set `MOBILEMCP_DISABLE_TELEMETRY` yourself, Greenlight passes it through
unchanged. The engine treats any non-empty value as "off", so only an explicit
empty string (`MOBILEMCP_DISABLE_TELEMETRY=`) opts it back in, and
`GLIGHT_TELEMETRY=0` or `DO_NOT_TRACK=1` still force it off. `reason:
"user_env"` means your value is in effect. The engine lives in the session
daemon, which keeps the environment it started with, so end it after a change:

```bash
glight session end
glight devices                                 # new daemon, new engine env
```

---

## Test Execution Issues

### ❌ "Test is flaky"
- Greenlight automatically detects and flags flaky tests
- Check the observations in the result report for root cause
- **Common causes:** loading delays, animations, network dependencies

### ❌ "duration_seconds looks wrong"

Since 0.26.0 that field is measured from the run trace rather than taken from
`--duration`, but only when the run had a trace. Check which:

```bash
jq '.measurements' .glight/results/<run_id>.json
```

- `"source": "trace"` — measured. If `duration_disagreement` is `true`, the
  agent's `--duration` and the clock disagreed; both numbers are in the file.
  That is a finding about the agent's estimate, not a bug in `glight` — the
  clock is authoritative and the disagreement is exactly the signal this
  feature exists to surface.
- `"source": "reported"` — no trace, so `--duration` was used verbatim. Almost
  always because `GLIGHT_RUN_ID` was not exported before the run, or was
  exported with a different value than the one passed to
  `glight result finalize --run-id`. This is 0.24.0's behaviour, unchanged.
- `"source": "none"` — no trace and no `--duration` either.
- `"trace_truncated": true` — the trace hit its 1 MiB cap, so the duration is a
  lower bound, not the run's full span.

`GLIGHT_RUN_ID` is what creates the trace in the first place — export it once,
before the first verb of the run, and every subsequent `glight` invocation
(device verbs via the daemon, `glight result` verbs via the `--run-id` they
already require) appends to the same file:

```bash
export GLIGHT_RUN_ID=run_20260911_120000
glight tap 100,250
glight result add-step --run-id "$GLIGHT_RUN_ID" ...
glight result finalize --run-id "$GLIGHT_RUN_ID" --duration 999
```

The trace itself is one JSON object per line, next to the other logs:

```bash
# Everything glight did during that run, in order
cat .glight/.logs/run-<run_id>.ndjson

# Just the failures, and any screenshots taken at them
jq 'select(.ok == false or .event == "screenshot.on_failure")' \
  .glight/.logs/run-<run_id>.ndjson
```

Run traces are **capped, not rotated**, and that is deliberate. Rotation
renames the file's beginning away once it grows past the cap — but the
beginning is where the measured duration starts, so a rotated trace would
report a three-minute run as forty seconds: a number that *looks* measured and
is simply wrong, which is worse than the self-reported figure it replaced. A
capped trace instead stops accepting new events at the 1 MiB mark and keeps
the true beginning, so `finalize` can still report an honest duration — it
just flags it as a lower bound via `trace_truncated`.

`glight result finalize` keeps the 20 most recent traces and deletes older ones
— pruning runs at finalize and nowhere else, and never deletes the trace it
just measured. A trace from a run several sessions ago may therefore be gone.

### ❌ "Screenshot mismatch"
- Check device differences (was reference captured on different device?)
- Check display settings (dark mode, font size)
- Review the similarity score - minor rendering differences are acceptable

---

## Scenario / Schema Issues

### ❌ "Scenario fails to validate"
- Run `glight validate <file>` to check a scenario JSON against the schema; the error
  envelope's `error`/`hint` fields point at the offending field.
- Print the current schemas with `glight schema scenario` / `glight schema result`.

### ❌ "Setup didn't complete properly"
- Re-run `glight setup` to (re)scaffold the `.glight/` workspace and config.
- Inspect the workspace config with `glight config get <key>` (the config lives at
  `.glight/config.json`).

---

## Tag Filtering Issues

### ❌ "Invalid tag format" error
- **Cause:** Tags must contain only lowercase letters, numbers, and hyphens (a-z0-9-), and be under 20 characters. Spaces, underscores, and uppercase letters are not allowed.
- **Fix:** Update your `scenario.json` file to fix the invalid tag (e.g. change `"Smoke_Test"` to `"smoke-test"`).

### ❌ Scenario doesn't show up in tag groups
- **Cause:** The scenario does not have a `tags` array in its JSON, or the array is empty.
- **Fix:** Manually add `"tags": ["some-tag"]` to the scenario's JSON file.

---

## Getting More Help

If you encounter an issue not listed here:
1. Check the [GitHub Issues](https://github.com/sh3lan93/mobile-automator/issues)
2. Review the [CLAUDE.md](CLAUDE.md) for architectural details
3. Open a new issue with:
   - Error message
   - Setup configuration (`.glight/config.json`)
   - Steps to reproduce
   - For anything device-related, the daemon log
     (`.glight/.session/daemon.log`) — it carries the stack traces
