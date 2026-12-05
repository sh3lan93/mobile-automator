---
title: "Subscenarios"
description: "Reference for subscenarios: reusable blocks of steps and assertions with typed inputs and outputs, called from a scenario with the run_scenario step."
---

# Subscenarios

A subscenario is a reusable block of steps and assertions with typed inputs and outputs. A scenario calls it by id with a `run_scenario` step instead of repeating the same steps in every file. When the login screen changes, you fix one subscenario and every scenario that calls it picks up the change.

This page collects everything about subscenarios in one place. The full field tables live in the [scenario schema reference](schema.md#subscenarios) and the [CLI verb reference](cli-verbs.md); this page links to them for detail. For a walkthrough, see [Reuse a flow with a subscenario](../examples/subscenarios.md).

## The file

A subscenario lives in the workspace at `.mobile-automator/subscenarios/<subscenario_id>.json`, one file per subscenario. The directory is optional: `mauto setup` does not create it, and a workspace without it has no subscenarios and behaves as before. Create it when you write your first subscenario.

```json
{
  "$schema_version": "2.2",
  "subscenario_id": "login",
  "description": "Signs in with the given account and returns the name shown",
  "inputs": {
    "email": { "type": "string", "description": "Account to sign in with" },
    "password": { "type": "string" },
    "remember": { "type": "boolean", "default": false }
  },
  "outputs": {
    "display_name": { "type": "string", "description": "Name shown after sign-in" }
  },
  "steps": [
    { "id": "tap_email", "action": "tap", "target": "Email", "description": "Focus the email field" },
    { "id": "type_email", "action": "type", "value": "${email}", "description": "Enter the email" },
    { "id": "tap_password", "action": "tap", "target": "Password", "description": "Focus the password field" },
    { "id": "type_password", "action": "type", "value": "${password}", "description": "Enter the password" },
    { "id": "tap_submit", "action": "tap", "target_pattern": "^Log in$", "description": "Submit the form" },
    { "id": "read_name", "action": "capture_value", "target": "Profile name", "capture_to": "display_name", "description": "Read the signed-in name" }
  ],
  "assertions": [
    { "id": "name_shown", "after_step": "read_name", "type": "element_exists", "element_description": "Profile name", "description": "The profile name is shown" }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `$schema_version` | yes | `"2.2"` |
| `subscenario_id` | yes | snake_case, the same form as a `scenario_id`. The file name must be `<subscenario_id>.json`. |
| `description` | no | What the subscenario does, for whoever calls it |
| `inputs` | no | Values the caller passes in, each `{ "type", "description"?, "default"? }`. `type` is `string`, `integer`, `number` or `boolean`; a `default` must have that type. An input with no `default` is required. |
| `variables` | no | Values the subscenario captures for its own use, declared as a scenario declares its [variables](schema.md#variables-object) |
| `outputs` | no | Values returned to the caller, each `{ "type", "description"? }`. A step must capture each one (`capture_to`), or a call the subscenario makes must return into it. |
| `steps` | yes | Steps, as in a scenario |
| `assertions` | no | Assertions, as in a scenario |

A subscenario has no `platform`, `app_package`, `metadata` or `preconditions`: it runs inside the scenario that calls it. Any other root field is refused. Print the schema with `mauto schema subscenario`; it takes its steps and assertions from the scenario schema (`mauto schema scenario`).

A subscenario is read by its id, never by a path. An id that is not one snake_case path segment is refused before any file is read, and a subscenario file or `subscenarios/` directory reached through a link inside the checkout is refused, as for scenarios.

## Calling a subscenario

A scenario with `"$schema_version": "2.2"` calls a subscenario with a [`run_scenario`](schema.md#15-run_scenario-schema-22) step. Scenarios on 2.0 and 2.1 are unchanged; move a scenario to 2.2 when it needs a call.

```json
{ "id": "sign_in", "action": "run_scenario", "subscenario": "login",
  "description": "Sign in with the shared flow",
  "with": { "email": "${account_email}", "password": "Test123" },
  "outputs": { "display_name": "user_name" } }
```

| Field | Meaning |
|---|---|
| `subscenario` (required) | The called subscenario's `subscenario_id` |
| `with` | Input name → value. A value is a literal of the input's type, or a string that reads the caller's variables with `${name}`. Exactly `"${name}"` passes that variable's value and type; any other string is a string. An input left out takes its `default`. |
| `outputs` | Output name → the name of a variable declared in the caller's `variables`, of a type the output's fits (an `integer` output fits a `number` variable). An output left out is not returned. |
| `condition`, `optional`, `retry_policy`, `description` | As on any step. They apply to the call as a whole: a retry runs every inner step again. |

A call has no `target`, `target_pattern` or `sub_steps`.

You can call the same subscenario more than once in one scenario. Each call gets its own inputs and variables, so two calls do not affect each other.

## Scope

A subscenario sees only its own names. Nothing is shared implicitly in either direction:

- A step or assertion inside a subscenario reads (`${name}`) only the names declared in its `inputs`, `variables` and `outputs`, never the caller's variables.
- A step captures into a variable or an output, never into an input.
- The caller sees a value captured inside the call only through the call's `outputs`. When the call passes, each mapped output that was captured is written to the caller's variable, and later steps and assertions read it with `${name}`. A skipped call, an `optional` call that failed, or an output whose capture step was skipped writes nothing. A retried call returns the outputs of its last attempt.
- A caller may anchor an assertion's `after_step`, or a `previous_step_skipped` condition, to the call step itself, never to a step inside the call. An assertion anchored to the call step runs after the whole subscenario. The subscenario's own assertions travel with it and anchor to its own steps.

## Nesting

A subscenario can call another subscenario with a `run_scenario` step of its own. Inputs and outputs pass level by level: a nested call's `with` reads, and its `outputs` write, the names of the subscenario that makes the call.

A chain of calls holds at most 5 subscenarios. The count starts at the outermost subscenario: a subscenario validated on its own counts as the first, so one that validates alone is valid when a scenario calls it directly, and each subscenario that calls it uses one more level.

A cycle (a subscenario calling itself, directly or through others) or a deeper chain is refused when the scenario is loaded, before any device work. `mauto validate` fails with `invalid_input` (exit 3), and the message names every call on the way down and the chain, for example `login -> otp -> login`.

## Expanded ids

A call is expanded when the scenario is loaded, not while it runs. The call step stays in the tree and gets the subscenario's steps as its `sub_steps`, each id prefixed with the call's id: `<call_id>.<inner_id>`. A nested call prefixes again, so a step `type_code` of `otp`, called as `verify` inside `login`, called as `sign_in`, has the id `sign_in.verify.type_code`. The subscenario's assertions are appended to the scenario's `assertions`, their `id` and `after_step` prefixed the same way (`sign_in.name_shown`).

An authored id cannot contain `.`, so an expanded id never collides with one you wrote. These are the ids that validation findings, `mauto run`, the result file and the reports use.

To see the expanded tree, run `mauto validate <file> --expanded` (see [`validate --expanded`](cli-verbs.md#validate-expanded)). An agent executing a scenario step by step reads this tree instead of the raw file, and records inner steps and assertions under their expanded ids with `mauto result add-step` and `mauto result add-assertion`.

## Validation

`mauto validate` checks a subscenario file on its own, and checks a scenario together with every subscenario it reaches.

**A subscenario file** (a file with a `subscenario_id` and no `scenario_id`) is checked against the subscenario schema, its file name must be `<subscenario_id>.json`, and its steps and assertions get the same reference warnings as a scenario's. Every blocking warning fails, with or without `--strict`. A valid file answers `{"valid": true, "kind": "subscenario"}`.

**A scenario** that calls subscenarios is checked on its expanded tree. A call that cannot be expanded fails validation with `invalid_input` and names the call step and the file: an unknown subscenario id, an invalid subscenario file, a cycle, or a chain deeper than 5. A linked subscenario file is refused with `environment` (exit 5). Outside a workspace a call cannot be resolved, so validate a scenario with calls from inside the workspace.

The warnings that concern subscenarios, all blocking:

| Code | Reported for |
|---|---|
| `missing_input` | A call's `with` leaves out an input that has no `default` |
| `unknown_input` | A call's `with` passes a name the subscenario does not declare in `inputs` |
| `input_type_mismatch` | A value in `with` does not have its input's type |
| `unknown_output` | A call's `outputs` maps a name the subscenario does not declare in `outputs` |
| `output_type_mismatch` | A call's `outputs` maps an output to a variable whose type it does not fit |
| `undeclared_capture_variable` | A `${name}` in `with`, or a variable named in `outputs`, that the caller does not declare; or a `${name}` inside a subscenario that is not one of its declared names |
| `cross_scope_reference` | An `after_step` or `previous_step_skipped` condition that names a step inside a call from outside it, or a step outside the call from inside it |
| `uncaptured_output` | (subscenario file) An output no step captures and no call returns into |
| `name_clash` | (subscenario file) One name declared in more than one of `inputs`, `variables` and `outputs` |
| `capture_into_input` | (subscenario file) A step's `capture_to`, or a call's `outputs` mapping, writes into an input |

For a scenario, blocking warnings fail `mauto validate` only with `--strict`; `mauto run` and `mauto suite` always load strict, so they refuse such a scenario before touching a device. The full warning table, with the warnings every scenario can get, is in [`validate` and replay warnings](cli-verbs.md).

## Listing subscenarios

`mauto subscenario list` lists every top-level `*.json` file in `.mobile-automator/subscenarios/`, sorted by file name, with its `id`, `file`, `description`, `inputs` (type and any default) and `outputs` (type). It reads each file as a call to that id would, so `valid: true` means a scenario can call it. A file that does not load is listed with `valid: false` and its error instead of failing the verb. A workspace without the directory lists none. See [`subscenario list` entries](cli-verbs.md#subscenario-list).

The `generate` guide runs this before recording, so an agent calls an existing subscenario instead of recording its steps again.

## Running

`mauto run <scenario>` replays a scenario with calls unattended. The call's action is running the subscenario's expanded steps. An inner step that fails, times out or needs an agent ends the call the same way, so the run exits as the same steps written inline would. The message names the call step, the subscenario and the inner step:

```text
step sign_in (run_scenario): subscenario "login", sub-step sign_in.tap_submit: …
```

A skipped call (its `condition` is not met) runs none of its inner steps.

`mauto suite <path...>` runs the scenarios it selects the same way. A directory contributes only its top-level `*.json` files, so a `subscenarios/` directory is never swept in and a subscenario never runs as a test of its own. A subscenario file named directly on the command line is not a scenario, so the suite refuses it before any device work.

## Results

The result file records the call as one step. Its `sub_steps_executed` holds the inner steps under their expanded ids, and failure screenshots of inner steps are named for those ids. The subscenario's assertions are recorded under their expanded ids, once each even when the call is retried.

A value captured inside a call is recorded in `captured_variables` as `<call step id>.<name>` (a call inside a call: `<outer call id>.<inner call id>.<name>`). An output the call returns is also recorded under the caller's variable name.

`executor.scenario_sha256` covers the scenario and every subscenario it reaches, so editing a reached subscenario changes the hash. `executor.subscenarios` lists each reached subscenario once, `{ "subscenario_id", "sha256" }`, and is absent when the scenario calls none. `mauto result finalize --scenario` refuses a run whose scenario or reached subscenarios changed since the run, naming what changed (`subscenario "login" changed`, `added` or `removed`). See [the executor object](result-schema.md#executor-object).

## Reports

In the JUnit report, a step that failed or is pending inside a call adds one test case for the inner step where the run stopped (`step: sign_in.tap_submit`), with a `call` property naming the innermost call. A passed or skipped call adds none. The HTML report lists a call's inner steps in its row as a collapsible group, open when the run stopped inside that call. The HTML report also shows `executor.subscenarios`. See [`result export` and JUnit](cli-verbs.md#result-export-and-junit) and [the HTML report](cli-verbs.md#result-export-and-html).

## Related

- [Reuse a flow with a subscenario](../examples/subscenarios.md): a short how-to
- [Test Scenario Schema: Subscenarios](schema.md#subscenarios) and [`run_scenario`](schema.md#15-run_scenario-schema-22)
- [CLI Verbs](cli-verbs.md): `validate`, `subscenario list`, `run`, `suite`
- [Test Result Schema](result-schema.md)

[← Back to Reference Index](index.md)
