'use strict';

// The `data` of every `mauto run` envelope (replay R6, #282) — exit 0, 6 and
// 7, the engine timeout of exit 2 (#387), and the environment failure of a
// JUnit or HTML report write — frozen: exactly
// RUN_DATA_KEYS, in that order. A CI job parses it, so a key is never added,
// dropped or renamed without a deliberate change here and in its test
// (html_path, #437, was one: added right after junit_path).
// `measurements` deliberately stays out: it lives in the result file.

const path = require('path');

const { assertionOutcome, stepOutcome } = require('../result/report-context');
const { pendingAssertions } = require('../result/pending-hint');
const { asArray } = require('../util/as-array');
const { isPlainObject } = require('../util/is-plain-object');
const { REPORTS } = require('../result/reports');

const RUN_DATA_KEYS = Object.freeze([
  'run_id', 'scenario_id', 'status', 'result_path', 'duration_seconds', 'steps', 'assertions',
  'failed_step', 'failures', 'pending', 'junit_path', 'html_path', 'executor',
]);

// The counts read each entry the way the JUnit and HTML reports do: through
// report-context.js's stepOutcome / assertionOutcome, whose `kind` maps to a
// bucket here (#470). Only `passed` reads green; a status mauto does not
// recognise counts skipped, as in the reports; a step that is failing and
// also flagged needs_agent counts failed, as in the reports. A malformed
// non-object entry (null, a string), which the reports drop since they cannot
// read it, stays in the total and fails closed: error for a step, failed for an
// assertion, so a CI job never sees a green number the run did not earn.
// A kind missing from its table throws: a kind the classifier gains must be
// placed here deliberately, never silently miscounted.
// Each table also lays out its counts: `total`, then its distinct buckets in
// entry order, so the frozen key order is set here and nowhere else.
const STEP_BUCKETS = Object.freeze({
  passed: 'passed',
  failed: 'failed',
  error: 'error',
  skipped: 'skipped',
  unrecognised: 'skipped',
  pending: 'needs_agent',
});
const ASSERTION_BUCKETS = Object.freeze({
  passed: 'passed',
  failed: 'failed',
  unrecognised: 'skipped',
  pending: 'needs_agent',
});

function bucketOf(table, kind, what) {
  if (!Object.hasOwn(table, kind)) {
    throw new Error(`run summary: no ${what} count for outcome kind ${JSON.stringify(kind)}`);
  }
  return table[kind];
}

// A partition of `entries`: one bucket each, so the buckets sum to the total.
function partition(entries, { table, outcome, malformed, what }) {
  const counts = { total: entries.length };
  for (const bucket of Object.values(table)) counts[bucket] = 0;
  for (const entry of entries) {
    const bucket = isPlainObject(entry) ? bucketOf(table, outcome(entry).kind, what) : malformed;
    counts[bucket] += 1;
  }
  return counts;
}

const stepCounts = (steps) => partition(steps, {
  table: STEP_BUCKETS,
  outcome: stepOutcome,
  malformed: 'error',
  what: 'step',
});

const assertionCounts = (assertions) => partition(assertions, {
  table: ASSERTION_BUCKETS,
  outcome: assertionOutcome,
  malformed: 'failed',
  what: 'assertion',
});

// Each report's data key: its path under its `option` in `paths`, else null.
const reportFields = (paths) => Object.fromEntries(REPORTS.map(({ option, dataKey }) => [dataKey, paths[option] ?? null]));

const layOut = (fields) => Object.fromEntries(RUN_DATA_KEYS.map((key) => [key, fields[key]]));

// `result` is the finalized result; `resultFile` its absolute path, reported
// relative to `projectRoot`; `failedStep` / `failures` are the runner's. Every
// report key is null: runData names no report, since a report is named only
// once written (withReportPaths). The keys are laid out in RUN_DATA_KEYS order.
function runData(result, facts) {
  const { projectRoot, resultFile, failedStep = null, failures = [] } = facts;
  const fields = {
    run_id: result.run_id,
    scenario_id: result.scenario_id,
    status: result.status,
    result_path: path.relative(projectRoot, resultFile),
    duration_seconds: Number(result.duration_seconds) || 0,
    steps: stepCounts(asArray(result.steps_executed)),
    assertions: assertionCounts(asArray(result.assertion_results)),
    failed_step: failedStep == null ? null : failedStep,
    failures: asArray(failures),
    // What an agent still has to judge; empty unless the run is incomplete
    // or failed beside a pending assertion.
    pending: pendingAssertions(result),
    executor: result.executor,
  };
  return layOut({ ...fields, ...reportFields({}) });
}

// `data` (runData) with each report's path from `paths`, under its `option`
// (src/result/reports.js: `junitPath`, `htmlPath`), else null: a run's data
// once its reports are written. The one place a report path enters the data.
function withReportPaths(data, paths) {
  return layOut({ ...data, ...reportFields(paths) });
}

module.exports = { runData, withReportPaths, RUN_DATA_KEYS };
