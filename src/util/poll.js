'use strict';

// Poll `probe` until it returns `{ done: true, ... }` or the timeout lapses;
// returns the last outcome either way. The probe is always tried at least
// once, and once more AT the deadline, so a timeout of N ms means "the screen
// was looked at for N ms". `clock` is `{ now, sleep }`, injected so tests run
// on a fake one; `pollMs` is the gap between looks.
async function poll(timeoutMs, probe, { now, sleep }, pollMs) {
  const start = now();
  for (;;) {
    const outcome = await probe();
    if (outcome.done) return outcome;
    if (now() - start >= timeoutMs) return outcome;
    await sleep(Math.min(pollMs, timeoutMs - (now() - start)));
  }
}

module.exports = { poll };
