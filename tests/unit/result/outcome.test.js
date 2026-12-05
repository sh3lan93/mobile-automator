'use strict';

const {
  isPassedStep,
  isSkippedStep,
  isPassedAssertion,
  isFailedStep,
  isErroredStep,
  isFailingStep,
  isFailingAssertion,
  isPendingAssertion,
  isPendingStep,
  deriveRunStatus,
  stoppedSubStep,
  stopPath,
  deepestStop,
} = require('../../../src/result/outcome');
const { toJUnit } = require('../../../src/result/junit');
const { parseXml, findAll } = require('../../helpers/parse-xml');

const step = (status) => ({ step_id: 's', status });
const assertion = (status) => ({ assertion_id: 'a', step_id: 's', status });

describe('outcome predicates (#296)', () => {
  test.each([
    ['failed', true, false, true],
    ['error', false, true, true],
    ['passed', false, false, false],
    ['skipped', false, false, false],
    [undefined, false, false, false],
  ])('a %s step: failed=%s errored=%s failing=%s', (status, failed, errored, failing) => {
    expect(isFailedStep(step(status))).toBe(failed);
    expect(isErroredStep(step(status))).toBe(errored);
    expect(isFailingStep(step(status))).toBe(failing);
  });

  test.each([
    ['failed', true],
    ['passed', false],
    [undefined, false],
  ])('a %s assertion: failing=%s', (status, failing) => {
    expect(isFailingAssertion(assertion(status))).toBe(failing);
  });

  test.each([
    ['passed', true, false],
    ['skipped', false, true],
    ['failed', false, false],
    ['weird', false, false],
    [undefined, false, false],
  ])('a %s step: passed=%s skipped=%s (only the exact status)', (status, passed, skipped) => {
    expect(isPassedStep(step(status))).toBe(passed);
    expect(isSkippedStep(step(status))).toBe(skipped);
  });

  test.each([
    ['passed', true],
    ['failed', false],
    ['needs_agent', false],
    ['weird', false],
    [undefined, false],
  ])('a %s assertion: passed=%s (only the exact status)', (status, passed) => {
    expect(isPassedAssertion(assertion(status))).toBe(passed);
  });

  // junit tolerates malformed result files; the predicates it shares must too.
  test.each([null, undefined, 'x', 7, []])('%p is never failing and never throws', (odd) => {
    expect(isPassedStep(odd)).toBe(false);
    expect(isSkippedStep(odd)).toBe(false);
    expect(isPassedAssertion(odd)).toBe(false);
    expect(isFailedStep(odd)).toBe(false);
    expect(isErroredStep(odd)).toBe(false);
    expect(isFailingStep(odd)).toBe(false);
    expect(isFailingAssertion(odd)).toBe(false);
  });
});

const CASES = [
  ['no steps, no assertions', 'passed', [], []],
  ['a failed step', 'failed', [step('failed')], []],
  ['an errored step', 'error', [step('error')], []],
  ['an errored step beats a failed assertion', 'error', [step('error')], [assertion('failed')]],
  ['an errored step beats a failed step', 'error', [step('failed'), step('error')], []],
  ['a failed assertion with passed steps', 'failed', [step('passed')], [assertion('failed')]],
  ['all passed', 'passed', [step('passed')], [assertion('passed')]],
  ['skipped steps do not count', 'passed', [step('skipped'), step('passed')], []],
  ['all skipped', 'passed', [step('skipped')], []],
  ['a step failed then passed on retry', 'failed', [step('failed'), step('passed')], []],
];

describe('deriveRunStatus (#296)', () => {
  test.each(CASES)('%s -> %s', (_name, expected, steps, assertions) => {
    expect(deriveRunStatus(steps, assertions)).toBe(expected);
  });
});

const pendingStep = () => ({ step_id: 's', status: 'passed', needs_agent: true });

// The #275 matrix: error step > failed step > failed assertion > pending > passed.
const PENDING_CASES = [
  ['a pending assertion alone', 'incomplete', [step('passed')], [assertion('needs_agent')]],
  ['a pending step alone', 'incomplete', [pendingStep()], []],
  ['a pending assertion beside a passed one', 'incomplete', [], [assertion('passed'), assertion('needs_agent')]],
  ['a failed assertion beats a pending one', 'failed', [], [assertion('needs_agent'), assertion('failed')]],
  ['a failed step beats a pending assertion', 'failed', [step('failed')], [assertion('needs_agent')]],
  ['an errored step beats a pending step', 'error', [pendingStep(), step('error')], []],
  ['a failed assertion beats a pending step', 'failed', [pendingStep()], [assertion('failed')]],
  ['needs_agent: false is not pending', 'passed', [{ ...pendingStep(), needs_agent: false }], []],
];

// An incomplete run exports no failure and at least one skipped case; a red
// one still exports its real failures (plan decision 6).
describe('pending statuses agree with the JUnit export (#275)', () => {
  test.each(PENDING_CASES)('%s', (_name, _expected, steps, assertions) => {
    const status = deriveRunStatus(steps, assertions);
    const report = toJUnit([{ run_id: 'run_20261111_120000', scenario_id: 'x', status, steps_executed: steps, assertion_results: assertions, summary: 'x' }]);
    if (status === 'incomplete') {
      expect(report.failures).toBe(0);
      expect(report.skipped).toBeGreaterThan(0);
    } else if (status === 'passed') {
      expect(report.failures).toBe(0);
      expect(report.skipped).toBe(0);
    } else {
      const [suite] = findAll(parseXml(report.xml), 'testsuite');
      expect(suite.children.some((c) => c.attrs.name === 'run status')).toBe(false);
      expect(report.failures).toBeGreaterThan(0);
    }
  });
});

describe('deriveRunStatus with pending entries (#275)', () => {
  test.each(PENDING_CASES)('%s -> %s', (_name, expected, steps, assertions) => {
    expect(deriveRunStatus(steps, assertions)).toBe(expected);
  });

  test.each([
    [assertion('needs_agent'), true],
    [assertion('passed'), false],
    [assertion('failed'), false],
    [null, false],
    ['x', false],
  ])('isPendingAssertion(%p) is %s', (entry, expected) => {
    expect(isPendingAssertion(entry)).toBe(expected);
  });

  test.each([
    [pendingStep(), true],
    [{ ...pendingStep(), needs_agent: 'true' }, false],
    [step('passed'), false],
    [null, false],
    [7, false],
  ])('isPendingStep(%p) is %s', (entry, expected) => {
    expect(isPendingStep(entry)).toBe(expected);
  });
});

// The derived status and the JUnit export must never disagree: a red result
// is red because of a recorded step or assertion (not the synthetic
// "run status" fallback), and a green one exports zero failures.
describe('deriveRunStatus agrees with the JUnit export (#296)', () => {
  test.each(CASES)('%s', (_name, _expected, steps, assertions) => {
    const status = deriveRunStatus(steps, assertions);
    const result = {
      run_id: 'run_20261110_120000',
      scenario_id: 'cross_check',
      status,
      steps_executed: steps,
      assertion_results: assertions,
      summary: 'x',
    };
    const report = toJUnit([result]);
    const [suite] = findAll(parseXml(report.xml), 'testsuite');
    const failing = suite.children.filter(
      (c) => c.name === 'testcase' && c.children.some((n) => n.name === 'failure')
    );
    const real = failing.filter((c) => c.attrs.name !== 'run status');

    if (status === 'passed') {
      expect(report.failures).toBe(0);
    } else {
      expect(real.length).toBeGreaterThan(0);
      expect(real.length).toBe(report.failures);
    }
  });
});

// #335: with --scenario, what the scenario declares and the run never recorded
// keeps a run its records decide green from passing. One rule, here.
describe('deriveRunStatus with unrecorded scenario entries (#335)', () => {
  const gaps = { steps: ['tap'], assertions: [] };
  const none = { steps: [], assertions: [] };

  test('a run its records decide passed derives incomplete with gaps', () => {
    expect(deriveRunStatus([step('passed')], [assertion('passed')], gaps)).toBe('incomplete');
    expect(deriveRunStatus([step('passed')], [], { steps: [], assertions: [{ assertion_id: 'a', step_id: 's', type: 'element_exists' }] })).toBe('incomplete');
  });

  test('no gaps, empty gaps or no list leave the derivation unchanged', () => {
    expect(deriveRunStatus([step('passed')], [], none)).toBe('passed');
    expect(deriveRunStatus([step('passed')], [], null)).toBe('passed');
    expect(deriveRunStatus([step('passed')], [])).toBe('passed');
  });

  test('a failing or errored run stays decided whatever it lacks', () => {
    expect(deriveRunStatus([step('failed')], [], gaps)).toBe('failed');
    expect(deriveRunStatus([step('error')], [], gaps)).toBe('error');
    expect(deriveRunStatus([step('passed')], [assertion('failed')], gaps)).toBe('failed');
  });

  test('a pending run with gaps stays incomplete', () => {
    expect(deriveRunStatus([step('passed')], [assertion('needs_agent')], gaps)).toBe('incomplete');
  });
});

// The sub-step that stopped a parent is the last entry of its
// sub_steps_executed (src/run/tree.js): the one reading, shared by the
// handover observation, the pending hint and the reports (#454).
describe('stoppedSubStep', () => {
  test('the last entry stopped it; the ones before it ran', () => {
    const a = { step_id: 'a', status: 'passed' };
    const b = { step_id: 'b', status: 'failed' };
    expect(stoppedSubStep({ step_id: 'p', sub_steps_executed: [a, b] })).toEqual({ stopped: b, ran: [a] });
    expect(stoppedSubStep({ step_id: 'p', sub_steps_executed: [b] })).toEqual({ stopped: b, ran: [] });
  });

  test.each([
    ['no sub-steps', { step_id: 'p' }],
    ['an empty list', { step_id: 'p', sub_steps_executed: [] }],
    ['a non-list', { step_id: 'p', sub_steps_executed: 'x' }],
    ['a null record', null],
  ])('%s: none', (_label, record) => {
    expect(stoppedSubStep(record)).toBeNull();
  });
});

describe('stopPath and deepestStop (#452)', () => {
  const ran1 = { step_id: 'c.a', status: 'passed' };
  const ran2 = { step_id: 'c.d.x', status: 'passed' };
  const deepest = { step_id: 'c.d.y', status: 'skipped', needs_agent: true };
  const nested = { step_id: 'c.d', status: 'skipped', sub_steps_executed: [ran2, deepest] };
  const call = { step_id: 'c', status: 'skipped', needs_agent: true, sub_steps_executed: [ran1, nested] };

  test('the path runs from the record down to the deepest stopped entry', () => {
    expect(stopPath(call)).toEqual([call, nested, deepest]);
    expect(deepestStop(call)).toEqual({ stopped: deepest, ran: [ran1, ran2] });
  });

  test('one level: the stopped sub-step and the ones before it', () => {
    const parent = { step_id: 'p', sub_steps_executed: [ran1, deepest] };
    expect(stopPath(parent)).toEqual([parent, deepest]);
    expect(deepestStop(parent)).toEqual({ stopped: deepest, ran: [ran1] });
  });

  test.each([
    ['no sub-steps', { step_id: 'p' }],
    ['a stopped entry that is not an object', { step_id: 'p', sub_steps_executed: [ran1, null] }],
  ])('%s: the path is the record alone, no deepest stop', (_label, record) => {
    expect(stopPath(record)).toEqual([record]);
    expect(deepestStop(record)).toBeNull();
  });
});
