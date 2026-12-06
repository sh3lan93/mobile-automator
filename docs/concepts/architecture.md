---
title: "Architecture Overview"
description: "Architecture overview of Greenlight - the agent (brain), the glight CLI verbs, and the mobile-mcp automation engine it wraps."
---

# Architecture Overview

Greenlight is a **host-agnostic `glight` CLI** for AI-driven mobile QA automation. Any AI agent drives a real device or emulator through `glight` verbs; the agent pulls its reasoning on demand via `glight guide`. The CLI never reasons for the agent and the agent never touches the device directly — each does what it is best at.

## The contract

```
┌─────────────────────────────────────┐
│  Layer 1: Agent (brain)             │
│  Decides what to do, reads guidance │
│  any AI host: Claude, Cursor, …     │
└──────────────┬──────────────────────┘
               │
      Resolves elements, judges
      assertions, assembles scenarios,
      pulls reasoning via glight guide
               │
┌──────────────▼──────────────────────┐
│  Layer 2: glight verbs               │
│  Deterministic actions + asserts    │
│  uniform {ok,data,error,hint,…}     │
└──────────────┬──────────────────────┘
               │
      One mechanical action per verb,
      wraps the engine behind a single
      persistent session daemon
               │
┌──────────────▼──────────────────────┐
│  Layer 3: mobile-mcp engine         │
│  Device primitives (internal)       │
│  wrapped by glight, never agent-faced│
└─────────────────────────────────────┘
               │
      Device control,
      screenshot capture,
      element inspection
```

The contract is always the same:

```
agent (brain) → glight verbs → mobile-mcp engine → device
```

- The **agent** decides *what* to do: it resolves "the Login button" to a concrete element, judges visual assertions, assembles scenarios, and reads guidance via `glight guide <topic>`.
- **`glight`** does the deterministic work: each verb performs one mechanical action or assertion and emits the uniform JSON envelope `{ok,data,error,hint,schema_version}`. Replaying a saved scenario is deterministic too, so `glight run <scenario>` does it in one invocation, with no agent: every step and every assertion the CLI can decide. Only what needs judgment is left for the agent.
- **mobile-mcp** is the internal automation engine that `glight` wraps. The agent never calls `mobile_*` tools directly — `glight` is the only surface the agent uses, and it translates verbs into mobile-mcp calls behind a single persistent session daemon.

## System Components

### The agent (brain)

Any AI agent (Claude Code, Cursor, Gemini CLI, Copilot, and more) drives the workflow. It pulls reasoning on demand rather than carrying an always-loaded skill:

- `glight guide <generate|execute|setup>` — task-specific reasoning prose
- `glight bootstrap` — verb map + invariants
- `glight schema <scenario|result|config|subscenario>` — the JSON schemas

`glight init --agent <host>` installs native Agent Skills per host so the agent knows when to pull each guide. In Claude Code these arrive as the hyphen slash-commands `/glight-generate` and `/glight-execute`.

The layer owns the judgment that genuinely needs an LLM:

1. **Element resolution** — turn "the Login button" into a concrete element using `glight elements`
2. **Visual judgment** — decide whether a screen fulfills its purpose
3. **Scenario assembly** — compose JSON scenarios, then `glight validate <file>`
4. **Result authoring** — drive `glight result add-step` / `glight result finalize`

### The `glight` verbs

The deterministic surface the agent drives. Every verb emits `{ok,data,error,hint,schema_version}`; `--human` is an opt-in readable flag.

- **Device actions:** `elements`, `tap`, `type <text>`, `swipe`, `press <button>`, `screenshot <path>`, `long-press`, `double-tap`, `launch <appId>`, `terminate <appId>`, `install <path>`, `uninstall <appId>`, `open-url <url>`, `orientation <portrait|landscape>`
- **Author & verify:** `validate <file>`, `run <scenario>` (unattended replay), `assert <type>`, `result add-step`, `result add-assertion`, `result finalize`
- **Workspace:** `setup`, `config get <key>`, `config set <key> <value>`, `config unset <key>`
- **Reasoning:** `guide <topic>`, `bootstrap`, `schema <name>`
- **Agent integration:** `init --agent <host>`, `mcp` (MCP prompts server), `doctor` (reports an out-of-date integration and what a 1.x install left behind)
- **Upgrade:** `migrate` (moves a 1.x `.mobile-automator/` workspace to `.glight/`)
- **Device session:** `session start|status|end`; `devices`, `devices use <id>`, `devices clear`
- **Memory:** `memory show`, `memory add`, `memory forget` — the cross-session learning subsystem (see [Memory](memory.md) and the [CLI Verbs reference](../reference/cli-verbs.md))

A deterministic CLI is what makes this surface reusable:

- **Testable** — each verb is a small unit with a predictable JSON contract
- **Host-agnostic** — any agent drives the same verbs; only the thin Agent Skill differs per host
- **Single device session** — device verbs reuse one persistent mobile-mcp daemon, so state survives across calls

### The mobile-mcp engine

`mobile-mcp` is bundled as a pinned dependency and spawned from `node_modules` — never fetched at runtime. It is the internal engine, not an agent-facing API. It provides the cross-platform device primitives that `glight` verbs are built on:

- Device enumeration and screen size
- App launch, install, uninstall, force-stop
- Screen interaction (tap, swipe, type, scroll, double-tap, long-press)
- Screenshot capture
- Element detection and inspection
- Button press (back, home, volume)
- URL opening and orientation control

`src/device/` wraps this engine via one persistent session daemon so device state survives across verb invocations. Because the engine handles the platform mechanics, the same verb works on Android and iOS, and adding a platform only requires updating mobile-mcp.

`mobile-mcp` is pinned in `package.json` (`@mobilenext/mobile-mcp`) and resolved from `node_modules` at runtime (see `src/device/mobile-mcp-client.js`). It provides 20+ automation primitives across all supported platforms — but they are an implementation detail of `glight`, not something the agent calls.

## Data Flow

```
User Input (natural language)
        ↓
agent pulls reasoning: glight guide generate
        ↓
agent drives glight verbs (elements, tap, type, …)
        ↓   each verb → mobile-mcp engine → device
agent assembles + validates JSON scenario
        ↓
Saved to .glight/scenarios/
        ↓
agent pulls reasoning: glight guide execute
        ↓
glight run <scenario> (no agent needed for this part):
  - performs every step (→ mobile-mcp → device)
  - decides the mechanical and reference-screenshot assertions
  - finalizes the result → .glight/results/
        ↓   only when the run ends incomplete
agent judges the pending assertions (glight result add-assertion)
        ↓
glight result finalize → .glight/results/
```

On `glight result finalize`, the **memory subsystem** (`src/memory/`) auto-harvests typed observations into a cross-session `.glight/memory/` store, so the agent gets smarter about *this* app over time. The agent can also author durable app-knowledge and preferences directly via `glight memory add` / `glight memory forget`. See [Memory](memory.md).

## Communication Patterns

### Agent ↔ glight

**Via**: process invocation of `glight` verbs

- The agent invokes a verb with arguments
- The verb performs one deterministic action or assertion
- The verb returns the uniform JSON envelope `{ok,data,error,hint,schema_version}`
- The agent reads the envelope and decides the next step

### glight ↔ mobile-mcp

**Via**: a single persistent mobile-mcp session daemon

- A device verb calls into the engine through `src/device/`
- The daemon executes via adb/xcrun/platform CLI
- The engine returns its result (screenshot bytes, elements list, etc.)
- The verb wraps that result in the JSON envelope for the agent

## State Management

**Config**: stored in `.glight/config.json` during setup
- Read by `glight` verbs and used to interpolate guide content at emit time
- Includes project knowledge, platform, environments, and the selected `mode`

**Scenarios**: stored as JSON files in `.glight/scenarios/`
- Assembled by the agent (validated with `glight validate`)
- Replayed unattended by `glight run`, or step-by-step by the agent during execution

**Results**: stored as JSON files in `.glight/results/`
- Finalized via `glight result add-step` / `glight result finalize`; `glight run` writes the mechanical parts itself

## File Structure

```
.glight/                          # created in the user's project by glight setup
├── config.json                            # project knowledge + mode
├── scenarios/                             # test scenario JSON files
│   ├── login_flow.json
│   ├── checkout.json
│   └── ...
├── subscenarios/                          # optional: reusable subscenarios, one <subscenario_id>.json each
│   └── login.json
├── screenshots/                           # reference screenshots for assertions
│   ├── login_screen.png
│   └── ...
├── results/                               # test execution result reports
│   ├── login_flow_20250227_143022.json
│   └── ...
└── .session/                              # persistent device-session state
```

Guide prose and schemas live in the installed package, not the workspace:

```
src/
├── guide/content/
│   ├── <topic>.aware.md                   # platform-aware guide prose
│   └── <topic>.agnostic.md                # platform-agnostic guide prose
└── schemas/
    ├── scenario_schema.json               # v2.1
    └── result_schema.json
```

## Key Design Decisions

### Why the brain/hands split?

**Separation of concerns:**

- The **agent (brain)** owns judgment — resolving element references, evaluating visual assertions, and assembling scenarios. This is the part that genuinely needs an LLM.
- **`glight`** owns determinism — each verb is a small, testable action that emits a predictable JSON envelope.
- **mobile-mcp** owns the platform mechanics — translating a tap into the right adb/xcrun call.

**Benefits:**
- Each layer evolves independently
- Deterministic verbs are easy to test and mock
- Clear responsibility boundaries
- One reusable automation engine across hosts
- The agent stays host-agnostic — only the thin Agent Skill installed by `glight init` differs per host

### Why pull reasoning on demand?

Reasoning is delivered via `glight guide <topic>` at explicit invocation, never as an ambient always-loaded skill. This keeps the agent's context lean and lets each host install only a thin skill that knows *when* to pull the relevant guide.

### Why This Schema Design?

The test scenario schema provides rich, expressive capabilities:

- **20 action types** — tap, swipe, scroll_to_element, wait_for_loading_complete, capture_value, and the semantic actions used by platform-agnostic mode
- **27 assertion types** — comprehensive coverage across text, visibility, collections, visual, navigation (18 are decided mechanically by `glight assert`, 1 is compared against a reference screenshot by `glight assert`, the rest are agent-judged; see the [assertions reference](../reference/assertions.md#mechanical-vs-agent-judged-assertions))
- **Advanced control** — retry policies, conditions, sub-steps
- **Better debugging** — capture values for later assertion, detailed step context
- **Flakiness handling** — explicit retry policies for async operations
- **String step IDs** — readable names (`tap_login` instead of `1`)

### Why Not Modify Your Source Code?

All tests live in the `.glight/` directory, completely separate from your source code. This means:

- Source code remains untouched and pristine
- Tests don't interfere with builds or deployments
- Different projects can have different test suites
- Easy to delete or regenerate tests without impacting code
- Clear separation between app and test infrastructure

## Extensibility

### Adding a verb or guide topic

To extend the CLI:

1. Register the verb handler in `src/cli.js`
2. For a new guide topic, add `src/guide/content/<topic>.aware.md` and `<topic>.agnostic.md`
3. Register the topic in `src/guide/emitter.js`, `src/mcp/prompts.js`, and `src/init/adapters.js`
4. For a topic exposed as a skill, add `src/guide/content/<topic>.invariants.md` and register it in `src/init/skill-meta.js` + `src/init/skill-renderer.js`
5. Extend the lint guards in `tests/lint/`

### Adding a new engine primitive

mobile-mcp is pinned outside this project. To pick up a newer engine, bump the `@mobilenext/mobile-mcp` pin in `package.json`; `glight` verbs resolve it from `node_modules` at runtime.

## Architecture in Practice

### Example: Complete Login Flow

Here's exactly what happens when you generate and execute a login test:

```
1. User Input
   "Tap login button, enter email user@example.com, wait for spinner,
    verify success message"

2. Agent pulls reasoning:
   - glight guide generate
   - glight bootstrap (verb map + invariants)

3. Agent generates the scenario (brain):
   - Parses natural language
   - Two-pass semantic model:
     * Pass 1: classify each step as action or assertion
     * Pass 2: resolve element references (glight elements → mobile-mcp → device)
   - Assembles JSON, then glight validate <file>

4. Scenario JSON Created:
   {
     "$schema_version": "2.1",
     "mode": "platform-aware",
     "steps": [
       {
         "id": "tap_login",
         "action": "tap",
         "target": "login_button",
         "description": "Tap the login button"
       },
       {
         "id": "enter_email",
         "action": "type",
         "target": "email_field",
         "value": "user@example.com",
         "description": "Enter the email address"
       },
       {
         "id": "wait_spinner",
         "action": "wait_for_loading_complete",
         "description": "Wait for the loading spinner to disappear"
       }
     ],
     "assertions": [
       {
         "id": "verify_success",
         "after_step": "wait_spinner",
         "type": "element_text",
         "element_description": "success_message",
         "expected_value": "Success",
         "description": "Success message is shown after login"
       }
     ]
   }

5. Execution Phase:
   - Agent pulls reasoning: glight guide execute
   - glight run <scenario> replays it unattended:
     * every step → mobile-mcp → device
     * every assertion the CLI can decide (mechanical, or screenshot_match
       against a reference screenshot)
     * the finalized result file
   - Only if the run ends incomplete: the agent judges the pending
     assertions (agent vision judgment), records each with
     glight result add-assertion, then glight result finalize

6. Result JSON:
   {
     "run_id": "run_2026-02-27_145230",
     "status": "passed",
     "steps_executed": [
       {"step_id": "tap_login", "status": "passed", "duration_ms": 245},
       {"step_id": "enter_email", "status": "passed", "duration_ms": 320},
       {"step_id": "wait_spinner", "status": "passed", "duration_ms": 1200},
       {"step_id": "verify_success", "status": "passed", "duration_ms": 150}
     ],
     "observations": []
   }
```

## Next Steps

- [How Skills Work](skills.md) — How native Agent Skills and guide content fit together
- [Cross-Session Memory](memory.md) — How the agent remembers what it learns about your app
- [Setup Guide](../guides/setup.md) — Walkthrough of the setup workflow
- [Generate Guide](../guides/generate.md) — How test generation works
