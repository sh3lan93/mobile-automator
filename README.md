<img src="docs/assets/logo.svg" alt="Greenlight logo" width="96" height="96">

# Greenlight

Greenlight is a command-line tool that lets an AI coding agent write and run UI tests for Android and iOS apps on a device, emulator or simulator. Its command is `glight`, and it drives the device through [mobile-mcp](https://github.com/mobile-next/mobile-mcp).

Greenlight was called `mobile-automator` (command `mauto`) before 2.0. To move a 1.x project over, see [Upgrade to 2.0](https://sh3lan93.github.io/glight/guides/upgrade-to-2/).

[![npm version](https://img.shields.io/npm/v/glight-cli.svg)](https://www.npmjs.com/package/glight-cli)
[![npm downloads](https://img.shields.io/npm/dm/glight-cli.svg)](https://www.npmjs.com/package/glight-cli)
[![Test](https://github.com/sh3lan93/glight/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/sh3lan93/glight/actions/workflows/test.yml)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Android%20%7C%20iOS%20%7C%20Flutter%20%7C%20RN%20%7C%20KMP%20%7C%20CMP-green.svg)](#)
[![Host](https://img.shields.io/badge/Host-macOS%20%7C%20Linux-lightgrey.svg)](#)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.12-brightgreen.svg)](#)

![Claude Code records a watchlist test for a movie app on an iPhone simulator with /glight-generate, sped up 8 times](docs/assets/demo.gif)

*Left: the app on an iPhone simulator. First, an agent (Claude Code here; any supported agent works) turns a plain-language request into a scenario. Then `glight run` replays that scenario with no agent: 16 steps and 9 assertions pass. The video is sped up.*

On a React Native app we do not control, Notesnook, Greenlight replayed 11 agent-free scenarios, 5 runs each: 55/55 runs passed on the default engine, 0 flaky ([case study](https://sh3lan93.github.io/glight/case-studies/notesnook/)).

From `npm i -g glight-cli` to the first passing `glight run`, an agent following the Quick Start took a median of 1.6 minutes, with the device booted and the app installed ([benchmark](https://sh3lan93.github.io/glight/case-studies/benchmark/)).

## What you get

- **Tests from a description.** Describe a flow in plain language. The agent runs it on the app and saves it as a JSON scenario.
- **One scenario for Android and iOS.** Steps target visible text and element roles, not platform IDs, so a cross-platform app (Flutter, React Native, KMP, CMP) can share one scenario.
- **Shared flows written once.** A subscenario holds steps that many scenarios share, such as signing in, with typed inputs and outputs. Scenarios call it by id with a `run_scenario` step ([reference](https://sh3lan93.github.io/glight/reference/subscenarios/)).
- **Replay without an agent.** `glight run` and `glight suite` replay saved scenarios, return an exit code and can write JUnit and HTML reports for CI.
- **Works with any agent.** Setup is built in for Claude Code, Cursor, Gemini CLI, GitHub Copilot and OpenAI Agents. Any other agent that can run shell commands can use it too, with the workflows served over MCP or read from `glight guide`.

## Why not just...

- **...let the agent drive [mobile-mcp](https://github.com/mobile-next/mobile-mcp) directly?** Greenlight is built on it, and an agent with raw mobile-mcp can run a flow, but it saves nothing that can run again in CI or locally to check that nothing broke: every check needs an agent, a model key and model spend, and its verdict is the agent's own report. Greenlight costs more than a raw run once, and less from the second run ([comparison](https://sh3lan93.github.io/glight/vs/mobile-mcp/), [as a regression check](https://sh3lan93.github.io/glight/case-studies/benchmark/#as-a-regression-check)).
- **...use Maestro MCP?** It also leaves a YAML flow in the repo that replays in CI; Greenlight differs in its JSON scenario contract and an explicit line between mechanical checks and checks that need an agent's judgment ([comparison](https://sh3lan93.github.io/glight/vs/maestro/#maestro-mcp)).

## How it works

**1. Write a test with an agent.** The agent decides what to tap, type and check. `glight` carries it out and returns the result as JSON. The agent reads workflow instructions on demand with `glight guide`.

```mermaid
sequenceDiagram
    actor You
    participant Agent as AI agent
    participant glight
    participant Device as Device (via mobile-mcp)
    You->>Agent: Describe a flow in plain language
    Agent->>glight: glight guide generate
    glight-->>Agent: Workflow instructions
    loop Each step
        Agent->>glight: elements, tap, type, assert
        glight->>Device: Run the action
        Device-->>glight: Screen state
        glight-->>Agent: Result as JSON
    end
    Note over Agent: Saves .glight/scenarios/name.json
    Agent->>glight: glight validate
    glight-->>Agent: Scenario is valid
```

**2. Replay it without an agent.** The saved scenario replays on Android or iOS, locally or in CI.

```mermaid
flowchart LR
    S[Scenario JSON] --> R[glight run / glight suite]
    R --> D[Android or iOS device]
    R --> O[Exit code, result JSON,<br/>JUnit and HTML reports]
```

## Requirements

- Node ≥ 22.12
- macOS or Linux. Windows is not supported; use WSL2 ([details](TROUBLESHOOTING.md#-glight-refuses-to-run-on-windows)).
- For iOS: a macOS host with Xcode.
- A running emulator or simulator, or a connected device.
- An AI coding agent.

## Get started

1. Install:

   ```bash
   npm i -g glight-cli      # or run without installing: npx glight-cli <command>
   ```

2. Set up your app's project:

   ```bash
   cd path/to/your-app
   glight init --agent <agent>     # see the table below; --agent all installs for every agent
   glight setup                    # add --mode agnostic for a cross-platform app
   ```

3. Check that `glight` sees your device:

   ```bash
   glight devices                  # glight devices use <id> to pick one
   ```

4. Open your agent in the project and ask it to write or run a test:

   | Agent | `--agent` | How you start |
   |---|---|---|
   | Claude Code | `claude` | `/glight-generate` to write a test, `/glight-execute` to run one |
   | Cursor | `cursor` | Ask in plain language, e.g. "generate a login test" |
   | Gemini CLI | `gemini` | Ask in plain language |
   | GitHub Copilot | `copilot` | Ask in plain language |
   | OpenAI Agents | `agents` | Ask in plain language |
   | Any other agent | — | Needs shell access. Register `glight mcp` as an MCP server to get the workflows as prompts, or have the agent read `glight bootstrap` |

Scenarios are saved in `.glight/scenarios/` and results in `.glight/results/`.

After upgrading `glight`, run `glight init --agent <agent>` again in each project. `glight doctor` tells you when that is needed, and reports anything a 1.x install left behind: an old workspace folder, old agent files, `.gitignore` lines and environment variables. `glight migrate` moves a 1.x project to the 2.0 names in one step.

## Run tests in CI

```bash
glight run .glight/scenarios/login.json --junit report.xml
glight suite .glight/scenarios --html report.html
```

Both commands work without an agent. Exit codes: `0` passed, `6` a test failed, `7` incomplete (a step needs an agent's judgment), `2` the device could not be driven or did not answer in time (not a verdict on your app). Any other non-zero code is a setup or input error. See the [CI recipe](https://sh3lan93.github.io/glight/faq/#how-do-i-integrate-with-cicd).

## Known limitations

- **Windows:** not supported. Use WSL2.
- **Flutter:** on the default engine, Android text-field labels are missing from `glight elements`, and content from a hidden tab is listed as if it were on screen ([#251](https://github.com/sh3lan93/glight/issues/251), upstream [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534)). On an iOS simulator, labels are missing too when the app is built with a recent Flutter ([#440](https://github.com/sh3lan93/glight/issues/440)). On Android, `glight config set engine legacy` fixes the hidden-tab content, and the labels on recent Android versions ([details](TROUBLESHOOTING.md#-text-field-labels-are-missing-or-elements-lists-a-hidden-tabs-content)).
- **iOS:** simulators are tested weekly in CI; real devices are not tested ([details](https://sh3lan93.github.io/glight/reference/ios-verification/)).

## Learn more

- [Documentation](https://sh3lan93.github.io/glight/): guides, concepts and FAQ
- [llms.txt](https://sh3lan93.github.io/glight/llms.txt) and [llms-full.txt](https://sh3lan93.github.io/glight/llms-full.txt): the docs as machine-readable indexes, for agents
- [Command reference](https://sh3lan93.github.io/glight/reference/cli-verbs/), or `glight <command> --help`
- [Example on a real app](showcase-app/README.md#walkthrough): a Compose Multiplatform app whose UI checks are all JSON scenarios
- [Stability promise](https://sh3lan93.github.io/glight/reference/stability/): what stays compatible within a major version
- [Upgrade to 2.0](https://sh3lan93.github.io/glight/guides/upgrade-to-2/): from `mobile-automator` 1.x, in three steps
- [Telemetry](https://sh3lan93.github.io/glight/reference/telemetry/): off by default; `glight telemetry enable` opts in
- [Troubleshooting](TROUBLESHOOTING.md)

## Contributing

Contributions are welcome. See the [contributing guide](https://sh3lan93.github.io/glight/contributing/) and [open issues](https://github.com/sh3lan93/glight/issues).

## License

[Apache License 2.0](LICENSE)

## Acknowledgments

- [mobile-mcp](https://github.com/mobile-next/mobile-mcp), the device-automation engine Greenlight wraps.
- [Conductor](https://github.com/gemini-cli-extensions/conductor), which inspired the structured-workflow approach.
