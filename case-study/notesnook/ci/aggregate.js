#!/usr/bin/env node
'use strict';

// Aggregate the Notesnook case study's replay jobs into its pass, flake and
// timing tables (#374).
//
// Usage:
//   node case-study/notesnook/ci/aggregate.js <parent-dir> <out-dir>
//
// <parent-dir> holds one subdirectory per replay job (engine x run; the names
// are arbitrary). Each job directory is the <out-dir> of one
// showcase-app/ci/replay.sh run with REPLAY_RETRIES=0, plus a meta.json:
//
//   summary.tsv       written by replay.sh: one line per scenario, tab
//                     separated: name, class, exit code, attempts. Class is
//                     one of RESULT_CLASSES below; anything else, `flaky`
//                     included, makes the job a harness error.
//   junit/<name>.xml  written by `glight run --junit` (src/result/junit.js);
//                     the <testsuite time="..."> attribute is the scenario's
//                     duration in seconds. Optional: a run that produced no
//                     JUnit has no timing.
//   meta.json         written by the workflow job, this contract:
//                       {
//                         "engine": "mobilecli",   // non-empty string
//                         "run": 3,                // positive integer
//                         "suite_seconds": 412.7   // wall-clock of the whole
//                                                  // replay.sh call, >= 0
//                       }
//
// Output: <out-dir>/summary.json and <out-dir>/summary.md (the markdown is
// also appended to $GITHUB_STEP_SUMMARY when set). Per engine and per
// scenario:
//   runs            job runs whose summary.tsv has a line for the scenario
//   passed          runs classed passed
//   pass_rate       passed / runs (null when runs is 0)
//   outcomes        count of each class seen
//   flaky           true when the scenario both passed and did not pass
//                   across the engine's runs
//   missing         the engine's jobs with no line for the scenario: a
//                   harness error, reported rather than dropped
//   median_seconds, p90_seconds  over the runs that wrote JUnit (timed_runs);
//                   p90 is nearest-rank. null when no run was timed
// Per engine: jobs, suite_seconds {median, min, max} from meta.json,
// scenario_count, overall pass_rate (all passes / all runs), flaky_scenarios,
// missing (sum over scenarios). Engines and scenarios are sorted by name.
//
// A job directory with no readable meta.json or summary.tsv is listed in
// `errors`, contributes nothing, and makes the script exit 1 after it still
// writes its output. Otherwise it exits 0: a failing scenario is data, not a
// failure of this script. Exit 64 on bad usage.

const fs = require('fs');
const path = require('path');

// The result classes showcase-app/ci/replay.sh writes with retries off, which
// the case-study workflow pins (REPLAY_RETRIES=0: the flake rate is the point).
// `flaky` (passed only on a retry) exists only with retries on, so a row
// carrying it, or any class outside this list, is a harness error rather than
// a result. tests/lint/case-study-workflow.test.js pins RESULT_CLASSES plus
// RETRY_ONLY_CLASS to exactly replay.sh's `class=` labels.
const RESULT_CLASSES = Object.freeze(['failed', 'glight_error', 'needs_agent', 'outage', 'passed']);
const RETRY_ONLY_CLASS = 'flaky';

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Nearest-rank percentile: the smallest value with at least p% at or below it.
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

const round3 = (n) => (n === null ? null : Math.round(n * 1000) / 1000);

function readMeta(dir) {
  const file = path.join(dir, 'meta.json');
  if (!fs.existsSync(file)) throw new Error('no meta.json');
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`meta.json is not JSON: ${err.message}`);
  }
  if (!meta || typeof meta.engine !== 'string' || !meta.engine) throw new Error('meta.json has no engine');
  if (!Number.isInteger(meta.run) || meta.run < 1) throw new Error('meta.json run is not a positive integer');
  if (typeof meta.suite_seconds !== 'number' || !Number.isFinite(meta.suite_seconds) || meta.suite_seconds < 0) {
    throw new Error('meta.json suite_seconds is not a non-negative number');
  }
  return meta;
}

// summary.tsv -> [{ name, cls }]
function readTsv(dir) {
  const file = path.join(dir, 'summary.tsv');
  if (!fs.existsSync(file)) throw new Error('no summary.tsv');
  const rows = [];
  const seen = new Set();
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '');
  lines.forEach((line, i) => {
    const [name, cls] = line.split('\t');
    if (line.split('\t').length !== 4 || !name || !cls) throw new Error(`summary.tsv line ${i + 1} is malformed`);
    if (/[/\\]/.test(name) || name === '.' || name === '..') throw new Error(`summary.tsv line ${i + 1} has a bad name`);
    if (cls === RETRY_ONLY_CLASS) {
      throw new Error(`summary.tsv line ${i + 1} is a pass on retry: this harness replays with retries off`);
    }
    if (!RESULT_CLASSES.includes(cls)) throw new Error(`summary.tsv line ${i + 1} has unknown class ${cls}`);
    if (seen.has(name)) throw new Error(`summary.tsv names ${name} twice`);
    seen.add(name);
    rows.push({ name, cls });
  });
  return rows;
}

// Seconds from the first <testsuite time="..."> of a scenario's JUnit, or null.
function readSeconds(dir, name) {
  const file = path.join(dir, 'junit', `${name}.xml`);
  if (!fs.existsSync(file)) return null;
  const m = /<testsuite\b[^>]*\btime="([^"]*)"/.exec(fs.readFileSync(file, 'utf8'));
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) ? n : null;
}

function readJob(dir) {
  const meta = readMeta(dir);
  const rows = readTsv(dir).map((r) => ({ ...r, seconds: readSeconds(dir, r.name) }));
  return { meta, rows };
}

function summarizeEngine(engine, jobs) {
  const names = [...new Set(jobs.flatMap((j) => j.rows.map((r) => r.name)))].sort(byName);
  const scenarios = names.map((name) => {
    const rows = jobs.map((j) => j.rows.find((r) => r.name === name)).filter(Boolean);
    const outcomes = {};
    for (const r of rows) outcomes[r.cls] = (outcomes[r.cls] || 0) + 1;
    const passed = rows.filter((r) => r.cls === 'passed').length;
    const times = rows.map((r) => r.seconds).filter((s) => s !== null);
    return {
      name,
      runs: rows.length,
      passed,
      pass_rate: rows.length ? passed / rows.length : null,
      outcomes: Object.fromEntries(Object.entries(outcomes).sort(([a], [b]) => byName(a, b))),
      flaky: passed > 0 && passed < rows.length,
      missing: jobs.length - rows.length,
      timed_runs: times.length,
      median_seconds: round3(median(times)),
      p90_seconds: round3(percentile(times, 90)),
    };
  });
  const suite = jobs.map((j) => j.meta.suite_seconds);
  const runs = scenarios.reduce((n, s) => n + s.runs, 0);
  const passed = scenarios.reduce((n, s) => n + s.passed, 0);
  return {
    engine,
    jobs: jobs.length,
    suite_seconds: { median: round3(median(suite)), min: Math.min(...suite), max: Math.max(...suite) },
    scenario_count: scenarios.length,
    pass_rate: runs ? passed / runs : null,
    flaky_scenarios: scenarios.filter((s) => s.flaky).length,
    missing: scenarios.reduce((n, s) => n + s.missing, 0),
    scenarios,
  };
}

// aggregate(parentDir) -> { summary: { engines: [...] }, errors: [{ job, message }] }
function aggregate(parentDir) {
  const errors = [];
  const byEngine = new Map();
  const dirs = fs
    .readdirSync(parentDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort(byName);
  for (const name of dirs) {
    try {
      const j = readJob(path.join(parentDir, name));
      if (!byEngine.has(j.meta.engine)) byEngine.set(j.meta.engine, []);
      byEngine.get(j.meta.engine).push(j);
    } catch (err) {
      errors.push({ job: name, message: err.message });
    }
  }
  const engines = [...byEngine.keys()].sort(byName).map((engine) => summarizeEngine(engine, byEngine.get(engine)));
  return { summary: { engines }, errors };
}

const pct = (rate) => (rate === null ? 'n/a' : `${Number((rate * 100).toFixed(1))}%`);
const secs = (n) => (n === null ? '–' : String(n));

function renderMarkdown({ summary, errors }) {
  const out = ['## Notesnook case study: replay results', ''];
  for (const e of summary.engines) {
    out.push(`### Engine: ${e.engine}`, '');
    out.push(
      `${e.jobs} runs, ${e.scenario_count} scenarios, overall pass rate ${pct(e.pass_rate)}, ` +
        `${e.flaky_scenarios} flaky, ${e.missing} missing. ` +
        `Suite wall-clock: median ${secs(e.suite_seconds.median)} s (min ${secs(e.suite_seconds.min)}, max ${secs(e.suite_seconds.max)}).`,
      ''
    );
    out.push('| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |');
    out.push('|---|---|---|---|---|---|---|---|---|');
    for (const s of e.scenarios) {
      const outcomes = Object.entries(s.outcomes).map(([k, v]) => `${k} ${v}`).join(', ');
      out.push(
        `| ${s.name} | ${s.runs} | ${s.passed} | ${pct(s.pass_rate)} | ${s.flaky ? 'yes' : 'no'} | ${s.missing} | ${outcomes} | ${secs(s.median_seconds)} | ${secs(s.p90_seconds)} |`
      );
    }
    out.push('');
  }
  if (errors.length) {
    out.push('### Harness errors', '');
    for (const err of errors) out.push(`- \`${err.job}\`: ${err.message}`);
    out.push('');
  }
  return out.join('\n');
}

// main(argv, env) -> exit code
function main(argv, env) {
  const [parentDir, outDir] = argv;
  if (argv.length !== 2 || !fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) {
    process.stderr.write('usage: aggregate.js <parent-dir> <out-dir>\n');
    return 64;
  }
  const result = aggregate(parentDir);
  const md = renderMarkdown(result);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'summary.json'), `${JSON.stringify({ ...result.summary, errors: result.errors }, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'summary.md'), md);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, md);
  for (const err of result.errors) process.stderr.write(`${err.job}: ${err.message}\n`);
  return result.errors.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2), process.env);

module.exports = { aggregate, renderMarkdown, main, RESULT_CLASSES, RETRY_ONLY_CLASS };
