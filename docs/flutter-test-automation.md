---
title: "Flutter automated testing: widget tests vs device replay"
description: "Flutter automated testing has three layers: flutter test, integration_test, and black-box replay. See where mauto fits and the pinned Flutter 3.35.6 limits."
---

# Flutter automated testing: widget tests vs device replay

Flutter automated testing is not one thing. `flutter test` runs Dart tests without a device. `integration_test` runs the app on a device under Flutter's harness, with test code compiled into the app. `mauto` drives an installed build from outside, through the accessibility tree, with no test code in the app.

Each layer sees something the others cannot. Widget tests see widgets and state. `integration_test` sees the app's APIs and plugins on a device. `mauto` sees visible text, accessibility labels, and the screen. This page marks the boundaries, then walks through the Flutter fixture in this repository.

## The three layers

| Layer | Where it runs | What it can see | What it costs |
|---|---|---|---|
| `flutter test` | Host machine, no device | Widgets, state, rendering, golden files | Fast and deterministic; not the shipped app |
| `integration_test` | Device or emulator | The app plus plugins and platform channels | Test code in the app, a test build, Flutter harness setup |
| `mauto` | Device or emulator | Installed build's element list and screen | No app hooks; less internal visibility |

A healthy Flutter project uses more than one. Widget tests catch logic and layout regressions in milliseconds. `integration_test` covers plugin behavior and app-level flows that need the real platform. `mauto` covers end-to-end journeys on the build you ship, with the same JSON scenario able to run on Android and iOS.

`mauto` is not a replacement for `flutter test`. It cannot call a widget's state, pump a frame, or inspect a `Semantics` node directly. It also cannot mock a plugin. If your test needs those, use the Flutter-native layers.

## What mauto adds

- **No test code in the app.** The app under test is the app you install. No test target, dependency, or entry point.
- **Agent authoring.** A coding agent explores the running app with `mauto elements`, resolves targets, and writes a JSON scenario. You describe the flow in English.
- **One scenario for Android and iOS.** In platform-agnostic mode, `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, and `clear_text` resolve to the right native mechanics at replay time.
- **Agent-free CI replay.** Mechanical assertions and recorded `screenshot_match` baselines replay to a verdict without an agent. Assertions that need judgment end the run at exit `7` instead of passing silently.
- **Structured control flow.** Retries, conditions, variables captured from the screen, and nested sub-steps are part of the scenario schema.

## The pinned Flutter version, and why it matters

Sample Shop, the repository's Flutter fixture, pins **Flutter 3.35.6** in `sample-app/.fvmrc`; CI installs that version. Results here are for that build unless stated.

Flutter version changes what the device engine can read. On an iOS simulator, measured on 2026-12-04 with mobilecli 1.0.25:

| Sample Shop built with | `smoke_nav` | `golden_search_empty` | Text-field labels in `mauto elements` |
|---|---|---|---|
| Flutter 3.35.6 (the CI pin) | exit `6`: three tab assertions fail | exit `0` | listed |
| Flutter 3.47.7 | exit `0` | exit `6` at `tap_search` | missing |

The engine reads the two builds differently. On the Flutter 3.35.6 build it lists the iOS accessibility tree: text fields carry labels, the app-bar title is missing, and each tab label is merged with its hint. On the Flutter 3.47.7 build it lists Flutter's render tree, where an element with a Flutter semantics identifier may be listed with no label at all. That is the same class of label loss tracked as [#251](https://github.com/sh3lan93/mobile-automator/issues/251) on Android and [#440](https://github.com/sh3lan93/mobile-automator/issues/440) on iOS.

Practical consequence: do not assume a text field is targetable by its hint on a Flutter build. Check `mauto elements` on the actual build and Flutter version you ship. If the field is listed without a label, tap it by coordinates with `mauto tap --at <x,y>` and type. On Android, the legacy engine recovers text-field labels only from Android 16 / API 36; it does not help on API 35 or older.

## Walkthrough: Sample Shop

Sample Shop is the deterministic Flutter e-commerce fixture in `sample-app/`. It has no network, a stable UI, and two scenarios driven by the real CLI in CI. It is the right Flutter walkthrough because it is actually Flutter.

A note on the other showcase: Reel Tracker in `showcase-app/` is a Compose Multiplatform app, not Flutter. Its [walkthrough](examples/showcase.md) is useful for seeing one scenario run on Android and iOS, but do not treat it as a Flutter example. For Flutter, use Sample Shop.

### Build and install

```bash
cd sample-app
fvm install && fvm use          # reads .fvmrc: Flutter 3.35.6
flutter pub get
flutter build apk --debug
adb install build/app/outputs/flutter-apk/app-debug.apk
```

Without fvm, install Flutter 3.35.6 yourself. A different Flutter version is allowed, but the element list may differ as the table above shows.

### Create the workspace

From `sample-app/`:

```bash
mauto init --agent claude      # or: cursor | gemini | copilot | agents | all
mauto setup --mode agnostic
mauto devices
```

Copy a shipped scenario into the workspace and validate it:

```bash
mkdir -p .mobile-automator/scenarios
cp scenarios/smoke_nav.json .mobile-automator/scenarios/
mauto validate --strict .mobile-automator/scenarios/smoke_nav.json
```

### Read the scenario

`smoke_nav` switches between the bottom-nav tabs. Each tab is proven active by the app-bar header, which equals the tab name only on that tab. The excerpt below keeps two of the three checks.

```json
{
  "$schema_version": "2.1",
  "scenario_id": "smoke_nav",
  "name": "Bottom-nav smoke",
  "description": "Switches bottom-nav tabs and checks the app-bar header",
  "platform": "cross-platform",
  "app_package": "io.github.sh3lan93.mobileautomator.sampleShop",
  "metadata": { "app_version": "debug", "environment": "ci" },
  "tags": ["smoke", "navigation", "p0"],
  "steps": [
    { "id": "launch", "action": "launch_app", "description": "Launch Sample Shop" },
    {
      "id": "wait_home",
      "action": "wait_for_element",
      "description": "Wait for the home tab's nav label",
      "target": "Tab 1 of 3",
      "wait_config": { "type": "element_visible", "timeout_ms": 30000 }
    },
    { "id": "tap_more", "action": "tap", "description": "Tap the More tab", "target": "More" },
    { "id": "tap_home", "action": "tap", "description": "Tap the Home tab", "target": "Tab 1 of 3" }
  ],
  "assertions": [
    {
      "id": "more_tab_active",
      "after_step": "tap_more",
      "type": "element_text",
      "description": "The app-bar header reads exactly More",
      "element_description": "More",
      "expected_value": "More"
    },
    {
      "id": "home_tab_active",
      "after_step": "tap_home",
      "type": "element_text",
      "description": "The app-bar header reads exactly Sample Shop",
      "element_description": "Sample Shop",
      "expected_value": "Sample Shop"
    }
  ]
}
```

Two target choices are worth explaining:

- The Home tab is targeted as `Tab 1 of 3`, not `Home`. On the default engine, the Categories tile "Home & Kitchen" is listed before the nav item and would be tapped instead. This is the hidden-tab content issue [#251](https://github.com/sh3lan93/mobile-automator/issues/251).
- The assertions use `element_text` on the app-bar header, not on the nav label. The nav label reads `More\nTab 3 of 3`, so exact match on "More" only succeeds on the header. That is also why the iOS run on Flutter 3.35.6 fails all three tab assertions in the full scenario: the header is missing and the labels are merged.

### Replay

```bash
mauto run .mobile-automator/scenarios/smoke_nav.json --junit reports/smoke_nav.xml
```

On Android with the pinned build, the run reaches the device and reports the actual result. On an iOS simulator, expect the known three failures on Flutter 3.35.6; that is a documented xfail in `sample-app/scenarios/golden/known-failures.json`, not a reason to change the scenario.

The second shipped scenario, `golden_search_empty`, searches for a query with no matches on the More tab. It passes on the pinned Flutter 3.35.6 iOS build and fails at `tap_search` on Flutter 3.47.7 because the search field loses its label. On Android with the default engine it also fails at `tap_search` until [#251](https://github.com/sh3lan93/mobile-automator/issues/251) is fixed; on the legacy engine it passes from API 36.

## CI for Flutter

The repository runs two patterns:

- **Android:** `sample-app-e2e-android.yml` runs the packed tarball against Sample Shop on API 36, once per engine (`mobilecli` and `legacy`). It installs the debug APK, validates strict, and runs each with `mauto run --junit`.
- **iOS:** `sample-app-e2e-ios.yml` builds with pinned Flutter 3.35.6 on a hosted macOS runner, boots an iPhone simulator, and runs the same scenarios. It is weekly, on demand, and on `sample-app/` pull requests, not a required check. Known failures are excused by issue, engine, and platform; an unexpected pass fails the leg.

For your own app:

```bash
mauto suite .mobile-automator/scenarios --include-tags smoke \
  --junit reports/suite.xml --html reports/suite.html
```

Keep the suite agent-free with mechanical assertions and `screenshot_match` baselines; an agent-judged assertion turns into exit `7`, which CI must treat as not passed. See the [GitHub Actions recipe](ci/github-actions.md).

## Flutter-specific limits

**Text-field labels can disappear.** The default engine can drop them on Android ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)) and on iOS simulators with recent Flutter ([#440](https://github.com/sh3lan93/mobile-automator/issues/440)). The legacy engine does not drive iOS simulators and recovers Android labels only from API 36. Workaround: target by coordinates, or add an accessibility label and verify it in `mauto elements`.

**The keyboard is not in the element list.** On Flutter, `mauto press dismiss_keyboard` resolves on iOS by pressing ENTER, and its `resolved.verified` is `false` because there are no keyboard keys to observe. A multi-line field treats ENTER as a newline; tap an app control that closes it instead.

**Hidden tab content is listed as visible.** On the default engine, content from a tab that is not showing can appear in the element list. This is the "Home & Kitchen" leak above. Target full accessibility labels unique to the visible screen, or try the legacy engine on Android.

**Test IDs are not the target.** Sample Shop gives every widget a stable `Semantics` id, but mauto scenarios must not use it. They target what a user perceives, and a lint test enforces that. If you need test-ID selection, `integration_test` or a different driver is a better fit.

**Flutter-specific documentation is new and thin.** The sample app and the two CI workflows are the reference implementation. There is no Flutter-specific assertion type, no `WidgetTester` bridge, and no Flutter driver integration. The generic [assertion reference](reference/assertions.md) and [scenario schema](reference/schema.md) apply unchanged.

## When to use which

- Use `flutter test` for pure Dart logic, widget rendering, and golden images.
- Use `integration_test` when the flow needs the app's own APIs, plugins, platform channels, or controlled test data.
- Use `mauto` for end-to-end journeys on an installed build, cross-platform semantic actions, agent-authored scenarios, and agent-free CI replay.
- Use all three; they answer different questions.

## Related pages

- [React Native test automation](react-native-test-automation.md) for the same black-box workflow on a real app.
- [iOS support and verification](reference/ios-verification.md) for what the Flutter iOS runs actually cover.
- [Maestro alternative](vs/maestro.md) and [Appium alternative](vs/appium.md) for tool comparisons.
- [Showcase app walkthrough](examples/showcase.md) for the Compose Multiplatform app, which is not Flutter.
- [GitHub Actions recipe](ci/github-actions.md) for a full CI workflow.
