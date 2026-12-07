---
title: "CLI Verbs Reference"
description: "Complete reference for every glight CLI verb - device actions, authoring, workspace, reasoning, sessions, and memory - with the uniform JSON envelope."
---

# CLI Verbs Reference

`glight` is a host-agnostic CLI for AI-driven mobile QA automation. Any AI coding agent drives a device through `glight` verbs; the verbs wrap the internal [mobile-mcp engine](mcp-tools.md), which talks to the real device or emulator. The agent is the brain (it decides *what*); the verbs are the hands (they perform deterministic actions).

This page catalogs every verb, grouped by category.

## The uniform JSON envelope

Every verb emits a single uniform JSON envelope on stdout so any agent can parse the outcome the same way:

- **Success:** `{ "ok": true, "data": …, "schema_version": "2.1" }` (plus an optional `hint`).
- **Failure:** `{ "ok": false, "error": { "kind": …, "message": … }, "hint": …, "schema_version": "2.1" }` (plus an optional `data`).

The canonical shape is `{ok, data, error, hint, schema_version}`. The envelope `schema_version` is currently `2.1`.

!!! note "The `--human` flag"
    Every verb accepts a global `--human` flag (default off). With it, `glight` renders a compact human-readable line instead of the JSON envelope. Leave it off when an agent is parsing output; turn it on for interactive terminal use.

!!! warning "RAW-output exception"
    Four verbs do **not** wrap their output in the envelope on success. `guide`, `schema`, `bootstrap`, and `memory show` print raw markdown/JSON verbatim, because the agent injects that text straight into its own context. (On failure they still emit the normal error envelope.)

## Error kinds and exit codes

The `error.kind` on a failure envelope maps to a process exit code:

| Result | `error.kind` | Exit code |
|--------|--------------|-----------|
| Success | — | `0` |
| Internal error | `internal` | `1` |
| Partial success | `partial` | `1` |
| Device / engine failure | `device` | `2` |
| Device call timed out (may have partially executed), or a `run` whose only failures are such timeouts | `timeout` | `2` |
| Invalid input | `invalid_input` | `3` |
| Target not found | `target_not_found` | `4` |
| Environment problem | `environment` | `5` |
| Test failed: a failed `assert`, a `run` with a failure that is not an engine timeout, or `result finalize` of a failed or errored run | `test_failed` | `6` |
| Run incomplete: `run` or `result finalize` of a run where nothing failed but something still needs the agent's verdict | `incomplete` | `7` |
| Cancelled | `cancel` | `130` |

Exit `6` means the tooling worked and the app under test did not: the failure envelope still carries the verdict or the full result in `data`, so read it the same way you would a success. Exits `1`–`5` mean `glight` itself, the device, or your input is the problem. They are not a verdict about the app, even when the envelope carries a run's `data` (a `run` that timed out, or one whose JUnit report could not be written).

---

## Device action verbs

These verbs drive the screen. Each accepts `--device <id>` to target a specific device.

!!! note "`--device` precedence"
    When resolving which device a verb runs against, the order is: explicit `--device <id>` **>** the persisted selection (`glight devices use <id>`) **>** `null` (the engine auto-selects when exactly one device is connected).

| Verb | Description |
|------|-------------|
| `glight elements` | List the platform-agnostic UI elements currently on screen |
| `glight screenshot <path>` | Save a screenshot to `<path>` |
| `glight tap --at <x,y>` | Tap at absolute coordinates |
| `glight type <text>` | Type text into the focused element |
| `glight swipe --direction <up\|down\|left\|right>` | Swipe in a cardinal direction |
| `glight press <button>` | Press a hardware button (`BACK`, `HOME`, `ENTER`, …) or a semantic action |
| `glight long-press --at <x,y> [--duration <ms>]` | Long-press at coordinates **(new in 0.21.0)**; `--duration` defaults to 1000 ms (since 0.40.7) and `data.duration` reports the value used |
| `glight double-tap --at <x,y>` | Double-tap at coordinates **(new in 0.21.0)** |
| `glight launch <appId> [--resume]` | Launch an installed app by package/bundle id. Restarts the app if it is running, so it opens on its initial screen; `--resume` brings a running app to the front in its current state instead **(new in 0.21.0; cold start by default since 0.34.0)** |
| `glight terminate <appId>` | Stop a running app by package/bundle id **(new in 0.34.0)** |
| `glight install <path>` | Install an app from a local `.apk` / `.app` / `.ipa` **(new in 0.21.0)** |
| `glight uninstall <appId>` | Uninstall an app by id **(new in 0.21.0)** |
| `glight open-url <url>` | Open a URL on the device — web (`https://…`) or deep link (`myapp://…`). To restore the engine's http(s)-only guard, `export MOBILEMCP_ALLOW_UNSAFE_URLS=0` and run `glight session end` ([#212](https://github.com/sh3lan93/glight/issues/212)) **(new in 0.21.0)** |
| `glight orientation <portrait\|landscape>` | Set device orientation **(new in 0.21.0)** |

!!! note "`elements --human` lists every element (since 0.43.10)"
    With `--human`, `glight elements` prints one line per element instead of a count: its index, type (`-` when unknown), text in quotes, `label="…"`, bounds and center. Text and label are left out when the element has none, and quotes or newlines inside them are escaped so each element stays on one line ([#425](https://github.com/sh3lan93/glight/issues/425)).

    ```text
    $ glight elements --human
    ok: 3 element(s)
      1. android.widget.TextView "Sign in" bounds=[40,120,360,168] center=200,144
      2. android.widget.EditText label="Email" bounds=[40,200,680,260] center=360,230
      3. android.widget.Button "Go" label="Submit form" bounds=[40,300,680,360] center=360,330
    ```

!!! tip "New in v0.21.0"
    Seven device verbs were added in **v0.21.0**: `long-press`, `double-tap`, `launch`, `install`, `uninstall`, `open-url`, and `orientation`.

!!! note "`launch` cold-starts by default (0.34.0)"
    `glight launch <appId>` stops the app, then launches it, so a scenario's `launch_app` step starts on the app's initial screen even when a previous run left the app open ([#255](https://github.com/sh3lan93/glight/issues/255)). It resets the screen, not app data — use the `app_state: "fresh_install"` precondition for that.

    - Default result: `{"launched": "<appId>", "cold": true}`. An app that is not running is simply started.
    - If the app cannot be stopped, the launch fails with a `device` error whose hint suggests `--resume`; nothing is launched.
    - `--resume` skips the stop and keeps the old behaviour: `{"launched": "<appId>", "cold": false}`. A scenario step asks for it with `"cold": false`.

    `glight terminate <appId>` stops the app on its own and returns `{"terminated": "<appId>"}`.

### Semantic actions (platform-agnostic mode)

In platform-agnostic mode, `glight press` also resolves **semantic actions** to per-platform mechanics at replay time:

- `press_back`
- `dismiss_keyboard`
- `grant_permission`
- `deny_permission`
- `clear_text` (new in 0.41.0; works in both modes)

An unresolvable semantic action fails honestly with a `device` error rather than a silent no-op. Hardware buttons (`BACK` / `HOME` / `ENTER`) keep their passthrough behavior.

A semantic press returns what was done in `resolved`: `{"pressed": "press_back", "resolved": {"platform": "android", "mechanism": "button:BACK", "verified": false}}`.

`resolved.verified` (new in 0.44.2) is on every semantic press and says whether the CLI saw the action take effect on screen:

| Action | `verified` |
|---|---|
| `clear_text` | `true`: it reports ok only after reading the field empty |
| `dismiss_keyboard` on iOS | `true` when the keyboard's keys were in the element list before the press and were gone after it; `false` when no keys were listed, so there was nothing to check (a Flutter app, whose keyboard is not in the element list, or no keyboard up) |
| `dismiss_keyboard` on Android, `press_back`, `grant_permission`, `deny_permission` | `false`: the input is sent and the screen is not read again |

`false` means "not checked", not "failed": look at the screen if the next step depends on the result.

`glight press dismiss_keyboard` on iOS presses ENTER; no key or app control is tapped. If the keyboard's keys are still listed 3 seconds after the press, the verb fails with a `device` error (exit 2). In `glight run` the step waits its own budget (`wait_config.timeout_ms`, capped by `--timeout-ms`) instead of the 3 seconds. A multi-line field takes ENTER as a new line; tap a control of the app that closes the keyboard instead.

`glight press clear_text` empties the focused text field. Tap the field first, then follow with `glight type <text>` to replace its text:

```bash
glight tap --at 540,320
glight press clear_text
glight type "new text"
```

It returns ok only after it has read the field back as empty, whether or not it had text. When no focused text field is visible it sends nothing and fails with a `device` error. See [clear_text fails](https://github.com/sh3lan93/glight/blob/main/TROUBLESHOOTING.md#-clear_text-fails) for the known limits.

---

## Author & verify verbs

Used to author scenario JSON, evaluate assertions, and assemble result files.

| Verb | Description |
|------|-------------|
| `glight validate <file> [--strict] [--expanded]` | Validate a scenario JSON file against the [scenario schema](schema.md), or a [subscenario](schema.md#subscenarios) file against the subscenario schema (a file with a `subscenario_id` and no `scenario_id`; see the note below); for a scenario, warns (or, with `--strict`, fails) on actions that cannot replay unattended and on broken references (duplicate step ids, dangling `after_step` or condition `step_id`, steps with no `target`, undeclared variables), and warns on `launch_app` steps that leave `cold` unset and on waits with no `wait_config`. With `--expanded`, a success also returns the document with every subscenario call expanded; see [the expanded document](#validate-expanded) |
| `glight subscenario list` | List the workspace's [subscenarios](schema.md#subscenarios): every top-level `*.json` file in `.glight/subscenarios/`, sorted by file name, with what a call to each needs. Read-only, and needs a workspace. Returns `{subscenarios}`; an empty list when the directory is missing or holds no `*.json`. An invalid file is listed with `valid: false` instead of failing the verb, so it exits `0` whatever the entries say. See [`subscenario list` entries](#subscenario-list) |
| `glight run <scenario> [--device <id> --run-id <id> --timeout-ms <ms> --update-references --judge <none> --junit <path> --html <path> --app-version <v> --environment <v>]` | Replay a scenario unattended, in one invocation: the precondition device actions, every step, and every assertion the CLI can decide, then finalize the [result file](result-schema.md). `--run-id` names the run (minted as `run_YYYYMMDD_HHMMSS` when omitted); `--timeout-ms` caps how long any one step waits; `--update-references` records each `screenshot_match` capture as its reference screenshot instead of comparing; `--judge` says who decides the agent-judged assertions (only `none` is accepted, and it is the default); `--junit` also writes the run as a JUnit XML report and `--html` as a self-contained HTML report (for each, the file's directory must exist; both may be given); `--app-version` and `--environment` are recorded in the result's [`metadata`](result-schema.md#metadata-object) (`unknown` when omitted), beside the device model and OS level the run reads from the device. Returns `{run_id, scenario_id, status, result_path, duration_seconds, steps, assertions, failed_step, failures, pending, junit_path, html_path, executor}`. Exits `0` passed, `6` `test_failed`, `7` `incomplete`, `2` `timeout` (the device engine did not answer in time: no verdict) |
| `glight suite <path...> [--include-tags <a,b> --exclude-tags <a,b> --fail-fast --device <id> --timeout-ms <ms> --update-references --judge <none> --junit <path> --html <path> --app-version <v> --environment <v>]` | Replay several scenarios unattended in one invocation, one after another on one device, and write one merged report per format. Each path is a scenario file or a directory; a directory contributes its top-level `*.json` files, sorted by name (subdirectories are not read). A file named twice runs once, at its first place. `--include-tags` keeps the scenarios carrying any listed tag, `--exclude-tags` drops those carrying any listed tag, and exclude wins. Each scenario is a plain `glight run` under its own run id; the other flags mean what they mean for `glight run`, and there is no `--run-id`. Returns `{status, duration_seconds, totals, scenarios, junit_path, html_path}`. Exits `6` if any scenario is `test_failed`, else `2` if any timed out (no verdict), else `7` if any is `incomplete`, else `0`. See [`suite` selection, policy and exit codes](#suite) |
| `glight assert <type> [--target --expected --operator --count --pattern --variable --permission --device --reference <path> --tolerance <n> --mask <x,y,w,h \| element description>… --update-references]` | Evaluate an assertion; mechanical types are decided by the CLI over the element list, `screenshot_match` is decided by the CLI against a [reference screenshot](assertions.md#screenshot_match), and the remaining visual types are deferred to the agent. A failed verdict exits `6` (`test_failed`) with the verdict in `data` |
| `glight result add-step --run-id --step-id --status [--scenario-id --attempts --screenshot --error-message --observation <type>:<message> --capture <name>=<value>]` | Append a step result to a run; `--observation` and `--capture` are repeatable. A record for a `--step-id` that `glight run` left `needs_agent` replaces that pending record in place and adds a `state_context` observation saying what the runner left to the agent; any other record appends. For a parent step left pending by one of its sub-steps, record the parent, not the sub-step. `--status` accepts `pass | fail | skipped | error` (and `passed`, `failed`, `skip`) and rejects anything else with `invalid_input` (exit `3`) |
| `glight result add-assertion --run-id --step-id --type --pass <true\|false\|pending> [--judge <agent\|none> --scenario-id --assertion-id --message --expected --actual --reference-screenshot <path> --actual-screenshot <path> --diff-screenshot <path> --similarity-score <0..1>]` | Record an assertion verdict against a step. `--reference-screenshot`, `--actual-screenshot`, `--diff-screenshot` and `--similarity-score` record a `screenshot_match` comparison; `glight assert screenshot_match` prints the exact command in its `hint`, with `--diff-screenshot` when the comparison wrote a diff image. `--pass pending` records the assertion as `needs_agent` (no verdict yet). `--judge` records who decided: `agent` with a `true`/`false` verdict, `none` with `pending` (implied when omitted). `--judge agent` with `pending` and `--judge none` with a verdict fail with `invalid_input` (exit `3`). A verdict for an `--assertion-id` that is `needs_agent` replaces it in place; `pending` for an id already decided fails with `invalid_input` |
| `glight result finalize --run-id [--scenario <path> --scenario-id --status --duration --app-version --device-model --api-level --environment --summary]` | Assemble the final [result file](result-schema.md) and auto-harvest memory. A [`metadata`](result-schema.md#metadata-object) flag left out keeps the value the run already recorded, else `unknown`. `--status` accepts `passed | failed | error | incomplete` and rejects anything else with `invalid_input` (exit `3`); omitting it derives the status from the recorded steps and assertions: `error` if any step errored, else `failed` if any step or assertion failed, else `incomplete` if any is `needs_agent`, else `passed`; skipped steps do not count. An explicit `--status` may equal the derived status or make the run worse (`failed`, `error`), never better: `passed` over a derived `incomplete`, `failed` or `error`, `passed` over a run with nothing recorded (unless `--scenario` names a scenario that declares no assertions), and `incomplete` with nothing pending are refused with `invalid_input` and nothing written. A run that finalizes as `failed` or `error` exits `6` (`test_failed`), and one that finalizes as `incomplete` exits `7` (`incomplete`), with the full result in `data`. `--scenario` checks every recorded step and assertion id, and the `scenario_id`, against that scenario file and records its SHA-256 in `executor` (covering every subscenario it reaches, which `executor.subscenarios` lists); a mismatch, or a file or reached subscenario that differs from the one the run recorded, fails with `invalid_input` and writes nothing. With `--scenario`, a run that would derive `passed` but never recorded a step or assertion the scenario declares finalizes `incomplete` (exit `7`) and lists them in `data.unrecorded` and the hint, and an explicit `--status passed` over it is refused |
| `glight result export --run-id <id> [--run-id <id>…] --format junit\|html [--out <path>]` | Render finalized result files as a report; read-only. `junit` is JUnit XML for a CI test reporter; `html` is one self-contained HTML page for a person to open (see [The HTML report](#result-export-and-html)). Returns `{format, path, suites, tests, failures, skipped}`, with the document in `data.xml` (junit) or `data.html` (html) when `--out` is omitted. Every assertion and every step is a test case, so `tests` counts both; a `needs_agent` assertion or step, a skipped step, and a step or assertion whose status the schema does not know are `<skipped>` test cases, not failures. The counts are the same for both formats. See [`result export` and JUnit](#result-export-and-junit) for the mapping |

!!! note "`run` outcomes and exit codes"
    `glight run <scenario>` needs a workspace and no agent. It makes every refusal before touching a device: an unknown `--judge`, a `--timeout-ms` that is not a positive integer, a `--junit` or `--html` path whose directory does not exist (or that names a directory), an invalid run id, and a scenario that is unreadable, schema-invalid, or fails `validate --strict` (for example one with an unsupported action) all fail with `invalid_input` (exit `3`).

    A run that reaches the device ends one of four ways, each with the same `data` keys and a finalized result file at `data.result_path`:

    - **Passed** (`ok: true`, exit `0`): every step ran and every assertion passed; `data.status` is `passed`.
    - **`test_failed`** (exit `6`): a step or an assertion failed, and at least one failure is not an engine timeout; `data.status` is `failed` or `error`. The runner stops at a failed step. `data.failed_step` is the first failed step (`null` when only an assertion failed) and `data.failures` lists each failed step and assertion with its message.
    - **`incomplete`** (exit `7`): nothing failed, but something still needs an agent: an [agent-judged assertion](assertions.md#mechanical-vs-agent-judged-assertions), a `screenshot_match` whose reference screenshot does not exist yet, or a step the runner cannot perform by itself. `data.pending` lists the undecided assertions as `{assertion_id, step_id, type}`, and the `hint` prints the commands that complete the run. In CI there is no agent, so treat `7` as not passed.

    - **`timeout`** (exit `2`): the device engine did not answer a call in time, and nothing else failed. This is not a verdict about the app. The runner stops at a step that timed out and records it `error`. An assertion that timed out is recorded `failed`, with a message that starts `assertion errored:`. So `data.status` is `error` or `failed`: read `error.kind` first. The call is not cancelled, so the step may have partly run. Run the scenario again under a new run id. On a slow host, set [`GLIGHT_TIMEOUT_SCALE`](#slow-hosts). `data.pending` can list assertions too; judge nothing until the run has a verdict.

    Any failure that is not an engine timeout makes the run `test_failed`, so a timeout never hides an app failure. That includes a failure an earlier run recorded under the same run id. `result finalize` on a timed-out run still exits `6`. A wait step that lapses (`timed out after N ms`) is an app failure, not an engine timeout. An engine that dies during a call also still ends the run `test_failed`.

    `data.steps` counts `{total, passed, failed, error, skipped, needs_agent}` and `data.assertions` counts `{total, passed, failed, skipped, needs_agent}`. A step or assertion whose status Greenlight does not recognise counts as skipped, as in the JUnit and HTML reports. With `--junit`, the report is written for all four outcomes and `data.junit_path` names it. It is the report `result export` renders for the run: a test case per assertion and per step, with durations, the scenario file, screenshot attachments, crashes, observations and the scenario's tags (see [`result export` and JUnit](#result-export-and-junit)); a `needs_agent` assertion is a `<skipped>` test case. With `--html`, the [HTML report](#result-export-and-html) `result export --format html` renders for the run is written the same way and `data.html_path` names it; `junit_path` and `html_path` are `null` when the flag is not given. If only a report cannot be written, the run fails with `environment` (exit `5`) and still carries the run's `data`, with that report's path `null` (the JUnit report is written first, so a failed HTML write leaves `junit_path` set). A path refused inside the project (a link on the way, for example) fails with the refusal's own kind instead. A timeout before the first step, while reading the device, also exits `2` (`timeout`), without the run's `data`: nothing ran and no result is written. It is an ordinary device failure, so `data` can carry the crash check's `crashes` and `unattributed`. Any other failure (`device`, exit `2`) is not a verdict about the app. See the [CI recipe](../faq.md#how-do-i-integrate-with-cicd).

<a id="suite"></a>

!!! note "`suite` selection, policy and exit codes"
    `glight suite <path...>` needs a workspace and no agent. Like `glight run`, it makes every refusal before touching a device: the options are checked as `glight run` checks them, then every selected scenario is loaded strict (`validate --strict`). One refusal refuses the whole suite and nothing runs; a scenario that cannot be read cannot be filtered by its tags either, so the load comes before the tag filter. A selection left empty after the tag filter fails with `invalid_input` (exit `3`).

    **Order and run ids.** The scenarios run in the order of the paths given, each directory's files by name. Each one gets a run id minted from the clock when it starts (`run_YYYYMMDD_HHMMSS`). If that id is already used by this suite, or a result file of that name exists, it moves forward one second until it is free, so two scenarios never share a result file. `GLIGHT_RUN_ID` does not name any scenario's run.

    **No reset between scenarios.** The suite does not stop the app between scenarios. A scenario's `launch_app` step is already a cold start, and its preconditions run as in `glight run`, so `glight suite a.json b.json` behaves like `glight run a.json` followed by `glight run b.json`.

    **Failure policy.** By default the suite goes on after a failed or incomplete scenario. With `--fail-fast` it stops after the first `test_failed` scenario (an `incomplete` one does not stop it). A scenario that timed out (the device engine did not answer: no verdict) always stops the suite, because the ones after it would only time out too. The scenarios a stopped suite never started are reported `not_run`; they are not failures.

    **`data`.** Every suite that reached the device carries the same keys:

    - `status`: `passed`, `failed`, `incomplete` or `no_verdict`, the exit kind below in words.
    - `duration_seconds`: the sum of the scenarios' own `duration_seconds`, not the wall-clock time of the invocation (device lookup and report writing are not counted).
    - `totals`: `{scenarios, passed, failed, incomplete, no_verdict, not_run}`, how many scenarios ended each way. A scenario that timed out counts as `no_verdict`, whatever status its result file records.
    - `scenarios`: one entry per selected scenario, in run order, each `{scenario_id, file, run_id, status, result_path, error_kind}`. `file` is the scenario path relative to the project root. `status` is the result file's status, or `not_run` with `run_id` and `result_path` `null`. `error_kind` is the kind `glight run` would have exited with for that scenario (`test_failed`, `incomplete`, `timeout`), `null` when it passed or did not run.
    - `junit_path`, `html_path`: the merged report's path, `null` when its flag is not given.

    **Exit code.** The suite exits with the strongest kind among its scenarios: `6` (`test_failed`) if any scenario failed; else `2` (`timeout`) if any had no verdict; else `7` (`incomplete`) if any still needs an agent; else `0`. An app failure outranks a timeout because it is the signal CI must not miss; a timeout outranks `incomplete` because no agent verdict can make that suite pass. `error.kind` is the same kind, and the `hint` points at `data.scenarios`. The `hint` carries only what applies to the whole suite (a result-store warning, a platform the device could not report, and for a suite stopped with no verdict the engine-timeout advice `glight run` gives), each once; a scenario's own hint is not repeated there. To get the commands that complete an `incomplete` scenario, run `glight result finalize --run-id <id> --scenario <file>` from the project root, with that scenario's `run_id` and `file`. A refusal before any device work exits `3` (`invalid_input`), or with the refusal's own kind for a path refused inside the project, and carries no suite `data`.

    **One merged report.** With `--junit` or `--html`, one report per format is written after the last scenario, covering every scenario that ran: the same document `result export` renders for those run ids (JUnit with one `<testsuite>` per scenario, HTML with its summary table on top). No per-scenario report is written. If a report cannot be written, the suite fails with `environment` (exit `5`) and still carries its `data`, with that report's path `null`.

<a id="subscenario-list"></a>

!!! note "`subscenario list` entries"
    For what subscenarios are and how a scenario calls one, see [Subscenarios](subscenarios.md).

    Each entry in `data.subscenarios` names the file it was read from. Its `id` is the file name without `.json`, and the file is read as a call to that id would read it, so `valid: true` means a scenario can call it.

    A valid entry:

    ```json
    {
      "id": "login",
      "file": "/path/to/project/.glight/subscenarios/login.json",
      "valid": true,
      "description": "Signs in with an email and password",
      "inputs": { "email": { "type": "string" }, "retries": { "type": "integer", "default": 2 } },
      "outputs": { "display_name": { "type": "string" } }
    }
    ```

    `description` is present only when the subscenario has one. `inputs` holds each input's `type`, and its `default` when it declares one (an input with no `default` is one a call must pass in `with`). `outputs` holds each output's `type`. Both are `{}` when the subscenario declares none.

    An invalid entry carries the reason a call to it would fail, as the error `glight validate` would report for that file:

    ```json
    {
      "id": "checkout",
      "file": "/path/to/project/.glight/subscenarios/checkout.json",
      "valid": false,
      "error": { "message": "subscenario failed schema validation", "hint": "See data.errors for the specific schema violations." }
    }
    ```

    A file is invalid when it is not valid JSON, fails the subscenario schema, has a `subscenario_id` other than its file name, has blocking warnings, has a file name that is not a subscenario id, or is a link. The entry carries the message and hint only: where the hint points at `data.errors` or `data.warnings`, run `glight validate <file>` on the file to see them. A `subscenarios/` directory that is itself a link is refused with `environment` (exit `5`), as every workspace read is, and nothing is listed.

!!! note "`validate` and replay warnings"
    Schema-valid is not the same as replayable, so `validate` also reports replay warnings in `data.warnings`, with a summarising `hint`. A scenario with nothing to report gets the bare `{"valid": true}`.

    Every warning has the shape `{code, action, path, message}`, plus `step_id` for steps. `path` is `steps[N]` (nested steps read `steps[N].sub_steps[M]`), `preconditions.device_actions[N]`, or `assertions[N]`; an assertion warning carries `assertion_id` instead of `step_id` and has no `action`. Warnings are listed in document order (steps, then preconditions, then assertions), and the `hint` counts them per code, for example `N step(s) leave an optional field unset; set it explicitly — see data.warnings`.

    | Code | Severity | Trigger | Under `--strict` |
    |---|---|---|---|
    | `unsupported_action` | blocking | The step or precondition uses an action the action catalog marks `unsupported`: no `glight` verb can run it, so it cannot replay unattended. | Fails with `invalid_input` and `data.valid: false` |
    | `launch_cold_implicit` | advisory | A `launch_app` step leaves `cold` unset and is not the scenario's first top-level step (any launch inside `sub_steps` counts). It restarts the app; set `"cold": false` to resume or `"cold": true` to confirm the restart, and the warning goes away. | Never fails |
    | `duplicate_step_id` | blocking | A step reuses an `id` already declared by an earlier step, anywhere in the tree (`sub_steps` included). Each repeat after the first is reported; the message names the first one's `path`. | Fails with `invalid_input` and `data.valid: false` |
    | `dangling_after_step` | blocking | An assertion's `after_step` is missing or names no step in the scenario (`sub_steps` included). | Fails with `invalid_input` and `data.valid: false` |
    | `missing_target` | blocking | A `tap`, `long_press`, `double_tap`, `wait_for_element`, `wait_for_element_gone`, `scroll_to_element` or `capture_value` step has neither `target` nor `target_pattern`, so there is no element to resolve. | Fails with `invalid_input` and `data.valid: false` |
    | `undeclared_capture_variable` | blocking | A step's `capture_to` or `condition.variable_name`, or an assertion's `variable_name`, is not a key of the root `variables` block (inside an expanded subscenario call, not a name the subscenario declares), or a `variable_value` condition or `value_matches_variable` assertion has no `variable_name`. Also a `${name}` in a call's `with` (the message names `with.<input>`) or a variable named in a call's `outputs` (the message names `outputs.<output>`) that the caller does not declare, and, inside a subscenario (a call, or a subscenario file), a `${name}` in a step's `value` or `target` or an assertion's text that the subscenario does not declare. A top-level scenario's `${name}` reads are not checked here; `glight run` fails a step that reads a variable with no value. | Fails with `invalid_input` and `data.valid: false` |
    | `dangling_condition_step` | blocking | A `previous_step_skipped` condition has no `step_id`, or its `step_id` is not a step that comes before it in document order (an unknown id, the step itself, or a later step). | Fails with `invalid_input` and `data.valid: false` |
    | `cross_scope_reference` | blocking | An assertion's `after_step` or a `previous_step_skipped` condition's `step_id` names a step in another scope of an expanded subscenario call: a caller naming a step inside the call (`sign_in.tap_submit`; anchor to the call step `sign_in` instead), or a step inside a call naming one outside it. | Fails with `invalid_input` and `data.valid: false` |
    | `missing_input` | blocking | A subscenario call's `with` leaves out an input the subscenario declares with no `default`. The message names the call step, the subscenario and the input. | Fails with `invalid_input` and `data.valid: false` |
    | `unknown_input` | blocking | A subscenario call's `with` passes a name the subscenario does not declare in `inputs`. | Fails with `invalid_input` and `data.valid: false` |
    | `input_type_mismatch` | blocking | A value in a subscenario call's `with` does not have its input's declared type: a literal of another type, exactly `"${name}"` naming a caller variable of another type, or any other string with a `${name}` for an input that is not a string. | Fails with `invalid_input` and `data.valid: false` |
    | `unknown_output` | blocking | A subscenario call's `outputs` maps a name the subscenario does not declare in `outputs`. | Fails with `invalid_input` and `data.valid: false` |
    | `output_type_mismatch` | blocking | A subscenario call's `outputs` maps an output to a caller variable whose declared type the output's does not fit (an `integer` output fits a `number` variable; nothing else crosses types). The message names the call, the subscenario, the output and the variable, with both types. | Fails with `invalid_input` and `data.valid: false` |
    | `missing_wait_config` | advisory | A `wait_for_element`, `wait_for_element_gone` or `wait_for_loading_complete` step has no `wait_config`, so it waits for the default timeout. Add a `wait_config` to make the wait explicit. | Never fails |

    Under `--strict`, a blocking warning fails `validate` with exit code 3 and the error message `scenario cannot replay unattended; see data.warnings`.

    **A subscenario file** (one with a `subscenario_id` and no `scenario_id`) is checked against the subscenario schema, then its file name must be `<subscenario_id>.json`, then its steps and assertions get the same warnings as a scenario's (a step or assertion may read any name declared in its `inputs`, `variables` or `outputs`), plus three of its own, all blocking:

    | Code | Trigger |
    |---|---|
    | `uncaptured_output` | An output in `outputs` that no step of the subscenario captures with `capture_to` and no call it makes returns through `outputs`; `path` is `outputs.<name>`. A step inside a call it makes captures the called subscenario's names, not its own. |
    | `name_clash` | A name declared in more than one of `inputs`, `variables` and `outputs`; reported at each repeat after the first, `path` `<block>.<name>`. |
    | `capture_into_input` | A step's `capture_to`, or a call's `outputs` mapping, names an input that is not also a variable or an output, overwriting the caller's value; the message names the field (`capture_to` or `outputs.<output>`). |

    A subscenario has no `--strict` mode to opt into, so `--strict` changes nothing for one: any blocking warning fails `validate` with exit code 3, the error message `subscenario has blocking findings; see data.warnings` and `data.valid: false`, and advisory ones come back on a success. A valid subscenario answers `{"valid": true, "kind": "subscenario"}`, plus `warnings` when there are advisory ones. A schema error fails with `subscenario failed schema validation` and `data.errors`, and a file name that does not match the id fails with `invalid_input` naming both.

<a id="validate-expanded"></a>

!!! note "`validate --expanded`"
    With `--expanded`, a successful `validate` also returns the document as the loader read it, with every subscenario call expanded: under `data.scenario` for a scenario, under `data.subscenario` for a subscenario file. It is the tree `glight run` executes and the one `result finalize --scenario` checks a run against, so an agent that runs a scenario step by step can read the ids to record from it. Without the flag the envelope is unchanged, and a failure never carries the document. `--strict` combines with it as before.

    In the expanded document, a call step keeps its authored fields and gains:

    - `sub_steps`: the called subscenario's steps, each id prefixed with the call's id, `<call_id>.<inner_id>` (`sign_in.tap_submit`). A call inside a subscenario is expanded the same way and prefixed again, so its steps read `<call_id>.<inner_call_id>.<inner_id>`.
    - `expansion`: `{ subscenario_id, sha256, inputs, outputs, types }`, the subscenario the call read, its hash, its declared inputs and outputs, and the type of each name a step inside the call may read.

    The called subscenario's assertions are appended to the root `assertions`, their `id` and `after_step` prefixed the same way (`sign_in.signed_in`). A document with no call comes back as authored.

!!! note "`assert screenshot_match` and reference screenshots"
    `glight assert screenshot_match --reference <path>` captures a stable screenshot (two identical consecutive frames) and compares it pixel by pixel with the reference screenshot at `<path>`, relative to the `.glight/` workspace directory. It needs a workspace, and fails with `environment` outside one.

    - `--tolerance <n>` (default `0.9`): the verdict passes when `similarity >= tolerance`, where `similarity = 1 − differing pixels / compared pixels`.
    - `--mask <x,y,w,h | element description>` (repeatable): exclude a region from the comparison, either as a rectangle in element-list coordinates or as an element description resolved to that element's bounds.
    - `--update-references`: record the current screen as the reference screenshot instead of comparing.

    A match exits `0`; a mismatch exits `6` (`test_failed`) and writes a diff image; a dimension mismatch fails naming both sizes (images are never resampled). A missing reference screenshot is not a failure: the verdict is `needs_agent` (exit `0`) with a hint to re-run with `--update-references` once the user confirms the screen is correct, or otherwise to record the assertion with `--pass pending`. `data` adds `reference_screenshot`, `actual_screenshot`, `similarity_score` and `diff_screenshot` (`null` when no diff image was written) to the usual verdict fields. See [screenshot_match](assertions.md#screenshot_match).

<a id="result-export-and-junit"></a>

!!! note "`result export` and JUnit"
    `result export` reads the [result files](result-schema.md) of the given runs and renders one JUnit document, the same one `glight run --junit` writes for its run. Each run is a `<testsuite>`, named by `scenario_id` (or the run id when it has none), with `time` from `duration_seconds`.

    | In the result file | In the report |
    |---|---|
    | Each entry of `assertion_results` | A `<testcase>` named by its `assertion_id`. `failed` carries a `<failure>`; `needs_agent`, and a status the schema does not know, a `<skipped>` whose message says which. Its `<properties>` hold `step_id`, `type` and `similarity_score` when recorded. An assertion has no duration, so no `time` |
    | Each entry of `steps_executed` | A `<testcase>` named `step: <step_id>`, for every top-level step: `passed` is an empty test case, `failed` and `error` carry a `<failure>`, a step with `needs_agent` and a `skipped` step carry a `<skipped>` whose message says which. `time` is `step_duration_ms` in seconds, when the step records one. Its `<properties>` hold `retried` and `retry_count`. Sub-steps are not test cases |
    | A step that failed or is pending inside a [subscenario call](schema.md#subscenarios) (the step is the call, or the call is among its `sub_steps`, at any depth) | One more `<testcase>`, right after the step's: the inner step it stopped at, named `step: <expanded id>` (`step: sign_in.tap_submit`), with a `call` property naming the innermost call it stopped in, the step's own `<failure>` or `<skipped>`, and the inner step's error and screenshot attachment. A passed or skipped step adds none, nor does one that stopped outside any call. The subscenario's assertions are ordinary assertion test cases, named by their expanded ids |
    | `executor.scenario_path` | The `file` attribute of the suite and of every test case |
    | A failed or errored step's `screenshot`; a failed assertion's `actual_screenshot`, `reference_screenshot` and `diff_screenshot` | One attachment line each in the test case's `<system-out>`, in that order (see below) |
    | `crashes`, `observations`, and a step's own `observations` text | Text lines in the `<system-out>` of the step test case whose `step_id` they name; those naming no step in the report go in the suite's `<system-out>` |
    | `run_id`, `status`, `metadata`, [`tags`](result-schema.md#root-level-fields) | The suite's `<properties>`; the tags are one `tags` property, joined by commas |

    An attachment line is `[[ATTACHMENT|<path>]]`, the form GitLab, Jenkins (JUnit Attachments plugin) and Allure pick up, with the path exactly as the result file records it. A failed step keeps its `screenshot: <path>` line in the `<failure>` body as well.

    A call is recognised by its entries alone: a step whose `sub_steps_executed` hold ids under its own (`sign_in.…`). The extra test case for a failed or pending call counts in `tests`, `failures` and `skipped`, so a report's totals can exceed the `glight run` envelope's step and assertion counts by one per such call; the envelope still counts the call as one step. A result with no call renders exactly as before.

    Any status other than `passed` reads red: a run with such a status and nothing failing recorded gets one `run status` failure, so a red run never reads green. An `incomplete` run with nothing pending recorded gets a `run status` `<skipped>` instead. A step's `error` is a `<failure>`, so `errors` is always `0`.

    **Counts changed with the richer report.** Reports used to hold a test case only for a failed, errored or pending step. Every step is now one, so `tests` rises by the number of passed and skipped steps and `skipped` by the number of skipped steps; `failures` is unchanged. A dashboard or threshold keyed on `tests` or `skipped` needs the new numbers. Tags reach the report only for runs finalized with a scenario (`glight run`, or `glight result finalize --scenario`) by a version that records them; `result export` renders what the result file holds and never reads the scenario.

    Only finalized runs export: an unknown run id, a run id containing a path separator, a file that is not JSON, a run that was never finalized, or a file that is not a result `result finalize` wrote for that run (a JSON value other than an object, or a different `run_id`) fails the whole export with `invalid_input` and writes nothing. The export exits 0 whatever the runs' outcome — it is a report, not a gate. It never modifies the result files.

<a id="result-export-and-html"></a>

!!! note "The HTML report"
    `result export --format html` renders the given runs as one self-contained HTML page, the same one `glight run --html` writes for its run. Each run has a header (scenario, run id, status, duration, tags, `metadata`, `executor`), then every top-level step (status, duration, retries, error, its screenshot), every assertion (status, type, step, `judged_by`, expected, actual, message; for a `screenshot_match`, the actual, reference and diff images and the similarity score), and the run's crashes and observations: each beside the step it names, the rest at the end of the run. With several runs, a summary table on top links to each one. It exports under the same rules as JUnit: only finalized runs, and the result files are never modified.

    - **Screenshots are embedded**, read from the paths the result file records (relative to the project root) and inlined as PNG data, so the file is a portable CI artifact on its own. An image that is missing, not a PNG, larger than 64 MB, or refused (a link inside the project is never followed) shows as "image unavailable" with the reason; the report still renders. A `screenshot_match` shows the diff image only when its result records `diff_screenshot`; older result files carry none.
    - **A subscenario call shows its inner steps** in the row of the top-level step it belongs to (the call itself, or a step whose `sub_steps` hold it), as a collapsible group, open when the run stopped inside that call: each inner step with its status, error and screenshot, under its expanded id. A sub-step that is not inside a call is not listed; its parent's row says which sub-step stopped it.
    - **It is classified as the JUnit report is**, so the counts match: a `needs_agent` step or assertion shows as pending, in its own colour, never as passed or failed. Only `passed` is green; any other status, or one the report does not recognise, reads red, and a red run with nothing failing recorded gets a `run status` row.
    - **Nothing in it can load or run.** The page has no script and no external URL, every value from the result file is escaped, and its Content-Security-Policy allows only inline styles and `data:` images, so it opens safely from an untrusted CI artifact.

!!! note "Run ids"
    `--run-id` names the run's file, `.glight/results/<run-id>.json`, so every `result` verb (`add-step`, `add-assertion`, `add-crash`, `finalize`, `export`) applies the same rule: the id must be a non-empty single path segment with no path separator and no NUL character. Anything else fails with `invalid_input` (exit `3`) before anything is read or written. The id doesn't have to match `run_YYYYMMDD_HHMMSS`: `ci-build-42` is accepted, `nightly/42` and `../x` are not.

!!! note "`result finalize` and memory"
    On finalize, `glight` auto-harvests typed observations into cross-session memory. This is best-effort: a memory failure never fails an otherwise-successful finalize — it folds into the envelope `hint` instead. See [Cross-Session Memory](../concepts/memory.md).

!!! note "A failed test exits non-zero"
    `glight assert` with a `pass: false` verdict, and `glight result finalize` of a run whose status is `failed` or `error`, return `ok: false` with `error.kind: "test_failed"` and exit `6`. The result is still recorded: `assert` puts its verdict (`type`, `mechanical`, `pass`, `needs_agent`, `message`) in `data`, and `finalize` writes the result file, harvests memory and puts the full result in `data`. `finalize` keys on the status it actually recorded, so a run finalized without `--status` that has a failed or errored step, or a failed assertion, also exits `6`; `data.status` tells `failed` from `error`. A `needs_agent` verdict from `assert` is not a failure and still exits `0`.

!!! note "An incomplete run exits 7"
    When nothing failed but an assertion was recorded with `--pass pending`, `glight result finalize` writes the result with `status: "incomplete"` and exits `7` (`incomplete`). The `hint` lists the pending assertion ids and the exact `glight result add-assertion … --judge agent` command for each, followed by the `glight result finalize --run-id <id> --scenario <path>` that completes the run, with the scenario's absolute path so it works from any directory. See [completing an incomplete run](result-schema.md#completing-an-incomplete-run).

---

## Workspace verbs

Scaffold and configure the `.glight/` workspace.

| Verb | Description |
|------|-------------|
| `glight setup [--mode aware\|agnostic]` | Scaffold `.glight/` (subdirs `scenarios/`, `screenshots/`, `results/`, `memory/`) and write `config.json` |
| `glight config get <key>` | Read a config value by dotted path |
| `glight config set <key> <value>` | Write a config value by dotted path. `config set engine <mobilecli\|legacy>` also clears the pinned device when the engine changes, since device ids differ between engines |
| `glight config unset <key>` | Remove a config value by dotted path; it then reads as its schema default, if any. `data` is `{key, removed, declared, default}`: `removed` is `false` (and the file is left as is) when the key was already absent, `declared` says whether `glight schema config` knows the key, and `default` is its schema default or `null`. `config unset engine` is a switch to the default engine, so like `config set engine` it clears the pinned device when the engine changes (adding `previous` and `device_selection_cleared` to `data`) |

The mode is chosen at setup and stored as `mode` in `config.json`: `--mode aware` → `platform-aware` (single-OS / OS-specific UI tests); `--mode agnostic` → `platform-agnostic` (one scenario runs across platforms such as Flutter / RN / KMP / CMP). Configs predating the field are treated as `platform-aware`. A new workspace without `--mode` gets `platform-aware`; re-running `setup` on an existing workspace keeps its mode unless `--mode` is given, and `data.mode_changed` is `{from, to}` when that switches it (else `null`).

### Migrating a 1.x workspace

| Verb | Description |
|------|-------------|
| `glight migrate` | Move a 1.x workspace, `.mobile-automator/`, to `.glight/`, and carry the rest of the project over to the 2.0 names. Run it once per project, from the project root or any directory below it; it takes no flags |

2.0 does not read a `.mobile-automator/` workspace: every verb that needs one fails `environment` and names this verb. `glight migrate` finds the project the way every verb does (it walks up from the current directory and stops at the repository root), then:

| What | What `glight migrate` does |
|------|----------------------------|
| The workspace folder | Renames `.mobile-automator/` to `.glight/`. Nothing inside is rewritten: scenarios, results, memory and `config.json` are the same bytes |
| Telemetry consent | Copies this project's entry from the 1.x per-user record (`mauto/telemetry-consent.json` in your config directory) to the 2.0 one. Other projects' entries are not copied, an entry already in the 2.0 record is never overwritten, and the 1.x file is left as it is |
| Host files | For each host that still has files 1.x `init` generated (`mobile-automator-<topic>` skills and commands, `mobile-automator.mdc`) or the 1.x `mauto` MCP server entry: writes what `glight init` writes for that host, then removes those 1.x files and the skill folders they leave empty. The `mauto` entry is removed from `.mcp.json` / `.cursor/mcp.json` only when it is exactly the one 1.x wrote; an entry you edited is left in place and the hint says so. A host with nothing from 1.x is not touched |
| `.gitignore` | Reports the lines that name `.mobile-automator` in `data.leftovers.gitignore`. Never edited |
| Environment | Reports the `MAUTO_*` variables that are set in `data.leftovers.env`, by name. They are no longer read, except `MAUTO_TELEMETRY=0`, which still turns telemetry off; the hint gives each new name and says which case applies |

On success `data` is:

```json
{
  "status": "migrated",
  "root": "/abs/project",
  "renamed": { "from": ".mobile-automator", "to": ".glight" },
  "consent": "copied",
  "host_files": { "written": [".claude/commands/glight-execute.md"], "removed": [".claude/commands/mobile-automator-execute.md"] },
  "leftovers": { "gitignore": [".mobile-automator/.session/"], "env": ["MAUTO_LOG_DIR"] }
}
```

`consent` is `copied`, `already_present` (the 2.0 record already has an entry for this project) or `absent` (neither record has one). Paths in `host_files` are relative to `root`. The hint always names the 1.x session daemon to stop (`pkill -f mauto-session-daemon`): 2.0 cannot identify one that is still running.

It is safe to run again. On a migrated project it succeeds with `renamed: null`, and `status` is `nothing_to_do` when the run changed nothing; leftovers are reported every time.

It refuses with `environment`, before touching anything, when:

- both `.mobile-automator/` and `.glight/` exist in the project (the message names both; keep one and run it again);
- there is no `.mobile-automator/` workspace at or above the current directory, up to the repository root;
- `.mobile-automator` is a symbolic link, is not a directory, belongs to another user or is writable by every user.

The folder is renamed first. If a later step fails (a malformed `.mcp.json`, a host path that is a symbolic link), the verb fails with that step's kind, the message says the folder is already moved, and `data` carries what was done plus `failed[]` (`{step, message}`). Fix the cause and run `glight migrate` again to finish.

It does not rename the old log file inside `.logs/`, stop a daemon, change `.gitignore` or unset a variable, and it does not handle the older visible `mobile-automator/` folder, which keeps its manual `mv` hint.

---

## Reasoning verbs

The agent pulls reasoning on demand. These verbs **print raw content on success** (see the RAW-output exception above), because the agent injects the text into its context.

| Verb | Description |
|------|-------------|
| `glight guide <topic>` | Print the workflow guide for a topic: `generate`, `execute`, or `setup` |
| `glight schema <name>` | Print a schema: `scenario`, `result`, `config`, or `subscenario` |
| `glight bootstrap` | Print the verb map and non-negotiable invariants |

---

## Agent integration verbs

Wire `glight` into a host AI agent.

| Verb | Description |
|------|-------------|
| `glight init --agent <claude\|cursor\|gemini\|copilot\|agents\|all>` | Install native Agent Skills (and host-specific slash-commands / rules / MCP entries) for the chosen host |
| `glight mcp` | Run the MCP prompts server (stdio) that exposes the workflows as prompts |
| `glight doctor` | Report whether this project's agent integration (what `glight init` installed) is missing or out of date. Always `ok`; `data.hosts[]` carries per-file status, `data.stale[]` names the hosts to refresh, and the hint gives the `glight init` command to run. `data.checks[]` reports what a 1.x install left behind (below) |

`doctor` also reports what a 1.x install left behind. It only reports: it never edits, removes or renames anything, and a leftover never changes `ok` or the exit code. `data.checks[]` always holds the four checks, in this order, each `{ name, status, message, found, fix }`. `status` is `pass` or `warn`; on `pass`, `found` is empty and `fix` is `null`; every `warn` is also spelled out in the hint.

| Check | `warn` when | `found` | Fix |
|---|---|---|---|
| `previous_workspace` | the project's workspace is still `.mobile-automator/` | `[".mobile-automator"]` | `glight migrate` |
| `previous_host_files` | a host file 1.x `init` generated still exists (`mobile-automator-<topic>` skills and commands, `mobile-automator.mdc`), or `.mcp.json` / `.cursor/mcp.json` still has the 1.x `mauto` server entry | `{ path, what: "file" }` per file and `{ path, what: "mcp_entry", edited }` per entry, paths relative to the project root; `edited` is `true` when the entry is not the one 1.x wrote | `glight migrate`, which writes the current files and removes these. An edited entry is left in place by `migrate`: remove it by hand. In a project with no workspace `migrate` has nothing to run on, so the fix given is to delete the files and run `glight init` |
| `previous_gitignore` | the project `.gitignore` has lines that name `.mobile-automator` | the lines, as written | change them to `.glight` |
| `previous_env_vars` | a `MAUTO_*` variable is set | `{ name, replacement, still_read }` per variable, by name only (a value is never printed) | rename the variable to `replacement`. `still_read` is `true` only for `MAUTO_TELEMETRY=0`, which still disables telemetry; every other old-named variable, and any other value of that one, is ignored |

In a project whose workspace is still `.mobile-automator/`, `doctor` inspects the directory that holds it, from any directory below it.

All five hosts get native Agent Skills (one per workflow topic: generate / execute / setup). Claude and Cursor additionally get slash-commands / project rules plus a `glight` MCP server entry (`{ "command": "glight", "args": ["mcp"] }`). `init --agent all` continues on error and returns one envelope with a per-agent ok/failed map in `data.agents[]`.

A successful `init` reports the canonical per-file record in `data.changes[]` (or `data.agents[].changes[]` for `--agent all`): one `{ path, status }` entry per owned file in write order, where status is `created`, `updated`, or `unchanged`. When a run refreshes a host that was previously installed, the envelope hint carries `refreshed N stale file(s) for <agent>`; a fresh install gets no hint.

---

## Device session verbs

Device verbs are backed by a single persistent mobile-mcp session daemon. These verbs manage that daemon and the device selection.

| Verb | Description |
|------|-------------|
| `glight session start [--device <id>] [--idle <ms>]` | Start the persistent session daemon (idempotent; returns `already_running: true` if alive) |
| `glight session status` | Report `{ running, reason, in_flight, device, log_path, engine, engine_source, resolved_engine, resolved_engine_source, timeout_scale, resolved_timeout_scale }` — `log_path` is reported whether or not a daemon is up; `reason` is `engine_exited` when a reachable daemon's device engine has died (it is shutting down and the next verb starts a fresh one), otherwise `null`. `engine` is the running daemon's device engine (`null` when none is up); `resolved_engine` is what the workspace `engine` key (or an exported `MOBILEMCP_LEGACY_ROBOT`) asks for — when they differ, the next device verb restarts the session on `resolved_engine`. `timeout_scale` is the running daemon's [timeout scale](#slow-hosts) (`null` when none is up); `resolved_timeout_scale` is what this environment asks for. When they differ, run `glight session end` to apply the new one |
| `glight session end` | Stop the daemon and wait until it has exited. A daemon still alive 35s after acknowledging (longer under a [timeout scale](#slow-hosts)) is terminated (`forced: true`). Fails with `kind: device` and the `pid` if the daemon cannot be stopped |
| `glight devices` | List connected devices/simulators (id / name / platform / state) |
| `glight devices use <id>` | Validate the id against the live list, then persist the selection |
| `glight devices clear` | Remove the persisted selection |

Which connection a verb that names a device (`--device <id>`, or a `devices use` selection) gets:

| Running session | Connection |
|---|---|
| None | A new session, pinned to the named device |
| Not pinned (`session start` without `--device`, or started by a verb that named no device, such as `glight devices`) | The session. Each call names the device and the session stays unpinned |
| Pinned to the named device | The session |
| Pinned to another device | One-shot, on the named device. Run `glight session end` to switch the session |
| Not pinned, started by a release before 0.43.0 | One-shot, until `glight session end` |

A verb that names no device uses the running session: its pin, or the only connected device when it is not pinned. Verbs on several devices at once through one session share its engine, so their calls wait for each other; for independent engines, use a workspace per device.

### Slow hosts

On a host where the device engine is slow, such as a hosted iOS CI runner, set `GLIGHT_TIMEOUT_SCALE` to a number from `1` to `10` (decimals allowed). It multiplies how long `glight` waits for the engine to start and to answer a call:

| Wait | Default | With `GLIGHT_TIMEOUT_SCALE=3` |
|------|---------|------------------------------|
| Engine start | 10 s | 30 s |
| Session daemon start | 15 s | 45 s |
| One device call through the session daemon | 25 s (the verb gives up at 30 s) | 75 s (90 s) |
| One device call on a one-shot connection | 60 s | 180 s |
| `glight session end` | 35 s | 85 s |

Absent or invalid means `1`. It does not change a scenario's own waits (`wait_config`, `--timeout-ms`). A running session daemon keeps the scale it started with, so run `glight session end` after changing it.

---

## Telemetry verbs

Anonymous usage telemetry, off by default. See
[Telemetry & Privacy](telemetry.md) for the exact field list and delivery
mechanics.

| Verb | Description |
|------|-------------|
| `glight telemetry status` | Report whether telemetry is on, what would be sent, and what is queued |
| `glight telemetry enable` | Turn on anonymous usage telemetry |
| `glight telemetry disable` | Turn off anonymous usage telemetry |
| `glight telemetry flush` | Upload any spooled telemetry now instead of waiting for the daemon |

---

## Memory verbs

Cross-session memory lives in `.glight/memory/`. There are three kinds across three files; only `app-knowledge` and `preferences` are agent-authored. See [Cross-Session Memory](../concepts/memory.md) for the full model.

| Verb | Description |
|------|-------------|
| `glight memory show [--kind <run-history\|app-knowledge\|preferences>] [--scenario <id>]` | Print memory as raw markdown (RAW-output verb) |
| `glight memory add <text> --kind <app-knowledge\|preferences>` | Record an agent-authored entry |
| `glight memory forget --kind <app-knowledge\|preferences> --match <substr>` | Remove agent-authored entries containing `<substr>` |

!!! note "run-history is machine-owned"
    `run-history` is auto-harvested on `result finalize` and is **not** a valid target for `memory add` / `memory forget`. Only `app-knowledge` and `preferences` are agent-authored.

---

## Related references

- [Test Scenario Schema](schema.md) — action and assertion structure that `validate` checks
- [Subscenarios](subscenarios.md) — what `validate`, `subscenario list`, `run` and `suite` do with subscenario calls
- [Test Result Schema](result-schema.md) — the file `result finalize` assembles
- [Cross-Session Memory](../concepts/memory.md) — how memory verbs and auto-harvesting work
- [Internal Engine (mobile-mcp)](mcp-tools.md) — the primitives `glight` verbs wrap

[← Back to Reference Index](index.md)
