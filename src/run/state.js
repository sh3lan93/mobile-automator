'use strict';

const { PREVIOUS_SCREEN_TYPES } = require('../assertion/evaluator');

// What a run remembers about the steps it has already done, for the things
// that read the past: a `previous_step_skipped` condition (each step's
// recorded status) and an assertion that compares against the screen before
// the step it follows (`text_changed`). Built once per run from the scenario's
// assertions, so a snapshot is taken only for the steps such an assertion
// follows and every other scenario pays no extra device call.
function createRunState(assertions) {
  const statuses = new Map();
  // Per step, the one outcome of looking at the screen before it:
  // { elements }, or { error } when the engine timed out (#387).
  const before = new Map();
  const compares = (assertion) => PREVIOUS_SCREEN_TYPES.has(assertion.type);
  const wanted = new Set(assertions.filter(compares).map((a) => a.after_step));
  return {
    statusOf: (stepId) => statuses.get(stepId),
    setStatus: (stepId, status) => statuses.set(stepId, status),
    wantsSnapshot: (stepId) => wanted.has(stepId),
    rememberBefore: (stepId, outcome) => before.set(stepId, outcome),
    // The screen `assertion` compares against: its elements, or null when it
    // compares against none or none was taken. Throws the timeout that lost it.
    previousFor(assertion) {
      const { elements = null, error = null } = (compares(assertion) && before.get(assertion.after_step)) || {};
      if (error) throw error;
      return elements;
    },
  };
}

module.exports = { createRunState };
