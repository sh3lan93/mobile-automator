'use strict';

// The `data` of every `glight suite` envelope (#438), frozen like `glight run`'s
// RUN_DATA_KEYS: a CI job parses it, so a key is never added, dropped or
// renamed without a deliberate change here. And the exit kind a suite ends
// with, combined across its scenarios.

const {
  SUITE_DATA_KEYS, suiteData, suiteExitKind, scenarioOutcome, totalsSentence,
} = require('../../../src/run/suite/summary');
const { REPORTS } = require('../../../src/result/reports');

const entry = (over = {}) => ({
  scenario_id: 's', file: 's.json', run_id: 'run_20261205_100000', status: 'passed',
  result_path: '.mobile-automator/results/run_20261205_100000.json', error_kind: null, ...over,
});
const notRun = (id) => entry({ scenario_id: id, run_id: null, status: 'not_run', result_path: null });

test('SUITE_DATA_KEYS is frozen to exactly these keys, in this order', () => {
  expect(SUITE_DATA_KEYS).toEqual(['status', 'duration_seconds', 'totals', 'scenarios', 'junit_path', 'html_path']);
  expect(Object.isFrozen(SUITE_DATA_KEYS)).toBe(true);
});

test('every report the registry knows has its data key in SUITE_DATA_KEYS', () => {
  for (const { dataKey } of REPORTS) expect(SUITE_DATA_KEYS).toContain(dataKey);
});

test('suiteData lays out the keys, the totals and each scenario\'s keys in their frozen order', () => {
  const scenarios = [
    entry({ scenario_id: 'a' }),
    entry({ scenario_id: 'b', status: 'failed', error_kind: 'test_failed' }),
    entry({ scenario_id: 'c', status: 'incomplete', error_kind: 'incomplete' }),
    entry({ scenario_id: 'd', status: 'error', error_kind: 'timeout' }),
    notRun('e'),
  ];
  const data = suiteData(scenarios, { durationSeconds: 4.5, junitPath: '/r.xml' });
  expect(Object.keys(data)).toEqual([...SUITE_DATA_KEYS]);
  expect(data).toEqual({
    status: 'failed',
    duration_seconds: 4.5,
    totals: { scenarios: 5, passed: 1, failed: 1, incomplete: 1, no_verdict: 1, not_run: 1 },
    scenarios,
    junit_path: '/r.xml',
    html_path: null,
  });
  expect(Object.keys(data.totals)).toEqual(['scenarios', 'passed', 'failed', 'incomplete', 'no_verdict', 'not_run']);
  for (const s of data.scenarios) {
    expect(Object.keys(s)).toEqual(['scenario_id', 'file', 'run_id', 'status', 'result_path', 'error_kind']);
  }
});

test('suiteData keeps only the frozen keys of each scenario entry', () => {
  const data = suiteData([{ ...entry(), extra: 1 }], { durationSeconds: 1 });
  expect(Object.keys(data.scenarios[0])).toEqual(['scenario_id', 'file', 'run_id', 'status', 'result_path', 'error_kind']);
});

// failed (6) > no verdict (2) > incomplete (7) > ok (0).
test.each([
  [[], 'ok', 'passed'],
  [[null, null], 'ok', 'passed'],
  [[null, 'incomplete'], 'incomplete', 'incomplete'],
  [['incomplete', 'timeout'], 'timeout', 'no_verdict'],
  [['timeout', 'incomplete', null], 'timeout', 'no_verdict'],
  [['incomplete', 'timeout', 'test_failed'], 'test_failed', 'failed'],
  [['test_failed', null], 'test_failed', 'failed'],
])('scenarios ending %j: the suite ends %s with status %s', (kinds, kind, status) => {
  const scenarios = kinds.map((k, i) => entry({ scenario_id: `s${i}`, error_kind: k }));
  expect(suiteExitKind(scenarios)).toBe(kind);
  expect(suiteData(scenarios, { durationSeconds: 0 }).status).toBe(status);
});

test('scenarios not run do not change the exit kind', () => {
  expect(suiteExitKind([entry(), notRun('b')])).toBe('ok');
});

test('a kind the combination does not know fails closed, as a failure', () => {
  expect(suiteExitKind([entry({ error_kind: 'environment' }), entry({ error_kind: 'timeout' })])).toBe('test_failed');
});

// The one place a scenario's outcome is derived (#438): the totals, the suite
// status, the --human row and the totals sentence all read it. An entry's
// `status` stays its result file's: a timed-out run is `failed` there, and
// `no_verdict` here.
test.each([
  [{ status: 'passed', error_kind: null }, 'passed'],
  [{ status: 'failed', error_kind: 'test_failed' }, 'failed'],
  [{ status: 'error', error_kind: 'test_failed' }, 'failed'],
  [{ status: 'incomplete', error_kind: 'incomplete' }, 'incomplete'],
  [{ status: 'failed', error_kind: 'timeout' }, 'no_verdict'],
  [{ status: 'not_run', error_kind: null }, 'not_run'],
  [{ status: 'failed', error_kind: 'environment' }, 'failed'],
  [{ status: 'passed', error_kind: 'constructor' }, 'failed'],
])('scenarioOutcome(%j) is %s', (over, outcome) => {
  expect(scenarioOutcome(entry(over))).toBe(outcome);
});

test('the totals count each entry under its scenarioOutcome', () => {
  const scenarios = [
    entry({ status: 'failed', error_kind: 'timeout' }),
    entry({ status: 'passed', error_kind: 'environment' }),
    notRun('c'),
  ];
  expect(suiteData(scenarios, { durationSeconds: 0 }).totals)
    .toEqual({ scenarios: 3, passed: 0, failed: 1, incomplete: 0, no_verdict: 1, not_run: 1 });
});

test('totalsSentence: the count of scenarios, then each outcome in TOTALS_KEYS order, in words', () => {
  expect(totalsSentence({ scenarios: 5, passed: 1, failed: 1, incomplete: 1, no_verdict: 1, not_run: 1 }))
    .toBe('5 scenarios, 1 passed, 1 failed, 1 incomplete, 1 no verdict, 1 not run');
});
