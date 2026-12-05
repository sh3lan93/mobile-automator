'use strict';

// The `data` of every `mauto run` envelope (replay R6, #282) — exit 0, 6 and
// 7, the engine timeout of exit 2 (#387), and the environment failure of a
// JUnit or HTML report write — frozen: exactly
// RUN_DATA_KEYS, in that order. A CI job parses it, so a key is never added,
// dropped or renamed without a deliberate change here and in its test
// (html_path, #437, was one: added right after junit_path).
// `measurements` deliberately stays out: it lives in the result file.

const path = require('path');

const {
  isPassedStep, isSkippedStep, isFailedStep, isPendingStep, isPassedAssertion, isPendingAssertion,
} = require('../result/outcome');
const { pendingAssertions } = require('../result/pending-hint');
const { asArray } = require('../util/as-array');
const { REPORTS } = require('../result/reports');

const RUN_DATA_KEYS = Object.freeze([
  'run_id', 'scenario_id', 'status', 'result_path', 'duration_seconds', 'steps', 'assertions',
  'failed_step', 'failures', 'pending', 'junit_path', 'html_path', 'executor',
]);

// A partition of steps_executed: one entry per step, each in one bucket. A
// needs_agent step (status `skipped` + needs_agent) counts only as needs_agent.
// Fail closed: only an explicit `passed` counts as passed, and a status this
// code does not recognise (or a malformed entry) counts as error — a CI job
// reading these counts must never see a green number the run did not earn.
function stepCounts(steps) {
  const counts = { total: steps.length, passed: 0, failed: 0, error: 0, skipped: 0, needs_agent: 0 };
  for (const step of steps) {
    if (isPendingStep(step)) counts.needs_agent += 1;
    else if (isPassedStep(step)) counts.passed += 1;
    else if (isFailedStep(step)) counts.failed += 1;
    else if (isSkippedStep(step)) counts.skipped += 1;
    else counts.error += 1; // isErroredStep, or unrecognised
  }
  return counts;
}

// The same partition of assertion_results, failing closed the same way: an
// unrecognised status counts as failed, never passed.
function assertionCounts(assertions) {
  const counts = { total: assertions.length, passed: 0, failed: 0, needs_agent: 0 };
  for (const assertion of assertions) {
    if (isPendingAssertion(assertion)) counts.needs_agent += 1;
    else if (isPassedAssertion(assertion)) counts.passed += 1;
    else counts.failed += 1; // isFailingAssertion, or unrecognised
  }
  return counts;
}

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
