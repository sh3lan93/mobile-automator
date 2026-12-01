'use strict';

const path = require('path');

const { ok, fail } = require('../output/envelope');
const { buildExecutor } = require('../result/executor');
const { completeMetadata } = require('../result/metadata');
const { incompleteEnvelope } = require('../result/pending-hint');
const { PLATFORM_UNKNOWN } = require('../device/bridge');
const { deviceMetadata } = require('../device/device-metadata');
const { realClock } = require('./clock');
const { runScenario } = require('./runner');
const { NO_TRACE } = require('./trace');
const { runSettings } = require('./settings');
const { runData } = require('./summary');
const { toJUnit } = require('../result/junit');
const { atomicOutputWrite } = require('../util/atomic');
const { typedFail } = require('../output/typed-fail');
const { isTypedRefusal } = require('../output/typed-refusal');
const { deviceFail } = require('../output/device-fail');
const { isTimeoutError } = require('../device/device-call');
const { isFailingStep, isFailingAssertion } = require('../result/outcome');
const configManager = require('../config/manager');

// The record of the device the run drives, for the executor's platform and the
// result's metadata (#389). Null only when the bridge itself says it cannot
// report the platform (its PLATFORM_UNKNOWN failure) — the steps will fail on
// their own if the device is truly gone — and the run's hints then say so. Any
// other error propagates; handleRun reports a timeout itself.
async function deviceOf(bridge) {
  try {
    return await bridge.getDeviceInfo();
  } catch (err) {
    if (err && err.code === PLATFORM_UNKNOWN) return null;
    throw err;
  }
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

// `mauto run` (replay PRD #271, slice R1 #278): replay a scenario in-process
// against the one bridge connectBridge holds open, then finalize through the
// same finalizeRun `mauto result finalize` uses — injected by src/cli.js,
// which owns it, so this module never requires the CLI. No --status: the
// store derives it from the recorded steps and assertions, and the exit code
// is keyed on that derived status, as finalize's is, but for a run the engine
// timed out on (allTimedOut). `prepared` is what
// prepareRun resolved before any device work — the loaded scenario, its file
// and sha256, and the run id — plus the device id the CLI resolved (null when
// mobile-mcp auto-selects). The result records them as its executor (#275).
// `cwd` is the directory a relative scenario path is resolved against.
async function handleRun(
  {
    bridge, resultStoreFactory, memoryStoreFactory, projectRoot, finalizeRun,
    cwd = process.cwd(), trace = NO_TRACE, clock = realClock,
    evaluator = require('../assertion/evaluator'),
    catalog = require('../device/action-catalog'),
    loadConfig = configManager.load,
    writeFile = atomicOutputWrite,
  },
  {
    scenario, runId, file, sha256, deviceId = null, timeoutMs = null, updateReferences = false, junitPath = null,
    appVersion, environment,
  }
) {
  const scenarioId = scenario.scenario_id;
  // The run's timings: the optional `run` block of the workspace config, with
  // --timeout-ms as a cap on every per-step wait.
  const settings = runSettings(loadConfig(projectRoot), { timeoutMs });
  const store = resultStoreFactory({ runId, scenarioId, projectRoot });
  let device;
  try {
    device = await deviceOf(bridge);
  } catch (err) {
    // The engine did not answer, before anything ran or was recorded (#387).
    if (isTimeoutError(err)) return deviceFail(err);
    throw err;
  }
  const executor = buildExecutor({
    kind: 'runner',
    projectRoot,
    platform: device ? device.platform : null,
    deviceId,
    // Resolved against the cwd the verb ran in, as the file was read;
    // buildExecutor decides how it is recorded.
    scenarioPath: path.resolve(cwd, file),
    scenarioSha256: sha256,
  });
  // Every field, always: a later run under the same id replaces all four, so
  // they describe one run, the latest. The executor and the steps already
  // recorded stay the first run's (mergeExecutor). The scenario's own metadata
  // is design-time and never a fallback.
  const metadata = completeMetadata({ app_version: appVersion, ...deviceMetadata(device), environment });
  const finalize = () => finalizeRun(
    { resultStoreFactory, memoryStoreFactory, projectRoot },
    { runId, scenarioId, metadata, executor }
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
  const facts = {
    projectRoot,
    resultFile: finalized.file,
    failedStep: outcome.failedStep,
    failures: outcome.failures.map((f) => f.message),
  };

  // --junit: the report `mauto result export --format junit` would render for
  // this run, written once the run is finalized. A failed write overrides any
  // outcome — a CI job must never upload a report that is silently missing —
  // and still names the saved result, with junit_path null. The path is the
  // user's: one that lands in the workspace is written through safe-fs (#347).
  // prepareRun already refused a committed link there before the run; a link
  // planted during it is still refused here, with the refusal's own message
  // and hint.
  if (junitPath) {
    try {
      writeFile(projectRoot, junitPath, toJUnit([result]).xml);
    } catch (err) {
      const data = runData(result, facts);
      const saved = `${result.status} and its result is saved to ${data.result_path}.`;
      if (isTypedRefusal(err)) {
        return typedFail(err, { data, hintBefore: hints, hintAfter: `The run is ${saved}` });
      }
      return {
        envelope: fail(
          'environment',
          `could not write the JUnit report to ${junitPath}: ${err.message}`,
          [...hints, `Check the directory exists and is writable; the run is ${saved}`].join(' '),
          data
        ),
        exitKind: 'environment',
      };
    }
  }

  const data = runData(result, { ...facts, junitPath });
  const resultPath = data.result_path;

  if (result.status === 'passed') {
    return { envelope: ok(data, hints.length ? hints.join(' ') : null), exitKind: 'ok' };
  }
  // Exit 7: nothing failed, but an agent still has to judge something. The
  // hint is the exact commands that complete the run, as finalize's is.
  if (result.status === 'incomplete') {
    return {
      envelope: incompleteEnvelope(result, { hints, projectRoot, data }),
      exitKind: 'incomplete',
    };
  }
  const saved = `See data.failures; the result is saved to ${resultPath}.`;
  // Exit 2, not 6: the engine did not answer, so the app was not judged.
  if (allTimedOut(outcome.failures) && !earlierFailure) {
    return {
      envelope: fail(
        'timeout',
        `run ${runId} has no verdict: the device engine did not answer in time`,
        [...hints, outcome.failures[0].error.hint, saved].filter(Boolean).join(' '),
        data
      ),
      exitKind: 'timeout',
    };
  }
  const hint = [...hints, saved].join(' ');
  return {
    envelope: fail('test_failed', `run ${runId} ${result.status}`, hint, data),
    exitKind: 'test_failed',
  };
}

module.exports = { handleRun };
