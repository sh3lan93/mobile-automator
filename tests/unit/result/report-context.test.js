'use strict';

// report-context.js is the one reading of a result both report renderers
// share (#436, #437). junit.test.js pins how JUnit maps it; these pin the
// format-neutral classification itself.

const path = require('path');

const {
  classifyRun, stepOutcome, assertionOutcome, STEP_KINDS, ASSERTION_KINDS, runStatusFallback, runNotes, tagsOf, runName, printable, seconds, stepTime,
  stripUnsafeChars, isCallEntry, stepTree, callNodes, resultImages,
} = require('../../../src/result/report-context');

const fixture = (name) => require(path.join(__dirname, 'fixtures', `${name}.json`));
const RICH = fixture('rich');
const INCOMPLETE = fixture('incomplete');
const CALL = fixture('call');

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
    expect(run.counts).toEqual({ tests: 9, failures: 3, skipped: 3, inner: 0 });
  });

  test('the fallback is counted', () => {
    expect(classifyRun({ run_id: 'r', status: 'failed' }).counts).toEqual({ tests: 1, failures: 1, skipped: 0, inner: 0 });
    expect(classifyRun({ ...INCOMPLETE, steps_executed: [], assertion_results: [] }).counts)
      .toEqual({ tests: 1, failures: 0, skipped: 1, inner: 0 });
  });

  test('a run without a scenario id is named by its run id', () => {
    expect(runName({ run_id: 'r', scenario_id: null })).toBe('r');
    expect(classifyRun({ run_id: 'r', status: 'passed' }).name).toBe('r');
  });

  test('tolerates missing and malformed containers', () => {
    const run = classifyRun({ run_id: 'r', status: 'passed', steps_executed: 'x', assertion_results: [null, 3], crashes: {} });
    expect(run.counts).toEqual({ tests: 0, failures: 0, skipped: 0, inner: 0 });
  });
});

// A subscenario call (#454): a step whose sub_steps_executed hold ids under
// `<its id>.`, the expanded ids the loader gives the subscenario's steps.
const entry = (step_id, status = 'passed', extra = {}) => ({ step_id, status, screenshot: null, error_message: null, ...extra });
const callStep = (status, entries, extra = {}) => ({ ...entry('sign_in', status, extra), sub_steps_executed: entries });
const LOGIN = [entry('sign_in.open_login'), entry('sign_in.tap_submit', 'failed', { error_message: 'Submit not found' })];
const runOf = (...steps) => ({ run_id: 'r', status: 'failed', steps_executed: steps, assertion_results: [] });

// A tree node as stepTree builds it: the entry, its outcome as stepOutcome
// reads it, whether it is a call, whether the step's run stopped at it, and
// its own entries as nodes.
const node = (e, { stopped = false, inner = [] } = {}) => ({ entry: e, outcome: stepOutcome(e), isCall: isCallEntry(e), stopped, inner });
const callIds = (step) => callNodes(stepTree(step)).map((n) => n.entry.step_id);

describe('isCallEntry, stepTree and callNodes (#454)', () => {
  test('each entry carries its outcome, read as a top-level step\'s: only passed is green (#464)', () => {
    const step = callStep('failed', [entry('sign_in.a'), entry('sign_in.b', 'error'), entry('sign_in.c', 'PASSED')]);
    expect(stepTree(step).inner.map((n) => [n.outcome.kind, n.outcome.verdict])).toEqual([
      ['passed', null], ['error', 'failure'], ['unrecognised', 'skipped'],
    ]);
  });

  test('a step with entries under its own id is a call; the stop chain is flagged on every node', () => {
    const step = callStep('failed', LOGIN);
    expect(isCallEntry(step)).toBe(true);
    expect(stepTree(step)).toEqual({
      ...node(step, { stopped: true }),
      inner: [node(LOGIN[0]), node(LOGIN[1], { stopped: true })],
    });
    expect(callIds(step)).toEqual(['sign_in']);
  });

  test('a step that passed stopped nowhere', () => {
    const step = callStep('passed', [entry('sign_in.a'), entry('sign_in.b')]);
    const tree = stepTree(step);
    expect([tree, ...tree.inner].map((n) => n.stopped)).toEqual([false, false, false]);
  });

  test('an inline sub_steps parent (plain ids) is not a call and holds none', () => {
    const step = { ...entry('open_menu'), sub_steps_executed: [entry('open_menu_inner')] };
    expect(isCallEntry(step)).toBe(false);
    expect(callIds(step)).toEqual([]);
  });

  test('an id that only starts with the call id, without the separator, is not inside it', () => {
    expect(isCallEntry({ ...entry('sign_in'), sub_steps_executed: [entry('sign_in_inner')] })).toBe(false);
  });

  test.each([
    ['no entries', entry('sign_in')],
    ['malformed entries', { ...entry('sign_in'), sub_steps_executed: 'x' }],
    ['a non-string step id', { ...entry('sign_in'), step_id: 3, sub_steps_executed: [entry('3.x')] }],
    // The root scope is '', so an empty id must not claim root-scope entries.
    ['an empty step id', { ...entry(''), sub_steps_executed: [entry('x')] }],
    ['a missing step id', { status: 'passed', sub_steps_executed: [entry('x')] }],
  ])('%s: not a call', (_label, step) => {
    expect(isCallEntry(step)).toBe(false);
  });

  test('a call inside a call: a call node inside the outer one, which callNodes does not list again', () => {
    const nested = { ...entry('sign_in.otp', 'failed'), sub_steps_executed: [entry('sign_in.otp.type_code', 'failed')] };
    const step = callStep('failed', [entry('sign_in.open_login'), nested]);
    expect(stepTree(step).inner[1]).toEqual(node(nested, { stopped: true, inner: [node(nested.sub_steps_executed[0], { stopped: true })] }));
    expect(callIds(step)).toEqual(['sign_in']);
  });

  test('a call inside inline sub_steps, at any depth, is found', () => {
    const login = { ...entry('login', 'failed'), sub_steps_executed: [entry('login.tap', 'failed')] };
    const step = { ...entry('checkout', 'failed'), sub_steps_executed: [entry('pay'), { ...entry('confirm', 'failed'), sub_steps_executed: [login] }] };
    expect(isCallEntry(step)).toBe(false);
    expect(callIds(step)).toEqual(['login']);
  });

  // The review repro: a call c whose call c.d passed and whose step c.e
  // failed. c.d is not on the stop chain, so it is not stopped.
  test('a passed call inside a failed call is not stopped; the failing step after it is', () => {
    const cd = { ...entry('c.d'), sub_steps_executed: [entry('c.d.x')] };
    const step = { ...entry('c', 'failed'), sub_steps_executed: [cd, entry('c.e', 'failed')] };
    const tree = stepTree(step);
    expect(tree.inner.map((n) => [n.entry.step_id, n.isCall, n.stopped])).toEqual([['c.d', true, false], ['c.e', false, true]]);
    expect(tree.inner[0].inner.map((n) => n.stopped)).toEqual([false]);
    const [classified] = classifyRun(runOf(step)).steps;
    expect(classified.innerCases.map((c) => [c.step.step_id, c.call])).toEqual([['c.e', 'c']]);
  });

  // A call inside a call (#450) that failed two levels down: the inner case
  // is the deepest step, under the innermost call, with the outer step's outcome.
  test('a failed call inside a failed call: one inner case, the deepest step under the inner call', () => {
    const typeCode = entry('sign_in.verify.type_code', 'failed');
    const verify = { ...entry('sign_in.verify', 'failed'), sub_steps_executed: [typeCode] };
    const step = { ...entry('sign_in', 'failed'), sub_steps_executed: [entry('sign_in.tap_submit'), verify] };
    const tree = stepTree(step);
    expect(tree.inner.map((n) => [n.entry.step_id, n.isCall, n.stopped])).toEqual([
      ['sign_in.tap_submit', false, false], ['sign_in.verify', true, true],
    ]);
    const [classified] = classifyRun(runOf(step)).steps;
    expect(classified.innerCases).toEqual([{ step: typeCode, call: 'sign_in.verify', outcome: classified.outcome }]);
  });
});

describe('classifyRun — subscenario calls (#454)', () => {
  test('the call fixture: one inner case, the inner step the call stopped at, with the call\'s outcome', () => {
    const run = classifyRun(CALL);
    const [launch, signIn, openMenu] = run.steps;
    expect(callNodes(launch.tree)).toEqual([]);
    expect(launch.innerCases).toEqual([]);
    expect(callNodes(openMenu.tree)).toEqual([]);
    expect(openMenu.innerCases).toEqual([]);
    expect([signIn.tree.isCall, signIn.tree.stopped]).toEqual([true, true]);
    expect(signIn.tree.inner.map((n) => n.entry.step_id)).toEqual(['sign_in.open_login', 'sign_in.tap_submit']);
    expect(signIn.innerCases).toEqual([{ step: CALL.steps_executed[1].sub_steps_executed[1], call: 'sign_in', outcome: signIn.outcome }]);
    expect(run.counts).toEqual({ tests: 6, failures: 3, skipped: 0, inner: 1 });
  });

  test.each([
    ['failed', callStep('failed', LOGIN, { error_message: 'boom' }), 'failed', 'failure'],
    ['error', callStep('error', LOGIN), 'error', 'failure'],
    ['pending', callStep('passed', [entry('sign_in.open_login'), entry('sign_in.judge')], { needs_agent: true }), 'pending', 'skipped'],
  ])('call %s: one inner case with the call\'s own outcome', (_label, step, kind, verdict) => {
    // A pending call leaves the run incomplete, which adds no fallback case.
    const run = classifyRun({ ...runOf(step), status: kind === 'pending' ? 'incomplete' : 'failed' });
    const [{ outcome, innerCases }] = run.steps;
    expect(innerCases).toHaveLength(1);
    expect(innerCases[0].outcome).toBe(outcome);
    expect(innerCases[0].outcome).toMatchObject({ kind, verdict });
    expect(innerCases[0].step).toBe(step.sub_steps_executed[step.sub_steps_executed.length - 1]);
    expect(run.counts.inner).toBe(1);
    expect(run.counts.tests).toBe(2);
  });

  test.each([
    ['passed', callStep('passed', [entry('sign_in.open_login'), entry('sign_in.tap_submit')])],
    ['skipped', callStep('skipped', [entry('sign_in.open_login', 'skipped')])],
    // `optional` skipped the call for a failing inner step: still no red case.
    ['optional-skipped', callStep('skipped', LOGIN, { error_message: 'subscenario "login", sub-step sign_in.tap_submit: Submit not found' })],
    ['with an unrecognised status', callStep('weird', LOGIN)],
  ])('call %s: no inner case', (_label, step) => {
    const run = classifyRun({ ...runOf(step), status: 'passed' });
    expect(run.steps[0].innerCases).toEqual([]);
    expect(run.counts).toMatchObject({ tests: 1, failures: 0, skipped: step.status === 'passed' ? 0 : 1, inner: 0 });
  });

  test('a call that stopped inside a call inside it: the case is the deepest entry, under the innermost call', () => {
    const deepest = entry('sign_in.otp.type_code', 'failed');
    const step = callStep('failed', [entry('sign_in.open_login'), { ...entry('sign_in.otp', 'failed'), sub_steps_executed: [entry('sign_in.otp.read'), deepest] }]);
    expect(classifyRun(runOf(step)).steps[0].innerCases.map((c) => [c.step, c.call])).toEqual([[deepest, 'sign_in.otp']]);
  });

  // A call inside inline sub_steps: the step is not a call, but the call is
  // found, and a failure through it is its inner case.
  const login = (status, last) => ({ ...entry('login', status), sub_steps_executed: [entry('login.open'), entry('login.tap', last)] });
  const group = (status, subs) => ({ ...entry('checkout', status), sub_steps_executed: subs });

  test('a failed step that stopped in a call inside its inline sub_steps: one case, under that call', () => {
    const call = login('failed', 'failed');
    const step = group('failed', [entry('pay'), { ...entry('confirm', 'failed'), sub_steps_executed: [call] }]);
    const run = classifyRun(runOf(step));
    expect(callNodes(run.steps[0].tree).map((c) => [c.entry.step_id, c.stopped])).toEqual([['login', true]]);
    expect(run.steps[0].innerCases).toEqual([{ step: call.sub_steps_executed[1], call: 'login', outcome: run.steps[0].outcome }]);
    expect(run.counts).toMatchObject({ tests: 2, failures: 2, inner: 1 });
  });

  test('a failed step that stopped after a call that passed: the call is shown, not stopped, and adds no case', () => {
    const step = group('failed', [login('passed', 'passed'), entry('pay', 'failed')]);
    const run = classifyRun(runOf(step));
    expect(callNodes(run.steps[0].tree).map((c) => [c.entry.step_id, c.stopped])).toEqual([['login', false]]);
    expect(run.steps[0].innerCases).toEqual([]);
  });

  test('a passed step with a call in its sub_steps: shown, not stopped, no case', () => {
    const run = classifyRun({ ...runOf(group('passed', [login('passed', 'passed')])), status: 'passed' });
    expect(callNodes(run.steps[0].tree).map((c) => c.stopped)).toEqual([false]);
    expect(run.counts).toMatchObject({ tests: 1, failures: 0, inner: 0 });
  });

  test('resultImages names the screenshots inside a call in inline sub_steps, not the inline ones', () => {
    const call = { ...entry('login', 'failed'), sub_steps_executed: [entry('login.tap', 'failed', { screenshot: 'login.png' })] };
    const step = group('failed', [entry('pay', 'passed', { screenshot: 'pay.png' }), call]);
    expect(resultImages(runOf(step)).map(({ file }) => file)).toEqual([null, 'login.png']);
  });

  test('resultImages names the screenshots of a call\'s inner steps, right after the call\'s own', () => {
    expect(resultImages(CALL).map(({ file }) => file).filter(Boolean)).toEqual([
      'screenshots/run_20261205_130000/sign_in.png',
      'screenshots/run_20261205_130000/sign_in.tap_submit.png',
    ]);
  });

  test('resultImages leaves out an inline sub-step\'s screenshot', () => {
    const step = { ...entry('group'), sub_steps_executed: [entry('inner', 'failed', { screenshot: 'inner.png' })] };
    expect(resultImages(runOf(step)).map(({ file }) => file)).toEqual([null]);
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
