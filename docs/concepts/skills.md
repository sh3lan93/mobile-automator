---
description: "How Greenlight skills work: native Agent Skills installed per host by glight init, with guide content and placeholders resolved at emit time."
---

# How Skills Work

Understanding skills: how they're installed per host, how guide content is customized, and how the agent uses them during generate and execute.

## What Are Skills?

Skills are **native Agent Skills** that tell an AI host *when* to pull Greenlight reasoning and how to drive the workflow. They are thin: their job is to invoke `glight guide <topic>` at the right moment and to drive the device only through `glight` verbs. The substance — the reasoning prose — lives in the installed package as guide content, not in the skill files.

Two main workflows:
- **Generate** — convert natural language into test scenarios (`glight guide generate`)
- **Execute** — replay scenarios and report results (`glight guide execute`)

## Installation

### `glight init` installs per host

Skills are installed by `glight init --agent <claude|cursor|gemini|copilot|agents|all>`. This writes the native Agent Skill for each host into that host's conventions (for example `.gemini/skills/` for Gemini CLI), plus slash-commands/rules and an MCP entry for hosts that support it.

In **Claude Code**, init installs the hyphen slash-commands `/glight-generate` and `/glight-execute`. Each command simply runs the matching `glight guide <topic>` and follows it, driving the device through `glight` verbs.

There is **no template-interpolation-at-setup step** that writes skill bodies, and **no resume-state file**. Setup records project knowledge into `.glight/config.json`; skills are installed by `init` independently.

### Guide content lives in the package

The reasoning prose lives in the installed package under `src/guide/content/`:

```
src/guide/content/
├── generate.aware.md      ├── generate.agnostic.md
├── execute.aware.md       ├── execute.agnostic.md
└── setup.aware.md         └── setup.agnostic.md
```

Each topic has an `.aware.md` (platform-aware) and an `.agnostic.md` (platform-agnostic) variant. A topic exposed as a skill also has a placeholder-free, OS-free `<topic>.invariants.md`.

## Customization via Placeholders

Guide content carries `{{placeholder}}` tokens. These are **filled at emit time** — when the agent runs `glight guide <topic>`, `src/guide/placeholders.js` interpolates the tokens from `.glight/config.json`. A fallback guarantees no `{{` survives in emitted output, and lint guards enforce that no `mobile_*` tool names leak and that agnostic content names no OS.

### Example: Generate guide content

In the source content:
```markdown
# Generating tests for {{project_name}}

You are testing {{business_domain}}.

Project Architecture: {{architecture}}
App Package: {{app_package}}

Protected source directories (never modify):
{{protected_directories}}

Loading indicators in this project:
{{loading_indicators}}
```

After emit-time interpolation from `config.json`:
```markdown
# Generating tests for My Shopping App

You are testing E-commerce platform for fashion retail.

Project Architecture: MVVM with Clean Architecture
App Package: com.example.shopping

Protected source directories (never modify):
src/, lib/

Loading indicators in this project:
CircularProgressIndicator, Shimmer
```

The agent reads this interpolated guidance, then drives `glight` verbs to do the work.

## Generate Workflow

### Purpose

Convert natural language descriptions into structured test scenarios (JSON following the scenario schema, v2.1).

### Inputs

- User description: "Test login flow with email and password"
- Device context: a connected device (via `glight devices`)
- Project knowledge: interpolated into the guide from `config.json`

### Process

The agent, following `glight guide generate`:

1. **Consults memory** with `glight memory show` for prior app-knowledge and preferences learned in earlier sessions
2. Parses user intent
3. Identifies the test flow (sequence of user actions)
4. Resolves elements with `glight elements` (which wraps mobile-mcp → device)
5. Maps to test actions (tap, type, wait, etc.)
6. Adds contextual assertions
7. Includes retry logic for async operations
8. Validates the JSON with `glight validate <file>` and saves it
9. **Records durable knowledge** it learned about the app or your conventions with `glight memory add --kind <app-knowledge|preferences>`

See [Cross-Session Memory](memory.md) for how these reads and writes persist across sessions.

### Output

```json
{
  "$schema_version": "2.1",
  "scenario_id": "login_flow",
  "name": "Login Flow",
  "description": "Log in with a valid email and password and land on the home screen",
  "platform": "android",
  "app_package": "com.example.app",
  "mode": "platform-aware",
  "tags": ["authentication", "critical"],
  "metadata": {
    "app_version": "2.4.1",
    "environment": "staging"
  },
  "steps": [
    {
      "id": "launch_app",
      "action": "launch_app",
      "description": "Launch the application"
    },
    {
      "id": "wait_for_login_screen",
      "action": "wait_for_element",
      "description": "Wait for the login screen to appear",
      "target": "Login button"
    },
    {
      "id": "tap_email_field",
      "action": "tap",
      "description": "Focus the email input field",
      "target": "Email input field"
    },
    {
      "id": "type_email",
      "action": "type",
      "description": "Enter the email address",
      "target": "Email input field",
      "value": "test@example.com"
    },
    {
      "id": "wait_for_home",
      "action": "wait_for_element",
      "description": "Wait for the home screen to load",
      "target": "Home screen content"
    }
  ],
  "assertions": [
    {
      "id": "home_screen_visible",
      "after_step": "wait_for_home",
      "type": "element_exists",
      "description": "The home screen is shown after login",
      "element_description": "Home screen content"
    }
  ]
}
```

### Where Placeholders Help

- `{{business_domain}}` — helps the agent understand your business logic
- `{{architecture}}` — helps the agent use the right naming conventions
- `{{business_critical_paths}}` — focuses the agent on important flows
- `{{loading_indicators}}` — helps the agent add correct wait steps
- `{{protected_directories}}` — reminds the agent not to reference source code

## Execute Workflow

### Purpose

Replay test scenarios on a connected device and report detailed results with observations.

### Inputs

- Scenario JSON file
- A connected device
- Project configuration (`.glight/config.json`)
- Reference screenshots (optional)

### Process

The agent, following `glight guide execute`:

1. **Consults memory** with `glight memory show --scenario <id>` for prior run-history, app-knowledge, and preferences — for example, known flaky steps to watch
2. Parses the scenario JSON
3. For each action:
   - Drives a `glight` verb (`tap`, `type`, `swipe`, `screenshot`, …) which wraps mobile-mcp → device
   - Reads the `{ok,data,error,hint,schema_version}` envelope
4. For each assertion:
   - Runs `glight assert` for mechanical checks and `screenshot_match` (a pixel comparison against a reference screenshot), or judges visually for the remaining vision assertions
   - Records the result via `glight result add-step`
5. Calls `glight result finalize` to write the report — this **auto-harvests** the run's typed observations (regression / flakiness / state_context) into `run-history` memory
6. **Records durable knowledge** it learned during the run with `glight memory add --kind <app-knowledge|preferences>`

See [Cross-Session Memory](memory.md) for how run-history is harvested and how agent-authored entries persist.

### Output

```json
{
  "run_id": "login_flow_20250227_143022",
  "scenario_id": "login_flow",
  "schema_version": "2.0",
  "status": "passed",
  "duration_seconds": 15.3,
  "steps_executed": [
    {
      "step_id": "launch_app",
      "status": "passed",
      "duration_ms": 2300
    },
    {
      "step_id": "wait_for_login_screen",
      "status": "passed",
      "duration_ms": 450
    }
  ],
  "assertion_results": [
    {
      "assertion_id": "home_screen_visible",
      "status": "passed",
      "duration_ms": 120
    }
  ],
  "observations": [
    {
      "type": "regression",
      "step_id": "tap_email_field",
      "message": "Email field styling differs from reference screenshot"
    },
    {
      "type": "flakiness",
      "step_id": "wait_for_home",
      "message": "Loading indicator still visible after first wait, passed on retry after 2s additional wait"
    }
  ],
  "captured_variables": {
    "username": "John Doe",
    "user_id": "12345"
  }
}
```

### Where Placeholders Help

- `{{app_package}}` — know which app to launch and verify
- `{{build_system}}` — know how to rebuild if needed
- `{{build_command}}` — can rebuild with the correct command
- `{{loading_indicators}}` — know what to wait for
- `{{environments}}` — can switch environments between runs
- `{{business_critical_paths}}` — prioritizes these paths if tests fail

## Skill Lifecycle

### 1. Installation (`glight init`)

```
User runs glight init --agent <host>
    ↓
Native Agent Skill written into the host's conventions
    ↓
(Claude Code: /glight-generate, /glight-execute)
    ↓
Skill ready: it knows when to pull a guide
```

### 2. Setup (`glight setup`)

```
User runs glight setup [--mode agnostic]
    ↓
Project knowledge recorded into .glight/config.json
    ↓
Mode stored (platform-aware default, or platform-agnostic)
```

### 3. Usage (generate / execute)

```
Agent runs glight guide generate  (or execute)
    ↓
Guide content interpolated from config.json at emit time
    ↓
Agent reads guidance, drives glight verbs (→ mobile-mcp → device)
    ↓
Scenario validated / result finalized into the workspace
```

### 4. Updates

**CLI updates**: run `npm i -g glight-cli@latest`. The verbs and bundled guide content update together; mobile-mcp updates with its pin in `package.json`.

**Re-install skills**: upgrading the CLI does not touch the files `glight init` wrote into your project, so re-run `glight init --agent <host>` after every upgrade to refresh the host's native Agent Skills, rules and commands. The init envelope's `data.changes` lists each file as `created`, `updated` or `unchanged`.

**Stale-integration detection**: `glight guide <topic>` and `glight doctor` compare each installed host's files byte-for-byte against what the installed `glight` would write, and compare the `glight` MCP entry by meaning. The content itself is the version check: no stamp file is written, and the check works whether or not `glight setup` has run. When a host is stale, `guide` starts its output with a "host integration out of date" notice telling the agent to ask you to run `glight init --agent <host>`, and `doctor` lists the host in `data.stale[]`.

**Leftovers from 1.x**: `glight doctor` also reports, in `data.checks[]`, what a `mobile-automator` 1.x install left in the project: the old workspace folder, the skills, commands and MCP entry 1.x `init` generated, `.gitignore` lines and `MAUTO_*` variables. It only reports them; `glight migrate` is the verb that moves a project over. See [Upgrade to 2.0](../guides/upgrade-to-2.md).

**Refresh project knowledge**: re-run `glight setup`, or edit `.glight/config.json` directly — the next `glight guide` emit picks up the new values.

## Accessing Project Knowledge

The full project configuration lives in `.glight/config.json`:

```json
{
  "project_name": "My Shopping App",
  "platform": "android",
  "mode": "platform-aware",
  "environments": ["production", "staging", "development"],
  "app_package": "com.example.shopping",
  "architecture": "MVVM with Clean Architecture",
  "business_domain": "E-commerce platform for fashion retail",
  "business_critical_paths": ["onboarding", "login", "checkout", "payment"],
  "loading_indicators": ["CircularProgressIndicator", "Shimmer"],
  "protected_directories": ["src/", "lib/"],
  "build_command": "gradle assembleStaging",
  "platform_details": "Android (minSdk 24, targetSdk 34)",
  "build_system": "Gradle"
}
```

These values are interpolated into guide content at emit time, so the agent's reasoning adapts to your platform, environments, and architecture.

## Modes

The `mode` field in `config.json` selects how gestures are handled. It is set at `glight setup`:

- **platform-aware** (default) — single-OS or OS-specific UI tests
- **platform-agnostic** (`glight setup --mode agnostic`) — cross-platform tests (Flutter/RN/KMP/CMP) that map OS gestures to semantic actions resolved per platform at replay time:
  - `press_back`
  - `dismiss_keyboard`
  - `grant_permission`
  - `deny_permission`
  - `clear_text`

Each guide topic has both an `.aware.md` and an `.agnostic.md` variant in `src/guide/content/`; the mode decides which one is emitted.

## Why Pulled Guides Instead of Code?

Traditional test frameworks require you to write tests in code or DSLs. Pulled-on-demand guidance has significant advantages:

| Aspect | Greenlight | Traditional Code |
|--------|--------|------------------|
| **Readability** | Plain markdown, AI-readable | Language syntax, IDE-dependent |
| **Customization** | Interpolated with project knowledge at emit time | Hardcoded values, must update manually |
| **Auditability** | Plain text, easy git history | Code review + build process |
| **AI Capability** | The agent understands natural-language intent | Must parse code syntax |
| **Versioning** | Scenarios live in your project git | Code repository complexity |
| **Context cost** | Reasoning pulled only when needed | Always loaded |
| **Maintenance** | Update one guide topic | Update every test file |

## Advanced Features

### Semantic Visual Testing

For the agent-judged visual assertions (`visual_state`, `color_style`, `toast_visible` and the other types `glight assert` returns as `needs_agent`), the agent doesn't use pixel-by-pixel comparison. Instead, it uses AI vision to answer:

> Does this screen show what the assertion expects?

This is done by evaluating:
- **Screen Identity** — Is this the intended screen?
- **Key Elements** — Are critical UI elements present?
- **Text Content** — Does content match expectations?
- **Layout Structure** — Are elements arranged correctly?
- **Accessibility** — Can users interact as expected?

**Benefits:**
- Tolerates cosmetic changes (fonts, colors, spacing)
- Catches functional regressions (missing buttons, wrong text)
- Needs no reference images

`screenshot_match` is the exception: it is not judged by the agent. `glight assert` compares the screen pixel by pixel against a stored reference screenshot, with a `tolerance` and optional masks for regions that change between runs (see [screenshot_match](../reference/assertions.md#screenshot_match)).

### Flakiness Detection

The agent detects when tests are flaky:

```json
{
  "observations": [{
    "type": "flakiness",
    "message": "Step 4 (wait_for_home) failed initially, passed on retry after 2s additional wait"
  }]
}
```

This helps distinguish between:
- **Real bugs** — Test fails consistently
- **Timing issues** — Test fails then passes on retry (flaky)
- **Device state** — Test fails due to device memory/performance

### Regression Detection

The agent detects visual changes beyond what assertions check:

```json
{
  "observations": [{
    "type": "regression",
    "step_id": "verify_email_field",
    "message": "Email field styling differs from reference (color changed from blue to gray)"
  }]
}
```

This catches:
- UI/UX changes not covered by assertions
- Unintended visual modifications
- Layout regressions

### Value Capture and Variables

Capture values during test execution for later verification:

```json
{
  "variables": {
    "user_id": { "type": "string", "description": "The displayed user ID" }
  },
  "steps": [
    {
      "id": "capture_user_id",
      "action": "capture_value",
      "target": "user_id_display",
      "capture_to": "user_id",
      "description": "Capture the displayed user ID"
    }
  ],
  "assertions": [
    {
      "id": "verify_balance",
      "after_step": "capture_user_id",
      "type": "value_matches_variable",
      "element_description": "balance_display",
      "variable_name": "user_id",
      "description": "Balance display matches the captured user ID"
    }
  ]
}
```

This allows:
- Dynamic assertions (compare with captured values)
- Multi-step data validation
- State verification across test steps

### Conditional Execution

Execute steps conditionally based on previous results:

```json
{
  "steps": [
    {
      "id": "attempt_login",
      "action": "tap",
      "target": "login_button",
      "description": "Tap the login button"
    },
    {
      "id": "retry_if_error",
      "action": "tap",
      "target": "retry_button",
      "description": "Tap retry only if an error is showing",
      "condition": {
        "type": "element_visible",
        "element_description": "error_message"
      }
    }
  ]
}
```

This allows:
- Error recovery logic
- Different paths based on app state
- Graceful handling of edge cases

### Retry Policies

Configure how steps retry on failure:

```json
{
  "steps": [
    {
      "id": "wait_for_data",
      "action": "wait_for_element",
      "target": "data_list",
      "description": "Wait for the data list to load",
      "on_failure": "retry",
      "retry_policy": {
        "max_attempts": 3,
        "backoff_ms": 1000
      }
    }
  ]
}
```

This handles:
- Network timeouts
- Slow async operations
- Race conditions

## Inspecting Skills and Config Locally

```bash
# See the interpolated generate guidance the agent will read
glight guide generate

# Print the verb map + invariants
glight bootstrap

# Check what project knowledge was recorded
cat .glight/config.json

# Print a schema
glight schema scenario
```

## Debugging

If the agent isn't behaving as expected:

1. **Check the emitted guide**: run `glight guide <topic>` and confirm no `{{` remains
2. **Review config.json**: verify project knowledge was recorded correctly
3. **Check schemas**: review with `glight schema scenario` / `glight schema result`
4. **Check for a stale integration**: run `glight doctor`; if it lists a host in `data.stale[]`, re-run `glight init --agent <host>`

## Next Steps

- [Setup Guide](../guides/setup.md) — Deep dive into the setup workflow
- [Generator Guide](../guides/generate.md) — How test generation works
- [Executor Guide](../guides/execute.md) — How test execution works
