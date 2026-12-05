'use strict';

// report-context.js is the one reading of a result both report renderers
// share (#436, #437). junit.test.js pins how JUnit maps it; these pin the
// format-neutral classification itself.

const path = require('path');

const {
  classifyRun, stepOutcome, assertionOutcome, STEP_KINDS, ASSERTION_KINDS, runStatusFallback, runNotes, tagsOf, runName, printable, seconds, stepTime,
  stripUnsafeChars,
} = require('../../../src/result/report-context');

const fixture = (name) => require(path.join(__dirname, 'fixtures', `${name}.json`));
const RICH = fixture('rich');
const INCOMPLETE = fixture('incomplete');

// Each table reaches every kind its outcome exports, and only those.
const kindsReached = (cases) => [...new Set(cases.map(([, kind]) => kind))].sort();

describe('stepOutcome', () => {
  const cases = [
    [{ step_id: 's', status: 'passed' }, 'passed', null],
    [{ step_id: 's', status: 'failed', error_message: 'boom' }, 'failed', 'failure'],
    [{ step_id: 's', status: 'error' }, 'error', 'failure'],
    [{ step_id: 's', status: 'skipped' }, 'skipped', 'skipped'],
    [{ step_id: 's', status: 'passed', needs_agent: true }, 'pending', 'skipped'],
    [{ step_id: 's', status: 'PASSED' }, 'unrecognised', 'skipped'],
    [{ step_id: 's' }, 'unrecognised', 'skipped'],
  ];
  test.each(cases)('%j is %s, counted %s', (step, kind, verdict) => {
    expect(stepOutcome(step)).toMatchObject({ kind, verdict });
  });

  test('the cases reach every exported STEP_KINDS kind', () => {
    expect(kindsReached(cases)).toEqual(Object.values(STEP_KINDS).sort());
  });

  test('a failing step is a failure even when it also needs an agent', () => {
    expect(stepOutcome({ step_id: 's', status: 'failed', needs_agent: true }).kind).toBe('failed');
  });

  test('messages name the step, and a failure prefers its error message', () => {
    expect(stepOutcome({ step_id: 's', status: 'failed', error_message: 'boom' }).message).toBe('boom');
    expect(stepOutcome({ step_id: 's', status: 'error' }).message).toBe('step s error');
    expect(stepOutcome({ step_id: 's', status: 'odd' }).message).toBe('step s has an unrecognised status (odd)');
  });
});

describe('assertionOutcome', () => {
  const cases = [
    [{ assertion_id: 'a', status: 'passed' }, 'passed', null],
    [{ assertion_id: 'a', status: 'failed' }, 'failed', 'failure'],
    [{ assertion_id: 'a', status: 'needs_agent', type: 'visual_state' }, 'pending', 'skipped'],
    // Never passed: counted skipped, like a step's (#464).
    [{ assertion_id: 'a', status: 'odd' }, 'unrecognised', 'skipped'],
  ];
  test.each(cases)('%j is %s, counted %s', (assertion, kind, verdict) => {
    expect(assertionOutcome(assertion)).toMatchObject({ kind, verdict });
  });

  test('the cases reach every exported ASSERTION_KINDS kind', () => {
    expect(kindsReached(cases)).toEqual(Object.values(ASSERTION_KINDS).sort());
  });

  test('a pending assertion names its type', () => {
    expect(assertionOutcome({ assertion_id: 'a', status: 'needs_agent', type: 'visual_state' }).message)
      .toBe('a needs agent judgment (visual_state)');
  });
});

describe('runStatusFallback — red never renders green', () => {
  const passed = { kind: 'passed', verdict: null };
  const failed = { kind: 'failed', verdict: 'failure' };
  const pending = { kind: 'pending', verdict: 'skipped' };
  const skipped = { kind: 'skipped', verdict: 'skipped' };

  test.each(['failed', 'error', 'FAILED', undefined])('status %s with nothing failing becomes a failure', (status) => {
    const fallback = runStatusFallback({ status, summary: 'why' }, [passed, skipped]);
    expect(fallback).toMatchObject({ kind: 'failed', verdict: 'failure', detail: 'why' });
    expect(fallback.message).toContain(`result status is ${status}`);
  });

  test('a red status with a failure recorded needs no fallback', () => {
    expect(runStatusFallback({ status: 'failed' }, [failed])).toBeNull();
  });

  test('incomplete with nothing pending becomes pending; a skipped step does not stand in', () => {
    expect(runStatusFallback({ status: 'incomplete' }, [passed, skipped])).toMatchObject({ kind: 'pending', verdict: 'skipped' });
    expect(runStatusFallback({ status: 'incomplete' }, [pending])).toBeNull();
    expect(runStatusFallback({ status: 'incomplete' }, [failed])).toBeNull();
  });

  test('passed needs none', () => {
    expect(runStatusFallback({ status: 'passed' }, [])).toBeNull();
  });
});

describe('runNotes', () => {
  const result = {
    crashes: [{ step_id: 'a', crash_id: 'c1' }, { step_id: null, crash_id: 'c2' }, 'junk'],
    observations: [{ step_id: 'a', message: 'o1' }, { step_id: 'gone', message: 'o2' }],
  };

  test('hands a step its crashes then observations, once; the rest stay unclaimed', () => {
    const notes = runNotes(result, new Set(['a']));
    expect(notes.forStep('a').map((n) => [n.kind, n.entry.crash_id || n.entry.message])).toEqual([['crash', 'c1'], ['observation', 'o1']]);
    expect(notes.forStep('a')).toEqual([]);
    expect(notes.rest().map((n) => n.entry.crash_id || n.entry.message)).toEqual(['c2', 'o2']);
  });
});

describe('classifyRun', () => {
  test('the rich fixture: every step and assertion, notes on the first step naming them, counts', () => {
    const run = classifyRun(RICH);
    expect(run.name).toBe('checkout_rich');
    expect(run.steps.map((s) => s.outcome.kind)).toEqual(['passed', 'passed', 'skipped', 'pending', 'failed', 'error']);
    expect(run.assertions.map((a) => a.outcome.kind)).toEqual(['passed', 'failed', 'pending']);
    expect(run.fallback).toBeNull();
    expect(run.steps[1].notes.map((n) => n.kind)).toEqual(['observation']);
    expect(run.steps[4].notes.map((n) => n.entry.crash_id)).toEqual(['crash-0001']);
    expect(run.rest.map((n) => n.kind)).toEqual(['crash', 'observation', 'observation']);
    expect(run.counts).toEqual({ tests: 9, failures: 3, skipped: 3 });
  });

  test('the fallback is counted', () => {
    expect(classifyRun({ run_id: 'r', status: 'failed' }).counts).toEqual({ tests: 1, failures: 1, skipped: 0 });
    expect(classifyRun({ ...INCOMPLETE, steps_executed: [], assertion_results: [] }).counts)
      .toEqual({ tests: 1, failures: 0, skipped: 1 });
  });

  test('a run without a scenario id is named by its run id', () => {
    expect(runName({ run_id: 'r', scenario_id: null })).toBe('r');
    expect(classifyRun({ run_id: 'r', status: 'passed' }).name).toBe('r');
  });

  test('tolerates missing and malformed containers', () => {
    const run = classifyRun({ run_id: 'r', status: 'passed', steps_executed: 'x', assertion_results: [null, 3], crashes: {} });
    expect(run.counts).toEqual({ tests: 0, failures: 0, skipped: 0 });
  });
});

describe('value helpers', () => {
  test('tagsOf keeps non-empty strings only', () => {
    expect(tagsOf({ tags: ['a', '', null, 3, 'b'] })).toEqual(['a', 'b']);
    expect(tagsOf({})).toEqual([]);
  });

  test('printable', () => {
    expect([0, false, 'x'].every(printable)).toBe(true);
    expect([null, undefined, '', {}, []].some(printable)).toBe(false);
  });

  test('seconds and stepTime', () => {
    expect(seconds(50.50000000001)).toBe('50.5');
    expect(seconds('x')).toBe('0');
    expect(stepTime({ step_duration_ms: 1500 })).toBe('1.5');
    expect(stepTime({ step_duration_ms: -1 })).toBeNull();
  });

  test('stripUnsafeChars drops what no report may carry and keeps tab, LF, CR', () => {
    expect(stripUnsafeChars('a\u0000\u0007b\t\n\r￾￿\uD800c')).toBe('ab\t\n\rc');
    expect(stripUnsafeChars('😀')).toBe('😀');
  });
});
