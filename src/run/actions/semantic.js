'use strict';

const { SEMANTIC_ACTIONS, pressSemantic } = require('../../device/semantic-press');

// The agnostic semantic actions, each resolved to per-platform mechanics
// by the same pressSemantic that backs `glight press <action>`.
const SEMANTIC_HANDLERS = Object.fromEntries(
  SEMANTIC_ACTIONS.map((action) => [
    action,
    async (step, { bridge, pollUntil }) => {
      // An action that waits to see its effect waits on the step's budget.
      const wait = async (probe) => (await pollUntil(step, probe)).outcome;
      await pressSemantic(bridge, action, { wait });
    },
  ])
);

module.exports = { SEMANTIC_HANDLERS };
