'use strict';

// renderRunHuman: `glight run --human` (replay R6, #282). A run envelope reads
// as a summary. Only handleRun's envelopes reach it (src/cli.js attaches it at
// the run call site); everything else takes the generic render there.

const { ok, fail } = require('../../../src/output/envelope');
const { renderRunHuman } = require('../../../src/output/run-human');

function data(over = {}) {
  return {
    run_id: 'run_20261115_120000',
    scenario_id: 'demo',
    status: 'passed',
    result_path: '.mobile-automator/results/run_20261115_120000.json',
    duration_seconds: 12.43,
    steps: { total: 2, passed: 2, failed: 0, error: 0, skipped: 0, needs_agent: 0 },
    assertions: { total: 1, passed: 1, failed: 0, skipped: 0, needs_agent: 0 },
    failed_step: null,
    failures: [],
    pending: [],
    junit_path: null,
    html_path: null,
    executor: { kind: 'runner' },
    ...over,
  };
}

test('a passed run: the headline, the counts and the result; empty sections omitted', () => {
  expect(renderRunHuman(ok(data()))).toBe([
    'run run_20261115_120000 (demo): passed in 12.4s',
    'steps: 2 total, 2 passed, 0 failed, 0 error, 0 skipped, 0 needs agent',
    'assertions: 1 total, 1 passed, 0 failed, 0 skipped, 0 needs agent',
    'result: .mobile-automator/results/run_20261115_120000.json',
  ].join('\n'));
});

test('a failed run: the error line first, then the failed step, failures, junit, html and hint', () => {
  const envelope = fail('test_failed', 'run run_20261115_120000 failed', 'See data.failures.', data({
    status: 'failed',
    steps: { total: 5, passed: 4, failed: 1, error: 0, skipped: 0, needs_agent: 0 },
    failed_step: 'tap_more',
    failures: ['step tap_more (tap): not found', 'assertion a1: nope'],
    junit_path: '/abs/report.xml',
    html_path: '/abs/report.html',
  }));
  expect(renderRunHuman(envelope)).toBe([
    'error [test_failed]: run run_20261115_120000 failed',
    'run run_20261115_120000 (demo): failed in 12.4s',
    'steps: 5 total, 4 passed, 1 failed, 0 error, 0 skipped, 0 needs agent',
    'assertions: 1 total, 1 passed, 0 failed, 0 skipped, 0 needs agent',
    'failed step: tap_more',
    'failures:',
    '  - step tap_more (tap): not found',
    '  - assertion a1: nope',
    'result: .mobile-automator/results/run_20261115_120000.json',
    'junit: /abs/report.xml',
    'html: /abs/report.html',
    'hint: See data.failures.',
  ].join('\n'));
});

test('a run the engine timed out on never says the app failed (#387)', () => {
  const envelope = fail('timeout', 'run run_20261115_120000 has no verdict: the device engine did not answer in time', 'See data.failures.', data({
    status: 'failed',
    steps: { total: 2, passed: 1, failed: 0, error: 1, skipped: 0, needs_agent: 0 },
    failed_step: 'tap_more',
    failures: ['step tap_more (tap): no answer'],
  }));
  expect(renderRunHuman(envelope)).toBe([
    'error [timeout]: run run_20261115_120000 has no verdict: the device engine did not answer in time',
    'run run_20261115_120000 (demo): no verdict in 12.4s (recorded as failed)',
    'steps: 2 total, 1 passed, 0 failed, 1 error, 0 skipped, 0 needs agent',
    'assertions: 1 total, 1 passed, 0 failed, 0 skipped, 0 needs agent',
    'stopped at step: tap_more',
    'engine timeouts:',
    '  - step tap_more (tap): no answer',
    'result: .mobile-automator/results/run_20261115_120000.json',
    'hint: See data.failures.',
  ].join('\n'));
});

test('an incomplete run lists what is pending', () => {
  const envelope = fail('incomplete', 'run run_20261115_120000 incomplete: 2 assertion(s) need agent judgment', 'do this\nthen that', data({
    status: 'incomplete',
    assertions: { total: 4, passed: 1, failed: 0, skipped: 1, needs_agent: 2 },
    pending: [
      { assertion_id: 'a2', step_id: 'step_x', type: 'visual_appearance' },
      { assertion_id: 'a3', step_id: null, type: null },
    ],
  }));
  const out = renderRunHuman(envelope);
  expect(out).toContain('assertions: 4 total, 1 passed, 0 failed, 1 skipped, 2 needs agent');
  expect(out).toContain('pending:\n  - a2 (visual_appearance, after step_x)\n  - a3');
  expect(out.endsWith('hint: do this\nthen that')).toBe(true);
  expect(out).not.toContain('failures:');
});

test('device-sourced control characters never reach the terminal (#349)', () => {
  const envelope = fail('test_failed', 'boom\u001b[2J', 'h\u0007', data({
    status: 'failed',
    scenario_id: 'demo\u001b]0;pwned\u0007',
    failures: ['step t (tap): not found "\u001b[31mX\u009b"'],
  }));
  const out = renderRunHuman(envelope);
  // eslint-disable-next-line no-control-regex -- matching control chars is the point
  expect(out).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  expect(out.split('\n').length).toBeGreaterThan(3);
});

// #438: the one duration format `glight run --human` and `glight suite --human`
// share: seconds to one decimal, anything not a number as 0s.
describe('secondsOf', () => {
  const { secondsOf } = require('../../../src/output/run-human');
  test.each([
    [12.34, '12.3s'], [0.05, '0.1s'], [2, '2s'], [null, '0s'], ['x', '0s'],
  ])('%j reads %s', (value, text) => {
    expect(secondsOf(value)).toBe(text);
  });
});
