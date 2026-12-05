'use strict';

const { FatalStepError } = require('../fatal');
const { resolveStep } = require('./gestures');
const { scopedName } = require('../../scenario/references');

// capture_value: read the target's displayed text (the evaluator's own
// textOf, label fallback included) into a variable of the step's scope, so a
// later value_matches_variable assertion can compare against it. The scope
// (#448, src/run/tree.js childScope) is the scenario's, or a subscenario
// call's: `ctx.declaredVariables` is what it declares, `ctx.variables` its
// values, and `ctx.scope` qualifies the recorded name, so a capture inside
// call `sign_in` is recorded as `sign_in.<name>` and never overwrites a
// caller's variable or another call's.
async function captureValue(step, ctx) {
  if (!step.capture_to) throw new FatalStepError('capture_value step has no capture_to');
  if (!Object.hasOwn(ctx.declaredVariables, step.capture_to)) {
    throw new FatalStepError(`capture_value step captures to undeclared variable "${step.capture_to}"`);
  }
  const { element } = await resolveStep(step, ctx);
  const value = ctx.evaluator.textOf(element);
  ctx.variables[step.capture_to] = value;
  ctx.store.captureVariable(scopedName(ctx.scope, step.capture_to), value);
}

module.exports = { captureValue };
