---
title: "iOS Support and Verification"
description: "How much of Greenlight is verified on iOS: which CI workflows drive an iOS simulator, what only recorded fixtures cover, and the manual pre-1.0 checklist."
---

# iOS Support and Verification

This page says what is checked on iOS, how, and what is not. iOS needs a macOS host with Xcode installed.

## Support level

- **iOS simulators** are verified by CI every week, on an iPhone simulator with the newest iOS runtime the hosted macOS runner has. These runs are not a required check and do not gate a release: a red iOS run does not block a merge or a publish. The E2E leg builds the Sample Shop app with the Flutter version pinned in `sample-app/.fvmrc`, Flutter 3.35.6, and its results hold for that build (see [Results depend on the app's Flutter version](#results-depend-on-the-apps-flutter-version)).
- **Real iOS devices** are not verified. No CI job and no recorded manual run drives one. They are expected to work through the same engine, but treat them as unverified.
- **Engine.** iOS simulators always use the default `mobilecli` engine. The `legacy` engine covers Android and real iOS devices, not simulators, so the iOS legs run on `mobilecli` only.

## What runs

| Workflow | What it runs | Which `glight` | Trigger | Required? |
|---|---|---|---|---|
| [`sample-app-e2e-ios.yml`](https://github.com/sh3lan93/mobile-automator/blob/main/.github/workflows/sample-app-e2e-ios.yml) | The sample-app real-device E2E (`sample-app/scripts/run-e2e.mjs`): every scenario in `sample-app/scenarios/` with `glight run`, against the Sample Shop Flutter app on an iPhone simulator | The tarball packed from the pull request or branch under test | Weekly (Mondays), on demand, and on pull requests that touch `sample-app/` or the workflow and its guard | No |
| [`showcase-replay.yml`](https://github.com/sh3lan93/mobile-automator/blob/main/.github/workflows/showcase-replay.yml) | Every shipped showcase scenario with `glight run`, against the Reel Tracker app on an Android emulator and an iPhone simulator, with live TMDB data | The npm `latest` release | Weekly (Mondays) and on demand; never on a pull request | No |

The E2E leg proves the code being merged. The showcase replay proves what users install from npm today.

The E2E leg runs green with one known failure. With the app built on Flutter 3.35.6, on the iOS simulator every step of both scenarios passes, and `golden_search_empty` passes outright. In `smoke_nav` three assertions fail, and `sample-app/scenarios/golden/known-failures.json` excuses exactly those, for iOS only ([#415](https://github.com/sh3lan93/mobile-automator/issues/415)): `home_tab_active`, `more_tab_active` and `categories_tab_active`. The Flutter app-bar title is missing from `glight elements`, and each tab label is merged with its hint (`More\nTab 3 of 3`).

If those assertions start passing, or anything else fails, the leg goes red. The hosted macOS runner's engine sometimes does not answer in time: the leg retries a scenario once after such an engine timeout, and a scenario that passes on the retry is reported as flaky (a warning, not a red run). The TextField-label drop of [#251](https://github.com/sh3lan93/mobile-automator/issues/251), which stops `golden_search_empty` at `tap_search` on Android, does not happen on this build: the search field's label is listed.

## Results depend on the app's Flutter version

The iOS results above are not a property of the iOS runtime. They change with the Flutter version the app under test was built with ([#440](https://github.com/sh3lan93/mobile-automator/issues/440)). Measured on 2026-12-04 on one iPhone 17 simulator (iOS 26.5, Xcode 27.2, mobilecli 1.0.25), with the same debug app built twice:

| Sample Shop built with | `smoke_nav` | `golden_search_empty` | Text-field labels in `glight elements` |
|---|---|---|---|
| Flutter 3.35.6 (the CI pin) | exit `6`: the three tab assertions fail | exit `0` | listed |
| Flutter 3.47.7 | exit `0` | exit `6` at `tap_search` | missing |

The engine reads a Flutter debug app in one of two ways. For the Flutter 3.35.6 build it lists the iOS accessibility tree: each text field has its label, the app-bar title is missing, and each tab label is merged with its hint. For the Flutter 3.47.7 build it lists Flutter's own render tree: the app-bar title is there as a `Header`, but an element that has a Flutter semantics identifier is listed with no label at all. That covers the three text fields and the switch on the More tab, the category rows and the product cards. The label is still in the engine's unfiltered tree, so the engine's own filtering drops it; `glight` receives no field that carries it. This is the same label drop as [#251](https://github.com/sh3lan93/mobile-automator/issues/251) on Android, reported upstream with the iOS captures in [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534#issuecomment-7422819546). Recovering the label inside `glight` from the unfiltered tree is tracked in [#457](https://github.com/sh3lan93/mobile-automator/issues/457).

So on a Flutter app built with a recent Flutter, expect unlabelled text fields in `glight elements` on an iOS simulator too. Target such a field by coordinates (`glight tap --at <x,y>`). Release builds were not measured: Flutter does not build one for a simulator.

`tests/lint/sample-app-flutter-pin.test.js` keeps the version named here, the one in `sample-app/.fvmrc` and the one the sample-app workflows install equal, so a Flutter bump cannot leave these results standing unmeasured.

## What only fixtures cover

These iOS paths are covered only by recorded engine output and unit tests. No CI job reaches them on a device:

- **The empty crash list guard** ([mobilecli#539](https://github.com/mobile-next/mobilecli/issues/539)). On macOS 27 hosts the pinned engine reports no crashes on an iOS simulator even right after one. So on an iOS simulator `glight crash list` treats an empty list as "could not check": it fails with `device` (exit `2`) and a hint citing #539, and a failed run's crash check leaves `crashes` absent instead of reporting the app as alive. A non-empty list is returned as is. A simulator that has genuinely never crashed also reads "could not check"; that is deliberate.
- **The agent install failure hint.** On an iOS simulator the engine needs an on-device agent and installs it by itself on first use. When that install fails, the verb fails with `Command failed: … agent install --device <udid>` and the hint gives the exact `npx -y mobilecli@<version> agent install --device <udid>` command to run by hand, with the mobilecli version the pinned engine uses.
- **Real iOS devices**, as above.

## Pre-1.0 manual checklist

Run this once against an iPhone simulator before 1.0, from a scratch directory on a macOS host with Xcode. Post the results as a comment on [#267](https://github.com/sh3lan93/mobile-automator/issues/267) with the date, the `glight --version` output, the Xcode version (`xcodebuild -version`), the iOS runtime of the simulator and the Flutter version the app was built with (`flutter --version`).

Setup: build the Sample Shop app for the simulator with the pinned Flutter 3.35.6 (`sample-app/.fvmrc`) and install it (see the [sample app README](https://github.com/sh3lan93/mobile-automator/blob/main/sample-app/README.md#ios)). The expected results below are for that build; with a newer Flutter, checks 6, 11 and 12 come out as the table above says. Keep one simulator booted: with the app running on two booted simulators, the engine listed the other simulator's screen ([mobilecli#629](https://github.com/mobile-next/mobilecli/issues/629)). Then create a workspace and copy the two scenarios in:

```bash
mkdir /tmp/glight-ios-check && cd /tmp/glight-ios-check
glight setup --mode agnostic
cp <repo>/sample-app/scenarios/smoke_nav.json <repo>/sample-app/scenarios/golden_search_empty.json .glight/scenarios/
```

The app id is `io.github.sh3lan93.mobileautomator.sampleShop` on both platforms.

- [ ] `glight devices` lists the booted simulator with platform `ios`. If more than one device is connected, select it with `glight devices use <id>`.
- [ ] The first device verb installs the on-device agent by itself, then succeeds. To exercise this, first uninstall the agent app (Device Kit) from the simulator. If the install fails, the envelope's `hint` gives the manual `npx -y mobilecli@<version> agent install --device <udid>` command; run that exact command and retry. Record which happened.
- [ ] `glight launch io.github.sh3lan93.mobileautomator.sampleShop` returns `{"launched": "io.github.sh3lan93.mobileautomator.sampleShop", "cold": true}` and the app is in front.
- [ ] `glight elements` lists the Home screen, including the three bottom-nav tabs.
- [ ] `glight tap --at <x,y>` on the More tab's centre (from `elements`) opens More.
- [ ] `glight tap --at <x,y>` on the search field, then `glight type "zzz"`, puts the text in the field. The field's label ("Search products") is listed in `elements`. On an app built with Flutter 3.47.7 it is missing ([#440](https://github.com/sh3lan93/mobile-automator/issues/440), upstream [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534#issuecomment-7422819546)).
- [ ] `glight press dismiss_keyboard` hides the keyboard and reports `resolved.platform` `ios` with `resolved.mechanism` `button:ENTER`. `resolved.verified` is `false` in the sample app (Flutter), whose keyboard is not in the element list, and `true` in a native app such as Settings, where the keyboard's keys are listed and were seen to leave.
- [ ] Open a category from the Categories tab (a pushed screen), then `glight press press_back` returns to Categories and reports `resolved.mechanism` `edge_swipe`.
- [ ] `glight screenshot /tmp/glight-ios-check/shot.png` writes a PNG of the current screen.
- [ ] `glight crash list` on a simulator with no crash reports fails with `error.kind` `device`, exit code `2`, and a `hint` citing mobilecli#539.
- [ ] `glight run .glight/scenarios/smoke_nav.json` exits `6` with `failed_step` `null` and exactly the assertions `home_tab_active`, `more_tab_active` and `categories_tab_active` failed, the known iOS failure ([#415](https://github.com/sh3lan93/mobile-automator/issues/415)). If it exits `0` instead, record that with the app's Flutter version: it is the expected result on Flutter 3.47.7, and on the pinned Flutter the known-failure entry would XPASS on the iOS leg.
- [ ] `glight run .glight/scenarios/golden_search_empty.json` exits `0`: `tap_search` passes on the pinned Flutter build, and `wait_empty_state` waits for the "no results" text before the assertions read the screen.
- [ ] `glight session end` stops the session daemon and returns ok.

A result that differs from the expected one is a finding: open an issue and link it from the #267 comment.

## Related

- [CLI Verbs](cli-verbs.md): every verb, error kind and exit code
- [Stability Promise](stability.md): what 1.0 freezes
- [Troubleshooting](https://github.com/sh3lan93/mobile-automator/blob/main/TROUBLESHOOTING.md): known engine issues and their workarounds
