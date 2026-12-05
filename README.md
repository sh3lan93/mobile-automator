# 🚀 Mobile Automator

> **Turn your AI coding agent into a mobile QA engineer.**

`mauto` is a host-agnostic CLI that lets **any** AI coding agent author and run UI tests on a real device or emulator. The agent decides *what* to do; `mauto` does it — tap, type, swipe, assert — through [mobile-mcp](https://github.com/mobile-next/mobile-mcp). Tests are plain JSON scenarios, **platform-agnostic** by default, so the same scenario runs on Android and iOS.

Claude Code, Cursor, Gemini CLI, GitHub Copilot, and OpenAI Agents all have one-command setup via `mauto init --agent <claude|cursor|gemini|copilot|agents|all>`, which installs native Agent Skills into each host's skills directory (claude and cursor also get slash-commands/rules and the `mauto` MCP entry); any other MCP-capable agent connects via the `mauto mcp` prompts server. See [Using another agent](#-using-another-agent).

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Android%20%7C%20iOS%20%7C%20Flutter%20%7C%20RN%20%7C%20KMP%20%7C%20CMP-green.svg)](#)
[![Host](https://img.shields.io/badge/Host-macOS%20%7C%20Linux-lightgrey.svg)](#)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522.12-brightgreen.svg)](#)

---

## ⏱️ Quick start (5 minutes)

**You need:** Node ≥ 22.12 · an AI coding agent · a running emulator/simulator or a connected device.

> This quick start uses **Claude Code** as the example agent. For Cursor, swap `--agent claude` → `--agent cursor`. For any other agent, see [Using another agent](#-using-another-agent).

**1. Install `mauto`:**

```bash
npm i -g mobile-automator      # exposes `mauto` globally
```

> **Supported hosts:** macOS and Linux. Windows is not supported natively (npm refuses the install) — run `mauto` inside WSL2. See [TROUBLESHOOTING.md](TROUBLESHOOTING.md#-mauto-refuses-to-run-on-windows).

> **Known limits:** on the default engine, Flutter apps on Android lose their text-field labels in `mauto elements`, and content from a hidden tab is listed as if it were on screen ([#251](https://github.com/sh3lan93/mobile-automator/issues/251), upstream [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534)). On an iOS simulator the labels are missing too when the app is built with a recent Flutter (measured on Flutter 3.47.7, [#440](https://github.com/sh3lan93/mobile-automator/issues/440), the same upstream issue); the legacy engine does not drive simulators. On Android, `mauto config set engine legacy` fixes the hidden-tab content, and the labels on recent Android versions; for which versions, see [TROUBLESHOOTING.md](TROUBLESHOOTING.md#-text-field-labels-are-missing-or-elements-lists-a-hidden-tabs-content).

<details>
<summary>Or run it without installing / build from source</summary>

```bash
npx mobile-automator <verb>    # no global install

# from source, to run unreleased changes:
git clone https://github.com/sh3lan93/mobile-automator
cd mobile-automator
npm install && npm link
```

</details>

**2. Wire it into your project and agent:**

```bash
cd ~/projects/my-app
mauto init --agent claude      # or: cursor | gemini | copilot | agents | all
mauto setup                    # scaffolds .mobile-automator/ + config
```

`init` installs native Agent Skills into each host's skills directory and writes agent command files + MCP server entry (`.claude/commands/` + `.mcp.json` for Claude Code; `.cursor/` for Cursor). `setup` creates the `.mobile-automator/` workspace. Add `--mode agnostic` to `setup` for cross-platform apps (Flutter/RN/KMP/CMP).

**3. Check your device is visible:**

```bash
mauto devices                  # lists devices; `mauto devices use <id>` to pin one
```

**4. Author and run a test — from inside your agent:**

Open your agent in the project. In **Claude Code**, `init` installs slash commands:

```
/mobile-automator-generate     → describe a flow in plain English; the agent
                                 drives the app and writes a scenario JSON

/mobile-automator-execute      → the agent replays the scenario and reports
                                 pass/fail with diagnostics
```

In **Cursor**, `init` installs a project rule instead — just ask the agent in plain language (e.g. *"generate a login test"* / *"execute the login scenario"*) and it follows the same workflow. **Any other agent:** see [Using another agent](#-using-another-agent) below.

That's it. Scenarios land in `.mobile-automator/scenarios/`, results in `.mobile-automator/results/`.

**Upgrading:** after `npm i -g mobile-automator@latest`, re-run `mauto init --agent <host>` in each project to refresh the skills, rules and commands it installed. Until you do, `mauto guide` starts with a notice that the host integration is out of date, and `mauto doctor` reports which hosts need refreshing.

## 🎬 See it on a real app

[Reel Tracker](showcase-app/) is a Compose Multiplatform movie app in this repo, with live TMDB data. Its [walkthrough](showcase-app/README.md#walkthrough) replays a shipped scenario on Android, replays the same file on iOS, then has you record a flow of your own with your agent. The app has no UI test code: every on-device check is a JSON scenario.

---

## 🧠 How it works

`mauto` splits the work into a **brain** and **hands**:

- **The agent (brain)** resolves targets ("the Login button"), judges visual assertions, and assembles scenarios. It reads workflow guidance on demand with `mauto guide <topic>`.
- **`mauto` (hands)** performs deterministic, scriptable actions and mechanical assertions, driving the device via mobile-mcp. Every verb emits a uniform JSON envelope (`{ok, data, error, hint}`); add `--human` for readable output.
- **Unattended replay** needs no agent: `mauto run <scenario>` replays a saved scenario in one command and exits `0` (passed), `6` (test failed) or `7` (incomplete: something still needs an agent's judgment); `--junit <path>` writes a JUnit report for CI, and `--html <path>` a self-contained HTML report, screenshots included, to open from the build's artifacts. `mauto suite <dir>` runs every scenario in a directory the same way, optionally filtered by tags, with one merged report. See the [CI recipe](https://sh3lan93.github.io/mobile-automator/faq/#how-do-i-integrate-with-cicd).

Targets are always **visible text + semantic role + coordinates** — never brittle resource-ids — which is what makes scenarios portable across Android and iOS.

```
   Your agent  ──drives──▶  mauto verbs  ──wrap──▶  mobile-mcp  ──▶  device
   (decisions)             (deterministic)        (automation)
```

Because the contract is just verbs + JSON, **no agent is special** — `mauto init` ships native Agent Skills for Claude Code, Cursor, Gemini CLI, GitHub Copilot, and OpenAI Agents, but any agent that can run a shell command or speak MCP can drive the same tool.

---

## 🤖 Using another agent

`mauto init` ships native Agent Skills for **Claude Code**, **Cursor**, **Gemini CLI**, **GitHub Copilot** (`copilot`), and **OpenAI Agents** (`agents`); use `--agent all` to install for all hosts at once. Any other AI agent can drive `mauto` through one of these, no adapter required:

- **MCP (recommended):** point your MCP-capable agent at the prompts server — `mauto mcp` (stdio) — which exposes the `generate` / `execute` / `setup` workflows as prompts. Register it like any MCP server: command `mauto`, args `["mcp"]`.
- **Plain shell:** have the agent read `mauto bootstrap` once (the verb map + invariants), then read `mauto guide <topic>` for a workflow and call the verbs (`mauto elements`, `tap`, `type`, `assert`, …) directly. Every verb returns the `{ok, data, error, hint}` envelope, so the agent can act on results programmatically.

Either way the workspace, scenarios, and schemas are identical — the agent is just a different driver for the same `mauto` hands.

---

## 🔀 Platform modes

Chosen at `mauto setup` (stored in `.mobile-automator/config.json`):

| Mode | Best for | Enable |
|------|----------|--------|
| **platform-aware** (default) | Single-OS / OS-specific UI | `mauto setup` |
| **platform-agnostic** | Cross-platform (Flutter, RN, KMP, CMP) | `mauto setup --mode agnostic` |

In agnostic mode, OS-shaped gestures become semantic actions — `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, `clear_text` — resolved to the right native primitive at runtime, so one scenario covers both platforms.

On iOS, CI verifies simulators weekly (not as a required check) and real devices are unverified; iOS needs a macOS host with Xcode. Details: [iOS Support and Verification](https://sh3lan93.github.io/mobile-automator/reference/ios-verification/).

---

### Telemetry

`mauto` collects nothing by default. Anonymous usage telemetry is opt-in via
`mauto telemetry enable`, sends no free text of any kind, and carries no
per-machine identifier.
`MAUTO_TELEMETRY=0` and `DO_NOT_TRACK=1` force it off. The device engine's own
telemetry (mobile-mcp's) is off by default too: `mauto` starts it with
`MOBILEMCP_DISABLE_TELEMETRY=1`. Run `mauto telemetry
status` for the exact field list, or read
[Telemetry & Privacy](https://sh3lan93.github.io/mobile-automator/reference/telemetry/).

---

## 📋 Command reference

Most low-level verbs are called **by the agent**, not by you. The ones you'll run directly are at the top.

| Command | What it does |
|---------|--------------|
| `mauto init --agent <claude\|cursor\|gemini\|copilot\|agents\|all>` | Install native Agent Skills into each host's skills directory; also writes slash-commands/rules + MCP entry for claude/cursor |
| `mauto doctor` | Report whether the integration `init` installed is missing or out of date, and the `init` command that refreshes it |
| `mauto setup [--mode aware\|agnostic]` | Scaffold the `.mobile-automator/` workspace + config |
| `mauto devices` · `devices use <id>` · `devices clear` | List / pin / unpin the target device |
| `mauto guide <generate\|execute\|setup>` | Print the workflow guidance for a topic |
| `mauto mcp` | Run the MCP prompts server (for any MCP-capable agent) |
| `mauto bootstrap` | Print the verb map + invariants (onboarding for any agent) |
| `mauto memory show [--kind <k>] [--scenario <id>]` | Print cross-session memory (run history auto-harvested from results) as raw markdown for the agent to read at run start |
| `mauto memory add <text> --kind <app-knowledge\|preferences>` | Record a durable agent-learned app fact or user preference (`[asserted]`, de-duped) |
| `mauto memory forget --kind <k> --match <substr>` | Remove agent-authored memory entries matching a substring (the correction path) |
| `mauto validate <file> [--strict]` | Validate a scenario JSON against the schema; warns on actions that cannot replay and on broken step/variable references (`--strict` fails) |
| `mauto run <scenario> [--junit <path>] [--html <path>] [--update-references] [--app-version <v>] [--environment <v>]` | Replay a scenario unattended and finalize its result; exits `0` passed, `6` test failed, `7` incomplete, `2` when the device engine timed out (no verdict) |
| `mauto suite <path...> [--include-tags <a,b>] [--exclude-tags <a,b>] [--fail-fast] [--junit <path>] [--html <path>]` | Replay several scenarios (files, or the `*.json` in directories) in one invocation with one merged report; exits `6` if any failed, else `2` if any timed out, else `7` if any is incomplete, else `0` |
| `mauto config get\|set\|unset <key> [value]` | Read / update / remove workspace config |
| **Agent-driven verbs** | `elements`, `tap`, `type`, `swipe`, `press`, `screenshot`, `assert`, `result`, `schema` |

Run `mauto <command> --help` for full flags.

---

## 📂 Workspace layout

After `mauto setup`:

```
.mobile-automator/
├── config.json        # mode, environments, project config
├── scenarios/         # test scenarios (JSON, schema 2.1)
├── screenshots/       # reference screenshots
└── results/           # execution results
```

You can add an optional `subscenarios/` directory beside `scenarios/` for reusable subscenarios, one `<subscenario_id>.json` per file; `mauto setup` does not create it.

Scenario, result, config and subscenario schemas: `mauto schema scenario` / `mauto schema result` / `mauto schema config` / `mauto schema subscenario`.

---

## 🔒 Stability

From 1.0, `mauto` follows semantic versioning. The commands and options, the JSON envelope, error kinds and exit codes, the scenario and result schemas, the workspace layout and `config.json` keys only grow within a major version; removing anything goes through a deprecation first. Guide prose, `--human` output and generated host files are not covered. Details, and the test behind each promise: [Stability Promise](https://sh3lan93.github.io/mobile-automator/reference/stability/).

---

## 🐛 Troubleshooting

See **[TROUBLESHOOTING.md](TROUBLESHOOTING.md)**.

## 🤝 Contributing

Contributions welcome under Apache 2.0. Good first areas: platform support, assertion types, CI/CD integrations.

## 📄 License

[Apache License 2.0](LICENSE).

## 🙏 Acknowledgments

- **[mobile-mcp](https://github.com/mobile-next/mobile-mcp)** — the device-automation engine `mauto` wraps.
- **[Conductor](https://github.com/gemini-cli-extensions/conductor)** — inspired the structured-workflow approach.

---

<div align="center">

**Built for mobile QA engineers** · [Report a bug](https://github.com/sh3lan93/mobile-automator/issues) · [Request a feature](https://github.com/sh3lan93/mobile-automator/issues)

</div>
