'use strict';

// The Notesnook case study's app.env (#374), read by the guards that need it:
// tests/lint/case-study-workflow.test.js (the APK URLs and checksums) and
// tests/lint/case-study-scenarios.test.js (APP_PACKAGE). One parser, so the
// two guards cannot read the file differently. It mirrors what
// ci/fetch-apk.sh does: KEY=value lines, comments and blanks skipped, never
// sourced, and a key set twice is refused (see appEnv).
//
// Pure data and functions only, no jest globals, like docs-corpus.js.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');

const CASE_APP_DIR = 'case-study/notesnook';
const APP_ENV = `${CASE_APP_DIR}/app.env`;

/**
 * app.env's KEY=value lines (comments and blanks skipped). A key set twice
 * throws: ci/fetch-apk.sh takes a key's first line and this parser would take
 * its last, so a duplicate is the one file the two could read differently,
 * and the guards would check a value the workflow never uses.
 *
 * @param {string} [file] repo-relative path; defaults to APP_ENV
 * @returns {Record<string, string>}
 */
function appEnv(file = APP_ENV) {
  const out = {};
  for (const line of fs.readFileSync(path.join(REPO_ROOT, file), 'utf8').split('\n')) {
    if (!/^[A-Z0-9_]+=/.test(line)) continue;
    const key = line.slice(0, line.indexOf('='));
    if (Object.hasOwn(out, key)) throw new Error(`${file} sets ${key} more than once`);
    out[key] = line.slice(line.indexOf('=') + 1);
  }
  return out;
}

module.exports = { CASE_APP_DIR, APP_ENV, appEnv };
