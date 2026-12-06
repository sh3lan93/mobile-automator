---
description: "Frequently asked questions and troubleshooting for Greenlight - setup issues, device detection, test generation, and execution problems."
---

# FAQ & Troubleshooting

Comprehensive guide to common questions, issues, and solutions when using Greenlight.

## Table of Contents

1. [General Questions](#general-questions)
2. [Setup & Installation](#setup-installation)
3. [Test Generation](#test-generation)
4. [Test Execution](#test-execution)
5. [Integration](#integration)
6. [Performance & Optimization](#performance-optimization)
7. [Troubleshooting](#troubleshooting)
8. [Getting Help](#getting-help)
9. [Glossary](#glossary)

---

## General Questions

### What is Greenlight?

**Answer:** Greenlight is a host-agnostic `glight` CLI that lets **any** AI coding agent generate and execute mobile tests using natural language. Instead of writing tests manually in Appium, XCTest, or Espresso, you describe what you want to test in simple language; your agent drives the device through `glight` verbs (which wrap [mobile-mcp](https://github.com/mobile-next/mobile-mcp)) to author JSON test scenarios and replay them automatically.

**Key point:** It's NOT a direct testing tool like Selenium or Appium. It splits the work into a **brain** (your AI agent, which decides *what* to do) and **hands** (`glight` verbs, which perform deterministic actions). Any agent — Claude Code, Cursor, Gemini CLI, GitHub Copilot, OpenAI Agents, or any MCP-capable agent — can be the brain.

### How is Greenlight different from Appium/XCTest/Espresso?

| Aspect | Greenlight | Traditional Frameworks |
|--------|---|---|
| **Test Language** | Natural language descriptions | Code (Java, Python, Swift, Kotlin) |
| **Selector Strategy** | Visible text + role + coordinates | Hard-coded IDs/XPaths |
| **Wait Strategy** | Automatic with intelligent retries | Manual explicit waits |
| **Domain Knowledge** | Auto-detected from project | Embedded in test code |
| **Portability** | One scenario runs on Android & iOS | Per-platform test suites |
| **Learning Curve** | Minimal (describe in words) | Steep (framework-specific) |
| **Maintenance** | Scenarios are plain JSON | Manual test updates |
| **Test Speed** | Optimized for clarity, not performance | Optimized for speed |

### Do I need to write code?

**Answer:** No. Tests are described in plain English. Your agent converts them to JSON scenarios and drives the device through `glight` verbs. You never touch code unless you want to hand-edit a scenario.

**Example flow:**
```text
Natural Language: "User logs in with email and password"
↓
Generated JSON: scenario_login_happy_path.json
↓
Executed Automatically: Tap fields, type text, verify dashboard
```

### What platforms does Greenlight support?

**Answer:** Currently supported:
- ✅ **Android** (via mobile-mcp)
- ✅ **iOS** (via mobile-mcp)
- ✅ **Flutter** (Android & iOS cross-platform)
- ✅ **React Native** (Android & iOS cross-platform)
- ✅ **Kotlin Multiplatform (KMP)** (Android & iOS)
- ✅ **Compose Multiplatform (CMP)** (Android & iOS)

See our [examples](examples/index.md) for Android and iOS patterns.

### Does Greenlight run on Windows?

**Answer:** Not natively. There are two different "platforms" here: the **target** platform (the app under test — Android or iOS) and the **host** OS (the machine running `glight`). `glight` runs on macOS and Linux hosts; on native Windows npm refuses the install, because the device session relies on POSIX primitives that Windows does not have.

On Windows, install and run `glight` inside WSL2. Android apps developed on Windows are testable that way, as long as the device or emulator is reachable from inside WSL (see [Installation](getting-started/installation.md#windows-hosts-wsl2)). iOS testing needs a macOS host regardless.

### When should I use agnostic vs aware mode?

**Answer:** Choose **platform-agnostic** when your app ships to both Android and iOS from a shared codebase (Flutter, React Native, Kotlin Multiplatform, Compose Multiplatform) and you want a single set of test scenarios that run on either platform without modification.

Choose **platform-aware** when:
- Your project targets only one OS (pure Android or pure iOS native app)
- Your tests intentionally exercise OS-specific behaviour or UI patterns
- You have a legacy project already configured in aware mode and you don't need cross-platform portability

In practice: if you are using Flutter, React Native, KMP, or CMP, start with agnostic. For native Android-only or iOS-only apps, use aware.

### How do I choose a mode for a new project?

**Answer:** Set the mode when you scaffold the workspace with `glight setup`:

```bash
glight setup                 # platform-aware (default)
glight setup --mode agnostic # platform-agnostic
```

The chosen mode is stored as `mode` in `.glight/config.json` (read it back with `glight config get mode`). In agnostic mode, OS-shaped gestures become semantic actions — `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, `clear_text` — resolved to the right native primitive at runtime, so one scenario covers both platforms.

### What is the `$schema_version` field?

**Answer:** Every test scenario JSON file includes a `$schema_version` field as its first field: `"2.1"` for a new scenario, or `"2.2"` when it calls a [subscenario](reference/subscenarios.md). This enables version detection for schema evolution. All scenarios must include this field.

### Does the agent remember anything between sessions?

**Answer:** Yes. Greenlight keeps a small **cross-session memory** under `.glight/memory/`, so the agent gets smarter about *your* app over time instead of re-discovering the same quirks on every run. There are three kinds:

- **`run-history`** (`run-history.md`) — **machine-owned**. Auto-harvested on `glight result finalize`: typed observations (regression / flakiness / state context) are folded into a bounded rolling per-scenario summary. You don't edit this by hand.
- **`app-knowledge`** (`app-knowledge.md`) — **agent-authored** durable facts about the app (selectors, conventions, gotchas).
- **`preferences`** (`preferences.md`) — **agent-authored** testing preferences.

Inspect memory (prints raw markdown, not the JSON envelope):

```bash
glight memory show                              # everything
glight memory show --kind app-knowledge         # one kind
glight memory show --kind run-history --scenario login_happy_path
```

Add or remove agent-authored entries (only `app-knowledge` and `preferences` are writable — `run-history` is not):

```bash
glight memory add "Login button is labeled 'Sign in', not 'Log in'" --kind app-knowledge
glight memory forget --kind app-knowledge --match "Sign in"
```

Entries are exact-match de-duped and written under an advisory lock with atomic writes, so concurrent runs won't corrupt the files. The generate and execute workflows consult memory before work and save durable knowledge they learn.

### Can I use Greenlight with my existing tests?

**Answer:** Partially. If you have:
- **Appium/Espresso/XCTest tests** → No direct import, but use Greenlight for *new* tests
- **Custom test infrastructure** → Yes, Greenlight complements existing tools

Best approach: Run Greenlight alongside existing tests for new features.

---

## Setup & Installation

### How do I install Greenlight?

**Answer:** `glight` is published on npm:

```bash
npm i -g glight-cli      # exposes `glight` globally
```

Or run it ad hoc with `npx glight-cli <verb>`. To run unreleased changes, clone the repo and `npm install && npm link` instead.

Then, from your mobile project, wire it into your agent and scaffold the workspace:

```bash
cd /path/to/mobile-project
glight init --agent claude      # or: cursor | gemini | copilot | agents | all
glight setup                    # add --mode agnostic for cross-platform apps
glight devices                  # confirm a device is visible
```

See the [installation guide](getting-started/installation.md) for full details.

### How do I upgrade from mobile-automator 1.x?

**Answer:** Greenlight was called `mobile-automator` (command `mauto`) before 2.0, and 2.0 removed the old names with no alias or fallback. Upgrading takes three steps:

```bash
npm i -g glight-cli     # 1. install the new package
glight migrate          # 2. in each project: moves .mobile-automator/ to .glight/
glight doctor           # lists what is left to change by hand
```

Step 3 is renaming each `MAUTO_*` environment variable you set to `GLIGHT_*`. `glight migrate` also carries your telemetry consent over and replaces the agent files `init` generated under the old name. `glight doctor` reports, without changing anything, an old workspace folder, old agent files, `.gitignore` lines that name `.mobile-automator` and `MAUTO_*` variables that are still set. If a 1.x session daemon is still running, stop it with `pkill -f mauto-session-daemon`: 2.0 cannot find or stop it.

See [Upgrade to 2.0](guides/upgrade-to-2.md) for what `migrate` moves, copies and only reports, and the full table of old and new names.

### Setup failed. What do I do?

**Answer:** If `glight setup` fails:

1. **Check the error message** — Note what went wrong (e.g., a missing package ID, no detectable platform)
2. **Fix the issue** — Provide the value when prompted, or pass it explicitly
3. **Re-run `glight setup`** — It rescaffolds the workspace
4. **Verify completion** — Check that `.glight/config.json` was created (`glight config get mode`)

The workspace state lives entirely in `.glight/config.json`; there is no separate resume file to clean up.

### "Platform detection failed" — What should I do?

**Cause:** Your project structure doesn't match recognized patterns.

**Solutions:**
1. **Manually select your platform** when prompted
2. **Ensure build files exist:**
   - Android: `build.gradle` or `build.gradle.kts`
   - iOS: `Xcode.xcodeproj` or `.xcworkspace`
   - Flutter: `pubspec.yaml`
3. **Provide platform details manually** if auto-detection fails

**Example:** If setup can't detect iOS, you'll be prompted:
```text
Platform detection failed.
Supported: android, ios, flutter, react-native, kmp, cmp
Enter your platform: ios
```

### "Package ID not found" — How do I fix this?

**Cause:** Auto-detection can't find your app's package ID.

**Solutions:**

**For Android:**
- Check `app/build.gradle` for `applicationId`:
  ```gradle
  defaultConfig {
    applicationId "com.example.myapp"  // ← This one
  }
  ```
- Or check `AndroidManifest.xml` for `package` attribute

**For iOS:**
- Check Xcode project General tab > Bundle Identifier
- Or check `Info.plist` for `CFBundleIdentifier`
- Or check `${PROJECT_DIR}/project.pbxproj` for `PRODUCT_BUNDLE_IDENTIFIER`

When setup prompts, enter the full package ID (e.g., `com.example.app` for Android, `com.example.MyApp` for iOS).

### "Agent skills weren't installed" — Why?

**Cause:** `glight init` didn't write the Agent Skills into your host's skills directory, or the files it wrote came from an older `glight` and are now out of date.

**Solutions:**
1. **Run `glight doctor` first** — it lists each host installed in the project and whether any of its files are missing or outdated (`data.stale[]`), and its hint gives the exact `glight init` command to run. It also reports what a 1.x install left behind (`data.checks[]`), with `glight migrate` as the fix. `glight guide <topic>` shows the same problem as a "host integration out of date" notice at the top of its output.
2. **Re-run init for your agent** — `glight init --agent claude` (or `cursor | gemini | copilot | agents | all`)
3. **Check the skills directory** — Confirm the files landed in your host's skills dir:
   ```bash
   # examples per host
   ls -la .claude/skills/
   ls -la .cursor/skills/
   ls -la .gemini/skills/
   ```
4. **Verify the workspace config** — `glight config get mode` should return your mode
5. **For Claude Code / Cursor**, confirm `init` also wrote the command files and MCP entry:
   ```bash
   ls -la .claude/commands/ .mcp.json
   ```

---

## Test Generation

### How do I generate a test scenario?

**Answer:**
1. Ensure setup is complete: `.glight/config.json` exists
2. Confirm a device is visible: `glight devices` (pin one with `glight devices use <id>` if needed)
3. From inside your agent, launch the generate workflow:
   - **Claude Code:** `/glight-generate`
   - **Cursor:** ask in plain language (e.g. *"generate a login test"*)
   - **Any other agent:** `glight mcp` (MCP prompts) or `glight guide generate` + call verbs directly
4. Describe your test in natural language when prompted
5. Review the generated JSON in `.glight/scenarios/`

**Example prompt:**
```text
Describe the test scenario:
> User logs in with email and password, verifies dashboard loads
```

Generated: `.glight/scenarios/login_happy_path.json`

### "Element not found when generating" — What does this mean?

**Cause:** The agent couldn't find an element you described on the current screen.

**Solutions:**
1. **Check app state** — Ensure app is in the right state (logged out for login test)
2. **Be more specific** — Use visible text or position: "Blue login button in bottom right"
3. **Use element labels** — Reference the element's accessibility label if available
4. **Check if element exists** — Take a screenshot manually (`glight screenshot <path>`) to verify
5. **Use alternative references** — Describe location: "Button below password field"

### "Generator misinterpreted my intent" — How do I fix it?

**Answer:** You can edit the generated JSON directly:

1. **Review generated scenario** — Check `.glight/scenarios/`
2. **Edit JSON manually** — Fix targets, actions, assertions
3. **Validate schema** — Run `glight validate <file>` (see the [schema reference](reference/schema.md))
4. **Re-execute** — Run the execute workflow with the corrected scenario

**Common edits:**
- Adjust the target's visible text or role
- Add/remove assertions
- Adjust timeout values
- Add wait steps before actions

### Can I generate tests for multiple platforms?

**Answer:** Yes. If you set up in **platform-agnostic** mode (`glight setup --mode agnostic`), a single scenario runs on both Android and iOS — OS gestures resolve to the semantic actions at replay time.

In **platform-aware** mode, generate a scenario on each platform separately and mark the `platform` field (`"android"` or `"ios"`) to capture platform-specific behaviors.

### How do I parameterize tests (different data)?

**Answer:** Use the `variables` section in scenarios:

```json
{
  "variables": {
    "test_email": {
      "type": "string",
      "description": "Email used to log in",
      "value": "user@example.com"
    },
    "test_password": {
      "type": "string",
      "description": "Password used to log in",
      "value": "SecurePassword123"
    }
  },
  "steps": [
    {
      "id": "enter_email",
      "action": "type",
      "target": "email_input",
      "value": "{{test_email}}",
      "description": "Type the test email into the email field"
    }
  ]
}
```

For running with different values, manually edit the JSON or wire the values in from your CI pipeline.

### How do I reuse the same steps in several scenarios?

**Answer:** Put the shared steps in a **subscenario**: a file at `.glight/subscenarios/<subscenario_id>.json` with typed `inputs` and `outputs`, its own steps and, optionally, assertions. Each scenario calls it with one `run_scenario` step, passes inputs in `with` and maps outputs to its own variables in `outputs`. The calling scenario uses `"$schema_version": "2.2"`.

`glight validate` checks the subscenario file on its own and checks a scenario together with every subscenario it calls, before any device work. `glight run` and `glight suite` replay the calls unattended, and a suite never runs a subscenario as a test of its own. `glight subscenario list` shows the subscenarios a workspace has. See the [Subscenarios reference](reference/subscenarios.md) and the [how-to](examples/subscenarios.md).

---

## Test Execution

### How do I execute a test scenario?

**Answer:** From inside your agent, launch the execute workflow:

- **Claude Code:** `/glight-execute`
- **Cursor:** ask in plain language (e.g. *"execute the login scenario"*)
- **Any other agent:** `glight mcp` (MCP prompts) or `glight guide execute` + call verbs directly

The agent then:
1. **Selects a scenario** — from `.glight/scenarios/`
2. **Confirms the device** — uses the pinned/visible device (`glight devices`)
3. **Confirms app installation** — installs a named artifact if you gave one; otherwise builds it in platform-aware projects, or asks you to install it yourself in platform-agnostic projects
4. **Runs the test** — replays the scenario with `glight run`, then judges any assertion the CLI could not decide

No agent at hand? Run `glight run .glight/scenarios/<scenario>.json` yourself; see [How do I integrate with CI/CD?](#how-do-i-integrate-with-cicd) for the exit codes.

Results saved to: `.glight/results/<run_id>.json`

### "Step failed: Element not found" during execution

**Cause:** Element isn't on screen when the step tries to use it.

**Solutions:**
1. **Add explicit wait** — Insert a wait step before the action:
   ```json
   {
     "steps": [
       {
         "id": "wait_for_button",
         "action": "wait_for_element",
         "target": "button_id",
         "description": "Wait for the button to appear",
         "wait_config": { "type": "element_visible", "timeout_ms": 5000 }
       }
     ]
   }
   ```

2. **Verify app state** — Ensure app is in expected state before executing
3. **Check the target** — Verify you're using the element's visible text/role
4. **Increase timeout** — Slow devices may need longer waits
5. **Check the device engine** — If `glight elements` misses a text field's label or lists content from a tab that is not showing (common with Flutter on Android), run `glight config set engine legacy`. It hides inactive-tab content on every Android version tested, but recovers text-field labels only from Android 16 / API 36; not on API 35 or older (measured on API 33, 34 and 35) ([#251](https://github.com/sh3lan93/mobile-automator/issues/251))
6. **Look at the screen** — Run `glight screenshot <path>` to see what's actually on screen. To catch the screen changing later, pin it with a `screenshot_match` assertion against a reference screenshot (record the baseline once with `glight assert screenshot_match --reference <path> --update-references`):
   ```json
   {
     "assertions": [
       {
         "id": "verify_screen",
         "after_step": "wait_for_button",
         "type": "screenshot_match",
         "reference_screenshot": "screenshots/reference/login/verify_screen.png",
         "description": "Screen matches the expected baseline"
       }
     ]
   }
   ```

### "Assertion failed: Expected X, got Y"

**Cause:** Assertion condition wasn't met during test.

**Solutions:**
1. **Check assertion syntax** — Verify `expected_text`, `expected_value`, `expected_substring`
2. **Verify actual app data** — Manually check what value is displayed
3. **Handle dynamic content** — If value changes, use `text_contains` instead of `text_matches`
4. **Add debug screenshot** — Insert a capture step to see actual state:
   ```json
   {
     "variables": {
       "actual_title": { "type": "string", "description": "Captured title" }
     },
     "steps": [
       {
         "id": "capture_state",
         "action": "capture_value",
         "target": "title",
         "capture_to": "actual_title",
         "description": "Capture the current title"
       }
     ]
   }
   ```

### "Test timed out" error

**Cause:** Step took too long or app is hung.

**Solutions:**
1. **Increase timeout** — Default is 10s, try 15-30s:
   ```json
   {
     "id": "wait_for_loading",
     "action": "wait_for_loading_complete",
     "description": "Wait for loading to complete",
     "wait_config": { "type": "loading_complete", "timeout_ms": 30000 }
   }
   ```

2. **Check device state** — Is device frozen or unresponsive?
   ```bash
   glight devices      # confirm the device is still visible
   adb devices        # Android
   xcrun simctl list  # iOS
   ```

3. **Simplify steps** — Break into smaller scenarios
4. **Add intermediate waits** — Between rapid actions:
   ```json
   {
     "steps": [
       {
         "id": "wait_before_next",
         "action": "wait_for_loading_complete",
         "description": "Brief wait before the next action",
         "wait_config": { "type": "loading_complete", "timeout_ms": 2000 }
       }
     ]
   }
   ```

5. **Reduce app complexity** — Close other apps, reduce network load

### How do I debug a failed test?

**Answer:** Check the result JSON for detailed info:

```bash
cat .glight/results/run_20260301_143022.json
```

Look for:
- **`observations`** — AI insights about failure (flakiness, regression, state context)
- **`steps_executed`** — Which step failed and why
- **`assertion_results`** — Which assertion failed
- **`captured_variables`** — What values were captured
- **`screenshots`** — Screenshots of failure state

Example output:
```json
{
  "observations": [
    {
      "type": "flakiness",
      "message": "Step 4 failed due to loading indicator still visible",
      "suggestion": "Increase wait timeout or add explicit wait_for_loading_complete"
    }
  ],
  "steps_executed": [
    {
      "step_id": "tap_login",
      "status": "passed"
    },
    {
      "step_id": "wait_for_dashboard",
      "status": "failed",
      "error": "Element not found after 5 seconds"
    }
  ]
}
```

### Can I run tests in parallel?

**Answer:** Not yet, but you can:
1. **Run sequential scenarios** — Execute multiple scenarios one after another
2. **Use different test jobs** — Run tests in CI/CD on different devices
3. **Separate data** — Ensure tests don't share data between runs
4. **Use variables** — Parameterize tests to avoid conflicts

Parallel execution is on the roadmap.

---

## Integration

### How do I integrate with CI/CD?

**Answer:** Run the scenario with `glight run`. It replays a scenario unattended (no agent in the loop), decides every assertion the CLI can decide, writes the result file, and exits with the outcome, so the run's own exit code passes or fails the job:

```bash
#!/bin/bash
set -euo pipefail

SCENARIO=.glight/scenarios/login_flow.json

# Install glight
npm i -g glight-cli

# Confirm a device is visible (boot an emulator/simulator and install your app first)
glight devices

# Refuse a scenario that cannot replay unattended, before any device work
glight validate --strict "$SCENARIO"

# --junit and --html do not create the report directory
mkdir -p reports

# Replay the scenario; the exit code is the verdict
glight run "$SCENARIO" --junit reports/login_flow.xml --html reports/login_flow.html
```

To run several scenarios in one job, use `glight suite`. It takes scenario files and directories (a directory contributes its top-level `*.json` files, sorted by name), runs them one after another, and writes one merged report per format:

```bash
# Every scenario tagged smoke, except those tagged flaky; one JUnit and one HTML report
glight suite .glight/scenarios --include-tags smoke --exclude-tags flaky \
  --junit reports/suite.xml --html reports/suite.html
```

The suite exits with the strongest outcome among its scenarios: `6` if any failed, else `2` if any timed out, else `7` if any is incomplete, else `0`. It goes on after a failed scenario unless you pass `--fail-fast`, and it stops after a timeout; the scenarios it never started are `not_run` in `data.scenarios`. See [`suite` selection, policy and exit codes](reference/cli-verbs.md#suite).

The recipe assumes the `.glight/` workspace (`config.json` and `scenarios/`) is committed to your repository, so CI needs neither `glight init` nor `glight setup`. `glight run` fails with an `environment` error when it finds no workspace.

**Exit codes of `glight run`:**

| Exit code | Meaning | In CI |
|-----------|---------|-------|
| `0` | `passed`: every step ran and every assertion passed | Job passes |
| `6` | `test_failed`: a step or an assertion failed; the app under test is the problem | Job fails |
| `7` | `incomplete`: nothing failed, but an assertion still needs an agent's verdict, or a `screenshot_match` has no baseline yet | Job fails; there is no agent in CI to finish the run, so `7` is not a pass |
| `2` | `timeout`: the device engine did not answer in time and nothing else failed. Not a verdict about your app. (`2` is also `device`: no device could be driven) | Job fails; run the scenario again, or on a slow runner set [`GLIGHT_TIMEOUT_SCALE`](reference/cli-verbs.md#slow-hosts) |
| anything else | A tool, device, input or environment error, not a verdict about your app (see [error kinds and exit codes](reference/cli-verbs.md#error-kinds-and-exit-codes)) | Job fails |

No separate status parsing is needed: the result file and the reports are written for exit `0`, `6` and `7` alike, and for an engine timeout (`2`) once the first step started. The JSON envelope on stdout carries the same summary (`data.status`, `data.failures`, `data.pending`). After a timeout `data.status` reads `error` or `failed`, so tell it apart by the exit code or `error.kind`.

**Keeping a CI scenario deterministic:** a scenario whose assertions are all [mechanical types](reference/assertions.md#mechanical-vs-agent-judged-assertions) never ends `incomplete`. Agent-judged types (for example `visual_state` or `toast_visible`) are left `needs_agent`, which ends the run `incomplete`; keep them out of CI scenarios, or run those scenarios through your agent instead. `screenshot_match` is deterministic once its baseline exists: record it locally with `glight run <scenario> --update-references` when the screen is known to be correct, and commit the images under `.glight/screenshots/reference/`. Workspaces created by `glight setup` 0.40.3 or later track `screenshots/reference/` and still ignore the rest of `screenshots/`. For an older workspace, re-run `glight setup`: it upgrades a `.gitignore` you never edited and keeps the workspace's mode (since 0.40.10; on earlier versions pass the mode you use, `--mode <aware|agnostic>`). If you edited that file, replace `screenshots/` with `screenshots/*` and `!screenshots/reference/` yourself.

**CI/CD tips:**
- Boot an emulator/simulator (or connect a device) and install your app before `glight run`
- Run one `glight run` per scenario, each with its own `--junit` and `--html` files, or one `glight suite` for several scenarios with one merged report
- Point your CI's JUnit reporter at the report: every assertion and every step is a test case with its duration, and an assertion left `needs_agent` or a step that was skipped appears as a `<skipped>` test case
- Failure screenshots are attached: a failed step's screenshot and a failed `screenshot_match`'s actual, reference and diff images are `[[ATTACHMENT|<path>]]` lines in the test case's `<system-out>`, which GitLab, Jenkins (JUnit Attachments plugin) and Allure read. The paths are the ones in the result file, so archive `.glight/screenshots/` with the report
- The HTML report is for a person: open it from the build's artifacts to see every step and assertion, with the screenshots embedded in the file, so it needs nothing else archived beside it. An assertion left `needs_agent` shows as pending, never as passed. See [the HTML report](reference/cli-verbs.md#result-export-and-html)
- A scenario's [`tags`](reference/schema.md) are the suite's `tags` property (for example `smoke,p0`); use a tag to map a scenario to a case id in your test management tool
- Archive `.glight/results/` and the reports as CI artifacts, also when the run fails
- Leave `--human` off: the default JSON envelope is machine-readable
- Pass `--app-version` and `--environment` to record them in the result and the JUnit report; the device model and OS level are recorded for you
- To re-render a report from result files that already exist, use `glight result export --run-id <id> --format junit --out <path>` (or `--format html`)

### Can I use Greenlight with GitHub Actions?

**Answer:** Yes. This Android job boots an emulator, installs your app, replays one scenario with `glight run`, and uploads the JUnit and HTML reports whether the run passed or not. Replace the build step and the APK path with your own:

```yaml
name: Mobile Tests
on: [push]

jobs:
  android:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v7

      - name: Set up Node
        uses: actions/setup-node@v7
        with:
          node-version: '22'

      - name: Install glight
        run: npm i -g glight-cli

      # PLACEHOLDER: build (or download) your own app here.
      - name: Build the app
        run: ./gradlew assembleDebug

      - name: Create the report directory
        run: mkdir -p reports

      # Hardware acceleration for the emulator on GitHub-hosted Linux runners.
      - name: Enable KVM
        run: |
          echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules
          sudo udevadm control --reload-rules
          sudo udevadm trigger --name-match=kvm

      - name: Run the scenario on an Android emulator
        uses: reactivecircus/android-emulator-runner@v2
        with:
          api-level: 36
          arch: x86_64
          target: default
          disable-animations: true
          # Each line runs as its own shell command; a non-zero exit fails the step.
          script: |
            adb install app/build/outputs/apk/debug/app-debug.apk
            glight validate --strict .glight/scenarios/login_flow.json
            glight run .glight/scenarios/login_flow.json --junit reports/login_flow.xml --html reports/login_flow.html

      - name: Upload reports and results
        if: always()
        uses: actions/upload-artifact@v7
        with:
          name: glight-results
          path: |
            reports/
            .glight/results/
          if-no-files-found: warn
```

The job fails when `glight run` exits non-zero (`6` for a failed test, `7` for an incomplete run, `2` for an engine timeout; see the exit codes above), and `if: always()` keeps the upload step running in that case, which is when you need the report.

**iOS:** use a `macos-latest` runner instead of the emulator step: build your `.app` for the simulator, boot one with `xcrun simctl boot "<simulator name>"`, install the app with `xcrun simctl install booted <path to .app>`, then run the same `glight validate --strict` and `glight run … --junit` commands as plain `run:` steps.

---

## Performance & Optimization

### How do I make tests run faster?

**Answer:** Test execution speed depends on app, network, and device:

1. **Reduce waits** — Use shorter wait timeouts for fast-responding apps (e.g., `wait_config.timeout_ms` of `3000` instead of `10000`)
2. **Remove unnecessary assertions** — Only assert critical checks
3. **Optimize element selection** — Use unique, visible targets
4. **Test on faster device** — High-end device > low-end device
5. **Improve network** — Fast connection > slow connection
6. **Parallelize if possible** — Run multiple tests on different devices

**Benchmark:** Typical test scenario takes 10-60 seconds depending on app complexity.

### Are tests slower than manual testing?

**Answer:** Yes, typically 2-5x slower. Why?
- Screenshot analysis for agent-judged visual assertions
- Safe waits to avoid flakiness
- Detailed logging and assertions
- Result collection and reporting

**Trade-off:** Slower execution but:
- ✅ 100% reproducible
- ✅ Zero human error
- ✅ 24/7 availability
- ✅ Easy to scale to many tests

### How do I optimize for mobile devices with low memory?

**Answer:**
1. **Run tests individually** — Not in parallel
2. **Close background apps** on the device before a run to free memory

3. **Reduce screenshot resolution** — Configure in the workspace config
4. **Use lightweight assertions** — Text checks > visual analysis
5. **Close background apps** — Limit system load

---

## Troubleshooting

### "glight: command not found"

**Cause:** `glight` isn't on your PATH.

**Solutions:**
```bash
# Re-install globally
npm i -g glight-cli

# Check npm's global bin directory is on your PATH
echo "$(npm prefix -g)/bin"

# Verify
which glight
glight --help
```

### Device-Related Issues

**No device shown by `glight devices`:**
```bash
# Android: check ADB connection
adb devices
adb kill-server && adb start-server

# iOS: list simulators/devices
xcrun simctl list devices
```

Pin a specific device once it appears:
```bash
glight devices use <id>     # glight devices clear to unpin
```

### Device state seems stuck or stale

**Cause:** Device actions run through one long-lived session daemon (a persistent mobile-mcp process). If it wedged — verbs hang, target the wrong device, or return stale screen state — reset it.

**Solutions:**
```bash
# Check whether the daemon is alive, and where its output was captured
glight session status        # -> { running, reason, in_flight, device, log_path }
tail -50 .glight/.session/daemon.log   # stack traces live here

# Stop it (removes the socket/pidfile); it auto-restarts on the next device verb
glight session end

# Optionally start a fresh one explicitly
glight session start

# Re-confirm and re-pin the device
glight devices               # list connected devices/simulators
glight devices use <id>      # pin the intended one (glight devices clear to unpin)
```

Device precedence is: explicit `--device <id>` > persisted selection (`glight devices use`) > auto-selected lone device. If you have several devices attached, name one: with none named, a verb on an unpinned session fails rather than guess. A session that is not pinned serves whichever device a verb names; one pinned to another device does not, and the verb runs on its own one-shot connection ([details](reference/cli-verbs.md#device-session-verbs)). `session end` reports `stopped: true` only once the daemon process is gone; a daemon stuck in teardown is terminated and reported with `forced: true`.

### App Installation Failures

**"App not installed" error:**
1. **Check build succeeded** — Try building manually first
2. **Check device space** — Free up device storage
3. **Check ADB permissions** — For Android, authorize device
4. **Check app signing** — For iOS, verify signing certificate
5. **Clear previous install** — Uninstall old version first

### MCP / Automation Engine Issues

**"mobile-mcp not loading":**

mobile-mcp is pinned as a dependency of `glight` and resolved from `node_modules` at runtime — it is never fetched on the fly.

```bash
# Reinstall dependencies from the cloned repo
cd /path/to/mobile-automator
npm install

# Confirm the pinned engine is present
ls node_modules/@mobilenext/mobile-mcp

# Re-verify the device path end-to-end
glight devices
```

If you need a newer engine, bump the `@mobilenext/mobile-mcp` pin in the repo's `package.json` and re-run `npm install`.

### Connection & Network Issues

**"Connection timeout" or "Network error":**
1. **Check device connectivity** — Enable WiFi/USB debugging
2. **Check network speed** — Fast network needed for screenshots
3. **Check for proxy** — Configure if behind corporate proxy
4. **Restart device** — Sometimes helps with connectivity
5. **Use wired connection** — USB more stable than WiFi

### Memory & Performance Issues

**"Out of memory" or "Process killed":**
1. **Run one test at a time** — Not parallel
2. **Reduce screenshot resolution** — Smaller files
3. **Clear device cache** — Between test runs
4. **Close background apps** — Reduce system load
5. **Use smaller scenarios** — Fewer steps per test

### File & Path Issues

**"File not found" errors:**
```bash
# Re-scaffold the workspace if directories are missing
glight setup

# Check the workspace exists
ls -la .glight/
```

**"Permission denied":**
```bash
# Fix directory permissions
chmod -R 755 .glight/

# Fix file permissions
chmod 644 .glight/scenarios/*.json
```

---

## Getting Help

Still stuck? We're here to help:

- **[Guides](guides/index.md)** — Step-by-step walkthroughs
- **[Examples](examples/index.md)** — Real-world test scenarios
- **[Reference Docs](reference/index.md)** — Complete specifications
- **[GitHub Issues](https://github.com/sh3lan93/mobile-automator/issues)** — Report bugs or ask questions

---

## Glossary

| Term | Definition |
|------|-----------|
| **Scenario** | A test definition in JSON format describing steps and assertions |
| **Step** | A single action (tap, type, wait, etc.) in a test scenario |
| **Assertion** | A verification check that passes/fails based on app state |
| **Element** | A UI component (button, text field, list, etc.) targeted by visible text + role + coordinates |
| **Verb** | A `glight` command (`tap`, `type`, `swipe`, `assert`, …) that performs a deterministic action and emits the `{ok,data,error,hint,schema_version}` envelope |
| **MCP** | Model Context Protocol — standard for tool integration; `glight mcp` exposes the workflows as prompts |
| **Agent Skill** | A native skill `glight init` installs into a host's skills directory so the agent knows the generate/execute/setup workflows |
| **Mode** | `platform-aware` (default) or `platform-agnostic`, chosen at `glight setup` and stored in `.glight/config.json` |
| **Semantic action** | One of `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, `clear_text` — resolved to a native primitive at replay time (agnostic mode) |
| **Placeholder** | Template variable replaced when guide content is emitted (e.g., `{{app_package}}`) |
| **Precondition** | Setup actions required before a test runs |
| **Variable** | Named value that can be referenced in steps and assertions |

[Back to Docs →](index.md)
