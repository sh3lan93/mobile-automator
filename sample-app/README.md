# Sample Shop

A deterministic Flutter e-commerce **fixture** for the Greenlight CLI. It is **not** a user-facing product — it exists so contributors and CI can drive `glight` end-to-end against a stable target. See PRD: https://github.com/sh3lan93/mobile-automator/issues/44

## Which app is for what

- **Sample Shop** (this app) is a deterministic Flutter fixture with no network. The CI E2E drives it.
- **Reel Tracker** in [`../showcase-app/`](../showcase-app/) is for trying Greenlight yourself on a realistic app with live data, on Android and iOS. Follow its [walkthrough](../showcase-app/README.md#walkthrough).

## Why it exists

The CLI had zero automated coverage of the real mobile-mcp execution path. This app is the known-good target the real-device E2E drives in CI.

## Local setup

1. Install Flutter (stable). This app pins the Flutter minor in `pubspec.yaml` (`environment.flutter`) and `.fvmrc`. With [fvm](https://fvm.app): `fvm install && fvm use`.
2. `cd sample-app && flutter pub get`
3. Run on an Android emulator: `flutter run`
4. Tests: `flutter test` · Analyze: `flutter analyze` · Build: `flutter build apk --debug`

## Accessibility-ID convention

Every interactive widget also carries a stable `Semantics` id in the form `{screen}_{role}_{name}` (snake_case), for example `bottom_nav_home` or `cart_button_checkout`. These ids are for tools that select by OS element id. **Greenlight scenarios must not use them**: agnostic mode targets what a user can perceive — on-screen text and accessibility labels — and `tests/lint/e2e-agnostic.test.js` fails the build if a scenario in `scenarios/` names one.

## The real-device E2E

`scripts/run-e2e.mjs` runs the scenarios in `scenarios/` against this app by driving the **shipped `glight` CLI** — the same binary a user installs, nothing else. In CI (`.github/workflows/sample-app-e2e-android.yml`) that binary is the packed npm tarball, installed into a temp prefix, and the job runs once per device engine (`mobilecli` and `legacy`, a matrix with `fail-fast: false`) on an API 36 emulator — the lowest level where the legacy engine recovers the text-field labels the legacy leg exists to prove (measured: none on API 33, 34 or 35; see [TROUBLESHOOTING.md](../TROUBLESHOOTING.md#-text-field-labels-are-missing-or-elements-lists-a-hidden-tabs-content)).

For each run the harness:

1. creates a scratch project, runs `glight setup --mode agnostic`, selects the device engine with `glight config set engine <E2E_ENGINE>` (and checks `glight session status` resolves it from config), copies the scenarios in and checks each with `glight validate --strict`;
2. runs each scenario with one `glight run <file> --run-id <id> --junit <path>` — the shipped runner executes every step, resolves every target and decides every assertion, so a green job proves `glight run` itself on that engine;
3. treats a failed run (`test_failed`, exit 6) and an incomplete one (`incomplete`, exit 7: something needed an agent) as answers rather than tool errors, and classifies from the run data in that envelope — `status`, `failed_step`, `failures`, `pending`, the contract a CI job reads. An incomplete run is not a pass; a run that answers without its JUnit report, and any other error (an engine timeout, exit 2, included), is a harness error;
4. writes each scenario's JUnit report to `<E2E_ARTIFACTS_DIR>/junit/<run id>.xml`.

The harness executes no step and resolves no target itself. A launch that succeeds but leaves the element list empty fails with *engine returned zero elements after a successful launch* — that is engine drift or an app that did not render, never a missing target. See `TROUBLESHOOTING.md`.

Scenarios:

- `smoke_nav` — switches between the three bottom-nav tabs and checks each tab's app-bar header. The Home tab is targeted by its tab label `Tab 1 of 3`, because on the default engine `Home` first matches the leaked "Home & Kitchen" tile ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).
- `golden_search_empty` — searches for a query with no matches on More. Its result is normalized (steps and their statuses, plus `needs_agent`; assertions with their status, step, type, `mechanical` and who judged them; no run ids, timings, device data, executor block, screenshot paths, similarity scores or messages) and compared with `scenarios/golden/golden_search_empty.result.json`. Which scenarios get a golden is declared by the scenario's `golden` tag, not a naming convention: a tagged scenario without its fixture fails the job, and so does a fixture for an untagged one.

### Known failures (xfail / xpass)

`scenarios/golden/known-failures.json` lists scenarios that fail for a tracked reason outside this repo. A scenario's value is always a non-empty list of entry objects, one per way it fails on different legs; the harness rejects any other shape. Each entry is pinned to an `issue`, a `reason`, an `exit` (the condition that removes it) and exactly one failure:

- `failing_step`: the first step that fails; or
- `failing_assertions`: the assertions that fail while every step passes. The run is excused only when exactly these assertions fail: one more, one fewer or a failed step is a FAIL.

An entry may also carry `engines`, a non-empty list of `engine` config values (`mobilecli`, `legacy`), and `platforms`, a non-empty list of `android` and `ios`. It then applies only on those engines and platforms; anywhere else the scenario is treated as unlisted — it must pass, and a failure is a plain FAIL. An entry without `engines` applies on every engine, and one without `platforms` on every platform. At most one entry of a scenario may apply to a given engine and platform. The platform is the one each run reports (`glight run`'s `data.executor.platform`); a run that reports none fails when an entry of its scenario has `platforms`.

| Outcome | When | Job |
|---|---|---|
| PASS | not listed, passed | ok |
| FAIL | failed, other than exactly as the applying entry says | **fails** |
| XFAIL | listed, and the first failed step is its `failing_step`, or no step failed and exactly its `failing_assertions` failed | ok |
| XPASS | listed, but passed | **fails** — the fix landed; remove the entry |

A scenario can also be FLAKY. With `E2E_RETRIES=1`, a scenario whose `glight run` fails with error kind `timeout` (exit 2, the engine did not answer in time) runs once more, after `glight session end`, under a new run id and JUnit report. No other failure is retried, and neither is a failed or incomplete run. If the retry ends PASS or XFAIL, the summary line reads `<id>: PASS FLAKY (passed on retry after an engine timeout)` (or `XFAIL FLAKY …`), `summary.json` records `"flaky": true`, `"retried": true` and the first attempt's error in `first_error`, and under GitHub Actions the harness prints a `::warning` for it. A flaky scenario does not fail the job. Only the iOS leg sets `E2E_RETRIES`; the Android legs never retry, so a timeout there stays red.

A failure other than the pinned one is never excused, and a missing or mismatched golden fixture fails the job on its own, whatever the classification. The current entries:

- `golden_search_empty` on Android, `mobilecli` engine, until #251 is fixed: the default engine drops the "Search products" field's label, so `tap_search` cannot resolve. On the legacy engine the label is there from API 36 (the CI level), so the same scenario must PASS and match its golden — run it locally on an API 35 or older emulator and it fails on the legacy leg too.
- `smoke_nav` on iOS, `mobilecli` engine, with the app built on the pinned Flutter 3.35.6 ([#415](https://github.com/sh3lan93/mobile-automator/issues/415)): the assertions `home_tab_active`, `more_tab_active` and `categories_tab_active` fail, because the app-bar title is missing from the element list and each tab label is merged with its hint.

### Running it locally

Build and install the app on an emulator first (`flutter build apk --debug`, then `adb install build/app/outputs/flutter-apk/app-debug.apk`), then from the repo root either test the packed tarball, as CI does:

```bash
npm ci
npm pack
npm install ./glight-cli-*.tgz --prefix /tmp/glight-prefix --no-save --ignore-scripts
GLIGHT_BIN=/tmp/glight-prefix/node_modules/.bin/glight node sample-app/scripts/run-e2e.mjs
```

or test whatever `glight` is on your `PATH` (for example an `npm link`ed checkout):

```bash
GLIGHT_BIN=$(command -v glight) node sample-app/scripts/run-e2e.mjs
```

Optional environment: `E2E_SCENARIOS=smoke_nav` runs a subset; `E2E_ENGINE=legacy` runs on the legacy engine (default `mobilecli`; any other value is rejected); `E2E_RETRIES=1` retries a scenario once after an engine timeout and reports a pass on the retry as FLAKY (default `0`; any value but `0` or `1` is rejected); `E2E_ARTIFACTS_DIR=<dir>` receives the screenshots, results, session log, the per-scenario JUnit reports under `junit/` and a `summary.json` naming the engine and the platform each run reported at the end, pass or fail.

The harness applies `E2E_ENGINE` through the workspace config, exactly as a user would, and removes any exported `MOBILEMCP_LEGACY_ROBOT` from the environment of every `glight` it runs, so the config key is what is tested. To run on the legacy engine after the default one has used the device, first release the default engine's device server, which outlives every session and holds the device's UiAutomation connection (each harness run gets a fresh scratch project, so there is no old session to end):

```bash
adb shell pkill -f com.mobilenext.mobilecli.DeviceServer
E2E_ENGINE=legacy GLIGHT_BIN=$(command -v glight) node sample-app/scripts/run-e2e.mjs
```

### iOS

The same harness also runs on an iPhone simulator in `.github/workflows/sample-app-e2e-ios.yml`: weekly, on demand, and on pull requests that touch `sample-app/` or that workflow. It is not a required check. It runs on the `mobilecli` engine only, because the legacy engine does not drive iOS simulators. The app id is `io.github.sh3lan93.mobileautomator.sampleShop` on both platforms, so the same scenarios launch on both. What iOS verification covers and what it does not: [iOS Support and Verification](https://sh3lan93.github.io/mobile-automator/reference/ios-verification/).

To run it locally you need macOS with Xcode and CocoaPods. Build the app for the simulator, boot an iPhone simulator, and install the app on it:

```bash
cd sample-app && flutter build ios --simulator --debug
xcrun simctl boot "iPhone 16"   # or any available iPhone: xcrun simctl list devices available
xcrun simctl install booted build/ios/iphonesimulator/Runner.app
```

Then, from the repo root, run the harness as for Android (the packed tarball works the same way):

```bash
GLIGHT_BIN=$(command -v glight) node sample-app/scripts/run-e2e.mjs
```

Leave `E2E_ENGINE` unset or set it to `mobilecli`. On the simulator the runs report `ios`, so the iOS entries apply ([#415](https://github.com/sh3lan93/mobile-automator/issues/415)): `smoke_nav` is an XFAIL when exactly its listed assertions fail, and `golden_search_empty` must PASS: the Android-only #251 entry does not apply, so a failure at `tap_search` is a plain FAIL.

Build the app with the pinned Flutter 3.35.6 (`.fvmrc`), as CI does. These two results are reversed when the app is built with Flutter 3.47.7: `smoke_nav` passes and `golden_search_empty` fails at `tap_search`, because the engine then lists the text fields without their labels ([#440](https://github.com/sh3lan93/mobile-automator/issues/440), upstream [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534#issuecomment-7422819546); the table is in [iOS Support and Verification](https://sh3lan93.github.io/mobile-automator/reference/ios-verification/#results-depend-on-the-apps-flutter-version)). Run it with one simulator booted: with the app running on two, the engine lists the other simulator's screen ([mobilecli#629](https://github.com/mobile-next/mobilecli/issues/629)).

The harness logic lives in `scripts/lib/` (CommonJS, unit-tested under `tests/unit/e2e-harness/`); `scripts/` has no `package.json` and no dependencies of its own.
