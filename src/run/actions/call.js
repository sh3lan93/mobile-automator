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
// throws that step's own error, unchanged: its `fatal`, `needsAgent` and
// timeout classify the call exactly as they did the inner step, so a fatal
// inner error is not retried, an inner step that needs an agent leaves the
// run incomplete, and an inner engine timeout records the call `error`. Which
// subscenario and inner step it was is said on the call's record, by
// src/run/tree.js (stoppedMessage), as for an inline sub-step.

const { FatalStepError } = require('../fatal');

async function runScenarioCall(step, ctx) {
  // Only a scenario loaded through glight run is expanded (src/run/tree.js
  // runNode always supplies ctx.runSubSteps); a call that was not has no
  // steps to run, and retrying will not give it any.
  if (!step.expansion) {
    throw new FatalStepError(`call "${step.id}" to subscenario "${step.subscenario}" was not expanded: load the scenario through glight run`);
  }
  const { stopped } = await ctx.runSubSteps();
  if (stopped) throw stopped.outcome.error;
}

module.exports = { runScenarioCall };
