---
title: "How do AI agents test mobile apps? Inside the Greenlight model"
description: "How do AI agents test mobile apps? They inspect the UI through tools, act, and judge only what tools cannot. See the agent, CLI, engine, and device split."
---

# How do AI agents test mobile apps? Inside the Greenlight model

AI agents test mobile apps by inspecting the app's UI through a tool interface, acting on what they find, and judging only the results a deterministic tool cannot decide. In the `glight` model, the agent is the brain: it chooses the flow, describes targets, assembles the test, and judges eight visual assertion types. The `glight` CLI is the hands: it lists elements, taps, types, swipes, evaluates eighteen mechanical assertions, and compares screenshots against baselines. A device engine, mobile-mcp, translates those calls into Android and iOS actions. Replay runs without an agent when every assertion is mechanical or baseline-backed.

That split is the whole design. It is not "AI vision" driving every tap. It is a language model making the decisions that need judgment, and a deterministic CLI making the decisions that do not.

## The loop, in one diagram

```
Agent (brain)
  chooses the device, the flow, the targets, and the scenario
  judges the 8 agent-judged assertion types
        │
        │ runs glight verbs
        ▼
glight CLI (hands)
  resolves target strings against the live element list
  performs tap / type / swipe / launch / install
  evaluates 18 mechanical assertions and screenshot_match
  writes the result, reports, and exit code
        │
        │ wraps
        ▼
mobile-mcp (device engine)
  translates calls into adb / simulator / device mechanics
        │
        ▼
Device, emulator, or simulator
```

The agent never talks to the engine directly. It talks to `glight`. The CLI is the only agent-facing device surface, and every verb returns the same JSON envelope: `{ok, data, error, hint, schema_version}`. That uniform contract is what lets Claude Code, Cursor, Gemini CLI, GitHub Copilot, OpenAI Agents, or a custom runtime drive the same tool without an adapter.

## What the agent decides

The agent owns judgment:

- **What to test.** It picks a flow from a description, a bug report, or a business-critical path.
- **How to describe a target.** "The Sign in button", "the search field", "the row menu". It resolves the wording against the element list it receives from `glight elements`.
- **How to structure the scenario.** Which steps, in what order, with which waits and assertions.
- **The verdict for eight assertion types.** `element_state`, `visual_state`, `color_style`, `alert_present`, `alert_text`, `toast_visible`, `keyboard_visible`, and `dark_mode_active` return `needs_agent` with `pass: null`. The agent judges them, often from a screenshot, and records a verdict with `glight result add-assertion`.
- **What a failure means.** A failed step or a timeout is data; the agent decides whether it is an app bug, a bad target, or a test that needs a wait.

An agent may also read `glight memory show` for app knowledge and prior runs, and write durable facts with `glight memory add --kind app-knowledge`. That is how it avoids rediscovering the same quirk every session.

## What the CLI decides

The CLI owns determinism:

- **Target resolution.** A target is visible text or an accessibility label, never a resource ID. The runner uses the first matching element whose bounds intersect the screen. An element listed off-screen is not a candidate.
- **Device actions.** Tap, long-press, double-tap, type, swipe, scroll, press, launch, terminate, install, uninstall, open a URL, set orientation. In platform-agnostic mode, semantic actions such as `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, and `clear_text` resolve to the right native mechanics.
- **Waits and control flow.** `wait_for_element`, `wait_for_element_gone`, `wait_for_loading_complete`, retry policies, conditions, variables captured from the screen, and nested sub-steps.
- **Eighteen mechanical assertions.** Element existence, visibility, exact text, substrings, regex patterns, counts, list state, screen titles, accessibility labels, permission dialogs, and variable comparisons. The CLI reads the element list and returns pass or fail.
- **One pixel assertion.** `screenshot_match` captures a stable screenshot and compares it with a stored baseline. It is a pixel diff, not a judgment. Masks exclude regions that legitimately change.
- **The result and the exit code.** `glight run` writes a result file and exits `0` passed, `6` test failed, `7` incomplete, or `2` engine timeout. `--junit` and `--html` render the same run for CI and for a person.

The CLI does not decide whether the app "looks right" in general. It decides the assertion types it can evaluate, and it says so when it cannot.

## The limits

The design has real limits, and they are worth stating plainly:

- **The element model is shallow.** It does not carry enabled, focused, checked, or selected state. `element_state` is agent-judged for that reason.
- **Dialogs have no platform-agnostic sign.** `alert_present` and `alert_text` are agent-judged because the element list does not expose a cross-platform marker that a dialog is up.
- **WebViews expose text, not structure.** On the Notesnook case study, the React Native note editor is a WebView. Plain text is readable; rich-text formatting has no observable state.
- **Flutter can lose labels.** On some Flutter builds, text fields are listed without their labels on Android and on iOS simulators. The app is still testable, but a field may need a coordinate tap.
- **iOS coverage is asymmetric.** iOS simulators are verified weekly by CI, though not as a required check. Real iOS devices are not verified by any CI job or recorded manual run.
- **Agent judgment is only as good as the agent.** If an agent misreads a screenshot, the verdict is wrong. The CLI cannot audit a judgment call.
- **No network mocking or JavaScript bridge access.** The agent drives the installed app from outside. If a test needs to stub a request or inspect React props, a gray-box tool is the better instrument.

None of these limits turns the default path into AI vision. Screenshots are used when an assertion type needs judgment. The mechanical path reads the element list.

## The CI boundary

The assertion split is also the CI contract:

| Group | Count | Who decides | Result without an agent |
|---|---|---|---|
| Mechanical | 18 | `glight assert` over the element list | Pass or fail |
| Pixel | 1 (`screenshot_match`) | `glight assert` against a baseline | Pass or fail, once a baseline exists |
| Agent-judged | 8 | The host agent | `needs_agent`, exit `7` |

A scenario that uses only the first two groups replays to a verdict with no agent. That is the path a CI job needs. A missing `screenshot_match` baseline also returns `needs_agent`, so record baselines on a known-good screen and commit them with the scenarios.

`glight run` and `glight suite` do not start an agent. They never call a model. If a scenario needs judgment, they stop honestly at exit `7` instead of guessing. That is the difference between a deterministic test suite and a model in the loop.

## What the evidence supports

The repository's Notesnook case study is the public example: a real React Native app, a pinned release APK, 11 scenarios and 55 assertions, all mechanical. On the default `mobilecli` engine, 55 of 55 scenario runs passed across five repetitions, with zero flaky scenarios and a suite median of 248 seconds, measured on release 2.0.1. On the `legacy` engine, 20 of 55 passed; all 35 failures were the same `clear_text` limitation on Android. The first dispatch reported 14.5% because of ANR dialogs and a race in the study's own harness, not because of the app or `glight`. Six tool defects were filed during authoring.

Those numbers say something narrow and useful: a mechanical suite can replay a real app reproducibly on the default engine. They do not say that an agent can test anything, or that agent-judged assertions are reliable. The split is what makes the claim honest.

## Where to go next

- [Claude Code mobile testing](claude-code-mobile-testing.md) to set up a host agent end to end.
- [Mobile MCP server](mobile-mcp.md) to connect any MCP-capable agent.
- [Assertion types](reference/assertions.md) for the 18/1/8 split and each type's rule.
- [React Native test automation](react-native-test-automation.md) and [Flutter automated testing](flutter-test-automation.md) for real app workflows.
- [Run mobile tests in CI](ci/github-actions.md) for the agent-free replay path.
- [Maestro alternative](vs/maestro.md) and [Appium alternative](vs/appium.md) for tool comparisons.
- [Architecture](concepts/architecture.md) for the full contract and data flow.
