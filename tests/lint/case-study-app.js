'use strict';

// The Notesnook case study's app.env (#374), read by the guards that need it:
// tests/lint/case-study-workflow.test.js (the APK URLs and checksums) and
// tests/lint/case-study-scenarios.test.js (APP_PACKAGE). One parser, so the
// two guards cannot read the file differently. It mirrors what
// ci/fetch-apk.sh does: KEY=value lines, comments and blanks skipped, never
// sourced.
//
// Pure data and functions only, no jest globals, like docs-corpus.js.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');

const CASE_APP_DIR = 'case-study/notesnook';
const APP_ENV = `${CASE_APP_DIR}/app.env`;

/**
 * app.env's KEY=value lines (comments and blanks skipped).
 *
 * @returns {Record<string, string>}
 */
function appEnv() {
  return Object.fromEntries(
    fs
      .readFileSync(path.join(REPO_ROOT, APP_ENV), 'utf8')
      .split('\n')
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
}

module.exports = { CASE_APP_DIR, APP_ENV, appEnv };
