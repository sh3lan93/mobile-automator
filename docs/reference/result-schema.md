---
description: "Test result schema reference - execution reports with step outcomes, assertion results, captured variables, and observation categories."
---

# Test Result Schema

The test result schema defines the structure and format of test execution result files produced by the **execute workflow** (`glight guide execute`, finalized with `glight result finalize`). Every time a test scenario runs, it produces a result file conforming to this schema, capturing detailed execution metrics, assertion outcomes, and intelligent observations.

## Overview

A test result is a comprehensive record of a single scenario execution, capturing:
- **Execution metadata** — device, app version, environment, and timestamp
- **Step-by-step outcomes** — status and duration of each test step
- **Assertion verdicts** — whether each assertion passed or failed, with expected vs. actual values
- **Intelligent observations** — regression detection, flakiness flags, and device/environment context
- **Variable captures** — dynamic values extracted during execution

Results are stored as JSON files in `.glight/results/` with the naming pattern `run_YYYYMMDD_HHMMSS.json`.

!!! note "Result files version differently from scenario files"
    Result files carry `schema_version` (no leading `$`), and its only valid value is `"2.0"`. This is deliberate and **not** a mistake: *scenario* files use `$schema_version` (with the `$`), which accepts `"2.0"` **or** `"2.1"`, while *result* files stay at `schema_version: "2.0"`. A result produced from a `$schema_version: "2.1"` scenario still reports `schema_version: "2.0"`.

When you run `glight result finalize`, the result file is assembled and its typed `observations` (regression, flakiness, state context) are auto-harvested into cross-session [memory](../concepts/memory.md) — a best-effort step that never fails an otherwise-successful finalize.

## Schema Structure

The result schema defines a single JSON object at the root level with required and optional fields:

```
Run Result
├─ Identifiers (run_id, scenario_id, schema_version)
├─ Metadata (device, app version, environment, timestamp)
├─ Status & Counters (status, assertions passed/failed/total)
├─ Duration (total execution time in seconds)
├─ Steps Array (step outcomes with retries, screenshots, errors)
├─ Assertions Array (assertion verdicts with expected/actual values)
├─ Observations Array (regression/flakiness/state context insights)
├─ Captured Variables (values extracted via capture_value steps)
├─ Executor (who produced the result, from which scenario file)
├─ Tags (the scenario's tags, when a scenario was named)
└─ Summary (human-readable overall result)
```

## Key Fields

### Root Level Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `run_id` | string | Yes | Unique run identifier in format `run_YYYYMMDD_HHMMSS`. Example: `run_20260227_145230` |
| `scenario_id` | string | Yes | ID of the scenario that was executed |
| `schema_version` | string | No | Result-file schema version. Always `"2.0"` (the only valid value). Distinct from a scenario's `$schema_version`, which may be `"2.0"` or `"2.1"`. |
| `status` | string | Yes | Overall result status: `"passed"`, `"failed"`, `"error"`, or `"incomplete"`. `glight result finalize --status` sets it; when omitted it is derived (see [Run status](#run-status)) |
| `metadata` | object | Yes | Execution context including device, app version, environment, timestamp |
| `total_assertions` | integer | Yes | Total count of assertions in the execution, including `needs_agent` ones |
| `passed_assertions` | integer | Yes | Count of assertions that passed |
| `failed_assertions` | integer | Yes | Count of assertions that failed |
| `duration_seconds` | number | Yes | Total execution time in seconds (minimum 0) |
| `captured_variables` | object | No | Variables captured during test execution via `capture_value` steps. Keys are variable names from the scenario; a value captured inside a subscenario call is keyed `<call step id>.<name>` (a call inside a call: `<outer call id>.<inner call id>.<name>`), and an output the call returns through its `outputs` is also keyed by the caller's variable name. |
| `steps_executed` | array | Yes | Array of executed steps with outcomes and details |
| `assertion_results` | array | Yes | Array of assertion verdicts with expected vs. actual values |
| `observations` | array | Yes | Array of intelligent observations (regression, flakiness, state context) |
| `executor` | object | No | Who produced the result and from what scenario file (see [executor Object](#executor-object)) |
| `tags` | array of strings | No | The scenario's [`tags`](schema.md), copied at finalize: `glight run` takes them from the scenario it replays, `glight result finalize --scenario <path>` from the scenario it checks the run against. Absent when no scenario was named or it declares no tags. The first tags recorded for a run are kept by a later finalize. The JUnit report renders them as the suite's `tags` property |
| `summary` | string | Yes | Human-readable overall summary of the result |

### Run status

When `glight result finalize` is run without `--status`, the status is derived from the recorded steps and assertions. The first matching row wins:

| Recorded | Status |
|----------|--------|
| A step with status `error` | `error` |
| A step with status `failed` | `failed` |
| An assertion with status `failed` | `failed` |
| An assertion with status `needs_agent`, or a step with `needs_agent: true` | `incomplete` |
| Anything else, including no steps and no assertions | `passed` |

Skipped steps count for nothing. A run that is already red stays red whatever an agent later decides about its pending assertions. `finalize` exits `6` for `failed` and `error`, and `7` for `incomplete`. `glight run` exits `2` (`timeout`) instead of `6` when every failure in the file is an engine timeout of that run.

### executor Object

`glight result finalize` writes `executor` the first time it finalizes a run, and every later finalize keeps it, so an agent completing a run that `glight run` started never rewrites it as its own. The only change a later finalize makes is to fill in the scenario fields when the first one recorded none.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `kind` | string | Yes | `"runner"` for `glight run`, `"agent"` for an agent recording through the `glight result` verbs |
| `mauto_version` | string | Yes | Version of `glight` that wrote the result. The field keeps its 1.x name: the result schema is frozen |
| `engine` | string \| null | No | Device engine resolved for the workspace (`mobilecli` or `legacy`) |
| `platform` | string \| null | No | Device platform. `null` from `result finalize`, which has no device connected |
| `device_id` | string \| null | No | Device id. `null` from `result finalize`, for the same reason |
| `scenario_path` | string \| null | No | The scenario file passed to `--scenario` (or replayed by `glight run`): relative to the project root when the file is inside it, else absolute. `glight run` and `result finalize` record the same value for the same file |
| `scenario_sha256` | string \| null | No | Hex SHA-256 of that file's bytes. When the scenario calls subscenarios, a hash that also covers every subscenario it reaches, so editing one of them changes it |
| `subscenarios` | array | No | Each subscenario the scenario reaches, once, in the order it is first called: `{ "subscenario_id": "login", "sha256": "…" }`, `sha256` being the subscenario's own hash as loaded. Absent when the scenario calls none |
| `mode` | string \| null | No | Workspace mode: `platform-aware` or `platform-agnostic` |

`result finalize --scenario <path>` checks the result against that file before writing anything: the recorded `scenario_id` (when there is one) must match, and every recorded step id (including nested `sub_steps`) and assertion id must exist in the scenario. If the run already recorded a `scenario_sha256`, the file (with every subscenario it reaches) must hash to the same value; when it does not, the message and `data.changed` name what changed: each subscenario whose hash `changed`, that was `added` or `removed` since the run (compared with the recorded `subscenarios`), or, when none did, the scenario file itself (`data.changed.scenario_file: true`). When a subscenario differs, `scenario_file` is `null`: the combined hash cannot tell whether the file changed as well. Any mismatch fails with `invalid_input` and leaves the result file unchanged. The reverse is checked too: a run whose recorded entries would derive `passed` but that has no record of a step or assertion the scenario declares finalizes `incomplete` (exit `7`), listing what is missing in `data.unrecorded` and in the hint: `steps` holds the step ids, `assertions` one `{assertion_id, step_id, type}` object per assertion, `step_id` being the step it follows. A step is covered by its own record, its parent's or one of its sub-steps'; a step that did not apply is recorded `skipped`. An explicit `--status passed` over such a run is refused with `invalid_input`. A `failed` or `error` run is unaffected: the steps after a failure legitimately never ran.

### metadata Object

Contains contextual information about the execution environment:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `app_version` | string | Yes | Version of the app at time of execution (e.g., "1.2.3") |
| `device_model` | string | Yes | Device used for execution (e.g., "Pixel 6", "iPhone 14 Pro") |
| `api_level` | string | Yes | Android API level or iOS version (e.g., "34" for Android, "17.2" for iOS) |
| `environment` | string | Yes | Target environment: "production", "staging", "development", etc. |
| `timestamp` | string | Yes | ISO-8601 datetime of execution (e.g., "2026-02-27T14:52:30Z") |

`glight run` fills the fields itself; `glight result finalize` takes them from its flags. A value neither knows is recorded as `"unknown"`.

| Field | From `glight run` | From `glight result finalize` |
|-------|------------------|------------------------------|
| `app_version` | `--app-version` | `--app-version` |
| `device_model` | The device's name when the engine reports a simulator or emulator, unless that name is only the device id. For any other device its model, never its name: a real phone's name is often its owner's, and result files get committed. The `legacy` engine reports a physical Android phone as an emulator; its name there is the product model | `--device-model` |
| `api_level` | iOS: the OS version as the engine reports it. Android: the API level of the reported release (see below) | `--api-level` |
| `environment` | `--environment` | `--environment` |
| `timestamp` | When the run was finalized | When the run was finalized |

The scenario's own `metadata` is design-time and is never used as a fallback.

The device engine reports Android's release, not its API level, so `glight run` maps it: 8.0 → `26`, 8.1 → `27`, 9 → `28`, 10 → `29`, 11 → `30`, 13 → `33`, 14 → `34`, 15 → `35`, 16 → `36`. Any other release is `"unknown"`, including 12, which is API 31 or 32.

Finalizing a run again keeps each of `app_version`, `device_model`, `api_level` and `environment` unless the new finalize supplies that field, so an agent that completes an `incomplete` `glight run` does not have to repeat them; a supplied `unknown` replaces the recorded value. `timestamp` is written fresh by every finalize.

`glight run` always writes all four fields together, so under a reused run id they describe the latest `glight run`. The rest of the file does not follow: `executor` and the steps already recorded stay from the first run. Use a new run id for each device.

### steps_executed[] Array Items

Each step execution object captures what happened during that test step:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `step_id` | string | Yes | Step identifier. Snake_case string (e.g., "tap_login"). |
| `status` | string | Yes | Step execution status: `"passed"`, `"failed"`, `"skipped"`, or `"error"`. `glight run` records `"error"` for a step the device engine did not answer in time, or one it was on when the run aborted: neither is a verdict about the app |
| `screenshot` | string \| null | No | Path to captured screenshot for this step (relative to results directory) |
| `error_message` | string \| null | No | Error details if step failed |
| `retried` | boolean | No | Whether this step was retried due to suspected flakiness (default: false) |
| `retry_count` | integer | No | Number of retry attempts made for this step (0 = no retries) |
| `needs_agent` | boolean | No | `true` when the step could not be decided without an agent; the run finalizes `incomplete` unless something failed |
| `step_duration_ms` | integer | No | Actual time taken to execute this step in milliseconds |
| `condition_evaluated` | boolean \| null | No | Result of the step's condition evaluation. Null if no condition was set. |
| `sub_steps_executed` | array | No | Execution results for nested sub-steps if this step had `sub_steps`. For a [subscenario call](schema.md#subscenarios), the inner steps under their expanded ids (`<call id>.<inner id>`); the JUnit and HTML reports show those, and no other sub-steps |
| `observations` | string \| null | No | DEPRECATED — use the run-level `observations` array, which is typed. Retained for result files written before typed observations; no writer populates it. |

### assertion_results[] Array Items

Each assertion result object captures whether an assertion passed or failed:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `assertion_id` | string | Yes | Assertion identifier. Snake_case string (e.g., "assert_login_success"). |
| `status` | string | Yes | Assertion status: `"passed"`, `"failed"`, or `"needs_agent"` (recorded with `--pass pending`; no verdict yet) |
| `type` | string | No | Assertion type, from `--type` |
| `step_id` | string | No | Step the assertion belongs to, from `--step-id` |
| `mechanical` | boolean | No | `true` when `glight` decides the type mechanically, `false` when it needs judgment (see [Assertion Types](assertions.md)) |
| `judge` | object | No | Who decided the verdict: `{"by": "mauto" \| "agent" \| "reference_screenshot" \| "none"}`, with optional `name` and `version`. `agent` comes from `--judge agent`, `none` from `--pass pending`, `reference_screenshot` from a `screenshot_match` verdict decided by the pixel comparison against a reference screenshot, and `glight` only from `glight run`. Absent when the recorder did not say |
| `expected` | string \| null | No | What was expected (e.g., "Login button visible") |
| `actual` | string \| null | No | What was actually found (e.g., "Button not found after 5 seconds") |
| `message` | string | Yes | Human-readable result description |
| `reference_screenshot` | string \| null | No | Path to the reference screenshot (the baseline) a `screenshot_match` assertion compared against, from `--reference-screenshot` |
| `actual_screenshot` | string \| null | No | Path to the stable screenshot captured for a `screenshot_match` assertion, from `--actual-screenshot` |
| `diff_screenshot` | string \| null | No | Path to the diff image a `screenshot_match` comparison wrote, from `--diff-screenshot`. Absent when no diff image was written (no pixel differed, no reference, a size mismatch) and in result files written before it existed |
| `similarity_score` | number \| null | No | `screenshot_match` similarity, `1 − differing pixels / compared pixels` (0.0 to 1.0, where 1.0 is identical). Written by the pixel comparator, never estimated by an agent: `glight assert screenshot_match` reports it and its hint passes it as `--similarity-score` |

### observations[] Array Items

Intelligent observations detected during execution using observer traits:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | Yes | Observer trait type: `"regression"`, `"flakiness"`, or `"state_context"` |
| `step_id` | string \| null | No | Related step if applicable, null if not step-specific. |
| `message` | string | Yes | Observation detail (human-readable explanation) |

**Observation Types:**

- **regression** — Visual or functional change detected beyond what assertions caught. Examples: "Button color changed from blue to red", "Element position shifted 10px left"
- **flakiness** — Timing issues, intermittent failures, or performance anomalies. Examples: "Step took 3.5s instead of typical 1.2s", "Loading indicator still visible on first attempt"
- **state_context** — Device/environment context that may affect test reliability. Examples: "Network was slow (3G detected)", "Device has low memory (512MB free)"

## Field Validation Rules

- **run_id** — Must match pattern `^run_\d{8}_\d{6}$` (format: run_YYYYMMDD_HHMMSS)
- **schema_version** — Must be "2.0"
- **status** (root level) — One of: "passed", "failed", "error", "incomplete"
- **status** (steps) — One of: "passed", "failed", "skipped", "error"
- **status** (assertions) — One of: "passed", "failed", "needs_agent"
- **judge.by** — One of: "mauto", "agent", "none". `"mauto"` means the CLI decided; the value keeps its 1.x name because the result schema is frozen
- **executor.kind** — One of: "runner", "agent"; `kind` and `mauto_version` are required inside `executor`
- **total/passed/failed_assertions** — Non-negative integers
- **duration_seconds** — Non-negative number (can be 0 for very fast executions)
- **step_duration_ms** — Non-negative integer (0 is valid for instant operations)
- **similarity_score** — Range 0.0 to 1.0 (0 = completely different, 1.0 = identical)
- **timestamp** — Must be valid ISO-8601 datetime format

## Examples

### Passed Test Result

A successful execution of a login scenario with all steps and assertions passing:

```json
{
  "run_id": "run_20260227_145230",
  "scenario_id": "login_flow_001",
  "schema_version": "2.0",
  "status": "passed",
  "metadata": {
    "app_version": "1.2.3",
    "device_model": "Pixel 6",
    "api_level": "34",
    "environment": "staging",
    "timestamp": "2026-02-27T14:52:30Z"
  },
  "total_assertions": 3,
  "passed_assertions": 3,
  "failed_assertions": 0,
  "duration_seconds": 12.45,
  "captured_variables": {
    "auth_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "user_id": "user_12345"
  },
  "steps_executed": [
    {
      "step_id": "tap_login_button",
      "status": "passed",
      "screenshot": "steps/tap_login_button.png",
      "step_duration_ms": 245,
      "retry_count": 0
    },
    {
      "step_id": "wait_for_username_field",
      "status": "passed",
      "screenshot": "steps/wait_for_username_field.png",
      "step_duration_ms": 1200,
      "retry_count": 0
    },
    {
      "step_id": "type_credentials",
      "status": "passed",
      "screenshot": "steps/type_credentials.png",
      "step_duration_ms": 890,
      "retry_count": 0
    },
    {
      "step_id": "submit_login",
      "status": "passed",
      "screenshot": "steps/submit_login.png",
      "step_duration_ms": 5100,
      "retry_count": 0,
      "condition_evaluated": true
    }
  ],
  "assertion_results": [
    {
      "assertion_id": "assert_welcome_message",
      "status": "passed",
      "message": "Welcome message displayed correctly",
      "expected": "Welcome, John Doe",
      "actual": "Welcome, John Doe"
    },
    {
      "assertion_id": "assert_profile_icon",
      "status": "passed",
      "message": "User profile icon visible in header",
      "expected": "Profile icon present",
      "actual": "Profile icon present"
    },
    {
      "assertion_id": "assert_dashboard_loaded",
      "status": "passed",
      "message": "Dashboard screen fully loaded",
      "expected": "All dashboard cards visible",
      "actual": "All dashboard cards visible"
    }
  ],
  "observations": [
    {
      "type": "state_context",
      "message": "Network conditions: WiFi (good signal strength)"
    }
  ],
  "summary": "Test passed successfully. All 3 assertions passed. Execution completed in 12.45 seconds."
}
```

### Failed Test Result with Flakiness Detection

A failed execution where a step was retried and flakiness was detected:

```json
{
  "run_id": "run_20260227_145445",
  "scenario_id": "checkout_flow_001",
  "schema_version": "2.0",
  "status": "failed",
  "metadata": {
    "app_version": "1.2.3",
    "device_model": "iPhone 14 Pro",
    "api_level": "17.2",
    "environment": "production",
    "timestamp": "2026-02-27T14:54:45Z"
  },
  "total_assertions": 4,
  "passed_assertions": 2,
  "failed_assertions": 2,
  "duration_seconds": 18.75,
  "captured_variables": {},
  "steps_executed": [
    {
      "step_id": "navigate_to_checkout",
      "status": "passed",
      "screenshot": "steps/navigate_to_checkout.png",
      "step_duration_ms": 890,
      "retry_count": 0
    },
    {
      "step_id": "wait_for_payment_form",
      "status": "failed",
      "screenshot": "steps/wait_for_payment_form_failed.png",
      "step_duration_ms": 5250,
      "retry_count": 2,
      "retried": true,
      "error_message": "Element not found after 5 retries: PaymentFormContainer"
    },
    {
      "step_id": "enter_card_details",
      "status": "skipped",
      "error_message": "Skipped due to previous step failure"
    },
    {
      "step_id": "confirm_payment",
      "status": "skipped",
      "error_message": "Skipped due to previous step failure"
    }
  ],
  "assertion_results": [
    {
      "assertion_id": "assert_checkout_screen",
      "status": "passed",
      "message": "Checkout screen displayed",
      "expected": "Checkout header visible",
      "actual": "Checkout header visible"
    },
    {
      "assertion_id": "assert_price_summary",
      "status": "passed",
      "message": "Price summary matches cart total",
      "expected": "Total: $99.99",
      "actual": "Total: $99.99"
    },
    {
      "assertion_id": "assert_payment_form",
      "status": "failed",
      "message": "Payment form failed to load",
      "expected": "Card input field visible",
      "actual": "Card input field not found"
    },
    {
      "assertion_id": "assert_submit_button",
      "status": "failed",
      "message": "Submit button not visible due to form not loading",
      "expected": "Submit button enabled",
      "actual": "Submit button not found"
    }
  ],
  "observations": [
    {
      "type": "flakiness",
      "step_id": "wait_for_payment_form",
      "message": "Step failed initially but took longer on retries (first: 1.2s, final: 5.25s). Payment form may load slowly under production conditions."
    },
    {
      "type": "state_context",
      "message": "Network conditions: Cellular (3G, ~2Mbps). Payment endpoint may be slow."
    },
    {
      "type": "regression",
      "step_id": "wait_for_payment_form",
      "message": "Payment form took significantly longer to appear than expected. Previous baseline: ~1.5s, actual: 5.25s."
    }
  ],
  "summary": "Test failed. 2 of 4 assertions failed. Payment form failed to load, causing subsequent steps to be skipped. Detected flakiness and potential performance regression. Execution completed in 18.75 seconds."
}
```

### Error During Execution

An execution that encountered an unexpected error:

```json
{
  "run_id": "run_20260227_150000",
  "scenario_id": "search_flow",
  "schema_version": "2.0",
  "status": "error",
  "metadata": {
    "app_version": "1.2.2",
    "device_model": "Galaxy S24",
    "api_level": "34",
    "environment": "staging",
    "timestamp": "2026-02-27T15:00:00Z"
  },
  "total_assertions": 5,
  "passed_assertions": 2,
  "failed_assertions": 1,
  "duration_seconds": 8.32,
  "steps_executed": [
    {
      "step_id": "enter_search",
      "status": "passed",
      "screenshot": "steps/enter_search.png",
      "error_message": null
    },
    {
      "step_id": "submit_search",
      "status": "passed",
      "screenshot": "steps/submit_search.png"
    },
    {
      "step_id": "wait_for_results",
      "status": "error",
      "error_message": "mobile-mcp engine disconnected unexpectedly while executing the tap verb"
    }
  ],
  "assertion_results": [
    {
      "assertion_id": "assert_search_field",
      "status": "passed",
      "message": "Search field visible",
      "expected": "Search field present",
      "actual": "Search field present"
    },
    {
      "assertion_id": "assert_search_text",
      "status": "passed",
      "message": "Entered search text correctly",
      "expected": "Text: 'pizza'",
      "actual": "Text: 'pizza'"
    },
    {
      "assertion_id": "assert_results_loaded",
      "status": "failed",
      "message": "Search results not loaded due to execution error",
      "expected": "Results displayed",
      "actual": "Execution interrupted"
    }
  ],
  "observations": [
    {
      "type": "state_context",
      "message": "MCP server lost connection. Device may have disconnected or server crashed."
    }
  ],
  "summary": "Test encountered an error during execution. MCP server disconnected during wait_for_results step. Completed 2 of 5 assertions before failure. Execution completed in 8.32 seconds."
}
```

## Completing an incomplete run

A run is `incomplete` when nothing failed but at least one assertion is `needs_agent`, or a step has `needs_agent: true`. `glight result finalize` writes it, exits `7`, and its `hint` lists the commands that complete it. For each pending assertion, record the verdict with `--judge agent`; the verdict replaces the pending entry in place:

```bash
glight result add-assertion --run-id run_20261111_101500 --step-id open_profile \
  --assertion-id assert_avatar_looks_right --type visual_state \
  --pass true --judge agent --message "Avatar renders with the expected border"
```

Then finalize again against the scenario the run executed. The hint names it by its absolute path, so the command works from any directory inside the project:

```bash
glight result finalize --run-id run_20261111_101500 --scenario /home/me/app/.glight/scenarios/profile_flow.json
```

A step `glight run` could not perform (`needs_agent: true`, named on a `Pending step <step_id>` hint line) stopped the run there, so the steps after it did not run. Do what the hint line asks, then record the step with `--status pass`, `fail` or `skipped` (`skipped` when the runner could not evaluate the step's condition and it does not hold; its assertions still apply). The record replaces the pending one in place, and a `state_context` observation records what the runner left to the agent, so the result still shows the step was not run unattended. When a sub-step stopped the run, its parent is the pending step: perform the remaining sub-steps, then record the parent. Perform each later step with the one-shot verbs and record it, and its assertions, the same way, then finalize again:

```bash
glight result add-step --run-id run_20261111_101500 --step-id install_build --status pass
```

With every pending step and assertion decided, and every step and assertion the scenario declares recorded, the status is derived again (`passed`, or `failed` if a verdict was `false`) and the original `executor` is kept. Recording `--pass pending` for an assertion that is already decided fails with `invalid_input`: a decided verdict never goes back to pending. The same holds for steps: `glight run` recording a step as `needs_agent` in a run where that step is already decided fails with `invalid_input`; run it under a new run id.

## Result File Locations & Naming

Result files are stored in the `.glight/results/` directory with the following naming convention:

```
.glight/results/run_YYYYMMDD_HHMMSS.json
```

**Examples:**
- `.glight/results/run_20260227_145230.json`
- `.glight/results/run_20260227_150000.json`

Related screenshot files are stored in:
- `.glight/results/steps/<step_id>.png`

## Connecting Results to Scenarios

Each result references its source scenario via the `scenario_id` field. The corresponding scenario JSON is stored in:

```
.glight/scenarios/<scenario_id>.json
```

**Relationship:**
- `scenario_id` in result → Find scenario at `.glight/scenarios/<scenario_id>.json`
- The scenario defines: steps, assertions, variables, and preconditions
- The result captures: how those steps executed and whether assertions passed

## Working with Results Programmatically

### Reading Result Files

```python
import json

# Load a result
with open(".glight/results/run_20260227_145230.json") as f:
    result = json.load(f)

# Access key information
print(f"Scenario: {result['scenario_id']}")
print(f"Status: {result['status']}")
print(f"Duration: {result['duration_seconds']}s")
print(f"Passed: {result['passed_assertions']}/{result['total_assertions']}")

# Iterate through failed assertions
for assertion in result['assertion_results']:
    if assertion['status'] == 'failed':
        print(f"\nAssertion {assertion['assertion_id']} failed")
        print(f"  Expected: {assertion['expected']}")
        print(f"  Actual: {assertion['actual']}")

# Check for flakiness
for obs in result['observations']:
    if obs['type'] == 'flakiness':
        print(f"\nFlakiness detected: {obs['message']}")
```

### Filtering by Status

```python
# Find all failed runs
import os
import json

failed_runs = []
for filename in os.listdir(".glight/results/"):
    if filename.endswith(".json"):
        with open(f".glight/results/{filename}") as f:
            result = json.load(f)
            if result['status'] == 'failed':
                failed_runs.append(result)

print(f"Found {len(failed_runs)} failed runs")
```

## Related References

- [Test Scenario Schema](schema.md) — The schema for defining test scenarios
- [Assertion Types](assertions.md) — Detailed documentation of all assertion types
- [Execute Command Guide](../guides/execute.md) — How to run tests and generate results
- [MCP Tools Reference](mcp-tools.md) — Mobile automation primitives available to test steps

[← Back to Reference Index](index.md)
