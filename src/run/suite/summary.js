'use strict';

// The `data` of every `mauto suite` envelope (#438), frozen: exactly
// SUITE_DATA_KEYS, in that order, as `mauto run`'s RUN_DATA_KEYS are
// (src/run/summary.js). A CI job parses it, so a key is never added, dropped or
// renamed without a deliberate change here and in its test
// (tests/unit/run/suite-summary.test.js). Each scenario entry is SCENARIO_KEYS
// and the totals TOTALS_KEYS, frozen the same way.
//
//   status            passed | failed | incomplete | no_verdict, the suite's
//                     exit kind (suiteExitKind) in words
//   duration_seconds  the scenarios' run durations, summed
//   totals            how many scenarios ended each way
//   scenarios         one entry per selected scenario, in run order: its
//                     result file's status, or `not_run` (run_id and
//                     result_path null) for one the suite never started, and
//                     the kind `mauto run` would have exited with (null when
//                     it passed or did not run)
//   junit_path, ...   one key per REPORTS entry (its dataKey): the merged
//                     report's path, null when not written

const { REPORTS } = require('../../result/reports');
const { ownValue } = require('../../util/own-key');

const SUITE_DATA_KEYS = Object.freeze(['status', 'duration_seconds', 'totals', 'scenarios', 'junit_path', 'html_path']);
const SCENARIO_KEYS = Object.freeze(['scenario_id', 'file', 'run_id', 'status', 'result_path', 'error_kind']);
const TOTALS_KEYS = Object.freeze(['scenarios', 'passed', 'failed', 'incomplete', 'no_verdict', 'not_run']);

const NOT_RUN = 'not_run';

// The exit kinds a scenario can end a suite with, strongest first: an app
// failure (6) is the signal CI must not miss, so it outranks tooling trouble;
// no verdict (2) outranks incomplete (7) because nothing an agent judges can
// make the suite green. `ok` (0) when none applies.
const KIND_PRECEDENCE = Object.freeze(['test_failed', 'timeout', 'incomplete']);

// The suite status (and the totals bucket) each exit kind reads as.
const STATUS_BY_KIND = Object.freeze({
  ok: 'passed', test_failed: 'failed', timeout: 'no_verdict', incomplete: 'incomplete',
});

const statusOf = (kind) => ownValue(STATUS_BY_KIND, kind);

// A scenario's kind, folded into the combination: null (passed, or not run)
// is `ok`, and a kind the combination does not know fails closed, as an app
// failure, so a CI job never reads green for a run that was not.
function knownKind(errorKind) {
  if (errorKind == null) return 'ok';
  return KIND_PRECEDENCE.includes(errorKind) ? errorKind : 'test_failed';
}

// The exit kind a suite ends with: the strongest of its scenarios' kinds.
function suiteExitKind(scenarios) {
  const kinds = new Set(scenarios.map((s) => knownKind(s.error_kind)));
  return KIND_PRECEDENCE.find((kind) => kinds.has(kind)) || 'ok';
}

function totalsOf(scenarios) {
  const totals = Object.fromEntries(TOTALS_KEYS.map((key) => [key, 0]));
  totals.scenarios = scenarios.length;
  for (const s of scenarios) {
    if (s.status === NOT_RUN) totals.not_run += 1;
    else totals[statusOf(knownKind(s.error_kind))] += 1;
  }
  return totals;
}

const pick = (object, keys) => Object.fromEntries(keys.map((key) => [key, object[key] ?? null]));

// `scenarios` is one entry per selected scenario (SCENARIO_KEYS, extra keys
// dropped); `facts` carries `durationSeconds` and each written report's path
// under its `option` (src/result/reports.js), else null.
function suiteData(scenarios, facts) {
  const fields = {
    status: statusOf(suiteExitKind(scenarios)),
    duration_seconds: Number(facts.durationSeconds) || 0,
    totals: totalsOf(scenarios),
    scenarios: scenarios.map((s) => pick(s, SCENARIO_KEYS)),
  };
  for (const { option, dataKey } of REPORTS) fields[dataKey] = facts[option] ?? null;
  return pick(fields, SUITE_DATA_KEYS);
}

module.exports = { SUITE_DATA_KEYS, NOT_RUN, suiteData, suiteExitKind };
