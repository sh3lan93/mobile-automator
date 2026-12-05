'use strict';

// `run_scenario` (#447): a call to a subscenario. The loader has already
// expanded it (src/scenario/expand.js): the call step carries the
// subscenario's steps, ids prefixed `<call id>.`, as `sub_steps`, and
// `expansion` names the subscenario. Running the call IS running those
// steps, through the runner's one sub-step walk (`ctx.runSubSteps()`, see
// src/run/tree.js), so the call's condition, retry_policy and optional cover
// the whole subscenario, and each attempt runs every inner step again.
//
// When an inner step stops the call (failed, or needs an agent), the call
// fails with one error that keeps the inner error's `fatal`, `needsAgent`,
// timeout `kind` and `hint`: a fatal inner error is not retried, an inner
// step that needs an agent leaves the run incomplete, and an inner engine
// timeout records the call `error`, all as for the inner step itself.

const { FatalStepError } = require('../fatal');

const CARRIED = ['fatal', 'needsAgent', 'kind', 'hint'];

function stoppedError(step, { step: inner, record, outcome }) {
  const err = new Error(`subscenario "${step.expansion.subscenario_id}", step "${inner.id}": ${record.error_message}`);
  const cause = outcome.error;
  if (cause) {
    err.cause = cause;
    for (const key of CARRIED) if (cause[key] !== undefined) err[key] = cause[key];
  }
  return err;
}

async function runScenarioCall(step, ctx) {
  if (!step.expansion || typeof ctx.runSubSteps !== 'function') {
    throw new FatalStepError(`call "${step.id}" to subscenario "${step.subscenario}" was not expanded: load the scenario through mauto run`);
  }
  const { stopped } = await ctx.runSubSteps();
  if (stopped) throw stoppedError(step, stopped);
}

module.exports = { runScenarioCall };
