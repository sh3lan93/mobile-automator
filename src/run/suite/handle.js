'use strict';

// `mauto suite` (#438): the selected scenarios, one after another, on the one
// bridge the CLI holds open. Each is a plain `mauto run`: replayAndFinalize
// under its own run id, minted when it starts (nextFreeRunId), with its own
// trace and no report paths. No terminate between scenarios: a scenario's
// launch_app is a cold start already (#255), so `mauto suite a b` behaves as
// `mauto run a; mauto run b`.
//
// The failure policy: go on after a failed or incomplete scenario; with
// `failFast`, stop after the first failed one; a scenario with no verdict
// (the engine stopped answering, #387) always stops the suite, since the ones
// after it would only time out too and must never read as app failures. A
// stopped suite reports the rest `not_run`. A thrown error propagates as it
// does from `mauto run` (that scenario is still finalized by
// replayAndFinalize).
//
// After the last scenario, one merged report per requested format through
// writeReports (what `mauto result export` renders for those runs), from the
// results replayAndFinalize handed back (never read back from disk), then the
// envelope: exit kind suiteExitKind, data suiteData (frozen SUITE_DATA_KEYS).

const fs = require('fs');
const path = require('path');

const { ok, fail } = require('../../output/envelope');
const { atomicOutputWrite } = require('../../util/atomic');
const { resultFile } = require('../../result/store');
const { nextFreeRunId } = require('../run-id');
const { NO_TRACE } = require('../trace');
const { replayAndFinalize, writeReports, reportWriteFailure } = require('../handle');
const { NOT_RUN, suiteData, suiteExitKind } = require('./summary');

const roundMs = (seconds) => Math.round(seconds * 1000) / 1000;

function suiteMessage(data) {
  const t = data.totals;
  const parts = [
    `${t.failed} failed`, `${t.no_verdict} no verdict`, `${t.incomplete} incomplete`, `${t.passed} passed`, `${t.not_run} not run`,
  ];
  return `suite ${data.status}: ${parts.join(', ')} (${t.scenarios} scenarios)`;
}

// `deps` are replayAndFinalize's (bridge, stores, finalizeRun, clock, ...)
// plus: `makeTrace(runId)` (each scenario's run trace), `now()` (the clock run
// ids are minted from) and `replay` (injectable for tests).
// `input`: `selected` (selectScenarios), the device (`deviceId`, `device`),
// the options prepareRunOptions resolved (`timeoutMs` and each report path
// under its `option`), `updateReferences`, `appVersion`, `environment` and
// `failFast`.
async function handleSuite(deps, input) {
  const {
    projectRoot, makeTrace = () => NO_TRACE, now = () => new Date(), replay = replayAndFinalize,
    writeFile = atomicOutputWrite,
  } = deps;
  const {
    selected, deviceId = null, device = null, timeoutMs = null, updateReferences = false, appVersion, environment,
    failFast = false,
  } = input;

  const used = new Set();
  const isTaken = (id) => used.has(id) || fs.existsSync(resultFile(projectRoot, id));
  const scenarios = [];
  const results = [];
  const hints = [];
  let duration = 0;
  let stopped = false;

  for (const { scenario, file, sha256 } of selected) {
    const entry = { scenario_id: scenario.scenario_id, file: path.relative(projectRoot, file) };
    if (stopped) {
      scenarios.push({ ...entry, run_id: null, status: NOT_RUN, result_path: null, error_kind: null });
      continue;
    }
    const runId = nextFreeRunId(now(), isTaken);
    used.add(runId);
    const { envelope, exitKind, result, hints: runHints } = await replay(
      { ...deps, trace: makeTrace(runId) },
      { scenario, runId, file, sha256, deviceId, device, timeoutMs, updateReferences, appVersion, environment }
    );
    const { data } = envelope;
    results.push(result);
    scenarios.push({
      ...entry, run_id: data.run_id, status: data.status, result_path: data.result_path,
      error_kind: exitKind === 'ok' ? null : exitKind,
    });
    duration += Number(data.duration_seconds) || 0;
    // Only the hints about the run as a whole (#438): a run's own hint points
    // into its data (data.failures, data.pending), which the suite does not
    // carry, and would repeat once per scenario.
    for (const hint of runHints) if (!hints.includes(hint)) hints.push(hint);
    if (exitKind === 'timeout' || (failFast && exitKind === 'test_failed')) stopped = true;
  }

  const durationSeconds = roundMs(duration);
  const written = writeReports({ projectRoot, writeFile, results }, input);
  const data = suiteData(scenarios, { durationSeconds, ...written.paths });
  if (written.failed) {
    const saved = `suite is ${data.status} and its results are named in data.scenarios.`;
    return { ...reportWriteFailure(written.failed, { data, hints, saved }).failure, runOutcome: true };
  }

  const exitKind = suiteExitKind(scenarios);
  if (exitKind === 'ok') return { envelope: ok(data, hints.length ? hints.join(' ') : null), exitKind, runOutcome: true };
  const hint = [...hints, 'See data.scenarios; each result_path is that scenario\'s result file.'].join(' ');
  return { envelope: fail(exitKind, suiteMessage(data), hint, data), exitKind, runOutcome: true };
}

module.exports = { handleSuite };
