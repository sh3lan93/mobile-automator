'use strict';

const pad = (n) => String(n).padStart(2, '0');

// `run_YYYYMMDD_HHMMSS`, the format the execute guide and `result` verbs use.
// UTC so two CI machines agree on what a given instant is called.
function makeRunId(date) {
  return (
    `run_${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `_${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

// The first id from `date` on, a second at a time, that `isTaken` does not
// refuse: `glight suite` (#438) mints one per scenario, and two scenarios that
// start in the same second, or a result file already named for that second,
// must never share an id (a second run under an id merges into the first).
function nextFreeRunId(date, isTaken) {
  let at = date.getTime();
  let id = makeRunId(new Date(at));
  while (isTaken(id)) {
    at += 1000;
    id = makeRunId(new Date(at));
  }
  return id;
}

module.exports = { makeRunId, nextFreeRunId };
