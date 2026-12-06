'use strict';

// The verdict of a run the engine stopped answering (#387, D2): `timeout`
// (exit 2) when every failure in the stored result is an engine call timeout,
// and `test_failed` (exit 6) the moment one is not.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createCliAjv } = require('../../../src/schemas/cli-ajv');
const { exitCodeFor, EXIT } = require('../../../src/output/envelope');
const { callTimeoutError } = require('../../../src/device/device-call');
const { SemanticResolutionError } = require('../../../src/device/semantic-press');
const { ResultStore } = require('../../../src/result/store');
const { toJUnit } = require('../../../src/result/junit');
const { finalizeRun } = require('../../../src/cli');
const { RUN_DATA_KEYS } = require('../../../src/run/summary');
const { replay } = require('../../helpers/replay');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');

const RUN_ID = 'run_20261201_110000';

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-run-timeout-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const timeout = (tool = 'mobile_click_on_screen_at_coordinates') => { throw callTimeoutError(tool, 60000); };
const HINT = callTimeoutError('x', 1).hint;

const tap = (id, extra = {}) => ({ id, action: 'tap', description: 'd', target: 'More', ...extra });
const exists = (id, after, target = 'More') => ({
  id, after_step: after, type: 'element_exists', description: 'd', element_description: target,
});
const sc = (steps, assertions = [], extra = {}) => ({
  $schema_version: '2.1', scenario_id: 'demo', app_package: 'com.example.app', steps, assertions, ...extra,
});

const store = (args) => new ResultStore(args);
const openStore = () => store({ runId: RUN_ID, scenarioId: 'demo', projectRoot: root });

// Run `scenario` on a screen showing "More", with `methods` scripting the
// engine (a method that throws is a failed call).
async function run(scenario, methods = {}, { input = {}, deps = {}, elements = [[el('More')]] } = {}) {
  const file = path.join(root, 'demo.json');
  fs.writeFileSync(file, JSON.stringify(scenario));
  const bridge = makeFakeBridge({ elements, methods });
  const r = await replay(
    {
      bridge, resultStoreFactory: store, memoryStoreFactory: null, projectRoot: root, finalizeRun,
      clock: makeFakeClock(), ...deps,
    },
    { scenario, runId: RUN_ID, file, sha256: 'a'.repeat(64), deviceId: null, ...input }
  );
  return { r, bridge, data: r.envelope.data };
}

const resultPath = () => path.join(root, '.mobile-automator', 'results', `${RUN_ID}.json`);
const resultFile = () => JSON.parse(fs.readFileSync(resultPath(), 'utf8'));
const stepOf = (id) => resultFile().steps_executed.find((s) => s.step_id === id);
const assertionOf = (id) => resultFile().assertion_results.find((a) => a.assertion_id === id);

function expectTimeout(r, status) {
  expect(r.exitKind).toBe('timeout');
  expect(exitCodeFor(r.exitKind)).toBe(EXIT.DEVICE);
  expect(r.envelope).toMatchObject({ ok: false, error: { kind: 'timeout' } });
  expect(Object.keys(r.envelope.data)).toEqual([...RUN_DATA_KEYS]);
  expect(r.envelope.data.status).toBe(status);
  const file = resultFile();
  expect(file).not.toHaveProperty('_in_progress');
  expect(file.status).toBe(status);
  const ajv = createCliAjv();
  ajv.addFormat('date-time', true);
  const validate = ajv.compile(require('../../../src/schemas/result_schema.json'));
  expect(validate(file) || validate.errors).toBe(true);
}

function expectTestFailed(r, status) {
  expect(r.exitKind).toBe('test_failed');
  expect(exitCodeFor(r.exitKind)).toBe(EXIT.TEST_FAILED);
  expect(r.envelope.error.kind).toBe('test_failed');
  expect(r.envelope.data.status).toBe(status);
}

describe('a run whose every failure is an engine timeout', () => {
  test("a step's action: recorded error, the run stops there, the failure screenshot is taken", async () => {
    const { r, bridge, data } = await run(sc([tap('one'), tap('two')]), { tap: timeout });
    expectTimeout(r, 'error');
    expect(data.failed_step).toBe('one');
    expect(data.failures).toHaveLength(1);
    expect(data.steps).toMatchObject({ total: 1, error: 1, failed: 0 });
    expect(stepOf('one')).toMatchObject({ status: 'error', error_message: expect.stringContaining('did not respond within') });
    expect(stepOf('one').screenshot).toMatch(/step_one_failure\.png$/);
    expect(bridge.of('tap')).toHaveLength(1);
  });

  test('the message says there is no verdict, and the hint is the timeout\'s own plus where the result is', async () => {
    const { r, data } = await run(sc([tap('one')]), { tap: timeout });
    expect(r.envelope.error.message).toBe(`run ${RUN_ID} has no verdict: the device engine did not answer in time`);
    expect(r.envelope.hint).toBe(`${HINT} See data.failures; the result is saved to ${data.result_path}.`);
  });

  test("a step's condition", async () => {
    const step = tap('one', { condition: { type: 'element_visible', element_description: 'More' } });
    const { r, bridge } = await run(sc([step]), { listElements: timeout });
    expectTimeout(r, 'error');
    expect(stepOf('one').status).toBe('error');
    expect(bridge.of('tap')).toHaveLength(0);
  });

  test('a sub-step: it and its parent are recorded error', async () => {
    const { r, data } = await run(sc([tap('parent', { sub_steps: [tap('child')] })]), {
      tap: (_a, n) => (n === 2 ? timeout() : null),
    });
    expectTimeout(r, 'error');
    expect(data.failed_step).toBe('parent');
    expect(stepOf('parent')).toMatchObject({ status: 'error', error_message: expect.stringMatching(/^sub-step child: /) });
    expect(stepOf('parent').sub_steps_executed).toMatchObject([{ step_id: 'child', status: 'error' }]);
  });

  test("a timed-out sub-step's own assertions do not run, so they cannot blame the app", async () => {
    const { r } = await run(
      sc([tap('parent', { sub_steps: [tap('child')] })], [exists('gone', 'child', 'Gone')]),
      { tap: (_a, n) => (n === 2 ? timeout() : null) }
    );
    expectTimeout(r, 'error');
    expect(assertionOf('gone')).toBeUndefined();
  });

  test("a nested sub-step's condition", async () => {
    const leaf = tap('leaf', { condition: { type: 'device_property', property: 'orientation', value: 'portrait' } });
    const { r } = await run(sc([tap('parent', { sub_steps: [tap('child', { sub_steps: [leaf] })] })]), { getOrientation: timeout });
    expectTimeout(r, 'error');
    expect(stepOf('parent').sub_steps_executed[0]).toMatchObject({
      step_id: 'child', status: 'error', sub_steps_executed: [{ step_id: 'leaf', status: 'error' }],
    });
  });

  test('a precondition', async () => {
    const { r, data } = await run(
      sc([tap('one')], [], { preconditions: { device_actions: [{ action: 'uninstall_app' }] } }),
      { uninstallApp: timeout }
    );
    expectTimeout(r, 'error');
    expect(data.failed_step).toBe('precondition_1');
    expect(stepOf('precondition_1').status).toBe('error');
  });

  test('a scroll, a wait and a semantic action keep the timeout', async () => {
    for (const [step, methods] of [
      [{ id: 's', action: 'scroll_to_element', description: 'd', target: 'Gone' }, { swipe: timeout }],
      [{ id: 's', action: 'scroll_to_element', description: 'd', target: 'Gone' }, { listElements: timeout }],
      [{ id: 's', action: 'wait_for_element', description: 'd', target: 'Gone' }, { listElements: timeout }],
      [{ id: 's', action: 'wait_for_element_gone', description: 'd', target: 'More' }, { listElements: timeout }],
      [{ id: 's', action: 'wait_for_loading_complete', description: 'd' }, { listElements: timeout }],
      [{ id: 's', action: 'press_back', description: 'd' }, { pressButton: timeout }],
      [{ id: 's', action: 'launch_app', description: 'd' }, { restartApp: timeout }],
      [{ id: 's', action: 'launch_app', description: 'd' }, { listElements: timeout }],
    ]) {
      fs.rmSync(resultPath(), { force: true });
      const { r } = await run(sc([step]), methods);
      expectTimeout(r, 'error');
    }
  });

  test("an assertion's observation: recorded failed, so data.status is failed and the kind is what says timeout", async () => {
    const { r, data } = await run(sc([tap('one'), tap('two')], [exists('a', 'one')]), {
      listElements: (_a, n) => (n === 2 ? timeout() : [el('More')]),
    });
    expectTimeout(r, 'failed');
    expect(assertionOf('a')).toMatchObject({ status: 'failed', message: expect.stringMatching(/^assertion errored: .*did not respond/) });
    // An assertion never stops the run.
    expect(data.failed_step).toBeNull();
    expect(stepOf('two').status).toBe('passed');
  });

  test('a screenshot_match capture', async () => {
    const shot = { id: 'img', after_step: 'one', type: 'screenshot_match', description: 'd', reference_screenshot: 'r.png' };
    const { r } = await run(sc([tap('one')], [shot]), { screenshot: timeout });
    expectTimeout(r, 'failed');
    expect(assertionOf('img').message).toMatch(/^assertion errored: /);
  });

  test('the screen before a step, when text_changed has nothing to compare because it timed out', async () => {
    const changed = { id: 'chg', after_step: 'one', type: 'text_changed', description: 'd', element_description: 'More' };
    const { r } = await run(sc([tap('one')], [changed]), { listElements: (_a, n) => (n === 1 ? timeout() : [el('More')]) });
    expectTimeout(r, 'failed');
    expect(assertionOf('chg').message).toMatch(/^assertion errored: .*did not respond/);
  });

  test('that lost screen is only the comparison\'s: an element_exists after the same step still decides', async () => {
    const changed = { id: 'chg', after_step: 'one', type: 'text_changed', description: 'd', element_description: 'More' };
    const after = (...assertions) => run(sc([tap('one')], assertions), { listElements: (_a, n) => (n === 1 ? timeout() : [el('More')]) });
    const { r, data } = await after(exists('yes', 'one'), changed);
    expectTimeout(r, 'failed');
    expect(assertionOf('yes').status).toBe('passed');
    expect(data.failures).toHaveLength(1);
    fs.rmSync(resultPath());
    const { r: decided } = await after(changed, exists('no', 'one', 'Nope'));
    expectTestFailed(decided, 'failed');
    expect(assertionOf('no').message).not.toMatch(/errored/);
  });

  test('a pending assertion beside it: the run is the timeout', async () => {
    const looks = { id: 'looks', after_step: 'one', type: 'visual_state', description: 'd', expected_visual_state: 'loaded' };
    const { r, data } = await run(sc([tap('one'), tap('two')], [looks]), { tap: (_a, n) => (n === 2 ? timeout() : null) });
    expectTimeout(r, 'error');
    expect(data.pending).toEqual([{ assertion_id: 'looks', step_id: 'one', type: 'visual_state' }]);
  });

  test('several timeouts in one run', async () => {
    const { r, data } = await run(sc([tap('one'), tap('two')], [exists('a', 'one')]), {
      listElements: (_a, n) => (n >= 2 ? timeout() : [el('More')]),
    });
    expectTimeout(r, 'error');
    expect(data.failures).toHaveLength(2);
  });

  test('the platform-unknown note still leads the hint', async () => {
    const { PLATFORM_UNKNOWN } = require('../../../src/device/bridge');
    const { r } = await run(sc([tap('one')]), {
      tap: timeout,
      getDeviceInfo: () => { throw Object.assign(new Error('no platform'), { code: PLATFORM_UNKNOWN }); },
    });
    expect(r.envelope.hint).toMatch(/^platform unknown: .* the action may have partially executed/);
  });

  test('--junit is written, with one step_error failure', async () => {
    const junitPath = path.join(root, 'r.xml');
    const { r, data } = await run(sc([tap('one')]), { tap: timeout }, { input: { junitPath } });
    expectTimeout(r, 'error');
    expect(data.junit_path).toBe(junitPath);
    const xml = fs.readFileSync(junitPath, 'utf8');
    expect(xml).toBe(toJUnit([resultFile()]).xml);
    expect(xml).toContain('type="step_error"');
  });

  test('a JUnit report that cannot be written overrides it as environment', async () => {
    const { r } = await run(sc([tap('one')]), { tap: timeout }, {
      input: { junitPath: path.join(root, 'r.xml') },
      deps: { writeFile: () => { throw new Error('disk full'); } },
    });
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.data.status).toBe('error');
  });
});

describe('a decided failure in the same run keeps test_failed', () => {
  test('a failed assertion, then a timed-out step', async () => {
    const { r } = await run(sc([tap('one'), tap('two')], [exists('a', 'one', 'Nope')]), { tap: (_a, n) => (n === 2 ? timeout() : null) });
    expectTestFailed(r, 'error');
    expect(stepOf('two').status).toBe('error');
  });

  test('a timed-out assertion, then a failed step', async () => {
    const { r } = await run(sc([tap('one'), tap('two', { target: 'Nope' })], [exists('a', 'one')]), {
      listElements: (_a, n) => (n === 2 ? timeout() : [el('More')]),
    });
    expectTestFailed(r, 'failed');
  });

  test('a timed-out assertion beside a failed one', async () => {
    const { r } = await run(sc([tap('one')], [exists('a', 'one'), exists('b', 'one', 'Nope')]), {
      listElements: (_a, n) => (n === 2 ? timeout() : [el('More')]),
    });
    expectTestFailed(r, 'failed');
  });

  // The store keeps what earlier runs recorded under the id, and the status is
  // derived from all of it. None of that is this run's timeout.
  test.each([
    ['a failed step', (s) => s.addStep({ step_id: 'old', status: 'failed' })],
    ['a failed assertion', (s) => s.addAssertion({ step_id: 'old', assertion_id: 'old', status: 'failed' })],
    // `error` is also what an agent or an aborted run records, so it proves nothing.
    ['an errored step', (s) => s.addStep({ step_id: 'old', status: 'error' })],
    ['a failed record of the very step that timed out', (s) => s.addStep({ step_id: 'one', status: 'failed' })],
  ])('a run id that already holds %s', async (_name, record) => {
    record(openStore());
    const { r } = await run(sc([tap('one')]), { tap: timeout });
    expectTestFailed(r, 'error');
  });

  test('a run id that holds only passed entries is still the timeout', async () => {
    openStore().addStep({ step_id: 'old', status: 'passed' });
    const { r } = await run(sc([tap('one')]), { tap: timeout });
    expectTimeout(r, 'error');
  });

  test('a run with no failure of its own is not a timeout, even when its result is red', async () => {
    const { r } = await run(sc([tap('one')]), { tap: () => { openStore().addStep({ step_id: 'other', status: 'failed' }); } });
    expectTestFailed(r, 'failed');
  });

  test('a run that passes under an id an earlier timeout used is still red', async () => {
    await run(sc([tap('one')]), { tap: timeout });
    const { r } = await run(sc([tap('one')]));
    expectTestFailed(r, 'error');
  });
});

describe('what is not an engine timeout stays as it was', () => {
  test.each([
    ['optional', { optional: true }],
    ['on_failure skip', { on_failure: 'skip' }],
  ])('a timed-out step that is %s is skipped', async (_name, extra) => {
    const { r } = await run(sc([tap('one', extra), tap('two')]), { tap: (_a, n) => (n === 1 ? timeout() : null) });
    expect(r.exitKind).toBe('ok');
    expect(stepOf('one').status).toBe('skipped');
  });

  test('retry_policy retries a timeout; the last attempt decides', async () => {
    const step = tap('one', { retry_policy: { max_attempts: 2, backoff_ms: 1 } });
    expect((await run(sc([step]), { tap: (_a, n) => (n === 1 ? timeout() : null) })).r.exitKind).toBe('ok');
    fs.rmSync(resultPath());
    const last = await run(sc([step]), {
      tap: (_a, n) => (n === 1 ? timeout() : (() => { throw new Error('refused'); })()),
    });
    expectTestFailed(last.r, 'failed');
    fs.rmSync(resultPath());
    const { r, bridge } = await run(sc([step]), { tap: timeout });
    expectTimeout(r, 'error');
    expect(bridge.of('tap')).toHaveLength(2);
  });

  test('a lapsed wait, whose message also says "timed out"', async () => {
    const wait = { id: 'w', action: 'wait_for_element', description: 'd', target: 'Gone' };
    const { r } = await run(sc([wait]));
    expectTestFailed(r, 'failed');
    expect(r.envelope.data.failures[0]).toMatch(/timed out after/);
  });

  test('an engine error, whatever its message says', async () => {
    const { r } = await run(sc([tap('one')]), { tap: () => { throw new Error('MCP error -32001: Request timed out'); } });
    expectTestFailed(r, 'failed');
  });

  test('the screen before a step, lost to another error: text_changed says it has nothing to compare', async () => {
    const changed = { id: 'chg', after_step: 'one', type: 'text_changed', description: 'd', element_description: 'More' };
    const { r } = await run(sc([tap('one')], [changed]), {
      listElements: (_a, n) => { if (n === 1) throw new Error('refused'); return [el('More')]; },
    });
    expectTestFailed(r, 'failed');
    expect(assertionOf('chg').message).toBe("No previous snapshot to compare 'More' against.");
  });

  test('an error of another kind', async () => {
    const { r } = await run(sc([tap('one')]), { tap: () => { throw new SemanticResolutionError('no field', 'h'); } });
    expectTestFailed(r, 'failed');
  });

  test('a launch that answers zero elements', async () => {
    const { r } = await run(sc([{ id: 'l', action: 'launch_app', description: 'd' }]), {}, { elements: [[]] });
    expectTestFailed(r, 'failed');
  });

  test('a timed-out evidence screenshot is a note', async () => {
    const { r } = await run(sc([tap('one', { checkpoint: true })]), { screenshot: timeout });
    expect(r.exitKind).toBe('ok');
    const failed = await (async () => {
      fs.rmSync(resultPath());
      return run(sc([tap('one', { target: 'Nope' })]), { screenshot: timeout });
    })();
    expectTestFailed(failed.r, 'failed');
  });

  test('result finalize on the same run still says test_failed', async () => {
    const { handleResultFinalize } = require('../../../src/cli');
    await run(sc([tap('one')]), { tap: timeout });
    const again = handleResultFinalize({ resultStoreFactory: store, memoryStoreFactory: null, projectRoot: root }, { runId: RUN_ID });
    expect(again.exitKind).toBe('test_failed');
  });
});

describe('the device lookup before the first step', () => {
  test('a timeout is the device envelope: kind timeout, the typed hint, no data, nothing opened or recorded', async () => {
    const resultStoreFactory = jest.fn(store);
    const { r, bridge } = await run(
      sc([tap('one')]), { getDeviceInfo: () => timeout('mobile_list_available_devices') }, { deps: { resultStoreFactory } }
    );
    expect(resultStoreFactory).not.toHaveBeenCalled();
    expect(r.exitKind).toBe('timeout');
    expect(r.envelope.error.kind).toBe('timeout');
    expect(r.envelope.hint).toBe(HINT);
    expect(r.envelope).not.toHaveProperty('data');
    expect(bridge.methods()).toEqual(['getDeviceInfo']);
    expect(fs.existsSync(resultPath())).toBe(false);
  });

  test('any other error propagates unchanged', async () => {
    const boom = new Error('no devices');
    await expect(run(sc([tap('one')]), { getDeviceInfo: () => { throw boom; } })).rejects.toBe(boom);
  });
});
