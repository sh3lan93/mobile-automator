---
title: "Run mobile tests in CI: a GitHub Actions workflow guide"
description: "Copy a GitHub Actions workflow that boots an Android emulator, runs mauto with JUnit and HTML reports, and handles exit codes 0, 6, 7 and ANR dialogs."
---

# Run mobile tests in CI: a GitHub Actions workflow guide

A mobile E2E job has four jobs: boot a device, install the app, run the tests, and keep the evidence when the tests fail. `mauto run` and `mauto suite` are built for the third job. They replay saved scenarios with no agent, decide every assertion the CLI can decide, write a result file, and exit with a verdict code.

This page gives you a workflow to copy. It also explains the two things that most often break a first mobile CI job: assertions that still need an agent, and boot-time ANR dialogs on a freshly started emulator.

## The workflow

The job assumes an Android app built with Gradle and scenarios committed under `.mobile-automator/scenarios/`. Replace the build step and APK path; delete the workspace step if `.mobile-automator/` is committed.

```yaml
name: Mobile E2E

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  android:
    runs-on: ubuntu-latest
    timeout-minutes: 45
    env:
      GLIGHT_TELEMETRY: '0'
      MOBILEMCP_DISABLE_TELEMETRY: '1'
    steps:
      - uses: actions/checkout@v7

      - name: Set up Node
        uses: actions/setup-node@v7
        with:
          node-version: '22'

      - name: Install mauto
        run: npm i -g mobile-automator

      - name: Build the app
        run: ./gradlew assembleDebug

      - name: Create the report directory
        run: mkdir -p reports

      # Remove this step if .mobile-automator/ is committed.
      # Use the mode the scenarios were authored for.
      - name: Create the mauto workspace
        run: mauto setup --mode agnostic

      - name: Enable KVM
        run: |
          echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules
          sudo udevadm control --reload-rules
          sudo udevadm trigger --name-match=kvm

      - name: Run the suite on an Android emulator
        uses: reactivecircus/android-emulator-runner@v2
        with:
          api-level: 36
          arch: x86_64
          target: default
          profile: pixel_6
          disable-animations: true
          emulator-boot-timeout: 300
          # Each line runs as its own shell command.
          script: |
            bash ci/settle-emulator.sh
            adb install -r app/build/outputs/apk/debug/app-debug.apk
            for f in .mobile-automator/scenarios/*.json; do mauto validate --strict "$f"; done
            mauto suite .mobile-automator/scenarios --junit reports/suite.xml --html reports/suite.html

      - name: Upload reports and results
        if: always()
        uses: actions/upload-artifact@v7
        with:
          name: mauto-results
          path: |
            reports/
            .mobile-automator/results/
            .mobile-automator/screenshots/
          if-no-files-found: warn
```

`mauto suite` runs the selected scenarios one after another on one device. It accepts files or directories; a directory contributes its top-level `*.json` files, sorted by name. Use `--include-tags smoke` or `--exclude-tags flaky` to filter, and `--fail-fast` if you want the suite to stop at the first failed scenario. A timeout always stops it.

`mauto suite` also loads every selected scenario strict before any device work, so a scenario with an unsupported action or a broken reference refuses the whole suite. The explicit `validate --strict` loop is there to fail with a clear per-file error before the device step if you prefer that.

## Exit codes

| Exit | Meaning | CI action |
|---|---|---|
| `0` | Passed: every step ran and every assertion passed | Green |
| `6` | Test failed: a step or assertion failed, and the failure is not an engine timeout | Red; the app or the test is the problem |
| `7` | Incomplete: nothing failed, but something still needs an agent's verdict | Red; CI has no agent to finish it |
| `2` | Engine timeout: the device engine did not answer in time and nothing else failed | Red; rerun, or raise `GLIGHT_TIMEOUT_SCALE` on a slow runner |
| other | Tool, input, device, or environment error, not a verdict about the app | Red; read `error.kind` |

Exit `6` and exit `7` are different signals. `6` says the app under test failed. `7` says the suite is not agent-free. Do not map `7` to green because "nothing failed"; the run has no verdict yet.

`mauto suite` reports the strongest outcome among its scenarios: `6` if any failed, else `2` if any timed out, else `7` if any is incomplete, else `0`. A timed-out scenario counts as `no_verdict`, and the suite stops because the rest would likely time out too.

## The agent-free replay requirement

`mauto` has 27 assertion types. Only some of them can produce a verdict without an agent:

- **18 mechanical types** are decided by `mauto assert` over the element list. They include `element_exists`, `element_visible`, `element_text`, `text_contains`, `pattern_match`, `element_count`, `screen_title`, `has_accessibility_label`, and `permission_dialog_shown`.
- **1 type, `screenshot_match`,** is a pixel diff against a stored baseline. It is deterministic once the baseline exists.
- **8 types** return `needs_agent` with `pass: null` and make the run `incomplete` (exit `7`): `element_state`, `visual_state`, `color_style`, `alert_present`, `alert_text`, `toast_visible`, `keyboard_visible`, and `dark_mode_active`.

A CI scenario must use only the first two groups. `mauto validate --strict` checks schema validity, unsupported actions, duplicate step IDs, dangling references, and missing targets. It does not reject an agent-judged assertion, because that assertion is valid. You have to inspect the scenario or read the run's `data.pending` after a `7`.

For `screenshot_match`, record the baseline on a screen you know is correct:

```bash
mauto run .mobile-automator/scenarios/login.json --update-references
```

Then commit the images under `.mobile-automator/screenshots/reference/`. A `mauto setup` workspace from 0.40.3 or later tracks that directory and ignores the rest of `screenshots/`. A missing baseline is not a failure; it returns `needs_agent`, which is still exit `7` in CI.

## Reports

`--junit <path>` writes a JUnit XML report for the run or suite. Every assertion and every step becomes a test case. A `needs_agent` assertion, a skipped step, or a status the schema does not know appears as `<skipped>`, never as a pass. A failed step's screenshot, and a failed `screenshot_match`'s actual, reference, and diff images, are `[[ATTACHMENT|<path>]]` lines that GitLab, Jenkins, and Allure read. Archive `.mobile-automator/screenshots/` with the report so those paths resolve.

`--html <path>` writes one self-contained HTML page per run, or one merged page for a suite. Screenshots are embedded as data, so the file works as a standalone CI artifact. The page has no script and no external URL, and it is safe to open from an untrusted build artifact.

Pass `--app-version` and `--environment` if you want them recorded in the result metadata and the reports. The device model and OS level are read from the device.

## Boot-time ANR dialogs

A freshly booted CI emulator is not ready when `adb` says it is. On a loaded runner, System UI or the launcher can raise an "isn't responding" dialog in the first minute, and that dialog covers the app. Every scenario then fails at its first wait, and the failure message contains the dialog's text rather than anything about your app.

The Notesnook case study hit this in its first dispatch. Five of ten runs were lost to ANR dialogs, and the default engine was reported at 14.5% instead of its eventual 55/55. The study's `ci/settle-emulator.sh` addresses it in three steps:

1. Turn error dialogs off with `settings put global hide_error_dialogs 1`.
2. Answer "Wait" on any ANR dialog already showing, by reading its bounds from a UI dump and tapping the center.
3. Return only after a window that is not an ANR dialog has held focus for five consecutive checks, three seconds apart.

Save this as `ci/settle-emulator.sh` and make it executable:

```bash
#!/usr/bin/env bash
# Adapted from case-study/notesnook/ci/settle-emulator.sh.
set -u

timeout="${SETTLE_TIMEOUT:-180}"
stable_needed="${SETTLE_STABLE:-5}"
interval="${SETTLE_INTERVAL:-3}"
deadline=$((SECONDS + timeout))

adb shell settings put global hide_error_dialogs 1 || true

answer_wait() {
  adb shell uiautomator dump /sdcard/settle.xml > /dev/null 2>&1 || return 0
  local box
  box="$(adb shell cat /sdcard/settle.xml 2>/dev/null \
    | grep -o 'text="Wait"[^>]*bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' \
    | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | head -n 1)"
  [ -n "$box" ] || return 0
  local x1 y1 x2 y2
  read -r x1 y1 x2 y2 <<< "$(printf '%s' "$box" | tr -c '0-9' ' ')"
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2)) || true
}

stable=0
while [ "$SECONDS" -lt "$deadline" ]; do
  focus="$(adb shell dumpsys window 2> /dev/null | grep -m 1 'mCurrentFocus=')"
  if printf '%s' "$focus" | grep -q 'Not Responding'; then
    echo "settle: ANR dialog in focus: ${focus#*mCurrentFocus=}" >&2
    stable=0
    answer_wait
  elif [ -n "$focus" ] && ! printf '%s' "$focus" | grep -q 'mCurrentFocus=null'; then
    stable=$((stable + 1))
    if [ "$stable" -ge "$stable_needed" ]; then
      echo "settle: settled on ${focus#*mCurrentFocus=}" >&2
      exit 0
    fi
  else
    stable=0
  fi
  sleep "$interval"
done
echo "settle: the emulator did not settle within ${timeout}s" >&2
exit 1
```

The script is a harness fix, not a test fix. It does not make a real app failure pass. A device that never settles exits `1`, which should fail the job as a broken harness.

The other failure from that first dispatch was a race in the scenarios: they tapped a generated title before the editor had saved it. The fix was a `wait_for_element` on the title before the tap. That is the general pattern for flakiness in `mauto`: wait for the state you depend on instead of adding retries. The case study deliberately ran with retries off, because a retry would turn a flake into a pass and hide the flake rate.

## iOS on GitHub Actions

Use a `macos-latest` runner, build for the simulator, boot one simulator, install the `.app`, then run the same `mauto validate` and `mauto suite` commands as plain `run:` steps:

```bash
xcodebuild -project ios/MyApp.xcodeproj -scheme MyApp -configuration Debug \
  -sdk iphonesimulator -derivedDataPath build/ios CODE_SIGNING_ALLOWED=NO build
xcrun simctl boot "iPhone 16" || true
xcrun simctl install booted "build/ios/Build/Products/Debug-iphonesimulator/MyApp.app"
mkdir -p reports
mauto setup --mode agnostic
mauto suite .mobile-automator/scenarios --junit reports/suite.xml --html reports/suite.html
```

iOS simulators are the verified iOS target: CI drives them weekly, but those runs are not a required check. Real iOS devices are not verified by any CI job or recorded manual run. If your release gate needs real devices, plan for that gap explicitly. See [iOS support and verification](../reference/ios-verification.md).

## Keep the job honest

- Archive results and reports even when the job fails; that is when you need them.
- Do not retry a `6` to get green. A retry is a new run and a new result, and a flaky pass is still a flake.
- Keep agent-judged assertions out of the CI suite, or run a separate agent-in-the-loop job and accept that it is not deterministic.
- Pin the `mauto` version for reproducible results. The CLI, envelope, schemas, and exit codes are covered by the [stability promise](../reference/stability.md); generated host files are not.
- Run with telemetry off in CI, as the workflow does. `GLIGHT_TELEMETRY=0` and `MOBILEMCP_DISABLE_TELEMETRY=1` are the explicit switches.

## Related pages

- [CLI Verbs](../reference/cli-verbs.md) for `run`, `suite`, report flags, and exit codes.
- [Assertion types](../reference/assertions.md) for the 18/1/8 split.
- [Notesnook case study](../case-studies/notesnook.md) for the ANR and flakiness evidence.
- [React Native test automation](../react-native-test-automation.md) and [Flutter automated testing](../flutter-test-automation.md) for app-specific examples.
- [Stability promise](../reference/stability.md) for what version pinning guarantees.
