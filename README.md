# Mobile Automator

`mauto` is a command-line tool that lets an AI coding agent write and run UI tests for Android and iOS apps on a device, emulator or simulator. It drives the device through [mobile-mcp](https://github.com/mobile-next/mobile-mcp).

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Android%20%7C%20iOS%20%7C%20Flutter%20%7C%20RN%20%7C%20KMP%20%7C%20CMP-green.svg)](#)
[![Host](https://img.shields.io/badge/Host-macOS%20%7C%20Linux-lightgrey.svg)](#)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.12-brightgreen.svg)](#)

![An agent writes a test for a movie app on an iPhone simulator, then mauto run replays it without the agent](docs/assets/demo.gif)

*Left: the app on an iPhone simulator. First, an agent (Claude Code here; any supported agent works) turns a plain-language request into a scenario. Then `mauto run` replays that scenario with no agent: 16 steps and 9 assertions pass. The video is sped up.*

## What you get

- **Tests from a description.** Describe a flow in plain language. The agent runs it on the app and saves it as a JSON scenario.
- **One scenario for Android and iOS.** Steps target visible text and element roles, not platform IDs, so a cross-platform app (Flutter, React Native, KMP, CMP) can share one scenario.
- **Shared flows written once.** A subscenario holds steps that many scenarios share, such as signing in, with typed inputs and outputs. Scenarios call it by id with a `run_scenario` step ([reference](https://sh3lan93.github.io/mobile-automator/reference/subscenarios/)).
- **Replay without an agent.** `mauto run` and `mauto suite` replay saved scenarios, return an exit code and can write JUnit and HTML reports for CI.
- **Works with any agent.** Setup is built in for Claude Code, Cursor, Gemini CLI, GitHub Copilot and OpenAI Agents. Any other agent that can run shell commands can use it too, with the workflows served over MCP or read from `mauto guide`.

## How it works

**1. Write a test with an agent.** The agent decides what to tap, type and check. `mauto` carries it out and returns the result as JSON. The agent reads workflow instructions on demand with `mauto guide`.

```mermaid
sequenceDiagram
    actor You
    participant Agent as AI agent
    participant mauto
    participant Device as Device (via mobile-mcp)
    You->>Agent: Describe a flow in plain language
    Agent->>mauto: mauto guide generate
    mauto-->>Agent: Workflow instructions
    loop Each step
        Agent->>mauto: elements, tap, type, assert
        mauto->>Device: Run the action
        Device-->>mauto: Screen state
        mauto-->>Agent: Result as JSON
    end
    Note over Agent: Saves .mobile-automator/scenarios/name.json
    Agent->>mauto: mauto validate
    mauto-->>Agent: Scenario is valid
```

**2. Replay it without an agent.** The saved scenario replays on Android or iOS, locally or in CI.

```mermaid
flowchart LR
    S[Scenario JSON] --> R[mauto run / mauto suite]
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
   npm i -g mobile-automator      # or run without installing: npx mobile-automator <command>
   ```

2. Set up your app's project:

   ```bash
   cd path/to/your-app
   mauto init --agent <agent>     # see the table below; --agent all installs for every agent
   mauto setup                    # add --mode agnostic for a cross-platform app
   ```

3. Check that `mauto` sees your device:

   ```bash
   mauto devices                  # mauto devices use <id> to pick one
   ```

4. Open your agent in the project and ask it to write or run a test:

   | Agent | `--agent` | How you start |
   |---|---|---|
   | Claude Code | `claude` | `/mobile-automator-generate` to write a test, `/mobile-automator-execute` to run one |
   | Cursor | `cursor` | Ask in plain language, e.g. "generate a login test" |
   | Gemini CLI | `gemini` | Ask in plain language |
   | GitHub Copilot | `copilot` | Ask in plain language |
   | OpenAI Agents | `agents` | Ask in plain language |
   | Any other agent | — | Needs shell access. Register `mauto mcp` as an MCP server to get the workflows as prompts, or have the agent read `mauto bootstrap` |

Scenarios are saved in `.mobile-automator/scenarios/` and results in `.mobile-automator/results/`.

After upgrading `mauto`, run `mauto init --agent <agent>` again in each project. `mauto doctor` tells you when that is needed.

## Run tests in CI

```bash
mauto run .mobile-automator/scenarios/login.json --junit report.xml
mauto suite .mobile-automator/scenarios --html report.html
```

Both commands work without an agent. Exit codes: `0` passed, `6` a test failed, `7` incomplete (a step needs an agent's judgment), `2` the device could not be driven or did not answer in time (not a verdict on your app). Any other non-zero code is a setup or input error. See the [CI recipe](https://sh3lan93.github.io/mobile-automator/faq/#how-do-i-integrate-with-cicd).

## Known limitations

- **Windows:** not supported. Use WSL2.
- **Flutter:** on the default engine, Android text-field labels are missing from `mauto elements`, and content from a hidden tab is listed as if it were on screen ([#251](https://github.com/sh3lan93/mobile-automator/issues/251), upstream [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534)). On an iOS simulator, labels are missing too when the app is built with a recent Flutter ([#440](https://github.com/sh3lan93/mobile-automator/issues/440)). On Android, `mauto config set engine legacy` fixes the hidden-tab content, and the labels on recent Android versions ([details](TROUBLESHOOTING.md#-text-field-labels-are-missing-or-elements-lists-a-hidden-tabs-content)).
- **iOS:** simulators are tested weekly in CI; real devices are not tested ([details](https://sh3lan93.github.io/mobile-automator/reference/ios-verification/)).

## Learn more

- [Documentation](https://sh3lan93.github.io/mobile-automator/): guides, concepts and FAQ
- [llms.txt](https://sh3lan93.github.io/mobile-automator/llms.txt) and [llms-full.txt](https://sh3lan93.github.io/mobile-automator/llms-full.txt): the docs as machine-readable indexes, for agents
- [Command reference](https://sh3lan93.github.io/mobile-automator/reference/cli-verbs/), or `mauto <command> --help`
- [Example on a real app](showcase-app/README.md#walkthrough): a Compose Multiplatform app whose UI checks are all JSON scenarios
- [Stability promise](https://sh3lan93.github.io/mobile-automator/reference/stability/): what stays compatible within a major version
- [Telemetry](https://sh3lan93.github.io/mobile-automator/reference/telemetry/): off by default; `mauto telemetry enable` opts in
- [Troubleshooting](TROUBLESHOOTING.md)

## Contributing

Contributions are welcome. See the [contributing guide](https://sh3lan93.github.io/mobile-automator/contributing/) and [open issues](https://github.com/sh3lan93/mobile-automator/issues).

## License

[Apache License 2.0](LICENSE)

## Acknowledgments

- [mobile-mcp](https://github.com/mobile-next/mobile-mcp), the device-automation engine `mauto` wraps.
- [Conductor](https://github.com/gemini-cli-extensions/conductor), which inspired the structured-workflow approach.
