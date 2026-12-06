'use strict';

const {
  e2eRetries,
  isEngineTimeout,
  runWithRetry,
  isFlaky,
  flakyMessage,
  flakyAnnotation,
} = require('../../../sample-app/scripts/lib/retry');
const { GlightError } = require('../../../sample-app/scripts/lib/glight');

const failure = (kind, message = `${kind} happened`) =>
  new GlightError(`glight run failed: ${kind}: ${message}`, {
    verb: 'run',
    args: ['run'],
    envelope: { ok: false, error: { kind, message } },
    code: 2,
  });

describe('e2eRetries', () => {
  test('absent, blank or "0" means no retry', () => {
    expect(e2eRetries({})).toBe(0);
    expect(e2eRetries({ E2E_RETRIES: '' })).toBe(0);
    expect(e2eRetries({ E2E_RETRIES: '0' })).toBe(0);
  });

  test('"1" means one retry', () => {
    expect(e2eRetries({ E2E_RETRIES: '1' })).toBe(1);
    expect(e2eRetries({ E2E_RETRIES: ' 1 ' })).toBe(1);
  });

  test.each(['2', '-1', 'yes', '1.0', 'true', '01x'])('rejects %s, naming the accepted values', (v) => {
    expect(() => e2eRetries({ E2E_RETRIES: v })).toThrow(/E2E_RETRIES must be 0 or 1/);
  });
});

describe('isEngineTimeout', () => {
  test('true only for a glight failure whose envelope error kind is timeout', () => {
    expect(isEngineTimeout(failure('timeout'))).toBe(true);
    expect(isEngineTimeout(failure('device'))).toBe(false);
    expect(isEngineTimeout(failure('environment'))).toBe(false);
  });

  test('reads the kind, never the message', () => {
    expect(isEngineTimeout(failure('device', 'the engine did not answer in time: timeout'))).toBe(false);
    expect(isEngineTimeout(new Error('timeout: no envelope'))).toBe(false);
    expect(isEngineTimeout(null)).toBe(false);
  });
});

describe('runWithRetry', () => {
  function harness(results) {
    const calls = [];
    const attempt = jest.fn(async (n) => {
      calls.push(`attempt ${n}`);
      const r = results[n - 1];
      if (r instanceof Error) throw r;
      return r;
    });
    const beforeRetry = jest.fn(async () => {
      calls.push('session end');
    });
    const log = jest.fn();
    return { attempt, beforeRetry, log, calls };
  }

  test('a first attempt that answers is returned with no retry', async () => {
    const h = harness([{ status: 'passed' }]);
    await expect(runWithRetry({ retries: 1, ...h })).resolves.toEqual({ data: { status: 'passed' }, firstError: null });
    expect(h.calls).toEqual(['attempt 1']);
  });

  test('an engine timeout is retried once, after the session is ended, and the first error is kept', async () => {
    const first = failure('timeout', 'the device engine did not answer in time');
    const h = harness([first, { status: 'passed' }]);
    const out = await runWithRetry({ retries: 1, ...h });
    expect(out).toEqual({ data: { status: 'passed' }, firstError: first.message });
    expect(h.calls).toEqual(['attempt 1', 'session end', 'attempt 2']);
    expect(h.log.mock.calls.join('\n')).toContain(first.message);
  });

  test('a session end that fails is logged and the retry still runs', async () => {
    const h = harness([failure('timeout'), { status: 'passed' }]);
    h.beforeRetry.mockRejectedValueOnce(new Error('daemon gone'));
    const out = await runWithRetry({ retries: 1, ...h });
    expect(out.data).toEqual({ status: 'passed' });
    expect(h.log.mock.calls.join('\n')).toContain('daemon gone');
  });

  test('a retry that fails again throws the retry error, carrying the first one', async () => {
    const first = failure('timeout', 'first');
    const second = failure('timeout', 'second');
    const h = harness([first, second]);
    const err = await runWithRetry({ retries: 1, ...h }).catch((e) => e);
    expect(err).toBe(second);
    expect(err.firstError).toBe(first.message);
    expect(h.attempt).toHaveBeenCalledTimes(2);
  });

  test.each(['device', 'environment', 'invalid_input'])('a %s failure is never retried', async (kind) => {
    const err = failure(kind);
    const h = harness([err, { status: 'passed' }]);
    await expect(runWithRetry({ retries: 1, ...h })).rejects.toBe(err);
    expect(h.calls).toEqual(['attempt 1']);
  });

  test('a non-glight error (no envelope) is never retried', async () => {
    const err = new Error('glight run answered junit_path null');
    const h = harness([err, { status: 'passed' }]);
    await expect(runWithRetry({ retries: 1, ...h })).rejects.toBe(err);
    expect(h.calls).toEqual(['attempt 1']);
  });

  test('with retries 0 an engine timeout is not retried', async () => {
    const err = failure('timeout');
    const h = harness([err, { status: 'passed' }]);
    await expect(runWithRetry({ retries: 0, ...h })).rejects.toBe(err);
    expect(h.calls).toEqual(['attempt 1']);
  });
});

describe('flaky reporting', () => {
  test('a pass or xfail after a retry is flaky; a first-attempt result or a failure is not', () => {
    expect(isFlaky('pass', 'timeout: x')).toBe(true);
    expect(isFlaky('xfail', 'timeout: x')).toBe(true);
    expect(isFlaky('fail', 'timeout: x')).toBe(false);
    expect(isFlaky('xpass', 'timeout: x')).toBe(false);
    expect(isFlaky('pass', null)).toBe(false);
  });

  test('the summary line says FLAKY right after the outcome', () => {
    expect(flakyMessage('smoke_nav: PASS', 'smoke_nav')).toBe(
      'smoke_nav: PASS FLAKY (passed on retry after an engine timeout)'
    );
    expect(flakyMessage('smoke_nav: XFAIL (known failure of assertions a, #415)', 'smoke_nav')).toBe(
      'smoke_nav: XFAIL FLAKY (passed on retry after an engine timeout) (known failure of assertions a, #415)'
    );
  });

  test('the annotation is a warning with a comma-free title and an escaped message', () => {
    const a = flakyAnnotation('smoke_nav', 'glight run failed: timeout: 50%\nmore');
    expect(a).toMatch(/^::warning title=[^,:]+::smoke_nav: /);
    expect(a).toContain('50%25%0Amore');
    expect(a.split('\n')).toHaveLength(1);
  });
});
