'use strict';

// The in-process scenario runner behind `glight run`: an in-process port of
// the real-device harness's executor, which was retired in replay R7 (#283) —
// the harness now calls `glight run` instead. It
// drives one held-open DeviceBridge and records through one ResultStore. It
// never spawns a process, never emits an envelope and never finalizes or
// decides the run's status: the CLI's finalizeRun does that, shared with
// `glight result finalize`.
//
// Everything with a side effect is injected (bridge, store, clock, trace), which is what lets tests/unit/run drive it on a fake bridge and a
// fake clock.

const { runStep } = require('./tree');
const { createRunState } = require('./state');
const { handlerFor } = require('./actions');
const { preconditionHandlerFor } = require('./actions/preconditions');
const { runAssertion } = require('./assertions');
const { NO_TRACE } = require('./trace');
const { makePollUntil } = require('./poll');
const { blockTypes } = require('../scenario/variables');

// Best-effort: a store that cannot take this write must not replace the
// error that is about to propagate.
function recordAbort(store, step, err) {
  if (!step) return;
  try {
    store.addStep({ step_id: step.id, status: 'error', error_message: `glight run aborted: ${err && err.message}` });
  } catch {
    // The original error is the one worth reporting.
  }
}

async function runScenario({
  scenario, bridge, store, evaluator, catalog, projectRoot, runId, clock,
  trace = NO_TRACE, settings, updateReferences = false,
}) {
  // Every failure this run records, in order: the line that says so, and the
  // error behind it when there was one. An assertion that decided `failed` has none.
  const failures = [];
  const recordFailure = (message, error = null) => failures.push({ message, error });
  // `variables` is the run's captured values, which the assertions' evaluator
  // reads (value_matches_variable); `settings` the run's timings and limits.
  const variables = {};
  // The root scope (#448): what the scenario declares (name -> type), which
  // capture_value checks and a call's `with` is typed against, and no scope
  // prefix. A subscenario call's steps run in a scope of their own
  // (src/run/tree.js childScope).
  const declaredVariables = blockTypes(scenario.variables);
  const scope = '';
  // `pollUntil` is how every waiting handler looks at the screen.
  const pollUntil = makePollUntil(settings, clock);
  const assertions = Array.isArray(scenario.assertions) ? scenario.assertions : [];
  // What the run remembers of the steps already done (statuses, snapshots).
  const state = createRunState(assertions);
  const ctx = {
    scenario, bridge, store, evaluator, catalog, projectRoot, runId, clock, trace, recordFailure, settings, variables, pollUntil, state,
    declaredVariables, scope,
    // `glight run --update-references` (#281): every screenshot_match records
    // its capture as the baseline instead of comparing against one.
    updateReferences,
  };
  // The assertions that follow a step, once it (and its sub_steps) is done,
  // recorded through `recordCtx`, which every caller names: this ctx, or the
  // ctx of the attempt a subscenario call's inner step ran in
  // (src/run/tree.js holds those back until the call is decided).
  const afterStep = async (stepId, recordCtx) => {
    for (const assertion of assertions.filter((a) => a.after_step === stepId)) {
      await runAssertion(assertion, recordCtx);
    }
  };
  // The first step that failed, if any.
  let failedStep = null;

  // The step being run when an unexpected error (a store write, a bug)
  // escapes: it is recorded as `error` before the error propagates, so the
  // result says the run aborted and where.
  let current = null;
  try {
    trace.start();
    // Preconditions first, each a synthetic step `precondition_<n>` (1-based
    // position in device_actions), through the same runStep (src/run/tree.js).
    const deviceActions = scenario.preconditions && scenario.preconditions.device_actions;
    const setup = (Array.isArray(deviceActions) ? deviceActions : []).map((a, i) => {
      const step = { ...a, id: `precondition_${i + 1}` };
      return { step, perform: preconditionHandlerFor(step.action) };
    });
    const queue = [...setup, ...(scenario.steps || []).map((step) => ({ step, perform: handlerFor(step.action) }))];
    for (const { step, perform } of queue) {
      current = step;
      const { outcome, record } = await runStep(step, perform, ctx, afterStep);
      // A step only an agent can do is recorded, not failed; whatever follows
      // would run on a state nobody established, so the run ends here and
      // finalizes incomplete.
      if (outcome.kind === 'needs_agent') break;
      if (outcome.kind === 'failed') {
        recordFailure(`step ${step.id} (${step.action}): ${record.error_message}`, outcome.error);
        failedStep = step.id;
        // Later steps would run against a screen nobody predicted; their
        // failures would only bury this one.
        break;
      }
      // A skipped step (a false condition, an optional miss) still has its
      // assertions run: they describe the screen the scenario expects either way.
      await afterStep(step.id, ctx);
    }
  } catch (err) {
    recordAbort(store, current, err);
    throw err;
  }

  // No status: what a run's records add up to is defined once, by
  // deriveRunStatus (src/result/outcome.js), applied when finalizeRun
  // finalizes the store.
  return { failures, failedStep };
}

module.exports = { runScenario };
