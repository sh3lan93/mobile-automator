'use strict';

// The result classes showcase-app/ci/replay.sh writes (its `class=<name>`
// assignments), read from the script itself so no guard restates them.
// Consumers: showcase-walkthrough.test.js (the README's result table) and
// case-study-workflow.test.js (case-study/notesnook/ci/aggregate.js's known
// classes, #374).

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');

const REPLAY_SCRIPT = 'showcase-app/ci/replay.sh';

/** Sorted, de-duplicated `class=` labels of replay.sh. */
function replayClasses() {
  const sh = fs.readFileSync(path.join(REPO_ROOT, REPLAY_SCRIPT), 'utf8');
  return [...new Set([...sh.matchAll(/\bclass=([a-z_]+)/g)].map((m) => m[1]))].sort();
}

module.exports = { REPLAY_SCRIPT, replayClasses };
