---
title: "Reuse a Flow with a Subscenario"
description: "How to move a flow that several scenarios share into a subscenario, call it with an input and an output, validate it and replay it with mauto run."
---

# Reuse a Flow with a Subscenario

When several scenarios repeat the same steps (signing in, dismissing onboarding), move those steps into one subscenario and call it from each scenario. This page walks through it with a sign-in flow. The [Subscenarios reference](../reference/subscenarios.md) covers every rule.

## 1. Write the subscenario

Create `.mobile-automator/subscenarios/sign_in.json` in your workspace. Create the `subscenarios/` directory if it does not exist yet; `mauto setup` does not create it. The file name must match `subscenario_id`.

```json
{
  "$schema_version": "2.2",
  "subscenario_id": "sign_in",
  "description": "Signs in from the login screen and returns the greeting",
  "inputs": {
    "email": { "type": "string", "default": "qa@example.com" },
    "password": { "type": "string" }
  },
  "outputs": { "greeting": { "type": "string" } },
  "steps": [
    { "id": "tap_email", "action": "tap", "target": "Email", "description": "Focus the email field" },
    { "id": "type_email", "action": "type", "value": "${email}", "description": "Enter the email" },
    { "id": "tap_password", "action": "tap", "target": "Password", "description": "Focus the password field" },
    { "id": "type_password", "action": "type", "value": "${password}", "description": "Enter the password" },
    { "id": "tap_log_in", "action": "tap", "target_pattern": "^Log in$", "description": "Submit the form" },
    { "id": "read_greeting", "action": "capture_value", "target_pattern": "^Hi, ", "capture_to": "greeting", "description": "Read the greeting" }
  ]
}
```

- `inputs` are the values a caller chooses. `password` has no `default`, so every call must pass it. Steps read inputs as `${name}`.
- `outputs` are the values the caller can get back. The `read_greeting` step captures `greeting`, so the output has a value when the call passes.
- There is no `platform`, `app_package`, `metadata` or `preconditions`: the calling scenario has those.

Check the file on its own:

```bash
mauto validate .mobile-automator/subscenarios/sign_in.json
```

A valid file answers `{"valid": true, "kind": "subscenario"}`. Fix every finding before a scenario calls it; a subscenario fails on any blocking finding, with or without `--strict`.

## 2. Call it from a scenario

Replace the copied steps in the scenario with one `run_scenario` step, and set the scenario's `$schema_version` to `"2.2"`:

```json
{
  "$schema_version": "2.2",
  "scenario_id": "checkout_signed_in",
  "name": "Open the cart as a signed-in user",
  "description": "Signs in through the shared sign_in subscenario, then opens the cart",
  "platform": "cross-platform",
  "app_package": "com.example.app",
  "mode": "platform-agnostic",
  "metadata": { "app_version": "debug", "environment": "staging" },
  "variables": {
    "user_greeting": { "type": "string", "description": "Greeting the sign-in returns" }
  },
  "steps": [
    { "id": "launch", "action": "launch_app", "cold": true, "description": "Launch the app" },
    { "id": "sign_in", "action": "run_scenario", "subscenario": "sign_in",
      "with": { "password": "Test123" },
      "outputs": { "greeting": "user_greeting" },
      "description": "Sign in with the shared flow" },
    { "id": "open_cart", "action": "tap", "target_pattern": "^Cart$", "description": "Open the cart" }
  ],
  "assertions": [
    { "id": "cart_greets_user", "after_step": "open_cart", "type": "value_matches_variable",
      "element_description": "Cart header", "variable_name": "user_greeting",
      "description": "The cart header shows the signed-in greeting" }
  ]
}
```

- `with` passes `password`. `email` is left out, so it takes its default.
- `outputs` maps the subscenario's `greeting` to `user_greeting`, a variable the scenario declares with the same type. Later steps and assertions read it as `${user_greeting}` or by `variable_name`.
- The subscenario cannot read the scenario's variables. To pass one in, write it in `with`, for example `"email": "${account_email}"`.

## 3. Validate the scenario

```bash
mauto validate .mobile-automator/scenarios/checkout_signed_in.json --strict
```

Validation reads `sign_in.json`, expands the call and checks the whole tree before anything touches a device. It reports a missing required input, an unknown input or output, a type mismatch and an undeclared variable, each naming the call step. Add `--expanded` to see the tree as `mauto run` executes it: the call step carries the subscenario's steps as `sub_steps` under ids like `sign_in.tap_log_in`.

## 4. Run it

```bash
mauto run .mobile-automator/scenarios/checkout_signed_in.json
```

The run replays the inner steps as part of the `sign_in` step. If an inner step fails, the message names the call, the subscenario and the step (`step sign_in (run_scenario): subscenario "sign_in", sub-step sign_in.tap_log_in: …`). The result file records `sign_in` as one step with its inner steps in `sub_steps_executed`, and lists `sign_in` with its hash in `executor.subscenarios`.

`mauto suite .mobile-automator/scenarios` runs every scenario in that directory. The `subscenarios/` directory sits beside it and is never run as a test.

## Find what already exists

```bash
mauto subscenario list
```

lists every subscenario in the workspace with its inputs and outputs, and marks any file that cannot be called `valid: false`. Agents generating scenarios run it first, so they call a matching subscenario instead of recording its steps again.

## A runnable example

The repository's sample app has a fixture that exercises an input, an output and a nested call: `sample-app/scenarios/subscenario_tabs.json` calls `visit_tab` with the tab `More`, `visit_tab` calls `open_tab`, and the tab's header comes back through both levels into the scenario's `more_header` variable. The subscenarios are in `sample-app/scenarios/subscenarios/`. The sample app's E2E harness copies them into its workspace's `subscenarios/` directory, validates each one, and replays the scenario with `mauto run` and again in `mauto suite`.
