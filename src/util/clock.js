'use strict';

// The `{ now, sleep }` every wait reads time through: `glight run`'s polls and
// retry backoff, and a semantic press that waits for its effect. Tests inject a fake one (tests/helpers/fake-bridge.js).
const realClock = Object.freeze({
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

module.exports = { realClock };
