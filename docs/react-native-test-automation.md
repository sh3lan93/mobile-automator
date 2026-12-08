---
title: "React Native test automation: the Notesnook case study"
description: "React Native test automation on a real app: 11 Greenlight scenarios against Notesnook's WebView editor, 55 of 55 runs on the default engine, zero flakes."
---

# React Native test automation: the Notesnook case study

React Native test automation usually splits into three layers. Jest tests exercise JavaScript logic without a device. Detox runs a gray-box E2E suite against a test build with native synchronization hooks. A black-box tool drives the installed app through the accessibility tree, with no knowledge of the JavaScript running inside it.

`glight` is the third kind. It does not import your React Native modules, instrument the bridge, or need a test build. It installs the app you ship, lists the elements on screen, and acts on what a user can see. This page shows what that looks like on a real React Native app: Notesnook, an end-to-end encrypted notes app with a WebView editor.

## The app and the suite

Notesnook 3.4.18 is a published Android release APK, SHA-256 pinned. Nothing in the app was modified, rebuilt, or instrumented. Scenarios use only on-screen text and accessibility labels, never Android view IDs.

The suite has 11 platform-agnostic scenarios and 55 assertions:

| Scenario | What it checks |
|---|---|
| `first_run_offline_home` | Fresh-install onboarding ends on the offline notes home |
| `create_note` | A new note with a title is listed |
| `edit_note_title` | Renaming a note leaves only the new title |
| `pin_note` | Pinning a note adds a PINNED section |
| `search_finds_note` | Search reports one result naming the note |
| `search_no_results` | A search nothing matches shows the no-results message |
| `notebook_create_delete` | A notebook is created from the side menu and deleted |
| `tag_note` | A tag from the actions sheet shows on the row |
| `trash_and_restore` | A note moved to trash can be restored |
| `sort_by_title` | Switching the sort to Title marks it selected |
| `settings_font_size` | The editor's default font size can be raised |

Every assertion is mechanical: `element_exists`, `element_not_exists`, or `pattern_match`. `glight run` decides each one from the element list and never stops for an agent.

## Results

Five runs per engine, measured on release 2.0.1 of `glight-cli`, each on a fresh API 36 x86_64 emulator on GitHub-hosted runners, animations off, retries off.

| Engine | Scenario runs passed | Flaky scenarios | Suite median |
|---|---|---|---|
| `mobilecli` (default) | 55 / 55 (100%) | 0 | 248 s |
| `legacy` | 20 / 55 (36.4%) | 0 | 336 s |

No scenario was flaky: every scenario gave the same outcome in all five runs. All 35 legacy failures had one cause. Notesnook pre-fills a new note's title, so naming a note means clearing that text. The legacy engine has no delete key on Android and fails with `Button "BACKSPACE" is not supported`. Seven scenarios hit that at their first `clear_text`; the default engine is unaffected.

The first dispatch reported 14.5% on the default engine. Both causes were in the study's harness: ANR dialogs covered the app in 5 of 10 runs, and seven scenarios tapped a generated title before the editor had saved it. After settling the emulator and adding a `wait_for_element` on the generated title, the suite reached 55/55. Six `glight` defects were filed while authoring.

## Setting up an RN project

From the React Native project root:

```bash
npm i -g glight-cli
glight init --agent claude      # or: cursor | gemini | copilot | agents | all
glight setup --mode agnostic
glight devices
```

Use `--mode agnostic` when one scenario should run on both Android and iOS. The mode maps OS gestures such as back and keyboard dismissal to semantic actions. Notesnook is Android-only in the case study, but its scenarios are cross-platform and use those actions.

Then ask the agent to author a flow:

```text
/glight-generate

Test creating a note: launch the app, open the editor, type a body,
wait for the generated title, replace the title with "CS Create Note",
and check the note is listed on the home screen.
```

A create-note scenario from the case study:

```json
{
  "$schema_version": "2.1",
  "scenario_id": "create_note",
  "name": "Create a note with a title",
  "description": "Creates a note, names it, and checks it is listed",
  "platform": "cross-platform",
  "app_package": "com.streetwriters.notesnook",
  "metadata": { "app_version": "3.4.18", "environment": "production" },
  "tags": ["notesnook", "notes", "smoke"],
  "steps": [
    { "id": "launch", "action": "launch_app", "description": "Launch Notesnook" },
    {
      "id": "wait_home",
      "action": "wait_for_element",
      "description": "Wait for the notes home",
      "target": "Search in Notes",
      "wait_config": { "type": "element_visible", "timeout_ms": 20000 }
    },
    {
      "id": "open_editor",
      "action": "tap",
      "description": "Start a new note",
      "target_pattern": "^(Create a new note|󰐕)$"
    },
    { "id": "type_body", "action": "type", "description": "Type the body", "value": "Created by the case study" },
    {
      "id": "wait_title",
      "action": "wait_for_element",
      "description": "Wait for the generated title",
      "target_pattern": "^Note \\d{2}-\\d{2}-\\d{4}",
      "wait_config": { "type": "element_visible", "timeout_ms": 15000 }
    },
    {
      "id": "tap_title",
      "action": "tap",
      "description": "Focus the title",
      "target_pattern": "^Note \\d{2}-\\d{2}-\\d{4}"
    },
    { "id": "clear_title", "action": "clear_text", "description": "Empty the generated title" },
    { "id": "type_title", "action": "type", "description": "Type the new title", "value": "CS Create Note" }
  ],
  "assertions": [
    {
      "id": "note_listed",
      "after_step": "type_title",
      "type": "element_exists",
      "description": "The note is listed",
      "element_description": "CS Create Note"
    }
  ]
}
```

Replay it with:

```bash
glight run .glight/scenarios/create_note.json --junit reports/create_note.xml
```

Its median time on the default engine was 20.7 seconds. Exit `0` means passed, `6` means the app failed, `7` means an assertion still needs an agent, and `2` means the device engine timed out. A run writes a finalized result to `.glight/results/`.

## What is easy in React Native

- **Text and labels are usually present.** React Native maps `Text`, `TextInput`, and accessibility props into the platform tree. A target like "Search in Notes" resolves without a test ID.
- **The release build is the test target.** There is no test build to produce and no instrumentation to keep in sync.
- **One scenario covers both platforms.** In agnostic mode, the same JSON launches the Android package and the iOS bundle when both use the same application identifier.
- **Errors are visible.** A red screen or an error boundary is on screen, so a screenshot shows it without a bridge hook.

## What is hard, and how the case study handled it

**The editor is a WebView.** Notesnook's note editor is web content. The case study can read plain text from the body and title, but formatting has no observable state, so no scenario checks bold or italic. A flow that depends on rich-text semantics needs a different instrument.

**Text-field placeholders are not listed.** On the default engine, an empty field's placeholder is not in the element list. A field becomes reachable once it has text or focus. Notesnook waits for the body placeholder "Start writing your note", taps, and types.

**No toggle state and no focus information.** The element model does not carry checked, selected, or focused state. A scenario waits for the outcome the switch produces, such as a PINNED section appearing.

**Icons may have no accessibility label.** Notesnook draws many icons with an icon font and gives them no label. The side menu, add button, and row menu are targeted by glyph text. The trash action is the icon above the "Move to trash" label. This is app-specific knowledge worth keeping with `glight memory add --kind app-knowledge`.

**Screens need waits, not fixed delays.** In the first dispatch, the editor had always saved by the time the authoring machine tapped the title; on a slower CI emulator it had not. A `wait_for_element` on the generated title fixed it.

## Detox, Maestro, and Greenlight

**Detox** is the strongest choice when you need gray-box control. It runs a test build with native synchronization hooks, so it can wait for the JavaScript bridge and timers to go idle, and it integrates with Jest. It fits network stubbing, deep component-level scenarios, and teams that want tests in the same JavaScript ecosystem as the app. The cost is a test build and synchronization behavior to debug.

`glight` is black-box and deliberately has none of that. It cannot see the bridge, stub a network call, or assert on React props. It can drive the release build and let an agent author a scenario from plain English. If you need deterministic control of JavaScript timers, Detox is the better tool.

**Maestro** is the closer comparison: also black-box, also drives the installed app. Maestro wins on YAML readability, Studio, Cloud, and maturity. `glight` offers agent-native authoring, structured JSON, semantic cross-platform actions, and an explicit exit `7` when an assertion needs judgment. See the [Maestro comparison](vs/maestro.md).

## CI

For a React Native app with mechanical assertions, the CI shape is simple:

```bash
glight validate --strict .glight/scenarios/create_note.json
glight suite .glight/scenarios --include-tags smoke \
  --junit reports/suite.xml --html reports/suite.html
```

`glight suite` runs the scenarios one after another on one device and writes one merged report per format. Exit `6` if any failed, `2` if any timed out, `7` if any is incomplete, otherwise `0`. The Notesnook suite is agent-free because every assertion is mechanical.

Two CI details are worth copying:

- **Settle the emulator before the suite.** A freshly booted CI emulator can raise a System UI or launcher ANR dialog that covers the app. Turn error dialogs off, answer any dialog already showing, and wait for a non-dialog window to hold focus. The shared [`showcase-app/ci/settle-emulator.sh`](https://github.com/sh3lan93/glight/blob/main/showcase-app/ci/settle-emulator.sh), which the case study runs, does this; the [GitHub Actions recipe](ci/github-actions.md) shows the workflow.
- **Do not count a boot-time dialog as an app failure.** The first dispatch's 14.5% was harness noise. Classify infrastructure failures separately, or you will debug the app for a problem in the emulator.

## Limits

- The case study is Android only. Notesnook ships no simulator build, and building one needs a CocoaPods toolchain that was out of scope.
- One release build and one emulator profile. The numbers describe a stock API 36 x86_64 emulator on GitHub-hosted runners, not real devices or older Android versions.
- iOS simulators are verified weekly by CI; real iOS devices are not verified at all. See [iOS support and verification](reference/ios-verification.md).
- WebView formatting, toggle state, and focus state are not observable. Assert on outcomes instead.
- The default engine drops some text-field labels on Flutter, and the same class of label loss can appear in React Native WebViews. Check `glight elements` on the screen before assuming a target will resolve.

## Related pages

- [Notesnook case study](case-studies/notesnook.md) for the full method, every failure, and the authoring log.
- [Flutter automated testing](flutter-test-automation.md) for the same workflow on a Flutter app.
- [Appium alternative](vs/appium.md) and [Maestro alternative](vs/maestro.md) for tool comparisons.
- [Assertion types](reference/assertions.md) for the mechanical and agent-judged split.
- [GitHub Actions recipe](ci/github-actions.md) for agent-free replay in CI.
