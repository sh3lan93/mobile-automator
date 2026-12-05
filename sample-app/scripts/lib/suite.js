'use strict';

// The `mauto suite` check of the real-device E2E (#465).
//
// After the per-scenario `mauto run` loop, the harness runs every requested
// scenario again as one `mauto suite ... --junit ... --html ...` and checks the
// answer here: the exit code, the per-scenario entries and totals, agreement
// with the standalone runs, and the two merged reports. suiteProblems returns
// the problems found, an empty list when the suite answered as it should.
//
// The status and exit rules are the install's own: exitCodeFor
// (src/output/envelope.js), suiteExitKind and scenarioOutcome
// (src/run/suite/summary.js) come in from the install under test, so this file
// never holds a second copy of them.

const fs = require('fs');
const path = require('path');

const NOT_RUN = 'not_run';

// What a standalone `mauto run` (its data.status) should read as in the suite:
// the one place that mapping lives. null when the standalone run had no answer
// (a harness error), and such a scenario is not compared.
function standaloneOutcome(status) {
  if (status == null) return null;
  if (status === 'passed') return 'passed';
  if (status === 'incomplete') return 'incomplete';
  return 'failed';
}

// A merged report's content, its path resolved against the project root when
// relative; null when there is no path or no file.
function readReport(projectDir, file) {
  if (!file) return null;
  try {
    return fs.readFileSync(path.resolve(projectDir, file), 'utf8');
  } catch {
    return null;
  }
}

const list = (ids) => `[${ids.join(', ')}]`;
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// `data`, `code`: the suite's answer (lib/mauto.js withExit). `requested`: the
// scenario ids passed, in order. `standalone`: Map or object, scenario id ->
// that scenario's standalone `mauto run` data.status (null or absent: no
// answer). `junitXml`, `html`: the merged reports' content, null when missing.
function suiteProblems({
  data, code, requested, standalone, junitXml, html, exitCodeFor, suiteExitKind, scenarioOutcome,
}) {
  if (!data || !Array.isArray(data.scenarios) || !data.totals) {
    return [`mauto suite answered no data with scenarios and totals: ${JSON.stringify(data)}`];
  }
  const problems = [];
  const { scenarios, totals } = data;

  // a. The exit code the install's own rule gives these scenarios.
  const expectedCode = exitCodeFor(suiteExitKind(scenarios));
  if (code !== expectedCode) {
    problems.push(`mauto suite exit code ${code}, expected ${expectedCode} (${suiteExitKind(scenarios)})`);
  }

  // b. One entry per requested scenario, in order, and totals that count them.
  const ids = scenarios.map((s) => s.scenario_id);
  if (!sameList(ids, requested)) {
    problems.push(`mauto suite scenarios are ${list(ids)}, expected ${list(requested)}`);
  }
  if (totals.scenarios !== requested.length) {
    problems.push(`mauto suite totals.scenarios is ${totals.scenarios}, expected ${requested.length}`);
  }
  for (const key of Object.keys(totals)) {
    if (key === 'scenarios') continue;
    const counted = scenarios.filter((s) => scenarioOutcome(s) === key).length;
    if (totals[key] !== counted) {
      problems.push(`mauto suite totals.${key} is ${totals[key]}, but ${counted} scenario(s) are ${key}`);
    }
  }

  // c. Each scenario ends as its standalone run did.
  const statusOf = standalone instanceof Map ? (id) => standalone.get(id) : (id) => (standalone || {})[id];
  for (const s of scenarios) {
    const expected = standaloneOutcome(statusOf(s.scenario_id));
    if (expected === null) continue;
    const actual = scenarioOutcome(s);
    if (actual !== expected) {
      problems.push(`${s.scenario_id}: suite ${actual}, standalone run ${expected}`);
    }
  }

  // d, e. The merged reports hold exactly the scenarios that ran, in order.
  const ran = scenarios.filter((s) => scenarioOutcome(s) !== NOT_RUN).map((s) => s.scenario_id);
  if (junitXml == null) {
    problems.push(`merged JUnit report ${JSON.stringify(data.junit_path)} is missing`);
  } else {
    // <testsuite name="..."> (src/result/junit.js); <testsuites> never matches.
    const suites = [...junitXml.matchAll(/<testsuite name="([^"]*)"/g)].map((m) => m[1]);
    const opened = (junitXml.match(/<testsuite /g) || []).length;
    if (!sameList(suites, ran) || opened !== ran.length) {
      problems.push(`merged JUnit testsuites are ${list(suites)}, expected ${list(ran)}`);
    }
  }
  if (html == null) {
    problems.push(`merged HTML report ${JSON.stringify(data.html_path)} is missing`);
  } else {
    // <section class="run" ...> (src/result/html.js), one per run.
    const sections = (html.match(/<section class="run"/g) || []).length;
    if (sections !== ran.length) {
      problems.push(`merged HTML report has ${sections} run sections, expected ${ran.length}`);
    }
    for (const id of ran) {
      if (!html.includes(id)) problems.push(`merged HTML report does not name ${id}`);
    }
  }
  return problems;
}

module.exports = { suiteProblems, standaloneOutcome, readReport };
