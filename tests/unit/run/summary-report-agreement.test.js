'use strict';

// The `glight run` envelope's counts (src/run/summary.js) and the reports
// (report-context.js's classifyRun, rendered by src/result/junit.js) read the
// same result. They must never disagree on what failed and what is skipped
// (#470): one fixture holds an entry of every kind, steps and assertions, and
// is read through all three paths.

const path = require('path');

const { runData } = require('../../../src/run/summary');
const { classifyRun, stepOutcome, assertionOutcome } = require('../../../src/result/report-context');
const { toJUnit } = require('../../../src/result/junit');
const { parseXml, findAll } = require('../../helpers/parse-xml');

const ROOT = path.join(path.sep, 'tmp', 'proj');

const STEPS = [
  { step_id: 's_passed', status: 'passed' },
  { step_id: 's_failed', status: 'failed' },
  { step_id: 's_error', status: 'error' },
  { step_id: 's_skipped', status: 'skipped' },
  { step_id: 's_needs_agent', status: 'skipped', needs_agent: true },
  { step_id: 's_failed_needs_agent', status: 'failed', needs_agent: true },
  { step_id: 's_unrecognised', status: 'weird' },
  { step_id: 's_missing' },
];

const ASSERTIONS = [
  { assertion_id: 'a_passed', status: 'passed' },
  { assertion_id: 'a_failed', status: 'failed' },
  { assertion_id: 'a_needs_agent', status: 'needs_agent', type: 'visual_state' },
  { assertion_id: 'a_unrecognised', status: 'weird' },
  { assertion_id: 'a_missing' },
];

// `status: 'error'` with failing entries recorded: classifyRun adds no
// run-status fallback, so every report case is one of the entries above.
const result = (steps = STEPS, assertions = ASSERTIONS) => ({
  run_id: 'run_20261205_120000',
  scenario_id: 'agreement',
  status: 'error',
  duration_seconds: 1,
  executor: { kind: 'runner' },
  steps_executed: steps,
  assertion_results: assertions,
  summary: 'x',
});

const envelope = (r) => runData(r, { projectRoot: ROOT, resultFile: path.join(ROOT, 'r.json') });

// How a count bucket reads, in the reports' terms: 'failure', 'skipped' or
// null (green).
const VERDICT_OF_BUCKET = {
  passed: null, failed: 'failure', error: 'failure', skipped: 'skipped', needs_agent: 'skipped',
};

// The one bucket a single-entry count puts its entry in.
const bucketOf = (counts) => {
  const hit = Object.keys(VERDICT_OF_BUCKET).filter((b) => counts[b] === 1);
  expect(hit).toHaveLength(1);
  return hit[0];
};

// The JUnit testcase's verdict: <failure>, <skipped>, or neither.
const caseVerdict = (testcase) => {
  if (testcase.children.some((c) => c.name === 'failure')) return 'failure';
  if (testcase.children.some((c) => c.name === 'skipped')) return 'skipped';
  return null;
};

const junitCases = (r) => {
  const [suite] = findAll(parseXml(toJUnit([r]).xml), 'testsuite');
  return new Map(suite.children.filter((c) => c.name === 'testcase').map((c) => [c.attrs.name, c]));
};

test('the fixture adds no run-status fallback, so the report counts only the entries', () => {
  expect(classifyRun(result()).fallback).toBeNull();
});

test('the envelope and the reports agree on the failure and skipped totals', () => {
  const r = result();
  const { steps, assertions } = envelope(r);
  const report = classifyRun(r).counts;
  const junit = toJUnit([r]);

  const failures = steps.failed + steps.error + assertions.failed;
  const skipped = steps.skipped + steps.needs_agent + assertions.skipped + assertions.needs_agent;
  const passed = steps.passed + assertions.passed;

  expect(failures).toBe(report.failures);
  expect(skipped).toBe(report.skipped);
  expect(failures + skipped + passed).toBe(report.tests);
  expect(junit.failures).toBe(report.failures);
  expect(junit.skipped).toBe(report.skipped);
  expect(junit.tests).toBe(report.tests);
});

describe('each step: its envelope bucket reads as its report verdict', () => {
  test.each(STEPS.map((s) => [s.step_id, s]))('%s', (id, step) => {
    const r = result([step], []);
    const verdict = VERDICT_OF_BUCKET[bucketOf(envelope(r).steps)];
    expect(verdict).toBe(stepOutcome(step).verdict);
    expect(caseVerdict(junitCases(result()).get(`step: ${id}`))).toBe(verdict);
  });
});

describe('each assertion: its envelope bucket reads as its report verdict', () => {
  test.each(ASSERTIONS.map((a) => [a.assertion_id, a]))('%s', (id, assertion) => {
    const r = result([], [assertion]);
    const verdict = VERDICT_OF_BUCKET[bucketOf(envelope(r).assertions)];
    expect(verdict).toBe(assertionOutcome(assertion).verdict);
    expect(caseVerdict(junitCases(result()).get(id))).toBe(verdict);
  });
});

// Subscenario calls (#454): the envelope counts step records and is frozen,
// so a call is one step there; the reports add one case for the inner step a
// failed or pending call stopped at. Per call, the verdicts still agree, and
// the reports' totals are the envelope's plus counts.inner.
describe('subscenario calls: the envelope and the reports agree, inner cases on top', () => {
  const entry = (step_id, status = 'passed', extra = {}) => ({ step_id, status, screenshot: null, error_message: null, ...extra });
  const inner = (id, last) => [entry(`${id}.open`), entry(`${id}.act`, last)];
  const CALLS = [
    { ...entry('c_failed', 'failed'), sub_steps_executed: inner('c_failed', 'failed') },
    { ...entry('c_error', 'error'), sub_steps_executed: inner('c_error', 'error') },
    { ...entry('c_pending', 'passed', { needs_agent: true }), sub_steps_executed: inner('c_pending', 'passed') },
    { ...entry('c_passed'), sub_steps_executed: inner('c_passed', 'passed') },
    { ...entry('c_optional_skipped', 'skipped', { error_message: 'sub-step c_optional_skipped.act: x' }), sub_steps_executed: inner('c_optional_skipped', 'failed') },
  ];

  test.each(CALLS.map((c) => [c.step_id, c]))('%s: its envelope bucket reads as its report verdict', (id, call) => {
    const r = result([call], []);
    const verdict = VERDICT_OF_BUCKET[bucketOf(envelope(r).steps)];
    expect(verdict).toBe(stepOutcome(call).verdict);
    expect(caseVerdict(junitCases(result(CALLS, ASSERTIONS)).get(`step: ${id}`))).toBe(verdict);
  });

  test('the report totals are the envelope totals plus the inner cases', () => {
    const r = result([...STEPS, ...CALLS], ASSERTIONS);
    const { steps, assertions } = envelope(r);
    const run = classifyRun(r);
    const innerCases = run.steps.flatMap((s) => s.innerCases);
    const innerOf = (verdict) => innerCases.filter((c) => c.outcome.verdict === verdict).length;

    expect(run.fallback).toBeNull();
    expect(run.counts.inner).toBe(3);
    expect(innerCases.map((c) => c.call)).toEqual(['c_failed', 'c_error', 'c_pending']);
    expect(run.counts.tests).toBe(steps.total + assertions.total + run.counts.inner);
    expect(run.counts.failures).toBe(steps.failed + steps.error + assertions.failed + innerOf('failure'));
    expect(run.counts.skipped)
      .toBe(steps.skipped + steps.needs_agent + assertions.skipped + assertions.needs_agent + innerOf('skipped'));
    expect(toJUnit([r])).toMatchObject({ tests: run.counts.tests, failures: run.counts.failures, skipped: run.counts.skipped });
  });
});
