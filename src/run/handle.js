'use strict';

const path = require('path');

const { ok, fail } = require('../output/envelope');
const { buildExecutor } = require('../result/executor');
const { completeMetadata } = require('../result/metadata');
const { incompleteEnvelope } = require('../result/pending-hint');
const { deviceMetadata } = require('../device/device-metadata');
const { realClock } = require('../util/clock');
const { runScenario } = require('./runner');
const { NO_TRACE } = require('./trace');
const { runSettings } = require('./settings');
const { runData, withReportPaths } = require('./summary');
const { REPORTS } = require('../result/reports');
const { atomicOutputWrite } = require('../util/atomic');
const { typedFail } = require('../output/typed-fail');
const { isTypedRefusal } = require('../output/typed-refusal');
const { isTimeoutError } = require('../device/device-call');
const { isFailingStep, isFailingAssertion } = require('../result/outcome');
const configManager = require('../config/manager');

// Write every report asked for, in REPORTS order (src/result/reports.js):
// each is what `glight result export --format <format>` would render for
// `results` (one run's result for `glight run`, every scenario's for `glight
// suite`, #438), and `requested` holds its path under its `option`. Returns
// { paths }, the written reports' paths by option (null when not written), or
// { paths, failed: { err, label, file } } for the first write that failed,
// with the failed one and any after it null in `paths`. The path is the
// user's: one that lands in the workspace is written through safe-fs (#347).
// prepareRunOptions already refused a committed link there before the run; a
// link planted during it is still refused here. Rendering is outside the
// write's try: a renderer that throws is a bug, not an unwritable path.
function writeReports({ projectRoot, writeFile, results }, requested) {
  const paths = Object.fromEntries(REPORTS.map(({ option }) => [option, null]));
  for (const { option, label, render } of REPORTS) {
    const file = requested[option];
    if (!file) continue;
    const content = render(projectRoot, results).document;
    try {
      writeFile(projectRoot, file, content);
    } catch (err) {
      return { paths, failed: { err, label, file } };
    }
    paths[option] = file;
  }
  return { paths };
}

// The failure a report write that failed ends a verb with: it overrides any
// outcome (a CI job must never upload a report that is silently missing). A
// typed refusal keeps its own kind, message and hint; anything else is
// `environment`. `data` is the verb's frozen data, naming the saved results and
// the reports already written; `saved` ends the hint, a sentence without its
// first letter ("run is failed and its result is saved to ...").
function reportWriteFailure({ err, label, file }, { data, hints, saved }) {
  if (isTypedRefusal(err)) {
    return { failure: typedFail(err, { data, hintBefore: hints, hintAfter: `The ${saved}` }) };
  }
  return {
    failure: {
      envelope: fail(
        'environment',
        `could not write the ${label} report to ${file}: ${err.message}`,
        [...hints, `Check the directory exists and is writable; the ${saved}`].join(' '),
        data
      ),
      exitKind: 'environment',
    },
  };
}

// `glight run`'s reports: writeReports for its one result, a failed write
// carrying the run's frozen data with the reports written before it.
function writeRunReports({ projectRoot, writeFile, result, data, hints }, requested) {
  const written = writeReports({ projectRoot, writeFile, results: [result] }, requested);
  if (!written.failed) return written;
  const saved = `run is ${result.status} and its result is saved to ${data.result_path}.`;
  return reportWriteFailure(written.failed, { data: withReportPaths(data, written.paths), hints, saved });
}

// Whether every failure this run recorded is an engine call timeout (#387): the
// engine stopped answering, so nothing was decided about the app.
const allTimedOut = (failures) => failures.length > 0 && failures.every((f) => isTimeoutError(f.error));

// Whether an earlier run under the same id left a failing entry in the store,
// asked before this one records anything. Any such entry denies the timeout
// outcome, even an `error`: the file cannot prove that one was a timeout, and a
// timeout must never hide an app failure.
function hasEarlierFailure(store) {
  const { steps, assertions } = store.recorded();
  return steps.some(isFailingStep) || assertions.some(isFailingAssertion);
}

// `glight run` (replay PRD #271, slice R1 #278): replay a scenario in-process
// against the one bridge connectBridge holds open, then finalize through the
// same finalizeRun `glight result finalize` uses — injected by src/cli.js,
// which owns it, so this module never requires the CLI. No --status: the
// store derives it from the recorded steps and assertions, and the exit code
// is keyed on that derived status, as finalize's is, but for a run the engine
// timed out on (allTimedOut). `prepared` is what
// prepareRun resolved before any device work — the loaded scenario, its file
// and sha256, and the run id — plus the device id the CLI resolved (null when
// mobile-mcp auto-selects) and the device's record (lookUpDevice; null when the
// platform is unknown). The result records them as its executor (#275).
// Returns the run outcome, shared by `glight run` and `glight suite` (#438):
// { result, data, exitKind, hints, timeoutHint }. `result` is the result it
// finalized; `data` the run's frozen data (runData) with no report named;
// `exitKind` what the run came to (ok, incomplete, timeout for no verdict,
// test_failed); `hints` the finalize-level hints (the store's warnings,
// "platform unknown"); `timeoutHint` the engine timeout's own hint for a run
// with no verdict, else null. No report is written and no envelope built:
// that is handleRun's.
// `cwd` is the directory a relative scenario path is resolved against.
async function replayAndFinalize(
  {
    bridge, resultStoreFactory, memoryStoreFactory, projectRoot, finalizeRun,
    cwd = process.cwd(), trace = NO_TRACE, clock = realClock,
    evaluator = require('../assertion/evaluator'),
    catalog = require('../device/action-catalog'),
    loadConfig = configManager.load,
  },
  input
) {
  const {
    scenario, runId, file, sha256, deviceId = null, device = null, timeoutMs = null, updateReferences = false,
    appVersion, environment,
  } = input;
  const scenarioId = scenario.scenario_id;
  // The run's timings: the optional `run` block of the workspace config, with
  // --timeout-ms as a cap on every per-step wait.
  const settings = runSettings(loadConfig(projectRoot), { timeoutMs });
  const store = resultStoreFactory({ runId, scenarioId, projectRoot });
  const executor = buildExecutor({
    kind: 'runner',
    projectRoot,
    platform: device ? device.platform : null,
    deviceId,
    // Resolved against the cwd the verb ran in, as the file was read;
    // buildExecutor decides how it is recorded.
    scenarioPath: path.resolve(cwd, file),
    scenarioSha256: sha256,
    // The expanded scenario, so the executor lists the subscenarios it
    // reaches (#451).
    scenario,
  });
  // Every field, always: a later run under the same id replaces all four, so
  // they describe one run, the latest. The executor and the steps already
  // recorded stay the first run's (mergeExecutor). The scenario's own metadata
  // is design-time and never a fallback.
  const metadata = completeMetadata({ app_version: appVersion, ...deviceMetadata(device), environment });
  const finalize = () => finalizeRun(
    { resultStoreFactory, memoryStoreFactory, projectRoot },
    // The scenario's tags (#436), for the reports rendered from the file.
    { runId, scenarioId, metadata, executor, tags: scenario.tags }
  );

  const earlierFailure = hasEarlierFailure(store);
  let outcome;
  try {
    outcome = await runScenario({
      scenario,
      bridge,
      store,
      evaluator,
      catalog,
      projectRoot,
      runId,
      clock,
      trace,
      settings,
      updateReferences,
    });
  } catch (err) {
    // An unexpected error (a store write, a bug) still ends the run
    // finalized — never left `_in_progress` — and then reaches withEnvelope
    // as the error it was. A finalize that fails too must not replace it.
    try {
      finalize();
    } catch {
      // The original error is the one worth reporting.
    }
    throw err;
  }

  const { result, store: finalized, hints } = finalize();
  if (!device) hints.push('platform unknown: the bridge could not report it');
  const data = runData(result, {
    projectRoot,
    resultFile: finalized.file,
    failedStep: outcome.failedStep,
    failures: outcome.failures.map((f) => f.message),
  });
  // No verdict: the engine did not answer, so the app was not judged. The
  // timeout's own hint says what to check before retrying.
  const noVerdict = allTimedOut(outcome.failures) && !earlierFailure;
  const timeoutHint = noVerdict ? outcome.failures[0].error.hint || null : null;
  return { result, data, exitKind: exitKindOf(result.status, noVerdict), hints, timeoutHint };
}

// What a finalized run came to: passed is ok; incomplete (exit 7) when nothing
// failed but an agent still has to judge something; timeout (exit 2, not 6)
// when the engine did not answer, so the app was not judged; else test_failed.
function exitKindOf(status, noVerdict) {
  if (status === 'passed') return 'ok';
  if (status === 'incomplete') return 'incomplete';
  return noVerdict ? 'timeout' : 'test_failed';
}

// `glight run`'s envelope for a run outcome, its reports already written:
// `data` names them.
function runEnvelope({ result, data, exitKind, hints, timeoutHint }, { projectRoot }) {
  const runId = result.run_id;
  if (exitKind === 'ok') return ok(data, hints.length ? hints.join(' ') : null);
  // The hint is the exact commands that complete the run, as finalize's is.
  if (exitKind === 'incomplete') return incompleteEnvelope(result, { hints, projectRoot, data });
  const saved = `See data.failures; the result is saved to ${data.result_path}.`;
  if (exitKind === 'timeout') {
    return fail(
      'timeout',
      `run ${runId} has no verdict: the device engine did not answer in time`,
      [...hints, timeoutHint, saved].filter(Boolean).join(' '),
      data
    );
  }
  return fail('test_failed', `run ${runId} ${result.status}`, [...hints, saved].join(' '), data);
}

// Every result handleRun returns is what a whole run came to, and says so: it is
// not one device call that failed, even when its kind is `timeout` (#387). So the
// CLI neither probes for a crash (which would add a key to the frozen data) nor
// photographs the screen again (src/run/step.js already did), and the run trace
// does not count it as a failed call.
//
// The replay (replayAndFinalize), then the reports (--junit, --html, under
// each report's `option` in `input`), written once the run is finalized: a
// write that fails overrides the outcome. Then the envelope.
async function handleRun(deps, input) {
  const { projectRoot, writeFile = atomicOutputWrite } = deps;
  const outcome = await replayAndFinalize(deps, input);
  const { result, data, exitKind, hints } = outcome;
  const reports = writeRunReports({ projectRoot, writeFile, result, data, hints }, input);
  if (reports.failure) return { ...reports.failure, runOutcome: true };
  const envelope = runEnvelope({ ...outcome, data: withReportPaths(data, reports.paths) }, { projectRoot });
  return { envelope, exitKind, runOutcome: true };
}

module.exports = { handleRun, replayAndFinalize, writeReports, reportWriteFailure };
