---
title: "Claude Code mobile testing: install mauto and run a test"
description: "Claude Code mobile testing with mauto: install the CLI, add Agent Skills and MCP, generate a scenario, and replay it on a device with no test code."
---

# Claude Code mobile testing: install mauto and run a test

Claude Code can drive a real Android or iOS device, but it should not improvise every tap. `mauto` gives it a deterministic tool surface for mobile QA: list elements, tap, type, swipe, assert, and replay a saved scenario. Claude Code decides what the test should do. `mauto` performs the steps and returns a JSON envelope the agent can branch on.

This tutorial goes from an empty project to a passing replay. Run `mauto --version` to confirm what you have. The same workflow works with Cursor, Gemini CLI, GitHub Copilot, and OpenAI Agents, but the file paths and slash commands below are Claude Code's.

## What this looks like

A real run, recorded end to end: Claude Code writes a scenario for a movie app on an iPhone simulator, then `mauto run` replays it with no agent in the loop. 36 seconds, no test code written by hand.

<figure>
  <video autoplay muted loop playsinline preload="metadata" poster="../assets/demo-poster.webp" width="1000" height="508" src="../assets/demo.mp4" aria-label="Screen recording: Claude Code writes a test scenario for a movie app on an iPhone simulator, then mauto run replays it without the agent.">
    <p>Your browser cannot play this recording. <a href="../assets/demo.gif">Open the GIF version</a> (7.9 MB).</p>
  </video>
  <figcaption>An agent writes the test; <code>mauto run</code> replays it deterministically. Same scenario, same result, no agent required at replay time.</figcaption>
</figure>

## Prerequisites

- Node.js 22.12 or newer.
- macOS or Linux. On Windows, run inside WSL2.
- Claude Code installed and signed in.
- A mobile project with a build you can install.
- A booted Android emulator or iOS simulator, or a connected device.

iOS needs a macOS host with Xcode. iOS simulators are the verified iOS target: CI drives them weekly, while real iOS devices are not verified by any CI job or recorded manual run. Keep that distinction in mind before you promise iOS coverage to anyone.

## 1. Install the CLI

```bash
npm i -g mobile-automator
mauto --version
```

The package installs the `mauto` binary and a pinned mobile-mcp device engine from `node_modules`. Nothing is fetched from the network when a verb runs.

## 2. Wire Claude Code into the project

From the mobile project root:

```bash
cd ~/projects/shop
mauto init --agent claude
```

A successful init lists every file it wrote or left unchanged:

```json
{
  "ok": true,
  "data": {
    "agent": "claude",
    "changes": [
      { "path": "/Users/you/projects/shop/.claude/commands/mobile-automator-generate.md", "status": "created" },
      { "path": "/Users/you/projects/shop/.claude/commands/mobile-automator-execute.md", "status": "created" },
      { "path": "/Users/you/projects/shop/.claude/commands/mobile-automator-setup.md", "status": "created" },
      { "path": "/Users/you/projects/shop/.claude/skills/mobile-automator-generate/SKILL.md", "status": "created" },
      { "path": "/Users/you/projects/shop/.claude/skills/mobile-automator-execute/SKILL.md", "status": "created" },
      { "path": "/Users/you/projects/shop/.claude/skills/mobile-automator-setup/SKILL.md", "status": "created" },
      { "path": "/Users/you/projects/shop/.mcp.json", "status": "created" }
    ]
  },
  "schema_version": "2.1"
}
```

`status` is `created`, `updated`, or `unchanged`. Init is idempotent: re-running it converges the files it owns and leaves the rest of `.mcp.json` alone. If `.mcp.json` is not valid JSON, init refuses to touch it and exits with `invalid_input`; fix the file and run init again.

## 3. Scaffold the workspace

```bash
mauto setup
```

```json
{
  "ok": true,
  "data": {
    "created": [
      "/Users/you/projects/shop/.mobile-automator",
      "/Users/you/projects/shop/.mobile-automator/scenarios",
      "/Users/you/projects/shop/.mobile-automator/screenshots",
      "/Users/you/projects/shop/.mobile-automator/results",
      "/Users/you/projects/shop/.mobile-automator/memory",
      "/Users/you/projects/shop/.mobile-automator/.gitignore",
      "/Users/you/projects/shop/.mobile-automator/config.json"
    ],
    "upgraded": [],
    "configWritten": true,
    "mode": "platform-aware",
    "modeChanged": null
  },
  "schema_version": "2.1"
}
```

`mauto setup` is mechanical. For a cross-platform app, scaffold with `mauto setup --mode agnostic` so OS gestures become semantic actions. The setup skill can then inspect the codebase and fill in `config.json` through `mauto config set`, but scaffolding alone is enough to author a test.

## 4. Confirm Claude Code can see a device

```bash
mauto devices
```

```json
{
  "ok": true,
  "data": [
    { "id": "emulator-5554", "name": "Pixel_6_API_36", "platform": "android", "state": "device" }
  ],
  "schema_version": "2.1"
}
```

If more than one device is listed, pin the one you mean with `mauto devices use <id>`. Then restart Claude Code so it picks up the new skills, commands, and MCP entry.

## 5. Generate a scenario

In Claude Code:

```text
/mobile-automator-generate
```

Describe the flow in plain English:

```text
Test search with no results:
1. Launch the app.
2. Wait for the home screen.
3. Tap the search field.
4. Type "zzzz".
5. Wait for the no-results message.
6. Check the message says no products were found.
```

Claude Code pulls `mauto guide generate`, checks the device, explores the app with `mauto elements`, and writes a scenario to `.mobile-automator/scenarios/`. A generated file looks like this:

```json
{
  "$schema_version": "2.1",
  "scenario_id": "search_no_results",
  "name": "Search with no results",
  "description": "Searches for a query with no matches and checks the empty state",
  "platform": "cross-platform",
  "app_package": "com.example.shop",
  "metadata": { "app_version": "2.4.1", "environment": "staging" },
  "tags": ["search", "smoke"],
  "steps": [
    { "id": "launch", "action": "launch_app", "description": "Launch the app" },
    {
      "id": "wait_home",
      "action": "wait_for_element",
      "description": "Wait for the home screen",
      "target": "Search products",
      "wait_config": { "type": "element_visible", "timeout_ms": 15000 }
    },
    { "id": "tap_search", "action": "tap", "description": "Focus the search field", "target": "Search products" },
    { "id": "type_query", "action": "type", "description": "Type a query with no matches", "value": "zzzz" },
    {
      "id": "wait_empty",
      "action": "wait_for_element",
      "description": "Wait for the empty state",
      "target": "No products found",
      "wait_config": { "type": "element_visible", "timeout_ms": 10000 }
    }
  ],
  "assertions": [
    {
      "id": "empty_message",
      "after_step": "wait_empty",
      "type": "text_contains",
      "description": "The empty state explains that nothing matched",
      "element_description": "No products found",
      "expected_substring": "No products"
    },
    {
      "id": "search_field_kept",
      "after_step": "type_query",
      "type": "element_text",
      "description": "The query stays in the search field",
      "element_description": "Search products",
      "expected_value": "zzzz"
    }
  ]
}
```

The split of responsibility matters more than the JSON syntax:

| Claude Code decides | `mauto` decides |
|---|---|
| Which flow to test and in what order | Whether a target string resolves to an on-screen element |
| How to describe a target in words | The tap, type, swipe, or button press itself |
| Which assertions express the intent | The 18 mechanical assertion types |
| The verdict for the 8 agent-judged assertion types | `screenshot_match`, as a pixel diff against a stored baseline |
| Whether a failure is an app bug or a bad test | Retries, conditions, waits, result files, and exit codes |

There are 27 assertion types in total. Eighteen are evaluated deterministically by `mauto assert` over the element list. One, `screenshot_match`, is a pixel comparison against a reference image. The other eight return `needs_agent` with `pass: null`: `element_state`, `visual_state`, `color_style`, `alert_present`, `alert_text`, `toast_visible`, `keyboard_visible`, and `dark_mode_active`. Claude Code judges those, often from a screenshot, and records each verdict with `mauto result add-assertion`. Mechanical assertions are not a vision model in disguise; the CLI reads the element list.

## 6. Execute the scenario

```text
/mobile-automator-execute
```

Claude Code validates the scenario, confirms the device and app, then runs:

```bash
mauto run .mobile-automator/scenarios/search_no_results.json
```

A passing run returns:

```json
{
  "ok": true,
  "data": {
    "run_id": "run_20261205_101500",
    "scenario_id": "search_no_results",
    "status": "passed",
    "result_path": ".mobile-automator/results/run_20261205_101500.json",
    "duration_seconds": 7.2,
    "steps": { "total": 5, "passed": 5, "failed": 0, "error": 0, "skipped": 0, "needs_agent": 0 },
    "assertions": { "total": 2, "passed": 2, "failed": 0, "skipped": 0, "needs_agent": 0 },
    "failed_step": null,
    "failures": [],
    "pending": [],
    "junit_path": null,
    "html_path": null,
    "executor": {
      "kind": "runner",
      "mauto_version": "<mauto --version>",
      "engine": "mobilecli",
      "platform": "android",
      "device_id": "emulator-5554",
      "scenario_path": ".mobile-automator/scenarios/search_no_results.json",
      "mode": "platform-aware"
    }
  },
  "schema_version": "2.1"
}
```

Exit `0` means passed. Exit `6` means the app failed a step or assertion. Exit `7` means the run is incomplete: something still needs Claude's judgment, usually one of the eight agent-judged types. On `7`, Claude reads `data.pending`, judges the assertions, records each with `mauto result add-assertion --judge agent`, and finalizes with `mauto result finalize --run-id <id> --scenario <path>`.

The result file holds the step and assertion detail, not just the verdict:

```json
{
  "run_id": "run_20261205_101500",
  "scenario_id": "search_no_results",
  "status": "passed",
  "steps_executed": [
    { "step_id": "launch", "status": "passed", "step_duration_ms": 2140 },
    { "step_id": "wait_home", "status": "passed", "step_duration_ms": 380 }
  ],
  "assertion_results": [
    { "assertion_id": "empty_message", "step_id": "wait_empty", "type": "text_contains", "status": "passed", "mechanical": true }
  ]
}
```

## What gets installed

| Path | Purpose |
|---|---|
| `.claude/skills/mobile-automator-generate/SKILL.md` | Tells Claude when to author a scenario and what the non-negotiable rules are |
| `.claude/skills/mobile-automator-execute/SKILL.md` | Tells Claude when to replay a scenario and how to finish an incomplete run |
| `.claude/skills/mobile-automator-setup/SKILL.md` | Tells Claude when to analyze the project into `config.json` |
| `.claude/commands/mobile-automator-generate.md` | Slash command for Claude Code versions that read project commands |
| `.claude/commands/mobile-automator-execute.md` | Slash command for execution |
| `.claude/commands/mobile-automator-setup.md` | Slash command for setup analysis |
| `.mcp.json` | Merges a `mauto` server entry: `{ "command": "mauto", "args": ["mcp"] }` |

Modern Claude Code gives a skill precedence over a command with the same name, so the `SKILL.md` files are the live instruction surface. The command files remain for older Claude Code builds and for workspaces whose last `init` predates skills.

The MCP entry is a prompts server, not a device-tool server. It exposes `generate`, `execute`, and `setup` prompts, each returning the same guidance as `mauto guide <topic>`. The device stays behind CLI verbs, which keeps a model from calling raw device primitives directly.

## Troubleshooting

**`/mobile-automator-generate` does not appear.** Start Claude Code from the project root, check that `.claude/commands/` and `.claude/skills/` exist, then run `mauto doctor`. It reports every installed host, which files are stale, and the exact `mauto init` command to refresh. Re-run `mauto init --agent claude` after upgrading `mauto`; generated host files are not covered by the stability promise.

**`mauto: command not found`.** Re-run `npm i -g mobile-automator`, confirm `$(npm prefix -g)/bin` is on `PATH`, and open a new terminal.

**No device listed.** Boot an emulator or simulator, or authorize the USB device. For Android, check `adb devices`. For iOS, check `xcrun simctl list devices`. Then run `mauto devices` again.

**Generation cannot find the app package.** The app must be installed, or you must name a prebuilt artifact. A platform-aware project can build through its configured `build_command`; a platform-agnostic project asks you to install the app yourself. You can install an APK, `.app`, or `.ipa` directly with `mauto install <path>`.

**A step fails with "element not found".** Run `mauto elements` on the screen in question, take a screenshot with `mauto screenshot /tmp/screen.png`, and add a `wait_for_element` before the action. On Flutter apps, some text-field labels are missing from the default engine ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)); target the field by coordinates or try the legacy engine on Android. Do not paper over a missing wait with a longer fixed delay.

**A run exits `7` during execute.** That is expected when a scenario uses an agent-judged assertion. Let Claude finish the pending verdicts. If you want CI to replay the same scenario with no agent, replace those assertions with mechanical ones or a `screenshot_match` baseline.

## Next steps

- [CLI Verbs reference](reference/cli-verbs.md) for every verb, flag, and exit code.
- [Assertion types](reference/assertions.md) for the mechanical and agent-judged split.
- [Execute guide](guides/execute.md) for what the agent does after `mauto run`.
- [How AI agents test mobile apps](how-ai-agents-test-mobile-apps.md) for the architecture behind this workflow.
- [GitHub Actions recipe](ci/github-actions.md) to replay the same scenario in CI.
