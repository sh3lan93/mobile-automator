---
title: "iOS Support and Verification"
description: "How much of mauto is verified on iOS: which CI workflows drive an iOS simulator, what only recorded fixtures cover, and the manual pre-1.0 checklist."
---

# iOS Support and Verification

This page says what is checked on iOS, how, and what is not. iOS needs a macOS host with Xcode installed.

## Support level

- **iOS simulators** are verified by CI every week, on an iPhone simulator with the newest iOS runtime the hosted macOS runner has. These runs are not a required check and do not gate a release: a red iOS run does not block a merge or a publish.
- **Real iOS devices** are not verified. No CI job and no recorded manual run drives one. They are expected to work through the same engine, but treat them as unverified.
- **Engine.** iOS simulators always use the default `mobilecli` engine. The `legacy` engine covers Android and real iOS devices, not simulators, so the iOS legs run on `mobilecli` only.

## What runs

| Workflow | What it runs | Which `mauto` | Trigger | Required? |
|---|---|---|---|---|
| [`sample-app-e2e-ios.yml`](https://github.com/sh3lan93/mobile-automator/blob/main/.github/workflows/sample-app-e2e-ios.yml) | The sample-app real-device E2E (`sample-app/scripts/run-e2e.mjs`): every scenario in `sample-app/scenarios/` with `mauto run`, against the Sample Shop Flutter app on an iPhone simulator | The tarball packed from the pull request or branch under test | Weekly (Mondays), on demand, and on pull requests that touch `sample-app/` or the workflow and its guard | No |
| [`showcase-replay.yml`](https://github.com/sh3lan93/mobile-automator/blob/main/.github/workflows/showcase-replay.yml) | Every shipped showcase scenario with `mauto run`, against the Reel Tracker app on an Android emulator and an iPhone simulator, with live TMDB data | The npm `latest` release | Weekly (Mondays) and on demand; never on a pull request | No |

The E2E leg proves the code being merged. The showcase replay proves what users install from npm today.

The E2E leg runs green with one known failure. On the iOS simulator every step of both scenarios passes, and `golden_search_empty` passes outright. In `smoke_nav` three assertions fail, and `sample-app/scenarios/golden/known-failures.json` excuses exactly those, for iOS only ([#415](https://github.com/sh3lan93/mobile-automator/issues/415)): `home_tab_active`, `more_tab_active` and `categories_tab_active`. The Flutter app-bar title is missing from `mauto elements`, and each tab label is merged with its hint (`More\nTab 3 of 3`).

If those assertions start passing, or anything else fails, the leg goes red. The hosted macOS runner's engine sometimes does not answer in time: the leg retries a scenario once after such an engine timeout, and a scenario that passes on the retry is reported as flaky (a warning, not a red run). The TextField-label drop of [#251](https://github.com/sh3lan93/mobile-automator/issues/251), which stops `golden_search_empty` at `tap_search`, happens on Android only; on iOS the search field's label is listed.

## What only fixtures cover

These iOS paths are covered only by recorded engine output and unit tests. No CI job reaches them on a device:

- **The empty crash list guard** ([mobilecli#539](https://github.com/mobile-next/mobilecli/issues/539)). On macOS 27 hosts the pinned engine reports no crashes on an iOS simulator even right after one. So on an iOS simulator `mauto crash list` treats an empty list as "could not check": it fails with `device` (exit `2`) and a hint citing #539, and a failed run's crash check leaves `crashes` absent instead of reporting the app as alive. A non-empty list is returned as is. A simulator that has genuinely never crashed also reads "could not check"; that is deliberate.
- **The agent install failure hint.** On an iOS simulator the engine needs an on-device agent and installs it by itself on first use. When that install fails, the verb fails with `Command failed: … agent install --device <udid>` and the hint gives the exact `npx -y mobilecli@<version> agent install --device <udid>` command to run by hand, with the mobilecli version the pinned engine uses.
- **Real iOS devices**, as above.

## Pre-1.0 manual checklist

Run this once against an iPhone simulator before 1.0, from a scratch directory on a macOS host with Xcode. Post the results as a comment on [#267](https://github.com/sh3lan93/mobile-automator/issues/267) with the date, the `mauto --version` output, the Xcode version (`xcodebuild -version`) and the iOS runtime of the simulator.

Setup: build the Sample Shop app for the simulator and install it (see the [sample app README](https://github.com/sh3lan93/mobile-automator/blob/main/sample-app/README.md#ios)), then create a workspace and copy the two scenarios in:

```bash
mkdir /tmp/mauto-ios-check && cd /tmp/mauto-ios-check
mauto setup --mode agnostic
cp <repo>/sample-app/scenarios/smoke_nav.json <repo>/sample-app/scenarios/golden_search_empty.json .mobile-automator/scenarios/
```

The app id is `io.github.sh3lan93.mobileautomator.sampleShop` on both platforms.

- [ ] `mauto devices` lists the booted simulator with platform `ios`. If more than one device is connected, select it with `mauto devices use <id>`.
- [ ] The first device verb installs the on-device agent by itself, then succeeds. To exercise this, first uninstall the agent app (Device Kit) from the simulator. If the install fails, the envelope's `hint` gives the manual `npx -y mobilecli@<version> agent install --device <udid>` command; run that exact command and retry. Record which happened.
- [ ] `mauto launch io.github.sh3lan93.mobileautomator.sampleShop` returns `{"launched": "io.github.sh3lan93.mobileautomator.sampleShop", "cold": true}` and the app is in front.
- [ ] `mauto elements` lists the Home screen, including the three bottom-nav tabs.
- [ ] `mauto tap --at <x,y>` on the More tab's centre (from `elements`) opens More.
- [ ] `mauto tap --at <x,y>` on the search field, then `mauto type "zzz"`, puts the text in the field. The field's label is listed in `elements` on iOS (the #251 label drop is Android-only).
- [ ] `mauto press dismiss_keyboard` hides the keyboard and reports `resolved.platform` `ios` with `resolved.mechanism` `button:ENTER`. `resolved.verified` is `false` in the sample app (Flutter), whose keyboard is not in the element list, and `true` in a native app such as Settings, where the keyboard's keys are listed and were seen to leave.
- [ ] Open a category from the Categories tab (a pushed screen), then `mauto press press_back` returns to Categories and reports `resolved.mechanism` `edge_swipe`.
- [ ] `mauto screenshot /tmp/mauto-ios-check/shot.png` writes a PNG of the current screen.
- [ ] `mauto crash list` on a simulator with no crash reports fails with `error.kind` `device`, exit code `2`, and a `hint` citing mobilecli#539.
- [ ] `mauto run .mobile-automator/scenarios/smoke_nav.json` exits `6` with `failed_step` `null` and exactly the assertions `home_tab_active`, `more_tab_active` and `categories_tab_active` failed, the known iOS failure ([#415](https://github.com/sh3lan93/mobile-automator/issues/415)). If it exits `0` instead, record that: the known-failure entry would then XPASS on the iOS leg.
- [ ] `mauto run .mobile-automator/scenarios/golden_search_empty.json` exits `0`: `tap_search` passes on iOS, and `wait_empty_state` waits for the "no results" text before the assertions read the screen.
- [ ] `mauto session end` stops the session daemon and returns ok.

A result that differs from the expected one is a finding: open an issue and link it from the #267 comment.

## Related

- [CLI Verbs](cli-verbs.md): every verb, error kind and exit code
- [Stability Promise](stability.md): what 1.0 freezes
- [Troubleshooting](https://github.com/sh3lan93/mobile-automator/blob/main/TROUBLESHOOTING.md): known engine issues and their workarounds
