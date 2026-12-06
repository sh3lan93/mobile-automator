---
title: "React Native test automation: a Notesnook case study"
description: "React Native test automation on a real encrypted notes app: 11 agent-free scenarios, 55/55 runs passed on the default engine, 0 flaky, every failure explained."
---

# React Native test automation: testing Notesnook with Greenlight

React Native test automation usually means working around a WebView and a
framework no test fixture anticipated. This case study runs Greenlight against
Notesnook — an open-source, end-to-end encrypted React Native notes app that
this project did not write and does not control — and reports the result:
**11 scenarios, 5 runs each, 100% pass (55/55 scenario runs) on the default
`mobilecli` engine, agent-free, with 0 flaky scenarios**, against the pinned, unmodified
Notesnook 3.4.18 APK. The legacy engine passed 20/55 (36.4%). Every timing,
failure and limit below is published primary data.

The study was run before the 2.0 rename, on release 0.43.6, when Greenlight was
published as `mobile-automator` and its command was `mauto`. Commands, variable
names and paths on this page are shown as they were run; in 2.0 the command is
`glight` ([upgrade guide](../guides/upgrade-to-2.md)).

It is part of the 1.0 readiness gate
([#267](https://github.com/sh3lan93/mobile-automator/issues/267)), tracked in
[#374](https://github.com/sh3lan93/mobile-automator/issues/374).

## What this means for your React Native app

- **React Native is testable without instrumenting the app.** Every target in
  this suite is on-screen text or an accessibility label: no testID, no view
  id, no rebuilt or instrumented APK. The binary a user installs is the one
  under test.
- **The device engine decides the ceiling, not the framework.** The same 11
  scenarios, the same app and the same emulator profile passed 55/55 on
  `mobilecli` and 20/55 on `legacy`, and all 35 legacy failures are one missing
  primitive. If a suite authors around a known engine gap, measure both
  engines instead of blaming React Native.
- **A WebView is partially observable.** Plain text in Notesnook's editor is
  readable; formatting is not. Budget for whatever your app renders outside
  native widgets.
- **Authoring is bounded.** One 25-minute exploration pass plus 5 to 25 minutes
  per scenario produced the suite in under two hours, because the assertions
  are mechanical rather than agent-judged.
- **Check the limits before generalising.** These numbers come from one release
  build on one API 36 x86_64 emulator profile, not from a fleet of real
  devices.

## The app

[Notesnook](https://github.com/streetwriters/notesnook) is an open-source,
end-to-end encrypted notes app (GPL-3.0) built with React Native. React Native
is a framework none of the repository's own fixtures use, and the note editor
is a WebView, which is a hard case for any UI driver.

The suite drives the published Android release APK (Notesnook 3.4.18),
downloaded from the project's GitHub releases and checked against a pinned
SHA-256. Nothing in the app was modified, rebuilt or instrumented, and the
scenarios use only on-screen text and accessibility labels, never Android
view ids. Everything is in
[`case-study/notesnook/`](https://github.com/sh3lan93/mobile-automator/tree/main/case-study/notesnook).

## The suite

Eleven platform-agnostic scenarios (schema 2.1), each self-contained: it
creates what it needs and removes it again, so they run one after another on
one install.

| Scenario | What it checks |
|---|---|
| `first_run_offline_home` | Onboarding on a fresh install ends on the notes home in offline mode |
| `create_note` | A new note with a title is listed on the notes home |
| `edit_note_title` | Renaming a note leaves only the new title in the list |
| `pin_note` | Pinning a note adds a PINNED section |
| `search_finds_note` | Search reports one result naming the note |
| `search_no_results` | A search nothing matches shows the no-results message |
| `notebook_create_delete` | A notebook can be created from the side menu and deleted |
| `tag_note` | A tag assigned from the note actions sheet shows on the note's row |
| `trash_and_restore` | A note moved to trash can be restored |
| `sort_by_title` | Switching the list sort to Title marks it selected |
| `settings_font_size` | The editor's default font size can be raised in Settings |

Every assertion is mechanical (`element_exists`, `element_not_exists`,
`pattern_match`), so `mauto run` decides each one itself and never stops for
an agent.

## Method

- **Authoring:** the scenarios were written by following `mauto guide setup`
  and `mauto guide generate` as an agent would, driving the app only through
  `mauto` verbs, and checked with `mauto validate --strict`. Every manual
  correction between the first draft and the committed file is in the
  [authoring log](https://github.com/sh3lan93/mobile-automator/blob/main/case-study/notesnook/authoring-log.md).
- **Replay:** agent-free `mauto run --junit`, through the same replay script
  as the showcase app, with **retries off**: a retry would turn a flake into a
  pass, and the flake rate is what this measures.
- **Runs:** 5 runs on each device engine (`mobilecli`, the default, and
  `legacy`), each on its own fresh emulator: GitHub-hosted `ubuntu-latest`,
  x86_64, API 36, `pixel_6` profile, animations off.
- **Version:** the release installed from npm is pinned in the
  workflow's `MAUTO_VERSION`; each scenario's result records it as
  `executor.mauto_version`. The published numbers were measured with
  `mobile-automator` 0.43.6.
- **Workflow:**
  [`case-study-notesnook.yml`](https://github.com/sh3lan93/mobile-automator/blob/main/.github/workflows/case-study-notesnook.yml),
  dispatch only, never a required check. An `aggregate` job folds the 10 runs
  into the tables below.

## Results

From dispatch
[47255638700](https://github.com/sh3lan93/mobile-automator/actions/runs/47255638700)
(2026-12-04). The raw tables are committed in
[`results/47255638700/`](https://github.com/sh3lan93/mobile-automator/tree/main/case-study/notesnook/results/47255638700).

| Engine | Scenario runs passed | Flaky scenarios | Suite wall-clock, median (min–max) |
|---|---|---|---|
| mobilecli (default) | **55 / 55 (100%)** | 0 | 203 s (202–243) |
| legacy | 20 / 55 (36.4%) | 0 | 325 s (317–341) |

No scenario was flaky on either engine: every scenario gave the same outcome
in all 5 runs.

**Reproduced from `main`.** The published dispatch ran from the pull
request's branch. A later dispatch on `main`
([47258814705](https://github.com/sh3lan93/mobile-automator/actions/runs/47258814705),
same release, tables in
[`results/47258814705/`](https://github.com/sh3lan93/mobile-automator/tree/main/case-study/notesnook/results/47258814705))
gave the same outcome for every scenario in every run: mobilecli 55/55,
legacy 20/55 with the same 35 `clear_text` failures, nothing flaky. Only
timings moved: the suite median was 217 s on mobilecli (published 203 s) and
332 s on legacy (published 325 s), and per-scenario medians differed by at
most 3.9 s.

### Per scenario

Times are per scenario run, from the JUnit `<testsuite time>`; p90 is
nearest-rank over the 5 runs.

| Scenario | mobilecli pass | mobilecli median / p90 s | legacy pass | legacy median / p90 s |
|---|---|---|---|---|
| `create_note` | 5/5 | 20.7 / 23.5 | 0/5 | 35.7 / 40.0 |
| `edit_note_title` | 5/5 | 22.4 / 28.2 | 0/5 | 25.7 / 31.2 |
| `first_run_offline_home` | 5/5 | 4.7 / 5.3 | 5/5 | 12.7 / 13.5 |
| `notebook_create_delete` | 5/5 | 13.3 / 14.7 | 5/5 | 47.2 / 48.6 |
| `pin_note` | 5/5 | 20.3 / 23.3 | 0/5 | 25.0 / 25.8 |
| `search_finds_note` | 5/5 | 21.0 / 26.5 | 0/5 | 25.3 / 26.1 |
| `search_no_results` | 5/5 | 7.2 / 8.0 | 5/5 | 19.8 / 20.4 |
| `settings_font_size` | 5/5 | 9.7 / 12.0 | 5/5 | 41.4 / 44.4 |
| `sort_by_title` | 5/5 | 20.4 / 23.1 | 0/5 | 24.2 / 30.5 |
| `tag_note` | 5/5 | 36.3 / 41.1 | 0/5 | 25.1 / 26.1 |
| `trash_and_restore` | 5/5 | 29.2 / 33.4 | 0/5 | 25.0 / 26.4 |

A failing legacy scenario stops at its first failed step, so its time is not
comparable with a passing run. On the four scenarios both engines pass,
legacy's median is 2.7 to 4.3 times mobilecli's.

## Every failure, with its cause

**Legacy, 35 of 35 failures: `clear_text` is unavailable on Android.** Each of
the 7 scenarios that names a note fails at its first `clear_text` step with
`Button "BACKSPACE" is not supported`. Notesnook pre-fills a new note's title
with `Note <date> <time>`, so naming a note means clearing that text first.
The legacy robot has no delete key on Android; this is the known limit
recorded in [#378](https://github.com/sh3lan93/mobile-automator/issues/378),
the failure carries its hint, and the default engine is not affected.

**No failure on mobilecli.**

### What the first dispatch found

The published numbers come from the third dispatch. The first
([47252065802](https://github.com/sh3lan93/mobile-automator/actions/runs/47252065802),
on `main`) reported mobilecli at 14.5% and legacy at 21.8%. Both faults were in
this case study's own harness, not in Greenlight or the app:

- **Boot-time "isn't responding" dialogs (5 of 10 runs).** On a freshly
  booted CI emulator, System UI or the launcher often hits an ANR in the
  first minute, and its dialog then covers the app; every scenario of those
  runs failed at its first wait, with the dialog's text in the failure
  message. The workflow now runs
  [`ci/settle-emulator.sh`](https://github.com/sh3lan93/mobile-automator/blob/main/case-study/notesnook/ci/settle-emulator.sh)
  before installing the app: it turns error dialogs off, answers "Wait" on
  any dialog already up, and waits until some other window (in practice the
  launcher) holds focus. In the two later dispatches it answered such a
  dialog in 7 of 20 runs.
- **A race in the scenarios (mobilecli, 7 scenarios, every run that got past
  boot).** Each scenario tapped the generated title right after typing the
  note body. On the authoring machine the editor had always saved by then;
  on the slower CI emulator the title was still an unlabelled placeholder,
  which the element list cannot show. A `wait_for_element` on the generated
  title before the tap fixed it.

The second dispatch
([47254423282](https://github.com/sh3lan93/mobile-automator/actions/runs/47254423282))
gave the same results as the published one, but one mobilecli run was
cancelled mid-replay from outside the workflow, so it is kept as a record and
not published. The
[results index](https://github.com/sh3lan93/mobile-automator/blob/main/case-study/notesnook/results/README.md)
lists every dispatch.

## Authoring effort

About 25 minutes for one exploration pass across every flow, then 5 to 25
minutes per scenario to assemble and correct it: under two hours in all, by
the log's per-scenario estimates. Most corrections were shared by every scenario:

- **App quirks:** Notesnook draws most icons with an icon font and gives them
  no accessibility label, so the side menu, the add button and the row menu
  are targeted by their glyph text; the trash button is the icon above the
  "Move to trash" label, not the label.
- **Scenario faults:** an onboarding prelude that assumed a fresh install,
  missing cleanup, a title check that a substring would also pass, and the
  title race above.
- **Tool gaps:** see below.

The full list, scenario by scenario, is in the
[authoring log](https://github.com/sh3lan93/mobile-automator/blob/main/case-study/notesnook/authoring-log.md#shared-corrections-apply-to-every-scenario).

## Tool defects found

Each was filed while authoring:

| Issue | Defect |
|---|---|
| [#421](https://github.com/sh3lan93/mobile-automator/issues/421) | On mobilecli, off-screen elements (the closed note editor) count as visible and can be chosen as tap targets; the scenarios work around it by targeting a list row's full accessibility label. Fixed since 0.43.7, after these measurements |
| [#422](https://github.com/sh3lan93/mobile-automator/issues/422) | The `reading 'node'` error after switching to the legacy engine gets a generic hint instead of the known remedy |
| [#423](https://github.com/sh3lan93/mobile-automator/issues/423) | On legacy, every failing step logs a crash-probe warning |
| [#424](https://github.com/sh3lan93/mobile-automator/issues/424) | The generate guide renders some placeholders badly, and its auto-assertion rule produces scenarios `mauto run` cannot finish unattended |
| [#425](https://github.com/sh3lan93/mobile-automator/issues/425) | `mauto elements --human` prints only a count |
| [#426](https://github.com/sh3lan93/mobile-automator/issues/426) | There is no `mauto config unset` |

The CI dispatches found no further Greenlight defects: every failure above has a
cause outside Greenlight or is the known #378 limit.

## Limits

- **Android only.** iOS was not run: Notesnook ships no simulator build, and
  building one needs a CocoaPods toolchain that was out of scope here.
- **The note editor is a WebView.** Plain text is readable (the body and the
  title), but formatting has no observable state, so no scenario checks rich
  text.
- **Text-field placeholders are not listed** on mobilecli (as on Flutter,
  [#251](https://github.com/sh3lan93/mobile-automator/issues/251)), so a
  field is reachable only once it has text or focus.
- **No toggle state and no focus information** in the element list, so
  scenarios wait for an outcome rather than checking a switch or a cursor.
- **One release build, one emulator profile.** The numbers say how the suite
  behaves on a stock API 36 x86_64 emulator on GitHub-hosted runners, not on
  real devices or older Android versions.
- **Onboarding is exercised once per install**, by whichever scenario runs
  first after a fresh install.

## Reproduce it

Locally, with an Android emulator running, follow the steps in the case
study's
[README](https://github.com/sh3lan93/mobile-automator/blob/main/case-study/notesnook/README.md#reproduce-locally).
In CI, dispatch the workflow:

```bash
gh workflow run case-study-notesnook.yml
```
