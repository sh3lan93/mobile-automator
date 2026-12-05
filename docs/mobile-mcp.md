---
title: "Mobile MCP server: how mauto exposes mobile QA to agents"
description: "A mobile MCP server can expose workflows, not raw taps. See how mauto mcp serves generate, execute, and setup prompts, and why the device stays behind the CLI."
---

# Mobile MCP server: how mauto exposes mobile QA to agents

A mobile MCP server is a process that lets an AI agent discover and request mobile-QA capabilities over the Model Context Protocol. There are two ways to build one. It can expose device primitives as MCP tools, so the model calls tap, swipe, and type directly. Or it can expose workflows as MCP prompts, so the model receives instructions and drives a deterministic CLI through its shell.

`mauto mcp` is the second kind. It serves three prompts, `generate`, `execute`, and `setup`, and each one returns the same guidance as `mauto guide <topic>`. The device is never exposed as an MCP tool. Knowing which design you are plugging into matters, because it changes both the security model and what the agent can do without user involvement.

## What an MCP server for mobile automation does

The Model Context Protocol is a JSON-RPC contract between a host application (an IDE or agent runtime) and a server. The server advertises capabilities: prompts, tools, resources, or some combination. The host decides how to present them. A mobile automation server adds one of two things to that contract:

- **Device tools.** Each tool is a remote procedure: `tap`, `swipe`, `list_elements`, `screenshot`. The model can call them directly, subject to host approval.
- **Workflow prompts.** Each prompt is reusable instruction text. The model reads it and then acts through whatever other tools it has, usually a shell.

`mauto` deliberately chooses the second. Device actions stay behind the `mauto` CLI, where every call returns the same `{ok, data, error, hint, schema_version}` envelope, maps to a fixed error kind and exit code, and can be tested without an LLM in the loop.

## Two different things named "mobile MCP"

The names are easy to mix up:

| Name | What it is | Who talks to it |
|---|---|---|
| `mauto mcp` | The MCP prompts server shipped with `mauto` | An MCP-capable host agent |
| `@mobilenext/mobile-mcp` | The device automation engine pinned inside `mauto` | `mauto` itself, never the agent |
| `mauto` verbs | The deterministic CLI surface | The agent, through its shell |

`mauto mcp` is a small stdio server. It advertises the `prompts` capability only. The engine is a separate dependency that `mauto` spawns behind a persistent session daemon; it speaks to Android through adb and to iOS through the platform tooling. The agent never calls the engine's `mobile_*` tools directly.

## How the brain/hands split maps onto MCP

```
Agent (brain)
  │  selects a prompt, reads the workflow
  ▼
mauto mcp (prompts server) ── returns guide text
  │
  ▼
Agent runs mauto verbs in a shell (hands)
  │
  ▼
mobile-mcp engine
  │
  ▼
Device / emulator / simulator
```

The agent decides what to test, how to describe a target, which assertions express the intent, and the verdict for eight agent-judged assertion types. `mauto` resolves targets against the live element list, performs the action, evaluates the 18 mechanical assertions and `screenshot_match`, writes the result, and exits with a verdict code. The engine translates a tap or a swipe into the platform mechanics.

The MCP prompt is only the entry point. It does not carry device state and it does not execute anything. That is why the same `mauto mcp` server works with any MCP-capable agent, and why an agent with no MCP support can still use `mauto bootstrap` plus `mauto guide <topic>` over a plain shell.

## Setup

Register the server with the command `mauto` and the single argument `mcp`:

```json
{
  "mcpServers": {
    "mauto": {
      "command": "mauto",
      "args": ["mcp"]
    }
  }
}
```

`mauto init --agent claude` or `mauto init --agent cursor` writes this entry into `.mcp.json` or `.cursor/mcp.json` for you, merging it with any servers already there. For any other MCP host, add the same entry to that host's MCP configuration by hand.

Run the server from the mobile project root. It reads `.mobile-automator/config.json` when the workspace exists, so the `generate` and `execute` prompts match the project's `platform-aware` or `platform-agnostic` mode. Outside a workspace it still serves the guides, but there is no project mode to apply.

A quick check: ask the host to list prompts. You should see exactly three, with no arguments:

| Prompt | Arguments | Returns |
|---|---|---|
| `generate` | none | The generate workflow for the workspace mode |
| `execute` | none | The execute workflow, starting with `mauto run` |
| `setup` | none | The setup and project-analysis workflow |

There are no resources and no tools on this server. If your host shows a `mauto` tool list, it is showing something else.

## What the agent does after reading a prompt

A typical exchange looks like this:

1. The user selects the `generate` prompt and describes a login flow.
2. The host injects the guide as a user message.
3. The agent runs `mauto devices`, then `mauto elements` to see the current screen.
4. The agent resolves "the Sign in button" to a visible element, then calls `mauto tap` and `mauto type`.
5. The agent writes a scenario JSON file and checks it with `mauto validate`.
6. On execution, the agent runs `mauto run`, then judges any assertion the run left `needs_agent`.

The prompt is guidance, not enforcement. A misbehaving agent can ignore it. The CLI's schema validation, strict replay checks, and exit codes are what constrain the result.

## Security: what the server can touch

The server process itself touches nothing on the device. It reads guide content and the workspace config, writes prompt text to stdout, and exits. It opens no network listener and holds no device connection.

The capability lives one layer down. An agent that can run shell commands can call `mauto` verbs, and those verbs can:

- Read the element list, which includes on-screen text and accessibility labels. A screen showing a password, a one-time code, or a private message exposes that text to the agent.
- Capture screenshots of the current screen.
- Tap, type, swipe, long-press, double-tap, and press hardware buttons.
- Launch and terminate apps, install an APK or `.app`, and uninstall an app.
- Open web URLs and deep links. `mauto` enables the engine's deep-link path by default; set `MOBILEMCP_ALLOW_UNSAFE_URLS=0` and end the session to restore the http(s)-only guard.
- Write result files, screenshots, and logs under `.mobile-automator/`.

That is the same access a human with `adb` or `xcrun simctl` has, under your user account. Treat an agent driving a device as a privileged local process, because that is what it is.

Practical boundaries:

- Use a dedicated emulator or test device, not a personal phone with personal accounts.
- Sign in with test accounts and test data. Do not put production secrets on a screen the agent can read.
- Review the commands an agent proposes before granting blanket shell approval.
- In CI, run on an ephemeral runner with a scoped test account. Do not reuse a runner that holds long-lived credentials.
- Remember that MCP prompts are user-controlled by design. A prompt is selected, not invoked by the model as a side effect. That property disappears if you also give the same agent unrestricted shell access, which most coding agents have.

`mauto` itself collects no telemetry unless you opt in, and it starts the device engine with the engine's own telemetry disabled. The security question here is capability, not analytics.

## When to use `mauto mcp` instead of `mauto init`

| Situation | Use |
|---|---|
| Claude Code or Cursor project | `mauto init --agent claude` or `cursor`; it installs skills, commands/rules, and the MCP entry |
| Gemini CLI, GitHub Copilot, or OpenAI Agents | `mauto init --agent gemini`, `copilot`, or `agents`; skills only, no MCP entry |
| Any other MCP-capable host | `mauto mcp`, registered by hand |
| You want no generated files in the repository | `mauto mcp` only |
| A host that can run shell commands but not MCP | `mauto bootstrap` plus `mauto guide <topic>` |
| You are building your own agent runtime | `mauto mcp` for workflow prompts, or the CLI directly |

`mauto init` and `mauto mcp` are not competing modes. Init writes the MCP entry for Claude Code and Cursor, which means those hosts use both the native skills and the prompts server. `mauto mcp` is the portable fallback for everything else.

## Limits

- The server serves prompts only. It cannot execute a scenario, read a screen, or decide an assertion.
- It has no authentication and no network transport of its own. It runs as a local stdio child process with your privileges.
- The guidance is version-matched to the installed `mauto`, but the server cannot verify that the agent followed it.
- A prompt describes a workflow, not a specific app. App knowledge comes from `mauto guide`, `mauto memory show`, and live `mauto elements` calls.
- Only one workspace is in scope per server process, selected by its working directory.

## Related pages

- [CLI Verbs](reference/cli-verbs.md) for the verbs the agent calls after reading a prompt.
- [Architecture](concepts/architecture.md) for the full brain/hands design.
- [Claude Code mobile testing](claude-code-mobile-testing.md) for a host-specific setup walkthrough.
- [How AI agents test mobile apps](how-ai-agents-test-mobile-apps.md) for the definitional overview.
- [Telemetry and privacy](reference/telemetry.md) for what `mauto` does and does not send.
