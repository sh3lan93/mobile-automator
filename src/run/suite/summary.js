'use strict';

// The `data` of every `glight suite` envelope (#438), frozen: exactly
// SUITE_DATA_KEYS, in that order, as `glight run`'s RUN_DATA_KEYS are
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
//                     the kind `glight run` would have exited with (null when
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

// The outcome each of those kinds reads as: a totals key, a suite status and,
// in words, a --human row label.
const OUTCOME_BY_KIND = Object.freeze({ test_failed: 'failed', timeout: 'no_verdict', incomplete: 'incomplete' });

// What one scenario came to, the one place it is derived (#438): passed |
// failed | incomplete | no_verdict | not_run. Read from `error_kind`, never
// from `status`, which stays the result file's (a run the engine timed out on
// is recorded `failed` or `error`, and had no verdict, #387). A kind this does
// not know fails closed, as `failed`, so a CI job never reads green for a run
// that was not.
function scenarioOutcome({ status, error_kind: kind }) {
  if (status === NOT_RUN) return NOT_RUN;
  if (kind == null) return 'passed';
  return ownValue(OUTCOME_BY_KIND, kind) || 'failed';
}

// The exit kind a suite ends with: the strongest of its scenarios' outcomes.
function suiteExitKind(scenarios) {
  const outcomes = new Set(scenarios.map(scenarioOutcome));
  return KIND_PRECEDENCE.find((kind) => outcomes.has(ownValue(OUTCOME_BY_KIND, kind))) || 'ok';
}

// The suite's status: its exit kind's outcome, `passed` for `ok`.
const suiteStatusOf = (kind) => ownValue(OUTCOME_BY_KIND, kind, 'passed');

function totalsOf(scenarios) {
  const totals = Object.fromEntries(TOTALS_KEYS.map((key) => [key, 0]));
  totals.scenarios = scenarios.length;
  for (const s of scenarios) totals[scenarioOutcome(s)] += 1;
  return totals;
}

// An outcome in words: `no verdict`, `not run`.
const outcomeWords = (outcome) => outcome.replace('_', ' ');

// The totals as one sentence, for the envelope's message and the --human
// summary: "5 scenarios, 1 passed, 1 failed, 1 incomplete, 1 no verdict, 1 not run".
function totalsSentence(totals) {
  return TOTALS_KEYS.map((key) => `${totals[key]} ${outcomeWords(key)}`).join(', ');
}

const pick = (object, keys) => Object.fromEntries(keys.map((key) => [key, object[key] ?? null]));

// `scenarios` is one entry per selected scenario (SCENARIO_KEYS, extra keys
// dropped); `facts` carries `durationSeconds` and each written report's path
// under its `option` (src/result/reports.js), else null.
function suiteData(scenarios, facts) {
  const fields = {
    status: suiteStatusOf(suiteExitKind(scenarios)),
    duration_seconds: Number(facts.durationSeconds) || 0,
    totals: totalsOf(scenarios),
    scenarios: scenarios.map((s) => pick(s, SCENARIO_KEYS)),
  };
  for (const { option, dataKey } of REPORTS) fields[dataKey] = facts[option] ?? null;
  return pick(fields, SUITE_DATA_KEYS);
}

module.exports = {
  SUITE_DATA_KEYS, NOT_RUN, suiteData, suiteExitKind, scenarioOutcome, outcomeWords, totalsSentence,
};
