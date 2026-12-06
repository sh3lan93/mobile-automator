// Real-device E2E: drive the SHIPPED `glight` CLI against the Sample Shop app.
//
//   GLIGHT_BIN=<prefix>/node_modules/.bin/glight node sample-app/scripts/run-e2e.mjs
//
// GLIGHT_BIN       required. The binary under test — in CI the packed tarball
//                 installed to a temp prefix, locally an `npm link`ed checkout.
// E2E_SCENARIOS   optional comma list of scenario ids (default: all, in order).
// E2E_ENGINE      optional device engine, `mobilecli` (default) or `legacy`
//                 (#251). Applied with `glight config set engine` in the scratch
//                 workspace — never MOBILEMCP_LEGACY_ROBOT, which the harness
//                 scrubs — and it selects which known failures apply.
//                 The platform that selects them is the one each run reports
//                 in its envelope (`data.executor.platform`, #415), never a
//                 label the leg sets.
// E2E_RETRIES     optional, `0` (default) or `1` (#404). With `1`, a scenario
//                 whose `glight run` fails with error kind `timeout` runs once
//                 more after `glight session end`, under a fresh run id and
//                 JUnit path; a pass or XFAIL on that retry is reported FLAKY
//                 (summary line, summary.json, a GitHub warning), not a job
//                 failure. Set on the iOS leg only (./lib/retry.js).
// E2E_ARTIFACTS_DIR  optional. Screenshots, results and the session log are
//                 copied here at the end, pass or fail; each scenario's JUnit
//                 report is written to <E2E_ARTIFACTS_DIR>/junit, and the
//                 suite's merged reports to <E2E_ARTIFACTS_DIR>/suite.
//
// A thin caller of the shipped `glight run` verb (#283): every scenario is one
// `glight run <file> --run-id <id> --junit <path>`, classified off the run data
// in its envelope; the result file it wrote feeds the golden comparison. The
// harness executes no step and resolves no
// target itself, so a green job proves the SHIPPED runner on whichever engine
// this leg selected — CI runs both. The remaining logic (classification,
// golden comparison, envelope handling) lives in ./lib (CommonJS, unit-tested
// under tests/unit/e2e-harness).
//
// Then the same scenarios once more as one `glight suite <files> --junit
// <path> --html <path>` (#465), on every leg: its exit code, entries and
// totals are checked against the install's own rules (exitCodeFor,
// suiteExitKind, scenarioOutcome), each scenario must end as its standalone
// run did (both read by scenarioOutcome, off the exit kind the loop recorded),
// and the merged reports must hold exactly the scenarios that ran
// (./lib/suite.js). Any problem, or a suite that throws, fails the job. An
// engine timeout reruns the whole suite once under E2E_RETRIES=1, reported
// FLAKY when the rerun is clean.
//
// Subscenarios (#455): sample-app/scenarios/subscenarios/*.json are copied
// into the scratch workspace's subscenarios/ and validated (--strict) before
// any scenario, so a scenario's run_scenario calls resolve. They are never
// run on their own: only the top-level scenarios/*.json are scenarios.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createGlight } = require('./lib/glight.js');
const { goldenProblems } = require('./lib/golden.js');
const { classify, isJobFailure, outcomeMessage, reportedPlatform, failedAssertionIds } = require('./lib/known-failures.js');
const { e2eEngine, assertSessionEngine } = require('./lib/engine.js');
const { e2eRetries, runWithRetry, isFlaky, flakyMessage, flakyAnnotation } = require('./lib/retry.js');
const { suiteProblems, readReport } = require('./lib/suite.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCENARIOS_DIR = path.join(HERE, '..', 'scenarios');
const SUBSCENARIOS_DIR = path.join(SCENARIOS_DIR, 'subscenarios');
const GOLDEN_DIR = path.join(SCENARIOS_DIR, 'golden');
const KNOWN_FAILURES = path.join(GOLDEN_DIR, 'known-failures.json');
const DEFAULT_ORDER = ['smoke_nav', 'golden_search_empty'];

const log = (msg) => console.log(`[e2e] ${msg}`);
const die = (msg) => {
  console.error(`[e2e] ${msg}`);
  process.exit(2);
};

// --- The binary under test ------------------------------------------------

const bin = process.env.GLIGHT_BIN;
if (!bin) die('GLIGHT_BIN is not set. Point it at the glight binary under test (e.g. <prefix>/node_modules/.bin/glight).');
try {
  fs.accessSync(bin, fs.constants.X_OK);
} catch (err) {
  die(`GLIGHT_BIN=${bin} is not an executable file (${err.code || err.message}).`);
}

// `.bin/glight` is a symlink to <pkg>/bin/glight.js in a tarball install, and
// resolves into the checkout for `npm link`; either way the package root is
// two levels above the real file.
const pkgDir = path.dirname(path.dirname(fs.realpathSync(bin)));
let pkgName = null;
try {
  pkgName = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).name;
} catch {
  /* reported below */
}
if (pkgName !== 'glight-cli') {
  die(`GLIGHT_BIN resolves to ${fs.realpathSync(bin)}, which is not inside a glight-cli package (found ${pkgDir}).`);
}
// The run-id format is the install's own, and it shipped with `glight run`
// itself (replay R1, #278): an install without it cannot run a scenario.
if (!fs.existsSync(path.join(pkgDir, 'src/run/run-id.js'))) {
  die(`${pkgDir} has no src/run/run-id.js; it predates glight run (#278).`);
}
const { makeRunId } = require(path.join(pkgDir, 'src/run/run-id.js'));
// Which assertions did not pass is the install's own verdict, read the way
// its run summary reads it — never a second copy of the status rule.
const { isPassedAssertion } = require(path.join(pkgDir, 'src/result/outcome.js'));
// The same for `glight suite` (#465): what each scenario came to and the exit
// code the suite must end with are the install's rules, never a copy.
if (!fs.existsSync(path.join(pkgDir, 'src/run/suite/summary.js'))) {
  die(`${pkgDir} has no src/run/suite/summary.js; it predates glight suite (#438).`);
}
const { exitCodeFor } = require(path.join(pkgDir, 'src/output/envelope.js'));
const { suiteExitKind, scenarioOutcome, NOT_RUN } = require(path.join(pkgDir, 'src/run/suite/summary.js'));
// The scenarios the suite runs and the subscenarios they call (#455) are
// listed the way the install lists them: top-level *.json files, sorted.
if (!fs.existsSync(path.join(pkgDir, 'src/util/json-file-names.js'))) {
  die(`${pkgDir} has no src/util/json-file-names.js; it predates subscenarios (#443).`);
}
const { jsonFileNames } = require(path.join(pkgDir, 'src/util/json-file-names.js'));
log(`glight under test: ${fs.realpathSync(bin)} (package ${pkgDir})`);

// --- The engine, validated against the install under test's config schema ---

let engines = [];
try {
  const enumValues = JSON.parse(fs.readFileSync(path.join(pkgDir, 'src/schemas/config_schema.json'), 'utf8')).properties
    .engine.enum;
  if (Array.isArray(enumValues)) engines = enumValues;
} catch {
  /* reported below */
}
if (!engines.length) die(`${pkgDir} declares no \`engine\` config key; it predates the engine selection the E2E needs (#251).`);
let engine;
try {
  engine = e2eEngine(process.env, engines);
} catch (err) {
  die(err.message);
}
if (process.env.MOBILEMCP_LEGACY_ROBOT !== undefined) {
  log(`ignoring the exported MOBILEMCP_LEGACY_ROBOT ("${process.env.MOBILEMCP_LEGACY_ROBOT}"): the engine is E2E_ENGINE, applied through the workspace config`);
}
log(`engine: ${engine}`);

let retries;
try {
  retries = e2eRetries(process.env);
} catch (err) {
  die(err.message);
}
if (retries) log(`retries: ${retries} (only after an engine timeout; a pass on the retry is reported FLAKY)`);

// --- Known failures ----------------------------------------------------------

let knownFailures = {};
try {
  knownFailures = fs.existsSync(KNOWN_FAILURES) ? JSON.parse(fs.readFileSync(KNOWN_FAILURES, 'utf8')) : {};
} catch (err) {
  die(`${KNOWN_FAILURES} is not readable JSON (${err.message}).`);
}

// --- Scratch project ---------------------------------------------------------

const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-e2e-'));
const workspace = path.join(projectDir, '.mobile-automator');
const glight = createGlight({ bin, cwd: projectDir, log });

// One JUnit report per scenario, beside the other artifacts when there are
// any. `glight run --junit` does not create the directory.
const junitDir = process.env.E2E_ARTIFACTS_DIR
  ? path.join(process.env.E2E_ARTIFACTS_DIR, 'junit')
  : path.join(projectDir, 'junit');
// The suite's merged reports (#465); `glight suite` does not create it either.
const suiteDir = process.env.E2E_ARTIFACTS_DIR
  ? path.join(process.env.E2E_ARTIFACTS_DIR, 'suite')
  : path.join(projectDir, 'suite');

function copyArtifacts() {
  const dest = process.env.E2E_ARTIFACTS_DIR;
  if (!dest) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const name of ['screenshots', 'results', '.session']) {
    const src = path.join(workspace, name);
    if (!fs.existsSync(src)) continue;
    try {
      fs.cpSync(src, path.join(dest, name), { recursive: true });
    } catch (err) {
      // A daemon socket is not copyable; everything else should be.
      log(`artifact copy of ${name} incomplete: ${err.message}`);
    }
  }
  log(`artifacts copied to ${dest}`);
}

// The distinct platforms the runs reported.
function reportedPlatforms(summary) {
  return [...new Set(summary.map((s) => s.platform).filter(Boolean))];
}

// summary.json in the artifacts names the engine and the platform(s) the runs
// reported, so a downloaded artifact says which matrix leg produced it.
function writeSummary(summary, suite) {
  const dest = process.env.E2E_ARTIFACTS_DIR;
  if (!dest) return;
  fs.mkdirSync(dest, { recursive: true });
  const scenarios = summary.map(({ id, outcome, flaky, retried, firstError, platform, failedStep, failedAssertions, details, golden, junit }) => ({
    id, outcome, flaky, retried, first_error: firstError, platform, failedStep, failedAssertions, details, golden, junit,
  }));
  fs.writeFileSync(
    path.join(dest, 'summary.json'),
    `${JSON.stringify({ engine, platforms: reportedPlatforms(summary), scenarios, suite }, null, 2)}\n`
  );
}

// One `glight suite` over the scenarios the loop ran (#465), checked by
// lib/suite.js against the install's own rules and against `standalone`
// (scenario id -> its standalone run's `{ status, error_kind }`, null for a
// harness error).
// A suite that fails `test_failed` (exit 6) or `incomplete` (exit 7) answered;
// anything else throws, and only an engine timeout is retried. Never throws:
// a harness error is one of the returned problems.
async function runSuite(ids, files, standalone) {
  const suite = {
    exit_code: null, status: null, totals: null, flaky: false, retried: false, first_error: null, problems: [],
    // The paths the suite answered with; null until it answers, so a suite
    // that never wrote its reports never names a file.
    junit: null, html: null,
  };
  const junitPath = path.join(suiteDir, 'suite.xml');
  const htmlPath = path.join(suiteDir, 'suite.html');
  log(`=== glight suite (${ids.join(', ')}) ===`);
  try {
    fs.mkdirSync(suiteDir, { recursive: true });
    const { data: answer, firstError } = await runWithRetry({
      retries,
      attempt: (n) => {
        log(`suite attempt ${n}`);
        return glight.run(['suite', ...files, '--junit', junitPath, '--html', htmlPath], {
          acceptKinds: ['test_failed', 'incomplete'],
        });
      },
      beforeRetry: () => glight.run(['session', 'end']),
      log,
    });
    const { data, code } = answer;
    suite.first_error = firstError;
    suite.retried = Boolean(firstError);
    suite.exit_code = code;
    suite.status = data && data.status;
    suite.totals = data && data.totals;
    suite.junit = (data && data.junit_path) || null;
    suite.html = (data && data.html_path) || null;
    suite.problems = suiteProblems({
      data, code, requested: ids, standalone,
      junitXml: readReport(projectDir, data && data.junit_path),
      html: readReport(projectDir, data && data.html_path),
      exitCodeFor, suiteExitKind, scenarioOutcome, NOT_RUN,
    });
  } catch (err) {
    if (err && err.firstError) {
      suite.first_error = err.firstError;
      suite.retried = true;
    }
    suite.problems = [`harness error: ${err.message}`];
  }
  // As for a scenario: clean on the retry after an engine timeout is FLAKY.
  suite.flaky = isFlaky(suite.problems.length ? 'fail' : 'pass', suite.first_error);
  log(`suite: exit ${suite.exit_code}, ${suite.status}, ${suite.problems.length} problem(s)`);
  return suite;
}

// Run ids are second-resolution; two scenarios started within one second
// must still get distinct result files, so step the clock rather than append
// a suffix the execute guide's format does not have.
const usedRunIds = new Set();
function nextRunId() {
  let t = Date.now();
  let id = makeRunId(new Date(t));
  while (usedRunIds.has(id)) {
    t += 1000;
    id = makeRunId(new Date(t));
  }
  usedRunIds.add(id);
  return id;
}

async function main() {
  log(`scratch project: ${projectDir}`);
  await glight.run(['setup', '--mode', 'agnostic']);
  // Before any device verb, so no session ever starts on the other engine.
  await glight.run(['config', 'set', 'engine', engine]);
  assertSessionEngine(await glight.run(['session', 'status']), engine);

  // Subscenarios first, so a scenario that calls one validates (#455). They
  // are never run on their own: discovery below is the install's jsonFileNames
  // over scenarios/, which lists top-level files only and skips the
  // subscenarios/ directory.
  const subscenariosDest = path.join(workspace, 'subscenarios');
  fs.mkdirSync(subscenariosDest, { recursive: true });
  for (const f of jsonFileNames(SUBSCENARIOS_DIR)) {
    const dest = path.join(subscenariosDest, f);
    fs.copyFileSync(path.join(SUBSCENARIOS_DIR, f), dest);
    await glight.run(['validate', '--strict', dest]);
  }

  const files = jsonFileNames(SCENARIOS_DIR);
  const scenarios = new Map();
  const scenarioPaths = new Map();
  for (const f of files) {
    const dest = path.join(workspace, 'scenarios', f);
    fs.copyFileSync(path.join(SCENARIOS_DIR, f), dest);
    // Strict: a scenario the harness runs must not lean on an action the
    // engine cannot replay.
    await glight.run(['validate', '--strict', dest]);
    const sc = JSON.parse(fs.readFileSync(dest, 'utf8'));
    scenarios.set(sc.scenario_id, sc);
    scenarioPaths.set(sc.scenario_id, dest);
  }

  const requested = process.env.E2E_SCENARIOS
    ? process.env.E2E_SCENARIOS.split(',').map((s) => s.trim()).filter(Boolean)
    : [...DEFAULT_ORDER, ...[...scenarios.keys()].filter((id) => !DEFAULT_ORDER.includes(id))];

  const summary = [];
  for (const id of requested) {
    const scenario = scenarios.get(id);
    if (!scenario) {
      summary.push({
        id, outcome: 'fail', message: `${id}: FAIL`, flaky: false, retried: false, firstError: null,
        platform: null, failedStep: null, failedAssertions: [],
        details: [`no scenario with id "${id}" in ${SCENARIOS_DIR}`], golden: [], junit: null, standalone: null,
      });
      continue;
    }
    log(`=== ${id} ===`);
    let details = [];
    let golden = [];
    let passed = false;
    let failedStep = null;
    let failedAssertions = [];
    let incomplete = false;
    let junit = null;
    let platform = null;
    let firstError = null;
    // The standalone run's data.status and exit kind (null for ok), which the
    // suite's entry must agree with by the install's own scenarioOutcome; null
    // when the run hit a harness error.
    let standalone = null;
    try {
      fs.mkdirSync(junitDir, { recursive: true });
      // A failed run (test_failed, exit 6) and an incomplete one (exit 7: a
      // step needed an agent) are answers, not tool errors; anything else —
      // including an engine timeout (exit 2, no verdict) and a JUnit write
      // failure (environment) — throws. Only the timeout is retried, and only
      // with E2E_RETRIES=1; each attempt has its own run id and JUnit report.
      const attempt = async (n) => {
        const runId = nextRunId();
        const junitPath = path.join(junitDir, `${runId}.xml`);
        log(`attempt ${n}: run id ${runId}`);
        // `{ data, code, kind }`: the run data, exit code and exit kind.
        const answer = await glight.run(['run', scenarioPaths.get(id), '--run-id', runId, '--junit', junitPath], {
          acceptKinds: ['test_failed', 'incomplete'],
        });
        // The report is the job's deliverable: a run that answered without
        // writing it is a contract violation, never papered over.
        const reported = answer.data.junit_path;
        if (!reported || !fs.existsSync(reported)) {
          throw new Error(`glight run answered junit_path ${JSON.stringify(reported)}, but no report exists at ${junitPath}`);
        }
        return answer;
      };
      const { data: answer, firstError: attemptError } = await runWithRetry({
        retries,
        attempt,
        beforeRetry: () => glight.run(['session', 'end']),
        log,
      });
      const { data, kind } = answer;
      firstError = attemptError;
      standalone = { status: data.status, error_kind: kind };
      junit = data.junit_path;
      log(`junit: ${junit}`);
      // The platform that selects the known failures is the one this run
      // reports; null (the bridge could not tell) makes a platform-scoped
      // entry a harness fault below, never a guess.
      platform = reportedPlatform(data.executor);
      // Classified off the envelope's frozen run data (src/run/summary.js) —
      // the contract a CI job reads — so this job proves it on a device. An
      // `incomplete` run is not a pass: CI has no agent.
      passed = data.status === 'passed';
      failedStep = data.failed_step;
      incomplete = data.status === 'incomplete';
      details = [
        ...data.failures,
        ...data.pending.map((p) => `${p.assertion_id}: needs an agent (not judged)`),
      ];
      if (!passed && details.length === 0) details.push(`run ${data.status}`);
      // result_path is relative to the project root.
      const resultPath = path.join(projectDir, data.result_path);
      // Which assertions did not pass, by id — what a failing_assertions
      // known failure is matched against. The envelope carries only counts and
      // messages, so the ids come from the result file the run wrote.
      failedAssertions = failedAssertionIds(JSON.parse(fs.readFileSync(resultPath, 'utf8')).assertion_results, isPassedAssertion);
      // Golden problems are kept apart from the run's outcome so a known
      // failure can never absorb them: the gate is the scenario's `golden`
      // tag (lib/golden.js — loud in both directions), a missing fixture is
      // always reported and always fails the job, and a mismatch is only
      // meaningful for a run that got all the way through.
      golden = goldenProblems({
        scenarioId: id,
        tags: scenario.tags,
        goldenDir: GOLDEN_DIR,
        resultPath,
        passed,
        log,
      });
    } catch (err) {
      // `glight run` failing outright (device, environment, a contract
      // violation) or an unreadable result is a harness-level fault.
      details = [`harness error: ${err.message}`];
      if (err && err.firstError) firstError = err.firstError;
    }
    if (firstError) details.push(`retried: the first attempt failed: ${firstError}`);
    // A known-failures fault (a scoped entry with no reported platform, two
    // entries applying, a malformed value) is a harness fault: this scenario
    // FAILs, and the rest still run and report.
    let outcome;
    let message;
    try {
      outcome = classify({ scenarioId: id, passed, failedStep, failedAssertions, incomplete, knownFailures, engine, platform });
      message = outcomeMessage({ scenarioId: id, outcome, knownFailures, failedStep, failedAssertions, engine, platform });
    } catch (err) {
      outcome = 'fail';
      message = `${id}: FAIL`;
      details.push(`harness error: ${err.message}`);
    }
    const flaky = isFlaky(outcome, firstError);
    if (flaky) message = flakyMessage(message, id);
    summary.push({
      id, outcome, message, flaky, retried: Boolean(firstError), firstError,
      platform, failedStep, failedAssertions, details, golden, junit, standalone,
    });
  }

  // Every requested scenario that exists, once, in requested order.
  const suiteIds = [...new Set(requested)].filter((id) => scenarios.has(id));
  const suite = await runSuite(
    suiteIds,
    suiteIds.map((id) => scenarioPaths.get(id)),
    new Map(summary.map((s) => [s.id, s.standalone]))
  );

  // The live daemon must have run the requested engine, not just resolved it.
  let engineProblem = null;
  try {
    assertSessionEngine(await glight.run(['session', 'status']), engine);
  } catch (err) {
    engineProblem = err.message;
  }

  console.log(`\n[e2e] ===== summary (engine: ${engine}, platform: ${reportedPlatforms(summary).join(', ') || 'none reported'}) =====`);
  writeSummary(summary, suite);
  for (const { message, details, golden } of summary) {
    console.log(`[e2e] ${message}`);
    for (const d of details) console.log(`[e2e]     ${d}`);
    for (const g of golden) console.log(`[e2e]     ${g}`);
  }
  // Flaky is a warning, never a job failure (as in showcase-app/ci/replay.sh).
  const flaky = summary.filter((s) => s.flaky);
  if (flaky.length) console.log(`[e2e] FLAKY (passed on retry after an engine timeout): ${flaky.map((s) => s.id).join(', ')}`);
  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const s of flaky) console.log(flakyAnnotation(s.id, s.firstError));
  }
  const suiteWord = suite.problems.length ? 'FAIL' : `PASS${suite.flaky ? ' FLAKY (passed on retry after an engine timeout)' : ''}`;
  console.log(`[e2e] glight suite: ${suiteWord} (exit ${suite.exit_code}, ${suite.status || 'no answer'})`);
  if (suite.totals) console.log(`[e2e]     totals: ${JSON.stringify(suite.totals)}`);
  console.log(`[e2e]     junit: ${suite.junit || 'not written'}`);
  console.log(`[e2e]     html: ${suite.html || 'not written'}`);
  for (const p of suite.problems) console.log(`[e2e]     ${p}`);
  if (suite.first_error) console.log(`[e2e]     retried: the first attempt failed: ${suite.first_error}`);
  if (suite.flaky && process.env.GITHUB_ACTIONS === 'true') console.log(flakyAnnotation('glight suite', suite.first_error));
  if (engineProblem) console.log(`[e2e] engine check FAILED: ${engineProblem}`);
  const failed = summary.filter((s) => isJobFailure(s.outcome) || s.golden.length > 0);
  const failedNames = [...failed.map((s) => s.id), ...(suite.problems.length ? ['glight suite'] : [])];
  if (failedNames.length) console.log(`[e2e] job FAILED: ${failedNames.join(', ')}`);
  return failedNames.length || engineProblem ? 1 : 0;
}

let exitCode = 1;
try {
  exitCode = await main();
} catch (err) {
  console.error(`[e2e] aborted: ${err.message}`);
  exitCode = 1;
} finally {
  // End the daemon first so its log is flushed and its socket is gone before
  // the session directory is copied.
  try {
    await glight.run(['session', 'end']);
  } catch (err) {
    log(`session end: ${err.message}`);
  }
  copyArtifacts();
}
process.exitCode = exitCode;
