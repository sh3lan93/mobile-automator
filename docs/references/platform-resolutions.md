# Platform Resolutions — Semantic Actions

!!! note "Internal engine — not the agent-facing API"
    The `mobile_*` calls in the table below are the **internal mobile-mcp
    engine** that `glight` verbs wrap. The agent never calls them directly — it
    emits the semantic action in an agnostic scenario, and `glight`'s execute
    workflow resolves it to the per-OS engine calls shown here. This page
    documents that internal resolution so contributors can extend it.

This reference defines how the execute workflow resolves semantic actions to
per-OS mobile-mcp engine calls. Scenarios in agnostic mode use only the
semantic action names; the resolver consults this table at runtime to
translate them.

## Resolution rules

- Each row defines ONE semantic action and its resolution per platform.
- The resolver reads the connected device's `platform` field once at startup
  (via `glight devices`) to pick the column.
- A resolution may be: a single engine call, a sequence, or primary +
  fallback strategy.
- If the platform is neither `android` nor `ios`, the resolver MUST
  report the action as unsupported on this device and halt the step.

## Resolution table

| Semantic Action     | Android                                                                                                                      | iOS                                                                                                                                                                                       |
|---------------------|------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `press_back`        | `mobile_press_button("BACK")`                                                                                                | 1. `mobile_list_elements_on_screen` → tap element matching role `button` AND text in {"Back", "‹"}.<br>2. Fallback: `mobile_swipe_on_screen(direction="right", origin="left-edge")`.       |
| `dismiss_keyboard`  | `mobile_press_button("BACK")` (system back dismisses keyboard on Android).                                                   | `mobile_press_button("ENTER")`. No key or app control is tapped. If the keyboard's keys were in the element list before (type `Key`, a native app), the list is read again (for up to 3 s in `glight press`, for the step's wait budget in `glight run`): keys still listed fail the step, keys gone report `verified: true`. If no keys were listed (a Flutter app, or no keyboard up), the result is `verified: false` with no second read. |
| `grant_permission`  | `mobile_list_elements_on_screen` → tap element with text in {"Allow", "While using the app", "Only this time", "Allow only while using the app"}. | `mobile_list_elements_on_screen` → tap element with text in {"Allow", "Allow Once", "Allow While Using App", "OK"}.                                                                        |
| `deny_permission`   | `mobile_list_elements_on_screen` → tap element with text in {"Deny", "Don't allow"}.                                          | `mobile_list_elements_on_screen` → tap element with text in {"Don't Allow", "Cancel"}.                                                                                                     |
| `clear_text`        | Read the focused text field, then `mobile_press_button("BACKSPACE")` once per character. Text left: `mobile_press_button("DPAD_RIGHT")` to the end, then delete again. | Read the focused text field, then `mobile_type_keys` of that many `\b`, at most 100 per call with a read after each. Text left: tap just inside the field's bottom-right corner, then delete again. |

`clear_text` reads the field again after deleting and fails unless it is empty.
With no focused text field it fails before sending any input; with an empty one
it sends nothing and succeeds.

## Adding a new semantic action

When the agnostic schema gains a new semantic action that differs by OS:

1. Add a row to the table above with both Android and iOS resolutions filled.
2. Add the action's name to the step `action` enum in
   `src/schemas/scenario_schema.json`, to `ACTION_METHOD` in
   `src/device/semantic-press/index.js` (with the method on both resolvers) and
   to `src/device/action-catalog.js`.
3. Name it in the agnostic generate and execute guides
   (`src/guide/content/generate.agnostic.md`, `execute.agnostic.md`).
4. `tests/lint/semantic-actions.test.js` and
   `tests/lint/action-coverage.test.js` fail until steps 2 and 3 agree.
