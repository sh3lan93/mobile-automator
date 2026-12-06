'use strict';

// `glight suite --human` (#438).

const { renderSuiteHuman } = require('../../../src/output/suite-human');
const { ok, fail } = require('../../../src/output/envelope');

const data = (over = {}) => ({
  status: 'no_verdict',
  duration_seconds: 12.34,
  totals: { scenarios: 3, passed: 1, failed: 0, incomplete: 0, no_verdict: 1, not_run: 1 },
  scenarios: [
    { scenario_id: 'a', file: 'flows/a.json', run_id: 'run_1', status: 'passed', result_path: 'r/run_1.json', error_kind: null },
    { scenario_id: 'b', file: 'flows/b.json', run_id: 'run_2', status: 'error', result_path: 'r/run_2.json', error_kind: 'timeout' },
    { scenario_id: 'c', file: 'flows/c.json', run_id: null, status: 'not_run', result_path: null, error_kind: null },
  ],
  junit_path: '/out/r.xml',
  html_path: null,
  ...over,
});

test('a stopped suite: the error, the totals, one row per scenario, the report and the hint', () => {
  const text = renderSuiteHuman(fail('timeout', 'suite no_verdict: ...', 'See data.scenarios.', data()));
  expect(text.split('\n')).toEqual([
    'error [timeout]: suite no_verdict: ...',
    'suite no_verdict in 12.3s: 3 scenarios, 1 passed, 0 failed, 0 incomplete, 1 no verdict, 1 not run',
    '  passed      a  run_1  r/run_1.json',
    '  no verdict  b  run_2  r/run_2.json',
    '  not run     c  flows/c.json',
    'junit: /out/r.xml',
    'hint: See data.scenarios.',
  ]);
});

test('a row reads the scenario\'s outcome, not its result status: an unknown kind fails closed', () => {
  const odd = data({ scenarios: [{ ...data().scenarios[0], status: 'passed', error_kind: 'environment' }] });
  expect(renderSuiteHuman(ok(odd)).split('\n')[1]).toBe('  failed  a  run_1  r/run_1.json');
});

test('a passing suite has no error line', () => {
  const text = renderSuiteHuman(ok(data({ status: 'passed', scenarios: [data().scenarios[0]] })));
  expect(text).toMatch(/^suite passed in /);
});

test('control characters in an id never reach the terminal (#349)', () => {
  const evil = data({ scenarios: [{ ...data().scenarios[0], scenario_id: 'a\u001b[2J' }] });
  expect(renderSuiteHuman(ok(evil))).not.toContain('\u001b');
});
