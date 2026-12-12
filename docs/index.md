---
title: "AI mobile test automation for any coding agent"
description: "AI mobile test automation for any coding agent. The host-agnostic glight CLI generates test scenarios and runs them on real Android and iOS devices."
---

# AI mobile test automation, driven by your coding agent

**Greenlight** is an open-source, host-agnostic `glight` CLI that turns any AI coding agent into a mobile QA engineer. Your agent analyzes the app, writes structured test scenarios, and runs them against a real device or emulator through [mobile-mcp](https://github.com/mobile-next/mobile-mcp).

```bash
npm i -g glight-cli
```

## Why Greenlight?

Testing mobile apps manually is **tedious and error-prone**. Cross-platform testing doubles the pain: iOS, Android, Flutter, React Native, Kotlin Multiplatform—all with different build systems, package managers, and ecosystem conventions.

**Greenlight** changes this. It's a host-agnostic CLI that any AI agent can drive:

- **Learns your app**: Auto-detects platform, architecture, build system, and business domain
- **Generates tests**: Creates realistic test scenarios from natural language descriptions
- **Asserts two ways**: The CLI decides mechanical assertions and screenshot diffs itself; your agent judges the rest, so a green run means something specific
- **Stays focused**: Works only within your test project—no modifications to your source code

## Key Features

- **Brain / Hands Architecture**: The agent (brain) decides *what* to do; `glight` (hands) performs deterministic actions via mobile-mcp
- **Any Agent**: Claude Code, Cursor, Gemini CLI, GitHub Copilot, and OpenAI Agents get one-command setup via `glight init`; any MCP-capable agent connects via `glight mcp`
- **Platform Detection**: Auto-discovers Android, iOS, Flutter, React Native, Kotlin Multiplatform, and Compose Multiplatform projects
- **Platform-Agnostic by Default**: One scenario runs on Android and iOS, with OS gestures mapped to semantic actions
- **Schema**: 20 action types, 27 assertion types, and advanced retry/condition logic
- **Result Observations**: Captures flakiness, regressions, and state context for smarter debugging
- **Cross-Session Memory**: The agent remembers app-knowledge, preferences, and run-history across sessions ([`glight memory`](concepts/memory.md))
- **Semantic Targets**: Assertions match on visible text, role and coordinates, so cosmetic changes do not break a run
- **Portable Targets**: Visible text + role + coordinates, never brittle resource-ids

## Quick Start

### 1. Install `glight`

```bash
npm i -g glight-cli      # exposes `glight` globally
```

Or run it ad hoc with `npx glight-cli <verb>`.

### 2. Wire it into your project

Navigate to your mobile project and run:

```bash
glight init --agent claude      # or: cursor | gemini | copilot | agents | all
glight setup                    # add --mode agnostic for cross-platform apps
```

`init` installs native Agent Skills (and, for Claude Code/Cursor, slash-commands/rules + the `glight` MCP entry). `setup` scaffolds the `.glight/` workspace and writes its config.

### 3. Check your device

```bash
glight devices                  # lists devices; glight devices use <id> to pin one
```

Device actions run through one persistent session daemon (`glight session start|status|end`), so state stays warm across verbs. All device, workspace, memory, and session verbs — including the seven new device verbs in v0.21.0 — are catalogued in the [CLI Verbs reference](reference/cli-verbs.md).

### 4. Generate Tests

From inside your agent, create test scenarios from natural language. In **Claude Code**:

```
/glight-generate
```

Describe what you want to test. The agent drives the app through `glight` verbs and writes structured JSON scenarios. In **Cursor**, just ask in plain language; any other agent uses `glight mcp` or `glight guide generate`.

### 5. Execute Tests

Run scenarios on the connected device. In **Claude Code**:

```
/glight-execute
```

Tests execute against the device and capture observations (flakiness, regressions, etc.). Mechanical assertions are decided by `glight`; agent-judged ones are left for your agent to rule on.

### 6. View Results

Check execution results:

```bash
.glight/results/<run_id>.json
```

Results include step details, assertion outcomes, captured variables, and observations for debugging.

## How It Works

![The agent drives glight verbs, which wrap mobile-mcp, which controls the device or emulator. No agent is special: the contract is verbs plus JSON, so anything that can run a shell command or speak MCP can drive the same tool.](assets/architecture.webp){ width="1000" height="326" decoding="async" fetchpriority="high" }

**Why this design?** Clear separation:
- **The agent** makes decisions: which target, whether an agent-judged assertion passed, how to assemble a scenario
- **`glight` verbs** perform deterministic, scriptable actions and emit `{ok, data, error, hint, schema_version}`
- **mobile-mcp** provides platform-agnostic device automation

Because the contract is just verbs + JSON, **no agent is special** — any agent that can run a shell command or speak MCP can drive the same tool.

## Supported Platforms

- ✅ **Android** (native, Kotlin, Java)
- ✅ **iOS** (native, Swift, Objective-C) — simulators verified in CI; real iOS devices are **not yet verified** ([what is and isn't covered](reference/ios-verification.md))
- ✅ **Flutter**
- ✅ **React Native**
- ✅ **Kotlin Multiplatform** (KMP)
- ✅ **Compose Multiplatform** (CMP)

## What's Included

- **One-Command Setup**: `glight init` ships native Agent Skills for Claude Code, Cursor, Gemini CLI, GitHub Copilot, and OpenAI Agents
- **Platform Modes**: platform-aware (default) and platform-agnostic (`--mode agnostic`) with semantic actions for cross-platform scenarios
- **Schema**: 20 action types, 27 assertion types, advanced retry/condition logic
- **Result Observations**: Captures flakiness, regressions, and execution context
- **Cross-Session Memory**: The agent remembers app-knowledge, preferences, and run-history across sessions via [`glight memory`](concepts/memory.md) — so it gets smarter about *your* app over time
- **Persistent Device Session**: One warm mobile-mcp daemon behind `glight session` and `glight devices` keeps device state across verbs
- **Built-in Schemas**: Scenario and result schemas available via `glight schema scenario` / `glight schema result`

## Proof: tested on an app we don't control

[Notesnook](https://notesnook.com/) is a real, shipped, end-to-end encrypted React Native notes app. We pinned its release APK, modified nothing, instrumented nothing, and ran 11 scenarios against it five times each with no agent in the loop:

| Engine | Scenario runs passed | Flaky |
|---|---|---|
| `mobilecli` (default) | **55 / 55 (100%)** | 0 |
| `legacy` | 20 / 55 (36.4%) | 0 |

Every one of the 35 legacy failures had a single cause, and we filed it. [Read the full case study](case-studies/notesnook.md) — dispatch IDs, per-scenario p90 timings, the first run that reported 14.5% because the faults were in our own harness, and the limits.

## Next Steps

- [Quick Start Guide](getting-started/quick-start.md) — Get up and running (measured: a median of 1.6 minutes from install to the first passing test, see the [benchmark](case-studies/benchmark.md))
- [Claude Code mobile testing](claude-code-mobile-testing.md) — The full walkthrough for Claude Code
- [Core Concepts](concepts/architecture.md) — Understand the architecture
- [Examples](examples/index.md) — Real-world scenarios for Android and iOS
- [Sample app walkthrough](examples/sample-app-walkthrough.md) — A real run, screenshot by screenshot
- [Running tests in CI](ci/github-actions.md) — GitHub Actions recipe for agent-free replay

## Support

- **Documentation**: Full guides and reference at [Greenlight docs](https://sh3lan93.github.io/glight/)
- **Issues**: Report bugs at [GitHub Issues](https://github.com/sh3lan93/glight/issues)
- **Contributing**: See [Contributing Guide](contributing.md)

---

**Ready to automate?** Install `glight`, then run `glight init` in your mobile project!
