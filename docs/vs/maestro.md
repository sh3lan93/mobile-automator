---
title: "Maestro alternative: Greenlight for agent-authored mobile tests"
description: "Compare Greenlight and Maestro honestly: Maestro's mature YAML tooling versus agent-authored JSON, semantic cross-platform actions, and agent-free CI replay."
---

# Maestro alternative: Greenlight for agent-authored mobile tests

Maestro and `glight` both drive a mobile app from outside the app process. Both can tap a button, type into a field, and fail a CI job when the screen is wrong. The difference is where the test comes from and what the file can express once it exists.

Maestro is the more mature product. If you already have a working Maestro suite, this page is not an argument to throw it away. It is for teams deciding where to invest next, especially teams whose authoring is increasingly done by an AI coding agent.

The one measured comparison is in the [benchmark](../case-studies/benchmark.md#greenlight-vs-maestro-mcp): an agent authoring the same flow through each tool's MCP server (see [Maestro MCP](#maestro-mcp)). No Maestro suite was run for the Notesnook case study; its numbers below measure `glight`'s two device engines, not Maestro.

## Where Maestro wins

**Maturity.** Maestro has been in production longer and has a larger user base. `glight` is newer and its iOS coverage is narrower, as described below.

**YAML fluency.** Maestro flows are short, readable YAML that a person can write and review without a schema reference. A simple flow fits on a screen. That is a real advantage for hand-maintained suites.

**Maestro Studio.** An interactive inspector helps you build and debug flows, especially while learning the tool or chasing a stubborn selector.

**Maestro Cloud.** A hosted device service removes the work of maintaining emulators and simulators. `glight` has no hosted offering. You run it on your own devices or CI runners.

**Ecosystem and support.** More integrations, more community answers, and a commercial vendor.

None of those points is a knock on `glight`. They are the normal advantages of a more mature project.

## Maestro MCP

Maestro has its own MCP server. It ships inside the Maestro CLI and starts with `maestro mcp`, over stdio. Maestro 2.13.0 serves ten tools: `list_devices`, `take_screenshot`, `run`, `inspect_screen`, `cheat_sheet`, `open_maestro_viewer`, `list_cloud_devices`, `run_on_cloud`, `get_cloud_run_status` and `describe_cloud_run`. There are no separate tap or type tools: the agent drives the device by passing inline YAML to `run`, which also runs flow files or a directory filtered by tags. The four cloud tools need `maestro login` or a `MAESTRO_CLOUD_API_KEY`. See the [Maestro MCP docs](https://docs.maestro.dev/get-started/maestro-mcp) and the [Maestro README](https://github.com/mobile-dev-inc/maestro).

Maestro MCP also leaves a test you can rerun. Maestro's README describes the loop: the agent writes plain YAML, runs it until it passes, and the flow stays in the repository as a deterministic test for CI. So the regression argument on the [raw mobile-mcp page](mobile-mcp.md) does not separate Greenlight from Maestro MCP. Both end with a file that replays without an agent.

What differs:

- **The file format.** A `glight` scenario is JSON against a published schema, checked by `glight validate` before it runs. A Maestro flow is YAML in Maestro's own syntax, checked when `run` loads it.
- **The judgment boundary.** `glight` marks, per assertion type, whether a check is mechanical or needs an agent, and a replay that still needs judgment ends `incomplete` with exit `7`. Maestro flows are deterministic and have no such class.
- **The contract.** Every `glight` verb returns the same `{ok, data, error, hint, schema_version}` envelope, which an agent and a CI job read the same way.
- **The hosts.** `glight` installs skills for several agents and serves the same workflows as MCP prompts through `glight mcp`. Maestro MCP serves tools to any MCP-capable host.

Where Maestro is ahead here: Maestro Cloud is reachable from the same server, Maestro also tests web apps through Chromium, and the server has a tool that opens the Maestro Viewer. `glight` has none of these.

The [benchmark](../case-studies/benchmark.md#greenlight-vs-maestro-mcp) measured both: an agent authored the same nine-step flow three times with each, on Maestro 2.13.0 and an Android emulator. Maestro MCP was cheaper to author, a median of $0.11 against $0.14, with fewer tokens and fewer turns (10 against 16). Agent time (92 seconds against 96) and time to first test (1.6 minutes each) were a tie. Greenlight's agent-free replay was about twice as fast, a median of 18 seconds against 35. Both passed 3/3 and both left a test that replays with no agent. With three runs per arm, cost and time do not decide between the two; the differences in the list above do.

## Where Greenlight differs

### Authoring by an agent, not by hand

`glight init --agent claude` installs Agent Skills that teach a coding agent when to author a scenario, how to explore the app with `glight elements`, and how to validate the result. `glight mcp` exposes the same workflows as prompts to any MCP-capable agent. You describe a flow in English; the agent drives the app, resolves targets, and writes the JSON.

Maestro can also be driven by an agent, through its own MCP server (see [Maestro MCP](#maestro-mcp)). Maestro MCP's tools include a `cheat_sheet`; `glight` ships the workflow, the verb contract, and the JSON schemas as part of the tool. The `glight` schema makes the agent's output more constrained and easier to validate.

### Structured JSON with real control flow

A `glight` scenario is JSON with named step IDs, 20 action types, 27 assertion types, variables captured from the screen, retry policies, conditions, and nested sub-steps. The runner understands all of it. A step can retry on failure, run only when a prior step was skipped, or repeat a sub-flow after a tap.

That structure is harder to read than a short YAML flow. It pays off when a flow has branches, retries, or data dependencies that would otherwise become custom code around the test file. Maestro users can reach for helper code for the same jobs; the tradeoff is where the logic lives, not whether it is possible.

### Semantic actions across Android and iOS

In `glight`'s platform-agnostic mode, OS-shaped gestures become semantic actions: `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, and `clear_text`. One scenario file can run on both platforms, with each action resolved to the right native mechanism at replay time. The Reel Tracker showcase app in this repository replays the same JSON on an Android emulator and an iOS simulator.

Maestro also targets multiple platforms. The `glight` difference is the explicit semantic layer: the scenario says "go back", not "tap the Android back button" or "swipe from the left edge", and the CLI reports what it resolved, for example `{"platform": "android", "mechanism": "button:BACK"}`.

### An explicit line between judgment and determinism

`glight` splits its 27 assertion types into three groups:

- 18 are decided mechanically by `glight assert` over the element list.
- 1, `screenshot_match`, is a pixel diff against a stored baseline.
- 8 are left `needs_agent` with `pass: null` for the host agent to judge.

A scenario that uses only mechanical types and recorded `screenshot_match` baselines replays to a verdict with no agent. A scenario that uses any of the eight agent-judged types ends `incomplete` with exit code `7` when no agent finishes it. CI can tell the difference between "the app passed", "the app failed", and "a model still needs to look at this".

Maestro is deterministic by design; it does not need an agent to replay. The `glight` advantage is not that Maestro needs one. It is that `glight` makes the judgment boundary explicit at the assertion level, so a suite can be authored with agent help and then replayed without one, and any assertion that still needs judgment is a visible `7`, never a silent pass.

### A uniform machine contract

Every `glight` verb returns `{ok, data, error, hint, schema_version}`. `glight run` exits `0` for passed, `6` for a failed test, `7` for incomplete, and `2` for an engine timeout. `--junit` writes a report where every step and assertion is a test case, and `--html` writes a self-contained page with embedded screenshots. A CI job branches on the exit code, not on parsed console text.

Maestro has its own reporting and CI integrations. If yours already work, that is a reason to stay.

## Evidence from the Notesnook case study

The repository's Notesnook case study is the closest thing to a public stress test of the replay path. It used a real React Native app, the published 3.4.18 Android APK, checked against a pinned SHA-256, unmodified and not instrumented. The suite has 11 scenarios and 55 assertions.

| Engine | Scenario runs passed | Flaky scenarios | Suite median |
|---|---|---|---|
| `mobilecli` (default) | 55 / 55 (100%) | 0 | 248 s |
| `legacy` | 20 / 55 (36.4%) | 0 | 336 s |

Five runs per engine, measured on release 2.0.1 of `glight-cli`, one fresh emulator per run, retries off. All 35 legacy failures were the same cause: `clear_text` is unsupported on Android in the legacy engine, so each of the seven scenarios that names a note failed at its first `clear_text`.

The first dispatch of the same study reported 14.5% on the default engine. Both causes were in the study's own harness: boot-time ANR dialogs covering the app, and a race where a scenario tapped a note title before the editor had saved it. After the harness was fixed, the suite reached 55/55. Six `glight` defects were filed during authoring. The first number was wrong, and the write-up says so.

What this evidence supports: `glight run` can replay a nontrivial suite on a real app reproducibly on its default engine, across five repetitions. It does not support any claim that `glight` is better than Maestro. The study ran no Maestro suite, and the [benchmark](../case-studies/benchmark.md#greenlight-vs-maestro-mcp)'s authoring comparison came out close.

## Side by side

| Dimension | Maestro | Greenlight |
|---|---|---|
| Primary authoring | Hand-written YAML flows | JSON scenarios, usually authored by an AI agent |
| Readability of a simple test | Strong | Weaker; JSON is verbose |
| Structured control flow | Available through the tool and helper code | Built into the schema: retries, conditions, sub-steps, variables |
| Cross-platform gestures | Platform-specific steps | Semantic actions resolved at replay time in agnostic mode |
| Agent integration | Its own MCP server, `maestro mcp`; the agent runs inline YAML | Native skills and an MCP prompts server |
| Replay without an agent | Standard | Standard for mechanical assertions; explicit exit `7` when judgment is pending |
| Reporting | Built-in ecosystem | JUnit and self-contained HTML, with per-step and per-assertion test cases |
| Hosted device cloud | Maestro Cloud | None |
| Interactive inspector | Maestro Studio | `glight elements`, `glight screenshot`, and the agent |
| Maturity | Higher | Lower; 2.x, iOS real devices unverified |

## When to stay on Maestro

Stay if most of these are true:

- Your team already writes and reviews Maestro flows comfortably.
- You depend on Maestro Studio for debugging or onboarding.
- You need Maestro Cloud, or a vendor relationship, to run devices.
- Your suite is hand-maintained and you do not want an agent in the authoring loop.
- You need the broader maturity and community answers that a longer-lived project provides.
- Your iOS matrix includes real devices and you need a tool with a longer track record there.

## When Greenlight is a better fit

Consider `glight` if most of these are true:

- Your tests are increasingly authored by Claude Code, Cursor, or another coding agent.
- You want one scenario file to run on Android and iOS, with OS gestures resolved semantically.
- You need retries, conditions, variables, and nested flows inside the test format.
- You want a hard, machine-readable boundary between deterministic assertions and assertions that need a model's judgment.
- You want a uniform JSON envelope and exit codes that a CI job can branch on without scraping logs.
- You are willing to run your own devices, and you can accept that iOS simulators are verified while real iOS devices are not.

## Practical migration

There is no Maestro YAML importer. A flow does not map one-to-one to a `glight` scenario, and pretending otherwise would produce a worse suite.

A workable path:

1. Keep the Maestro suite running.
2. Pick one smoke flow with mechanical outcomes.
3. Re-author it as a `glight` scenario, either by hand or with an agent, targeting visible text and accessibility labels.
4. Run it with `glight run --junit` in the same CI job as the Maestro suite.
5. Compare stability over several runs before moving more flows.

Running both is normal. The two tools do not conflict; they drive the same app from outside.

## Caveats

- `glight`'s iOS support is narrower. Simulators are verified weekly by CI, but those runs are not a required check. Real iOS devices are not verified by any CI job or recorded manual run. See [iOS support and verification](../reference/ios-verification.md).
- Eight assertion types need an agent. In CI they produce exit `7`, not a pass. A suite that relies on them is not agent-free.
- `glight` is newer. Its CLI, envelope, schemas, and exit codes are covered by a stability promise from 1.0; guide prose and generated host files are not.

## Related pages

- [Appium alternative](appium.md) for a comparison focused on the WebDriver model.
- [How AI agents test mobile apps](../how-ai-agents-test-mobile-apps.md) for the architecture.
- [Notesnook case study](../case-studies/notesnook.md) for the method and every failure.
- [GitHub Actions recipe](../ci/github-actions.md) for agent-free replay in CI.
- [Assertion types](../reference/assertions.md) for the 18/1/8 split.
