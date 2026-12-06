'use strict';

// A step failure that retrying cannot fix: a scenario `glight run` cannot
// execute (an unsupported action, a `type` step with no value), or an engine
// that answers a successful launch with an empty screen. runStep stops the
// retry_policy loop on any error carrying `fatal: true`.
class FatalStepError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FatalStepError';
    this.fatal = true;
  }
}

// Not a failure of the step at all: an error that escaped the sub-step walk a
// step's action ran (a typed refusal from an assertion, a store write that
// failed, a bug), on its way out of the run. runSubSteps (src/run/tree.js)
// throws it, attempt() (src/run/step.js) rethrows it before any other
// classification, so it is never retried, forgiven by `optional`, recorded or
// screenshotted as the step's, and runNode throws its `cause`, the original
// error, as an inline sub-step would.
class RunAbortError extends Error {
  constructor(cause) {
    super(cause && cause.message);
    this.name = 'RunAbortError';
    this.cause = cause;
  }
}

module.exports = { FatalStepError, RunAbortError };
