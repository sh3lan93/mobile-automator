'use strict';

// runData: the frozen `data` shape of `mauto run`'s envelope (replay R6,
// #282). The keys, their order, and the step/assertion counts — each a
// partition, so the buckets sum to the total.

const path = require('path');

const { runData, withReportPaths, RUN_DATA_KEYS } = require('../../../src/run/summary');

const ROOT = path.join(path.sep, 'tmp', 'proj');

const KEYS = [
  'run_id', 'scenario_id', 'status', 'result_path', 'duration_seconds', 'steps', 'assertions',
  'failed_step', 'failures', 'pending', 'junit_path', 'html_path', 'executor',
];

function result(over = {}) {
  return {
    run_id: 'run_20261115_120000',
    scenario_id: 'demo',
    status: 'failed',
    duration_seconds: 12.4,
    executor: { kind: 'runner' },
    measurements: { source: 'trace' },
    steps_executed: [
      { step_id: 's1', status: 'passed' },
      { step_id: 's2', status: 'failed' },
      { step_id: 's3', status: 'error' },
      { step_id: 's4', status: 'skipped' },
      { step_id: 's5', status: 'skipped', needs_agent: true },
      { step_id: 's6', status: 'passed' },
    ],
    assertion_results: [
      { assertion_id: 'a1', status: 'passed' },
      { assertion_id: 'a2', status: 'failed' },
      { assertion_id: 'a3', status: 'needs_agent', step_id: 's1', type: 'visual_state' },
    ],
    ...over,
  };
}

const build = (r = result(), extra = {}) => runData(r, {
  projectRoot: ROOT,
  resultFile: path.join(ROOT, '.mobile-automator', 'results', 'run_20261115_120000.json'),
  failedStep: 's2',
  failures: ['step s2 (tap): not found'],
  ...extra,
});

test('the keys are exactly the frozen set, in order', () => {
  expect(RUN_DATA_KEYS).toEqual(KEYS);
  expect(Object.keys(build())).toEqual(KEYS);
});

test('measurements is not part of the envelope data', () => {
  expect(build()).not.toHaveProperty('measurements');
});

test('carries the run facts, the result path relative to the root, and junit_path and html_path null by default', () => {
  expect(build()).toMatchObject({
    run_id: 'run_20261115_120000',
    scenario_id: 'demo',
    status: 'failed',
    result_path: path.join('.mobile-automator', 'results', 'run_20261115_120000.json'),
    duration_seconds: 12.4,
    failed_step: 's2',
    failures: ['step s2 (tap): not found'],
    pending: [{ assertion_id: 'a3', step_id: 's1', type: 'visual_state' }],
    junit_path: null,
    html_path: null,
    executor: { kind: 'runner' },
  });
});

test('runData names no report: a report path among its facts is ignored (withReportPaths names them)', () => {
  const d = build(result(), { junitPath: '/abs/report.xml', htmlPath: '/abs/report.html' });
  expect(d.junit_path).toBeNull();
  expect(d.html_path).toBeNull();
});

test('withReportPaths: junit_path is the path given', () => {
  expect(withReportPaths(build(), { junitPath: '/abs/report.xml' }).junit_path).toBe('/abs/report.xml');
});

test('withReportPaths: html_path is the path given (#437)', () => {
  expect(withReportPaths(build(), { htmlPath: '/abs/report.html' }).html_path).toBe('/abs/report.html');
});

test('withReportPaths keeps RUN_DATA_KEYS order and nulls a report not written', () => {
  const d = withReportPaths(build(), { junitPath: '/abs/report.xml' });
  expect(Object.keys(d)).toEqual([...RUN_DATA_KEYS]);
  expect(d.html_path).toBeNull();
});

test('steps partition steps_executed; a needs_agent step counts only under needs_agent', () => {
  const { steps } = build();
  expect(steps).toEqual({ total: 6, passed: 2, failed: 1, error: 1, skipped: 1, needs_agent: 1 });
  expect(Object.keys(steps)).toEqual(['total', 'passed', 'failed', 'error', 'skipped', 'needs_agent']);
  expect(steps.passed + steps.failed + steps.error + steps.skipped + steps.needs_agent).toBe(steps.total);
});

test('assertions partition assertion_results', () => {
  const { assertions } = build();
  expect(assertions).toEqual({ total: 3, passed: 1, failed: 1, skipped: 0, needs_agent: 1 });
  expect(Object.keys(assertions)).toEqual(['total', 'passed', 'failed', 'skipped', 'needs_agent']);
  expect(assertions.passed + assertions.failed + assertions.skipped + assertions.needs_agent).toBe(assertions.total);
});

test('an empty run counts zero everywhere, and defaults the absent fields', () => {
  const d = build(result({ steps_executed: undefined, assertion_results: undefined, duration_seconds: undefined }), {
    failedStep: undefined,
    failures: undefined,
  });
  expect(d.steps).toEqual({ total: 0, passed: 0, failed: 0, error: 0, skipped: 0, needs_agent: 0 });
  expect(d.assertions).toEqual({ total: 0, passed: 0, failed: 0, skipped: 0, needs_agent: 0 });
  expect(d.duration_seconds).toBe(0);
  expect(d.failed_step).toBeNull();
  expect(d.failures).toEqual([]);
});

// Only `passed` reads green. A status mauto does not recognise counts skipped,
// as in the JUnit and HTML reports (#470); a malformed non-object entry, which
// the reports cannot read, fails closed: error for a step, failed for an
// assertion.
test('an unrecognised or missing step status counts as skipped, as in the reports (#470)', () => {
  const { steps } = build(result({
    steps_executed: [
      { step_id: 's1', status: 'passed' },
      { step_id: 's2', status: 'weird' },
      { step_id: 's3' },
    ],
  }));
  expect(steps).toEqual({ total: 3, passed: 1, failed: 0, error: 0, skipped: 2, needs_agent: 0 });
  expect(steps.passed + steps.failed + steps.error + steps.skipped + steps.needs_agent).toBe(steps.total);
});

test('an unrecognised or missing assertion status counts as skipped, as in the reports (#470)', () => {
  const { assertions } = build(result({
    assertion_results: [
      { assertion_id: 'a1', status: 'passed' },
      { assertion_id: 'a2', status: 'weird' },
      { assertion_id: 'a3' },
    ],
  }));
  expect(assertions).toEqual({ total: 3, passed: 1, failed: 0, skipped: 2, needs_agent: 0 });
  expect(assertions.passed + assertions.failed + assertions.skipped + assertions.needs_agent).toBe(assertions.total);
});

test('a failed step flagged needs_agent counts as failed, as in the reports (#470)', () => {
  const { steps } = build(result({ steps_executed: [{ step_id: 's1', status: 'failed', needs_agent: true }] }));
  expect(steps).toEqual({ total: 1, passed: 0, failed: 1, error: 0, skipped: 0, needs_agent: 0 });
});

test('a non-object step entry stays in the total and fails closed as error', () => {
  const { steps } = build(result({ steps_executed: [{ step_id: 's1', status: 'passed' }, null, 'x', 7, ['passed']] }));
  expect(steps).toEqual({ total: 5, passed: 1, failed: 0, error: 4, skipped: 0, needs_agent: 0 });
});

test('a non-object assertion entry stays in the total and fails closed as failed', () => {
  const { assertions } = build(result({ assertion_results: [{ assertion_id: 'a1', status: 'passed' }, null, 'x'] }));
  expect(assertions).toEqual({ total: 3, passed: 1, failed: 2, skipped: 0, needs_agent: 0 });
});

// A kind the classifier gains must be placed in a count table on purpose: an
// unmapped kind throws rather than falling into some bucket.
test.each([
  ['steps_executed', 'stepOutcome', /no step count for outcome kind "novel"/],
  ['assertion_results', 'assertionOutcome', /no assertion count for outcome kind "novel"/],
])('an outcome kind missing from the %s table throws', (field, fn, message) => {
  jest.isolateModules(() => {
    jest.doMock('../../../src/result/report-context', () => ({
      ...jest.requireActual('../../../src/result/report-context'),
      [fn]: () => ({ kind: 'novel', verdict: null, message: null }),
    }));
    const { runData: isolated } = require('../../../src/run/summary');
    expect(() => isolated(result({ [field]: [{ step_id: 's1', assertion_id: 'a1', status: 'passed' }] }), {
      projectRoot: ROOT,
      resultFile: path.join(ROOT, 'r.json'),
    })).toThrow(message);
  });
  jest.dontMock('../../../src/result/report-context');
});
