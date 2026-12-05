# Subscenarios S3 (#447): `mauto run` replays a call and records it nested — plan

Refs #443. Builds on S1 (#445) and S2 (#446): the loader already returns the
expanded document, where a call is the call step with prefixed `sub_steps` and
`expansion`, and inner assertions are appended to the root with prefixed ids.
`mauto run` refuses a call today only because the action catalog marks
`run_scenario` `unsupported` (strict load → blocking `unsupported_action`).

## Shape

The call's action **is** running its inner steps, through the runner's
existing sub-step walk. Doing it as the action (not as ordinary `sub_steps`
after a passed parent) is what lets the call's `condition`, `retry_policy` and
`optional` cover the whole subscenario through the existing `runOne` /
`attempt` code, with no call-specific copy of them.

- `src/run/tree.js`
  - The child loop in `runNode` becomes one function, `runChildren(steps, ctx,
    afterStep)`, used by both paths. Returns the entries and the first child
    that failed or needs an agent.
  - `runNode` hands its step's handler `ctx.runSubSteps()` (a closure over the
    same walk). Children the action did not run itself run after a passed
    parent, as today; a skipped parent skips them, as today. tree.js never
    names `run_scenario`: whether the action ran them is the only test.
  - Each `runSubSteps()` call is one attempt: its inner assertion verdicts
    (and the run failures they add) are buffered and only the **last
    attempt's** are written once the call is decided, so a retried call
    records each inner assertion once. Observations and screenshots are not
    buffered. `afterStep` gains the ctx to record through (default: the
    runner's).
- `src/run/actions/call.js` (new, small): the `run_scenario` handler. Runs
  `ctx.runSubSteps()`; when a child stopped, throws the child's own error
  unchanged (so retry, needs-agent and `error` status behave as for the
  child). The call's record reads
  `subscenario "login", sub-step sign_in.tap_submit: <child error>`, written by
  tree.js's `stoppedMessage`, the helper inline sub-steps share. With the
  runner's `step sign_in (run_scenario): …` prefix the failure names call,
  subscenario and inner step.
- `src/run/actions/index.js`: `run_scenario: runScenarioCall`.
- `src/device/action-catalog.js`: `run_scenario` → `resolution: 'composed'`
  ("`mauto run` composes it in-process"). Removes the `unsupported_action`
  finding, so `mauto run` and `mauto suite` accept the expanded scenario with
  no change to `prepare.js`.
- Remove what S2 kept only for the guard: the `run_scenario` entry in
  `src/run/needs-agent.js`, and the precondition-enum filter in
  `src/run/actions/preconditions.js` (back to spreading the needs-agent
  handlers whose action is a precondition, as before #446) — keep the filter
  only if a needs-agent action that is not a precondition still exists.
- Screenshots: inner steps already go through `runOne`'s checked
  `screenshot()` writer under `step_<expanded id>[_failure].png`; nothing new.
- Result: no new field. The call is one step record; its `sub_steps_executed`
  holds the inner entries (nested form already in the schema); inner
  assertion ids are the expanded ids. No capability-catalog change.
- Schema/docs text: `scenario_schema.json` descriptions (and the 2.2 fixture
  if the additive guard compares descriptions), `docs/reference/schema.md`,
  `tests/lint/CLAUDE.md`, and the CHANGELOG `[Unreleased]`/rc entry stop
  saying "not executable yet". Version: next free rc at sync.

## Out of scope (later slices)

Input binding and the call's own variable scope (S4 #448: inner steps read the
run's variables as any step does until then), outputs (S5), nesting (S6), hash
provenance (S7), agent path/guide (S8), report rendering (S10).

## Tests (TDD, fake bridge)

`tests/unit/run/runner-call.test.js`, driving `runScenario` on the expanded
document built by the real loader from fixture files:
1. A call passes: one step record for the call with `sub_steps_executed`
   carrying the expanded ids; inner assertions recorded under expanded ids;
   a caller assertion anchored to the call runs after it.
2. Exit parity: the same flow inline (`sub_steps`) and as a call finalize to
   the same status for pass (0), failure (6) and needs-agent (7).
3. False condition on the call: call and every inner step `skipped`, inner
   assertions still evaluated, no device action reached.
4. Failing inner step: call `failed`; message names subscenario id, inner
   step id and call step id; failure screenshot under the expanded id.
5. `optional: true` call with a failing inner step: call `skipped`, run goes on.
6. `retry_policy: {max_attempts: 2}`: inner steps re-run; second attempt
   passes → call `passed`, `retry_count 1`, each inner assertion recorded once.
7. Fatal inner error (undefined variable) is not retried; inner timeout
   records the call `error`.
8. Agnostic mode: a semantic inner action (`press_back`) resolves as at top level.
9. Result file validates against the result schema.
- `tests/integration/cli-subscenario.test.js`: `mauto validate --strict` on a
  call now passes with no `unsupported_action` warning (the S2 assertion flips).
- `tests/unit/run/prepare.test.js`: prepareRun accepts a scenario with a call.
- Coverage guard: `run-action-coverage` already demands a handler for every
  non-unsupported action; mutate (drop the handler, flip back to unsupported)
  and see it red.
- Full `npm test`, `npm run lint`, `npm run lint:guides`, `./scripts/pack-smoke.sh`.
