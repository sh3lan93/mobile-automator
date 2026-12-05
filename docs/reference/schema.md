---
description: "Test Scenario Schema reference - named step IDs, 20 action types, 27 assertion types, variables, retry policies, and conditional logic."
---

# Test Scenario Schema Reference

The schema for test scenarios. Defines the complete structure for test steps, assertions, variables, execution metadata, and advanced features like retry policies and conditional branching.

## Overview

The scenario schema defines the format for mobile test scenarios:

- **Named string step IDs** — `tap_login`, `wait_for_home` (not integer indices)
- **20 action types** — From simple tap/type to advanced waits and variable capture
- **27 assertion types** — Comprehensive UI, content, visual, and accessibility checks
- **Variables & capture** — Extract dynamic values during execution for later assertions
- **Conditional execution** — Optional steps, conditional branching, retry policies
- **Structured preconditions** — Setup actions and device state requirements

**Schema version identifier:** Every scenario carries a `$schema_version` field (note the leading `$`). It accepts `"2.0"`, `"2.1"` or `"2.2"` and defaults to `"2.0"`. **2.1 is the current version** and is purely additive over 2.0 — it adds platform-agnostic semantic actions (`press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, `clear_text`). Existing `"2.0"` scenarios remain valid; new scenarios should use `"2.1"`. `"2.2"` is additive over 2.1 and adds the `run_scenario` step, which calls a subscenario (see below).

## Schema Structure Overview

```
Test Scenario
├─ Metadata
│  ├─ $schema_version (required: "2.0", "2.1" or "2.2")
│  ├─ scenario_id (required: snake_case)
│  ├─ name (required: human-readable)
│  ├─ description (required: what it tests)
│  ├─ platform (required: android/ios/cross-platform)
│  ├─ app_package (required: bundle/package ID)
│  └─ metadata (required: app_version, environment)
├─ Organization
│  └─ tags (optional: filtering tags)
├─ Setup
│  ├─ variables (optional: variable definitions)
│  └─ preconditions (optional: setup actions)
├─ Execution
│  ├─ steps (required: ordered array of test actions)
│  └─ assertions (required: verification rules)
└─ Execution Metadata (runtime-only, in result schema)
```

## Complete Field Reference

### Root Level Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `$schema_version` | string | **YES** | Accepts `"2.0"`, `"2.1"` or `"2.2"` (default `"2.0"`). `"2.1"` is current; `"2.2"` adds subscenario calls. |
| `scenario_id` | string | **YES** | Unique identifier in snake_case (e.g., `login_happy_path`) |
| `name` | string | **YES** | Human-readable scenario title |
| `description` | string | **YES** | What this scenario tests and business value |
| `platform` | string | **YES** | Target platform: `android`, `ios`, or `cross-platform` |
| `app_package` | string | **YES** | Android package name or iOS bundle identifier |
| `metadata` | object | **YES** | Design-time metadata with `app_version` and `environment` |
| `tags` | array | No | Categorization tags for filtering (max 10 tags, max 20 chars each) |
| `variables` | object | No | Variable declarations for `capture_value` steps |
| `preconditions` | object | No | Setup requirements and device actions before test |
| `steps` | array | **YES** | Ordered array of step objects (each with `id`, `action`, `description`) |
| `assertions` | array | **YES** | Array of assertion checks |

### Example Minimal Scenario

```json
{
  "$schema_version": "2.1",
  "scenario_id": "login_happy_path",
  "name": "User Login - Happy Path",
  "description": "Verify user can log in with valid credentials and access the dashboard",
  "platform": "android",
  "app_package": "com.example.app",
  "metadata": {
    "app_version": "1.2.3",
    "environment": "staging"
  },
  "steps": [
    {
      "id": "tap_login_button",
      "action": "tap",
      "description": "Tap the login button on the welcome screen",
      "target": "Login button"
    },
    {
      "id": "wait_for_form",
      "action": "wait_for_element",
      "description": "Wait for the email input field to appear",
      "target": "Email input field",
      "wait_config": { "type": "element_visible", "timeout_ms": 5000 }
    }
  ],
  "assertions": [
    {
      "id": "login_form_visible",
      "after_step": "wait_for_form",
      "type": "element_exists",
      "description": "The login form is displayed",
      "element_description": "Email input field"
    }
  ]
}
```

## Steps Array

The `steps` field is an **ordered array** of step objects. Each object requires `id`, `action`, and `description`. The `target` field is a *semantic* description of the element (never a `resource-id` or OS-specific locator) — the agent resolves it to a tappable element at replay time. `mauto run` resolves it to the first element whose text or accessibility label contains it and whose bounds intersect the screen: an element the engine lists off-screen is never a candidate.

### Step ID Format

- Must be lowercase alphanumeric with underscores: `^[a-z][a-z0-9_]*$`
- Examples: `tap_login`, `wait_for_home`, `type_email_address`
- Unique within the scenario; used for screenshot naming and `after_step` references

### Action Types (20 total)

Each step's `action` field is one of these values: the **15 core actions** documented below, plus **semantic actions** for workspaces whose `mode` (`.mobile-automator/config.json`, set by `mauto setup`; a scenario has no `mode` field) is `platform-agnostic` — `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, and `clear_text` — which resolve to the right per-platform mechanics at replay time. `clear_text` works in `platform-aware` workspaces too.

`clear_text` (since 0.41.0) empties the focused text field. It takes no `target` and no `value`: tap the field in an earlier step, and follow with `type` to replace its text. The step passes only when the field is seen empty, and fails when no focused text field is visible. `$schema_version` stays `"2.1"`, so mauto versions before 0.41.0 reject a scenario that uses it. Known limits are in [clear_text fails](https://github.com/sh3lan93/mobile-automator/blob/main/TROUBLESHOOTING.md#-clear_text-fails).

```json
[
  {
    "id": "focus_search",
    "action": "tap",
    "description": "Focus the search field",
    "target": "Search"
  },
  {
    "id": "clear_search",
    "action": "clear_text",
    "description": "Empty the search field"
  },
  {
    "id": "type_search",
    "action": "type",
    "description": "Type the new search",
    "value": "lamp"
  }
]
```

Note that `clear_app_data` is accepted by the schema but is **not mechanically executable** — no `mauto` verb runs it yet, so a scenario using it cannot replay unattended. The same applies to the `enable_wifi` and `disable_wifi` precondition device actions, which the engine has no primitive for.

#### 1. launch_app
Launch the app under test on the device. By default the app is restarted first, so the step starts on its initial screen even if the app was already running. This resets the screen, not app data (use `app_state: "fresh_install"` for that).

**Fields:**
- `action` — `"launch_app"`
- `cold` *(optional, boolean, default `true`)* — set `false` to bring a running app to the front in its current state instead of restarting it (`mauto launch --resume`)

**Example:**
```json
{
  "id": "launch_app",
  "action": "launch_app",
  "description": "Launch the app under test"
}
```

---

#### 2. tap
Tap on a UI element.

**Fields:**
- `action` — `"tap"`
- `target` — Semantic description of the element to tap
- `optional` (optional) — If `true`, step continues even if element not found (default: `false`)
- `retry_policy` (optional) — Retry configuration

**Example:**
```json
{
  "id": "tap_login_button",
  "action": "tap",
  "description": "Tap the login button",
  "target": "Login button"
}
```

---

#### 3. long_press
Long-press on a UI element.

**Fields:**
- `action` — `"long_press"`
- `target` — Element to long-press
- `value` *(optional)* — Press duration in milliseconds. When absent, `mauto` presses for 1000 ms, well above the 500 ms long-press thresholds of Flutter and iOS

**Example:**
```json
{
  "id": "long_press_menu_item",
  "action": "long_press",
  "description": "Long-press the list item to open the context menu",
  "target": "First message in the list"
}
```

---

#### 4. double_tap
Double-tap on a UI element.

**Fields:**
- `action` — `"double_tap"`
- `target` — Element to double-tap

**Example:**
```json
{
  "id": "double_tap_zoom",
  "action": "double_tap",
  "description": "Double-tap the image to zoom in",
  "target": "Product image"
}
```

---

#### 5. type
Type text into the currently focused input field.

**Fields:**
- `action` — `"type"`
- `value` — Text to type

**Example:**
```json
{
  "id": "enter_email",
  "action": "type",
  "description": "Type the account email into the focused field",
  "value": "user@example.com"
}
```

---

#### 6. swipe
Swipe/scroll in a direction.

**Fields:**
- `action` — `"swipe"`
- `value` — `up`, `down`, `left`, or `right`

**Example:**
```json
{
  "id": "scroll_down_page",
  "action": "swipe",
  "description": "Scroll down the page",
  "value": "down"
}
```

---

#### 7. scroll_to_element
Scroll until a specific element is visible.

**Fields:**
- `action` — `"scroll_to_element"`
- `target` — Element to scroll to

**Example:**
```json
{
  "id": "scroll_to_submit",
  "action": "scroll_to_element",
  "description": "Scroll until the submit button is on screen",
  "target": "Submit button"
}
```

---

#### 8. press_button
Press a hardware/virtual device button.

**Fields:**
- `action` — `"press_button"`
- `value` — `BACK`, `HOME`, or `ENTER`

**Example:**
```json
{
  "id": "press_back",
  "action": "press_button",
  "description": "Press the device back button",
  "value": "BACK"
}
```

---

#### 9. open_url
Open a URL (deep link or web) on the device.

**Fields:**
- `action` — `"open_url"`
- `value` — URL to open

**Example:**
```json
{
  "id": "open_help_page",
  "action": "open_url",
  "description": "Open the help page in the browser",
  "value": "https://help.example.com"
}
```

---

#### 10. wait_for_element
Wait until an element appears on screen.

**Fields:**
- `action` — `"wait_for_element"`
- `target` — Element to wait for
- `wait_config` — `{ "type": "element_visible", "timeout_ms": <1000–60000> }`

**Example:**
```json
{
  "id": "wait_for_dashboard",
  "action": "wait_for_element",
  "description": "Wait for the dashboard content to appear",
  "target": "Dashboard content",
  "wait_config": { "type": "element_visible", "timeout_ms": 15000 }
}
```

---

#### 11. wait_for_element_gone
Wait until an element disappears from screen.

**Fields:**
- `action` — `"wait_for_element_gone"`
- `target` — Element to wait for disappearance
- `wait_config` — `{ "type": "element_gone", "timeout_ms": <1000–60000> }`

**Example:**
```json
{
  "id": "wait_for_loading_done",
  "action": "wait_for_element_gone",
  "description": "Wait for the loading spinner to disappear",
  "target": "Loading spinner",
  "wait_config": { "type": "element_gone", "timeout_ms": 20000 }
}
```

---

#### 12. wait_for_loading_complete
Wait until loading indicators disappear.

**Fields:**
- `action` — `"wait_for_loading_complete"`
- `wait_config` — `{ "type": "loading_complete", "indicator": "any", "timeout_ms": <1000–60000> }`

**Note:** `indicator` may be `shimmer`, `spinner`, `progress_bar`, `skeleton`, or `any` (default `any`).

**Example:**
```json
{
  "id": "wait_for_data_load",
  "action": "wait_for_loading_complete",
  "description": "Wait for the feed to finish loading",
  "wait_config": { "type": "loading_complete", "indicator": "any", "timeout_ms": 30000 }
}
```

---

#### 13. capture_value
Extract text/value from an element and store it in a variable.

**Fields:**
- `action` — `"capture_value"`
- `target` — Element to extract from
- `capture_to` — Variable name to store the value in (must be declared in the `variables` block)

**Example:**
```json
{
  "id": "capture_order_id",
  "action": "capture_value",
  "description": "Capture the order confirmation code",
  "target": "Order confirmation code",
  "capture_to": "order_id"
}
```

---

#### 14. clear_app_data (unsupported)
Not executable: `clear_app_data` is accepted by the schema, but no `mauto` verb runs it yet, so a scenario using it cannot replay unattended. `mauto validate` warns about it (`--strict` fails). To reset app state, use `app_state: "fresh_install"` with `uninstall_app` then `install_app` precondition device actions.

**Fields:**
- `action` — `"clear_app_data"` (unsupported, not executable)

#### 15. run_scenario (schema 2.2)
Calls a subscenario by id: the step's `subscenario` field names `.mobile-automator/subscenarios/<subscenario_id>.json`. `mauto validate` expands the call at load time (the subscenario's steps run under the ids `<step id>.<inner id>`, its assertions travel with it) and checks the whole tree; an unknown id or an invalid subscenario file fails validation, naming the call step and the file. `mauto run` replays the call by running the subscenario's steps as the call step's action: the call's `condition`, `retry_policy` and `optional` cover the whole subscenario (a retry runs every inner step again), and an inner step that fails, times out or needs an agent ends the call the same way, its message naming the subscenario and the inner step. The result records the call as one step whose `sub_steps_executed` holds the inner steps under their expanded ids; the subscenario's assertions are recorded under their expanded ids, each once even when the call is retried. The JUnit report adds a test case for the inner step a failed or pending call stopped at, and the HTML report lists a call's inner steps in its row (see [`result export` and JUnit](cli-verbs.md#result-export-and-junit)). A caller may anchor an assertion to the call step itself, not to a step inside the call. A call has no `target`, `target_pattern` or `sub_steps`.

Inputs: the call's `with` passes a value to each of the subscenario's `inputs`, by name. A value is a literal of the input's declared type, or a string that reads the calling scenario's variables with `${name}`: exactly `"${name}"` passes that variable's value and type, any other string is a string. An input left out takes its `default`; one with no default is required. `mauto validate` reports a required input left out (`missing_input`), a name the subscenario does not declare (`unknown_input`), a value of the wrong type (`input_type_mismatch`) and a `${name}` the caller does not declare (`undeclared_capture_variable` at `with.<input>`). Inside the call, steps and assertions read only the subscenario's own inputs, variables and outputs, never the caller's variables; a value captured inside the call is not visible to the caller (except through `outputs`, below), and the result records it under `<call step id>.<name>`. Two calls of one subscenario each get their own inputs and variables.

Outputs: the call's `outputs` maps each of the subscenario's `outputs` it wants back, by output name, to a variable declared in the calling scenario's `variables`. When the call passes, each mapped output the subscenario captured is written to that variable, which later steps and assertions read with `${name}` like any captured value; the result records it under the variable's name as well as `<call step id>.<output>`. A call that is skipped, or an `optional` call that failed, writes nothing, and neither does an output whose capture step was skipped: the variable keeps the value it had, or stays without one. A retried call returns the outputs of its last attempt only. `mauto validate` reports a mapped name the subscenario does not declare (`unknown_output`), a caller variable the caller does not declare (`undeclared_capture_variable` at `outputs.<output>`) and an output whose type does not fit the variable's (`output_type_mismatch`; an `integer` output fits a `number` variable).

Nesting: a subscenario may call another subscenario with a `run_scenario` step of its own. Ids are prefixed at every level, so a step of `otp` called as `verify` inside `login`, called as `sign_in`, runs and is recorded as `sign_in.verify.type_code`. Inputs and outputs pass level by level: a nested call's `with` reads, and its `outputs` write, the names of the subscenario that makes it, never the scenario's. A chain of calls holds at most 5 subscenarios, counted from the outermost: a subscenario validated on its own counts as the first, so one that is valid alone is valid when a scenario calls it directly, while each subscenario that calls it uses one more level. A cycle (a subscenario calling itself, directly or through others) or a deeper chain fails `mauto validate` with `invalid_input`, the message naming every call on the way down and the chain, for example `login -> otp -> login`.

```json
{ "id": "sign_in", "action": "run_scenario", "subscenario": "login", "description": "Sign in",
  "with": { "email": "${account_email}", "remember": true },
  "outputs": { "display_name": "user_name" } }
```

**Fields:**
- `action` — `"run_scenario"`
- `subscenario` (required) — the called subscenario's `subscenario_id`
- `with` (optional) — input name → value (a string, number or boolean)
- `outputs` (optional) — output name → the name of a variable declared in the calling scenario's `variables`

---

### Step Field Options

Additional optional fields that can be added to any step object:

#### optional
If `true`, failure to find or interact with the target is silently ignored and execution continues. Default: `false`

```json
{
  "id": "optional_feature_check",
  "action": "tap",
  "description": "Dismiss the promo banner if it appears",
  "target": "Promo banner close button",
  "optional": true
}
```

#### cold
`launch_app` only. If `true` (the default), the app is stopped before it is launched, so the step starts on its initial screen. Set `false` to resume a running app in its current state. Default: `true`

```json
{
  "id": "return_to_app",
  "action": "launch_app",
  "description": "Return to the app where the user left it",
  "cold": false
}
```

#### retry_policy
Configure automatic retry behavior. Only applies when `on_failure` is `"retry"`.

```json
{
  "id": "flaky_element_step",
  "action": "wait_for_element",
  "description": "Wait for the sometimes-slow element",
  "target": "Slow-loading widget",
  "wait_config": { "type": "element_visible", "timeout_ms": 10000 },
  "on_failure": "retry",
  "retry_policy": {
    "max_attempts": 3,
    "backoff_ms": 500
  }
}
```

- `max_attempts` — Total attempts including the first (integer, 2–5)
- `backoff_ms` — Milliseconds to wait between attempts (default `1000`)

#### condition
Execute the step only if the condition object evaluates to true; otherwise the step is skipped.

```json
{
  "id": "conditionally_submit",
  "action": "tap",
  "description": "Submit only when running on Android",
  "target": "Submit button",
  "condition": {
    "type": "device_property",
    "property": "platform",
    "operator": "==",
    "value": "android"
  }
}
```

Condition `type` is one of `device_property`, `previous_step_skipped`, `variable_value`, or `element_visible`.

#### on_failure
What to do when the step fails: `"fail"` (default), `"skip"`, or `"retry"`.

```json
{
  "id": "critical_step",
  "action": "tap",
  "description": "Tap the critical confirm button",
  "target": "Confirm button",
  "on_failure": "fail"
}
```

#### sub_steps
A nested sub-flow (array of step objects) to execute when this step's `condition` is met. After the sub-steps complete, execution resumes at the next top-level step.

```json
{
  "id": "complex_flow",
  "action": "tap",
  "description": "Open the menu, then run the nested flow",
  "target": "Menu button",
  "sub_steps": [
    { "id": "tap_submenu", "action": "tap", "description": "Open the submenu", "target": "Settings submenu" },
    { "id": "verify_result", "action": "wait_for_element", "description": "Wait for the settings panel", "target": "Settings panel", "wait_config": { "type": "element_visible", "timeout_ms": 5000 } }
  ]
}
```

#### How `mauto run` treats control flow

| Field | Behavior |
|---|---|
| `condition` | Evaluated before the step. False records the step `skipped` with `condition_evaluated: false` (true, or `null` when there is no condition) and skips its `sub_steps` too. |
| `device_property` | `platform` and `orientation` are decided by the runner. Any other property (`api_level`, ...) is `needs_agent`: the run ends `incomplete` and an agent decides. |
| `variable_value` | Reads a captured variable. A numeric `value` compares numerically. A variable nothing captured fails the step. |
| `element_visible` | True when a matching element's bounds intersect the screen, the rule of the [`element_visible` assertion](assertions.md#element_visible); an element listed off-screen does not count. `"value": false` means expected absent. |
| `previous_step_skipped` | True when the named step (or sub-step) was recorded `skipped`. |
| `optional`, `on_failure: "skip"` | A step that fails is recorded `skipped` and the run goes on. An error in the scenario itself (an invalid `target_pattern`, an uncaptured `${name}`) still fails. |
| `on_failure: "retry"` | Retries per `retry_policy`; with none, two attempts one second apart. A `retry_policy` on its own also retries. |
| `sub_steps` | Run after the parent step passes, each with its own condition and retries, and listed in the parent's `sub_steps_executed`. A failing sub-step fails the parent and stops the run. `after_step` assertions may name a sub-step. A `run_scenario` call runs its expanded steps as its action instead, so its `condition`, `retry_policy` and `optional` apply to them all (see [run_scenario](#15-run_scenario-schema-22)). |

A step skipped by any of these still has its `after_step` assertions evaluated. Each recorded step carries `step_duration_ms`. A `text_changed` assertion compares against the screen as it was before the step it follows.

#### wait_config
Configuration for wait-type actions (`wait_for_element`, `wait_for_element_gone`, `wait_for_loading_complete`).

```json
{
  "id": "wait_step",
  "action": "wait_for_element",
  "description": "Wait for the confirmation banner",
  "target": "Confirmation banner",
  "wait_config": {
    "type": "element_visible",
    "timeout_ms": 5000
  }
}
```

- `type` — `element_visible`, `element_gone`, or `loading_complete`
- `timeout_ms` — Maximum wait in milliseconds (1000–60000)
- `indicator` (loading only) — `shimmer`, `spinner`, `progress_bar`, `skeleton`, or `any`

---

## Variables Object

Declare variables that will be captured during test execution and used in assertions or conditions.

**Format:**
```json
{
  "variables": {
    "variable_name": {
      "type": "string|integer|number|boolean",
      "description": "Human-readable description"
    }
  }
}
```

**Example:**
```json
{
  "variables": {
    "auth_token": {
      "type": "string",
      "description": "Authentication token captured after login"
    },
    "user_id": {
      "type": "integer",
      "description": "User ID extracted from profile"
    },
    "is_premium": {
      "type": "boolean",
      "description": "Whether user has premium subscription"
    }
  }
}
```

### Using a captured variable: `${name}`

A value captured by a `capture_value` step can be read by any later step or assertion with `${name}`, where `name` is a variable declared in the root `variables` block (`^[a-z][a-z0-9_]*$`).

| Where | Fields substituted |
|---|---|
| Step | `value`, `target` |
| Assertion | every string field except `id`, `type`, `after_step`, `description` and `variable_name` |

```json
{ "id": "type_code", "action": "type", "description": "Enter the captured code", "value": "${otp_code}" }
```

Rules `mauto run` follows:

- Every `${name}` in a field is replaced; text around it is kept (`"Order ${order_id}"`).
- A name that has no value yet (never captured) is an error, not a literal: the step fails without touching the device and is not retried, and an assertion is recorded as failed. Capture the variable in an earlier step.
- There is no escape syntax; a field cannot contain a literal `${name}` for a declared variable.
- The syntax is `${name}`, never `{{name}}`.

The agent-driven path (`mauto guide execute`) uses `variable_name` and `capture_to` instead and substitutes by hand; `${name}` is what the runner understands.

---

## Preconditions Object

Define setup requirements and device state before test execution.

**Fields:**

| Field | Type | Description |
|-------|------|-------------|
| `app_state` | string | Required app state: `fresh_install`, `logged_in`, `logged_out`, `any` |
| `device_actions` | array | Automated setup actions to perform before the scenario starts |
| `device_properties` | object | Required device properties (network, location_services, orientation) |
| `notes` | array | Human-readable notes about preconditions that cannot be automated |

Each `device_actions` item has an `action` (`uninstall_app`, `install_app`, `set_orientation`, plus the unsupported `clear_app_data`, `enable_wifi`, `disable_wifi`, which have no execution path) plus optional `target_package`, `value`, and `description`. For `uninstall_app` and `install_app` both fields are optional: `target_package` defaults to the config app id and `value` (the build path) defaults to the build installed in pre-flight.

**Example:**
```json
{
  "preconditions": {
    "app_state": "logged_out",
    "device_actions": [
      {
        "action": "uninstall_app",
        "target_package": "com.example.app",
        "description": "Remove the app to discard cached login data"
      },
      {
        "action": "install_app",
        "value": "./builds/app-debug.apk",
        "description": "Reinstall the app from the build under test"
      }
    ],
    "device_properties": {
      "network": "wifi",
      "location_services": "enabled",
      "orientation": "portrait"
    },
    "notes": ["A valid test account must exist in the staging environment"]
  }
}
```

---

## Assertions Array

Define verification rules that must pass for the test to succeed. Each assertion requires `id`, `after_step`, `type`, and `description`.

**Fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | **YES** | Unique assertion ID in snake_case |
| `after_step` | string | **YES** | The `id` of the step after which this assertion runs |
| `type` | string | **YES** | Assertion type (one of 27 types) |
| `description` | string | **YES** | Human-readable assertion description |
| `element_description` | string | Depends | Semantic description of the element to check (for element-based types) |
| Type-specific fields | varies | Depends | e.g., `expected_value`, `expected_substring`, `expected_count`, `expected_text`, `pattern` |

**Example:**
```json
{
  "assertions": [
    {
      "id": "welcome_message",
      "after_step": "wait_for_home",
      "type": "element_text",
      "description": "Welcome message displays the user's name",
      "element_description": "Welcome label",
      "expected_value": "Welcome, John Doe"
    },
    {
      "id": "dashboard_visible",
      "after_step": "wait_for_home",
      "type": "element_fully_visible",
      "description": "Dashboard content is fully visible",
      "element_description": "Dashboard content"
    },
    {
      "id": "verification_code_format",
      "after_step": "wait_for_home",
      "type": "pattern_match",
      "description": "Verification code has the correct format",
      "element_description": "Verification code display",
      "pattern": "^[0-9]{6}$"
    }
  ]
}
```

**See [Assertion Types Reference](assertions.md) for complete documentation on all 27 assertion types and their type-specific fields.**

---

## Metadata Object

Design-time metadata about the scenario. Runtime metadata (device, API level, timestamp) is captured in the result schema.

**Fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `app_version` | string | **YES** | Target app version (e.g., `"1.2.3"`, `"staging-latest"`) |
| `environment` | string | **YES** | Target environment: `production`, `staging`, `development`, etc. |
| `target_version` | string | No | Optional target major version (e.g., `"v4.x"`) for compatibility |

**Example:**
```json
{
  "metadata": {
    "app_version": "2.1.0",
    "environment": "staging",
    "target_version": "2.x"
  }
}
```

---

## Tags

Categorization tags for filtering and organizing scenarios.

**Format:**
- Lowercase alphanumeric with hyphens: `^[a-z0-9][a-z0-9-]*$`
- Max 10 tags per scenario
- Max 20 characters per tag

**Example:**
```json
{
  "tags": ["smoke", "regression", "p0", "auth", "critical-flow"]
}
```

**Common tag categories:**
- **Priority:** `p0`, `p1`, `p2`, `p3`
- **Type:** `smoke`, `regression`, `integration`, `sanity`
- **Feature:** `auth`, `checkout`, `payment`, `search`
- **Status:** `flaky`, `experimental`, `deprecated`

---

## Complete Example: Login Scenario with Variables

```json
{
  "$schema_version": "2.1",
  "scenario_id": "login_with_2fa",
  "name": "Login with 2FA",
  "description": "Verify user can log in with email/password and complete two-factor authentication",
  "platform": "android",
  "app_package": "com.example.app",
  "metadata": {
    "app_version": "2.1.0",
    "environment": "staging"
  },
  "tags": ["auth", "p0", "smoke"],
  "variables": {
    "auth_token": {
      "type": "string",
      "description": "JWT token received after successful login"
    }
  },
  "preconditions": {
    "app_state": "logged_out",
    "device_actions": [
      {
        "action": "uninstall_app",
        "target_package": "com.example.app",
        "description": "Remove the app to discard cached login data"
      },
      {
        "action": "install_app",
        "value": "./builds/app-debug.apk",
        "description": "Reinstall the app from the build under test"
      }
    ],
    "notes": ["A valid test account must exist in the staging environment"]
  },
  "steps": [
    {
      "id": "launch_app",
      "action": "launch_app",
      "description": "Launch the app under test"
    },
    {
      "id": "wait_for_login_screen",
      "action": "wait_for_element",
      "description": "Wait for the login screen to load",
      "target": "Email input field",
      "wait_config": { "type": "element_visible", "timeout_ms": 10000 }
    },
    {
      "id": "tap_email_field",
      "action": "tap",
      "description": "Focus the email field",
      "target": "Email input field"
    },
    {
      "id": "enter_email",
      "action": "type",
      "description": "Type the test account email",
      "value": "testuser@example.com"
    },
    {
      "id": "tap_password_field",
      "action": "tap",
      "description": "Focus the password field",
      "target": "Password input field"
    },
    {
      "id": "type_password",
      "action": "type",
      "description": "Type the test account password",
      "value": "SecurePassword123!"
    },
    {
      "id": "tap_login",
      "action": "tap",
      "description": "Submit the login form",
      "target": "Login button"
    },
    {
      "id": "wait_for_2fa_prompt",
      "action": "wait_for_element",
      "description": "Wait for the two-factor code prompt",
      "target": "2FA code input field",
      "wait_config": { "type": "element_visible", "timeout_ms": 15000 },
      "on_failure": "retry",
      "retry_policy": { "max_attempts": 3, "backoff_ms": 1000 }
    },
    {
      "id": "enter_2fa_code",
      "action": "type",
      "description": "Type the two-factor authentication code",
      "value": "123456"
    },
    {
      "id": "tap_verify",
      "action": "tap",
      "description": "Confirm the 2FA code",
      "target": "Verify button"
    },
    {
      "id": "wait_for_dashboard",
      "action": "wait_for_loading_complete",
      "description": "Wait for the dashboard to finish loading",
      "wait_config": { "type": "loading_complete", "timeout_ms": 20000 }
    },
    {
      "id": "capture_auth_token",
      "action": "capture_value",
      "description": "Capture the auth token from the session badge",
      "target": "Auth token badge",
      "capture_to": "auth_token"
    }
  ],
  "assertions": [
    {
      "id": "login_success",
      "after_step": "wait_for_dashboard",
      "type": "element_exists",
      "description": "User successfully logged in and the dashboard is visible",
      "element_description": "Dashboard content"
    },
    {
      "id": "welcome_message",
      "after_step": "wait_for_dashboard",
      "type": "text_contains",
      "description": "Welcome banner greets the user",
      "element_description": "Welcome banner",
      "expected_substring": "Welcome"
    },
    {
      "id": "auth_token_captured",
      "after_step": "capture_auth_token",
      "type": "text_not_empty",
      "description": "An auth token was captured",
      "element_description": "Auth token badge"
    },
    {
      "id": "dashboard_fully_loaded",
      "after_step": "wait_for_dashboard",
      "type": "element_fully_visible",
      "description": "Dashboard content is fully visible",
      "element_description": "Dashboard content"
    }
  ]
}
```

---


## Validation Rules

**$schema_version:**
- Accepts `"2.0"`, `"2.1"` or `"2.2"` (default `"2.0"`); `"2.1"` is current and additive
- Required

**scenario_id:**
- Format: `^[a-z][a-z0-9_]*$`
- Unique within project

**platform:**
- One of: `android`, `ios`, `cross-platform`

**app_package:**
- Android: Java package format (e.g., `com.example.app`)
- iOS: Bundle identifier (e.g., `com.example.App`)
- Must be valid for target platform

**Steps:**
- `steps` is an array; each item requires `id`, `action`, and `description`
- All step IDs must follow format: `^[a-z][a-z0-9_]*$`
- Step IDs must be unique within the scenario
- `target` values are semantic element descriptions, never `resource-id` / OS locators

**Assertions:**
- Each assertion requires `id`, `after_step`, `type`, and `description`
- `after_step` must reference a valid step `id`
- All assertion IDs must be unique
- `type` must be one of 27 supported types

Validate a scenario file at any time with `mauto validate <file>`, which returns the uniform envelope with `data.valid` and, for broken references or actions that cannot replay, `data.warnings` (`--strict` fails on them).

---

## Subscenarios

A subscenario is a reusable block of steps and assertions with typed inputs and outputs. It is a lighter file than a scenario: it has no `platform`, `app_package`, `metadata` or `preconditions`, because it runs inside whichever scenario calls it. Print its schema with `mauto schema subscenario`. The [Subscenarios](subscenarios.md) page covers scope, nesting, validation, runs and results in one place, and [Reuse a flow with a subscenario](../examples/subscenarios.md) walks through an example.

Subscenarios live in an optional `subscenarios/` directory of the workspace, beside `scenarios/`, one file per subscenario, named `<subscenario_id>.json`. `mauto setup` does not create the directory; a workspace without it has no subscenarios. A subscenario is read by its id, never by a path, and like a scenario a file reached through a link inside the checkout is refused.

A scenario calls a subscenario with a [`run_scenario`](#15-run_scenario-schema-22) step, passing its inputs in `with`. A subscenario may call another the same way, up to 5 subscenarios in a chain and never in a cycle (see Nesting under `run_scenario`).

```json
{
  "$schema_version": "2.2",
  "subscenario_id": "login",
  "description": "Signs in with the given account",
  "inputs": {
    "email": { "type": "string", "description": "Account to sign in with" },
    "remember": { "type": "boolean", "default": false }
  },
  "variables": {
    "otp": { "type": "string", "description": "One-time code read from the screen" }
  },
  "outputs": {
    "display_name": { "type": "string", "description": "Name shown after sign-in" }
  },
  "steps": [
    { "id": "tap_sign_in", "action": "tap", "target": "Sign in button", "description": "Open the sign-in form" },
    { "id": "read_name", "action": "capture_value", "target": "Profile name", "capture_to": "display_name", "description": "Read the signed-in name" }
  ],
  "assertions": [
    { "id": "name_shown", "after_step": "read_name", "type": "element_exists", "description": "The profile name is shown" }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `$schema_version` | yes | `"2.2"` |
| `subscenario_id` | yes | snake_case, the same form as `scenario_id`; must equal the file name without `.json` |
| `description` | no | What the subscenario does |
| `inputs` | no | Values the caller passes in: `{ "type", "description"?, "default"? }`. `type` is one of the variable types (`string`, `integer`, `number`, `boolean`) and a `default` must have that type. An input with no default is required. |
| `variables` | no | Values the subscenario captures for its own use, declared as a scenario's [variables](#variables-object) are |
| `outputs` | no | Values returned to the caller: `{ "type", "description"? }`. Each must be captured by a step, or returned into it by a call the subscenario makes. |
| `steps` | yes | Steps, exactly as in a scenario (at least one) |
| `assertions` | no | Assertions, exactly as in a scenario |

Any other root field is refused. A step or assertion may read any name declared in `inputs`, `variables` or `outputs`, and only those: a `${name}` in a step's `value` or `target` or in an assertion's text naming anything else is an `undeclared_capture_variable`; a step may capture into a variable or an output, never into an input. `mauto validate` reports the scenario's reference warnings for a subscenario's steps and assertions, plus `uncaptured_output`, `name_clash` and `capture_into_input`, and fails on every blocking one without `--strict`; the codes are listed in the [CLI verb reference](cli-verbs.md).

---

## Related References

- [Assertion Types](assertions.md) — All 27 assertion types with examples
- [MCP Tools Reference](mcp-tools.md) — Device automation primitives
- [Test Result Schema](result-schema.md) — How results are structured
- `mauto schema subscenario` — the subscenario schema, which takes its steps and assertions from this one
- [Subscenarios](subscenarios.md) — Reusable blocks of steps called with `run_scenario`

[← Back to Reference Index](index.md)
