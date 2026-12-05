'use strict';

// Actions `mauto run` cannot perform and must not pretend to: the ones the
// action catalog marks `unsupported` (the engine has no primitive for them),
// and a precondition that depends on something a run does not have. A handler
// throws NeedsAgentError; runStep records the step as `skipped` with
// `needs_agent: true`, the runner stops there, and the run finalizes
// `incomplete` (exit 7) with the message below as the instruction. Never a
// silent pass, and never a fatal "unknown action": the scenario is fine, it
// just needs a hand.

class NeedsAgentError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NeedsAgentError';
    this.needsAgent = true;
  }
}

// action -> [why mauto cannot run it, what to do by hand].
const NO_PRIMITIVE = 'the engine has no primitive for it';
const BY_HAND = {
  clear_app_data: [NO_PRIMITIVE, 'clear the app data by hand'],
  enable_wifi: [NO_PRIMITIVE, 'turn Wi-Fi on by hand'],
  disable_wifi: [NO_PRIMITIVE, 'turn Wi-Fi off by hand'],
  // Unreachable through `mauto run` today: its strict load refuses a call
  // before any device work (#446). Mapped so the coverage guard holds.
  run_scenario: ['mauto run cannot replay a subscenario call yet', "run the called subscenario's steps by hand"],
};

// action -> handler. The coverage guard (tests/lint/run-action-coverage.test.js)
// derives the expected keys from the action catalog's `unsupported` set.
const NEEDS_AGENT_HANDLERS = Object.freeze(
  Object.fromEntries(
    Object.entries(BY_HAND).map(([action, [why, todo]]) => [
      action,
      () => Promise.reject(
        new NeedsAgentError(`${action} cannot be run by mauto (${why}): ${todo}, then finish the run`)
      ),
    ])
  )
);

module.exports = { NeedsAgentError, NEEDS_AGENT_HANDLERS };
