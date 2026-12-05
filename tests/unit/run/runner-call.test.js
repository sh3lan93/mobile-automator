'use strict';

// `mauto run` replays a subscenario call (#447, PRD #443 slice S3): the call
// step's action is running the subscenario's expanded steps, so the call's
// condition, retry_policy and optional cover the whole subscenario, and the
// call is recorded as one step with the inner steps nested under it. Driven
// through handleRun (the replay helper) on a fake bridge, on the expanded
// document the real loader builds from files in a temp workspace.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createCliAjv } = require('../../../src/schemas/cli-ajv');
const { exitCodeFor, EXIT } = require('../../../src/output/envelope');
const { callTimeoutError } = require('../../../src/device/device-call');
const { createValidators } = require('../../../src/scenario/validator');
const { loadScenario } = require('../../../src/scenario/load');
const { ResultStore } = require('../../../src/result/store');
const { finalizeRun } = require('../../../src/cli');
const { replay } = require('../../helpers/replay');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');

const RUN_ID = 'run_20261205_120000';
const CONFIG_FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'config.platform-aware.json');
const validators = createValidators();

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-run-call-')));
  fs.mkdirSync(path.join(root, '.mobile-automator', 'subscenarios'), { recursive: true });
  fs.copyFileSync(CONFIG_FIXTURE, path.join(root, '.mobile-automator', 'config.json'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const step = (id, action, extra = {}) => ({ id, action, description: id, ...extra });
const exists = (id, after, target = 'Home') => ({
  id, after_step: after, type: 'element_exists', description: 'd', element_description: target,
});

const LOGIN_STEPS = [step('tap_email', 'tap', { target: 'Email' }), step('tap_submit', 'tap', { target: 'Submit' })];

function subscenario(steps = LOGIN_STEPS, assertions = [exists('home_shown', 'tap_submit')]) {
  return { $schema_version: '2.2', subscenario_id: 'login', steps, assertions };
}

function scenario(steps, assertions = [], extra = {}) {
  return {
    $schema_version: '2.2',
    scenario_id: 'checkout',
    name: 'Checkout',
    description: 'd',
    platform: 'android',
    app_package: 'com.example.app',
    metadata: { app_version: 'debug', environment: 'ci' },
    steps,
    assertions,
    ...extra,
  };
}

const call = (extra = {}) => step('sign_in', 'run_scenario', { subscenario: 'login', ...extra });

// Write the subscenario and the caller into the workspace and load the caller
// the way `mauto run` does (src/run/prepare.js): the expanded document.
function load(caller, sub = subscenario()) {
  fs.writeFileSync(path.join(root, '.mobile-automator', 'subscenarios', 'login.json'), JSON.stringify(sub));
  const file = path.join(root, 'checkout.json');
  fs.writeFileSync(file, JSON.stringify(caller));
  const loaded = loadScenario(validators, file, { projectRoot: root });
  if (loaded.failure) throw new Error(`load failed: ${JSON.stringify(loaded.failure.envelope)}`);
  return { scenario: loaded.scenario, file, sha256: loaded.sha256, warnings: loaded.warnings };
}

const SCREEN = [[el('Email'), el('Submit'), el('Home')]];

// `wrapStore` lets a test make a store write fail; `trace` stamps into a fake.
async function run(
  { scenario: sc, file, sha256 },
  { methods = {}, elements = SCREEN, platform, screenshots = null, wrapStore = (s) => s, trace } = {}
) {
  const bridge = makeFakeBridge({ elements, methods, platform, screenshots });
  const r = await replay(
    {
      bridge,
      resultStoreFactory: (args) => wrapStore(new ResultStore(args)),
      ...(trace ? { trace } : {}),
      memoryStoreFactory: null,
      projectRoot: root,
      finalizeRun,
      clock: makeFakeClock(),
    },
    { scenario: sc, runId: RUN_ID, file: file || path.join(root, 'inline.json'), sha256: sha256 || 'a'.repeat(64), deviceId: null }
  );
  const result = JSON.parse(fs.readFileSync(path.join(root, '.mobile-automator', 'results', `${RUN_ID}.json`), 'utf8'));
  const byId = Object.fromEntries(result.steps_executed.map((s) => [s.step_id, s]));
  const assertions = result.assertion_results;
  return { r, bridge, result, byId, assertions, data: r.envelope.data };
}

describe('a passing call', () => {
  test('is one step record with the inner steps nested under their expanded ids', async () => {
    const loaded = load(scenario(
      [call(), step('after', 'press_back')],
      [exists('signed_in', 'sign_in')]
    ));
    expect(loaded.warnings).toEqual([]);
    const { r, byId, result, assertions, bridge } = await run(loaded);

    expect(r.exitKind).toBe('ok');
    expect(result.steps_executed.map((s) => [s.step_id, s.status])).toEqual([['sign_in', 'passed'], ['after', 'passed']]);
    expect(byId.sign_in.sub_steps_executed.map((s) => [s.step_id, s.status])).toEqual([
      ['sign_in.tap_email', 'passed'], ['sign_in.tap_submit', 'passed'],
    ]);
    expect(bridge.of('tap')).toHaveLength(2);
    // The inner assertion under its expanded id, then the caller's, anchored to the call.
    expect(assertions.map((a) => [a.assertion_id, a.step_id, a.status])).toEqual([
      ['sign_in.home_shown', 'sign_in.tap_submit', 'passed'],
      ['signed_in', 'sign_in', 'passed'],
    ]);
  });

  test('the result file validates against the result schema', async () => {
    const { result } = await run(load(scenario([call()], [exists('signed_in', 'sign_in')])));
    const ajv = createCliAjv();
    ajv.addFormat('date-time', true);
    const validate = ajv.compile(require('../../../src/schemas/result_schema.json'));
    expect(validate(result) || validate.errors).toBe(true);
  });
});

// The same flow written inline (the call's steps as ordinary sub_steps of a
// step, its assertions anchored to them) and as a call ends the same way:
// same run status, same exit. An inner step can only need an agent in a
// document the loader would refuse (a subscenario's blocking findings fail),
// so the needs-agent case is an assertion only an agent can judge.
describe('exit parity with the same flow inline', () => {
  const inline = (subSteps, assertions) => ({
    scenario: scenario([step('sign_in', 'press_back', { sub_steps: subSteps })], assertions),
  });
  const judged = { id: 'looks_right', after_step: 'tap_submit', type: 'visual_state', description: 'the form is gone' };

  test.each([
    ['pass', [], SCREEN, 'passed', 'ok', EXIT.OK],
    ['failure', [], [[el('Email'), el('Home')]], 'failed', 'test_failed', EXIT.TEST_FAILED],
    ['needs-agent', [judged], SCREEN, 'incomplete', 'incomplete', EXIT.INCOMPLETE],
  ])('%s', async (_name, assertions, elements, status, exitKind, code) => {
    const asCall = await run(load(scenario([call()]), subscenario(LOGIN_STEPS, assertions)), { elements });
    const asInline = await run(inline(LOGIN_STEPS, assertions), { elements });
    for (const { r, result } of [asCall, asInline]) {
      expect(result.status).toBe(status);
      expect(r.exitKind).toBe(exitKind);
      expect(exitCodeFor(r.exitKind)).toBe(code);
    }
    expect(asCall.byId.sign_in.status).toBe(asInline.byId.sign_in.status);
  });
});

describe('the call step governs the whole subscenario', () => {
  test('a false condition skips the call and every inner step; inner assertions are still evaluated', async () => {
    const { r, byId, assertions, bridge } = await run(load(scenario(
      [call({ condition: { type: 'device_property', property: 'platform', value: 'ios' } })]
    )));
    expect(r.exitKind).toBe('ok');
    expect(byId.sign_in).toMatchObject({ status: 'skipped', condition_evaluated: false });
    expect(byId.sign_in.sub_steps_executed.map((s) => [s.step_id, s.status])).toEqual([
      ['sign_in.tap_email', 'skipped'], ['sign_in.tap_submit', 'skipped'],
    ]);
    expect(assertions.map((a) => a.assertion_id)).toEqual(['sign_in.home_shown']);
    expect(bridge.of('tap')).toEqual([]);
  });

  test('a failing inner step fails the call, naming the call, the subscenario and the inner step', async () => {
    const { r, byId, data } = await run(
      load(scenario([call(), step('after', 'press_back')])),
      { elements: [[el('Email'), el('Home')]] }
    );
    expect(r.exitKind).toBe('test_failed');
    expect(byId.sign_in.status).toBe('failed');
    expect(byId).not.toHaveProperty('after');
    expect(data.failed_step).toBe('sign_in');
    expect(data.failures[0]).toMatch(/^step sign_in \(run_scenario\): subscenario "login", sub-step sign_in\.tap_submit: no element matches target "Submit"/);
    const inner = byId.sign_in.sub_steps_executed;
    expect(inner.map((s) => [s.step_id, s.status])).toEqual([['sign_in.tap_email', 'passed'], ['sign_in.tap_submit', 'failed']]);
    expect(inner[1].screenshot).toMatch(/step_sign_in\.tap_submit_failure\.png$/);
  });

  test('an optional call whose inner step fails is skipped and the run goes on', async () => {
    const { r, byId, result } = await run(
      load(scenario([call({ optional: true }), step('after', 'press_back')])),
      { elements: [[el('Email'), el('Home')]] }
    );
    expect(r.exitKind).toBe('ok');
    expect(result.steps_executed.map((s) => [s.step_id, s.status])).toEqual([['sign_in', 'skipped'], ['after', 'passed']]);
    expect(byId.sign_in.error_message).toMatch(/^subscenario "login", sub-step sign_in\.tap_submit: /);
    expect(byId.sign_in.sub_steps_executed.map((s) => [s.step_id, s.status])).toEqual([
      ['sign_in.tap_email', 'passed'], ['sign_in.tap_submit', 'failed'],
    ]);
  });

  test('a retry_policy re-runs the inner steps; each inner assertion is recorded once', async () => {
    // The second tap (tap_submit, first attempt) fails; the second attempt passes.
    const methods = { tap: (_args, n) => { if (n === 2) throw new Error('flaky tap'); } };
    const { r, byId, assertions, bridge } = await run(
      load(scenario([call({ retry_policy: { max_attempts: 2, backoff_ms: 0 } })], [exists('signed_in', 'sign_in')])),
      { methods }
    );
    expect(r.exitKind).toBe('ok');
    expect(bridge.of('tap')).toHaveLength(4);
    expect(byId.sign_in).toMatchObject({ status: 'passed', retry_count: 1 });
    expect(byId.sign_in.sub_steps_executed.map((s) => [s.step_id, s.status])).toEqual([
      ['sign_in.tap_email', 'passed'], ['sign_in.tap_submit', 'passed'],
    ]);
    expect(assertions.map((a) => a.assertion_id)).toEqual(['sign_in.home_shown', 'signed_in']);
  });

  test('a retried call records its inner observations and trace stamps once, from the last attempt', async () => {
    // tap_submit fails on the first attempt (the second tap: tap_maybe finds
    // nothing to tap), and tap_maybe notes its optional miss on every attempt.
    const inner = [
      step('tap_email', 'tap', { target: 'Email' }),
      step('tap_maybe', 'tap', { target: 'Nope', optional: true }),
      step('tap_submit', 'tap', { target: 'Submit' }),
    ];
    const methods = { tap: (_args, n) => { if (n === 2) throw new Error('flaky tap'); } };
    const stamps = [];
    const trace = { start() {}, step(ok) { stamps.push(ok); } };
    const { r, result, bridge } = await run(
      load(scenario([call({ retry_policy: { max_attempts: 2, backoff_ms: 0 } })]), subscenario(inner, [])),
      { methods, trace }
    );
    expect(r.exitKind).toBe('ok');
    expect(bridge.of('tap')).toHaveLength(4);
    const innerNotes = result.observations.filter((o) => o.type === 'state_context' && o.step_id.startsWith('sign_in.'));
    expect(innerNotes.map((o) => o.step_id)).toEqual(['sign_in.tap_maybe']);
    // One stamp per recorded inner step, then the call's.
    expect(stamps).toEqual([true, true, true, true]);
  });

  test('a value an inner step captures is recorded through the attempt', async () => {
    // A subscenario's own captures are a later slice; swap one into the
    // expanded document, as the walk would run it.
    const loaded = load(scenario([call({ retry_policy: { max_attempts: 2, backoff_ms: 0 } })]));
    loaded.scenario.variables = { total: { type: 'string', description: 'the total' } };
    loaded.scenario.steps[0].sub_steps[0] = {
      ...loaded.scenario.steps[0].sub_steps[0], action: 'capture_value', target: 'Email', capture_to: 'total',
    };
    const methods = { tap: (_args, n) => { if (n === 1) throw new Error('flaky tap'); } };
    const { r, result, byId } = await run(loaded, { methods });
    expect(r.exitKind).toBe('ok');
    expect(byId.sign_in).toMatchObject({ status: 'passed', retry_count: 1 });
    expect(result.captured_variables).toEqual({ total: 'Email' });
  });

  test('the failures of a discarded attempt are not the run\'s', async () => {
    // Attempt 1: tap_submit fails and home_shown fails (no Home yet: the
    // screen's first three reads are the two taps' and that assertion's);
    // attempt 2 passes.
    const methods = { tap: (_args, n) => { if (n === 2) throw new Error('flaky tap'); } };
    const screens = (n) => (n <= 3 ? [el('Email'), el('Submit')] : SCREEN[0]);
    const { r, assertions, data } = await run(
      load(scenario([call({ retry_policy: { max_attempts: 2, backoff_ms: 0 } })])),
      { methods, elements: screens }
    );
    expect(assertions.map((a) => [a.assertion_id, a.status])).toEqual([['sign_in.home_shown', 'passed']]);
    expect(data.failures).toEqual([]);
    expect(r.exitKind).toBe('ok');
  });

  test('a fatal inner error is not retried', async () => {
    // `nope` is declared (validate accepts the read) but nothing captures it.
    const inner = [step('tap_email', 'tap', { target: 'Email' }), step('typed', 'type', { value: '${nope}' })];
    const sub = { ...subscenario(inner, []), variables: { nope: { type: 'string', description: 'never captured' } } };
    const { r, byId, bridge } = await run(
      load(scenario([call({ retry_policy: { max_attempts: 3, backoff_ms: 0 } })]), sub)
    );
    expect(r.exitKind).toBe('test_failed');
    expect(byId.sign_in).toMatchObject({ status: 'failed', retry_count: 0 });
    expect(byId.sign_in.error_message).toMatch(/^subscenario "login", sub-step sign_in\.typed: variable "nope" has no value/);
    expect(bridge.of('tap')).toHaveLength(1);
  });

  test('an inner step that needs an agent leaves the call skipped + needs_agent and the run incomplete', async () => {
    // The loader refuses an unsupported inner action, so swap one into the
    // loaded (expanded) document: the handler must carry needsAgent through.
    const loaded = load(scenario([call(), step('after', 'press_back')]));
    loaded.scenario.steps[0].sub_steps[1] = { ...loaded.scenario.steps[0].sub_steps[1], action: 'clear_app_data' };
    const { r, byId, result } = await run(loaded);
    expect(r.exitKind).toBe('incomplete');
    expect(result.steps_executed.map((s) => s.step_id)).toEqual(['sign_in']);
    expect(byId.sign_in).toMatchObject({ status: 'skipped', needs_agent: true });
    expect(byId.sign_in.error_message).toMatch(/^subscenario "login", sub-step sign_in\.tap_submit: clear_app_data cannot be run by mauto/);
  });

  test('an inner engine timeout records the call error and the run timeout', async () => {
    const methods = { tap: () => { throw callTimeoutError('mobile_click_on_screen_at_coordinates', 60000); } };
    const { r, byId } = await run(load(scenario([call()])), { methods });
    expect(byId.sign_in.status).toBe('error');
    expect(byId.sign_in.sub_steps_executed[0]).toMatchObject({ step_id: 'sign_in.tap_email', status: 'error' });
    expect(r.exitKind).toBe('timeout');
  });
});

// An error that escapes the inner walk (a typed refusal, a store write that
// fails, a bug) is not a failure of the call: it is not retried, `optional`
// does not forgive it, and it ends the run as it would from an inline
// sub-step, the call recorded `error` by the runner's abort.
describe('an error that escapes an inner step', () => {
  const governed = { retry_policy: { max_attempts: 3, backoff_ms: 0 }, optional: true };
  const resultFile = () => JSON.parse(fs.readFileSync(path.join(root, '.mobile-automator', 'results', `${RUN_ID}.json`), 'utf8'));
  // The evidence the run captured: an escaped error is not a failure of the
  // call, so the call takes no failure screenshot.
  const shots = () => {
    const dir = path.join(root, '.mobile-automator', 'screenshots', 'checkout', RUN_ID);
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  };

  test('a baseline link refused under a call ends the run environment, the call tried once', async () => {
    const { UnsafePathError } = require('../../../src/workspace/safe-fs');
    const { solidPng, writePng } = require('../../helpers/png');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-run-call-out-'));
    const secret = writePng(path.join(outside, 'secret.png'), solidPng(20, 20, [0, 0, 0, 255]));
    // A reference is relative to the workspace (.mobile-automator/).
    const ref = path.join('screenshots', 'reference', 'login.png');
    const link = path.join(root, '.mobile-automator', ref);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(secret, link);
    const looks = { id: 'looks_right', after_step: 'tap_submit', type: 'screenshot_match', description: 'd', reference_screenshot: ref };
    const loaded = load(scenario([call(governed), step('after', 'press_back')]), subscenario(LOGIN_STEPS, [looks]));
    let taps = 0;
    try {
      const err = await run(loaded, {
        screenshots: [solidPng(20, 20, [255, 255, 255, 255])],
        methods: { tap: () => { taps += 1; } },
      }).catch((e) => e);
      expect(err).toBeInstanceOf(UnsafePathError);
      expect(err.kind).toBe('environment');
      expect(taps).toBe(2);
      const result = resultFile();
      expect(result.steps_executed.map((s) => [s.step_id, s.status])).toEqual([['sign_in', 'error']]);
      expect(shots()).not.toContain('step_sign_in_failure.png');
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('a store write that fails under a call propagates as itself, the call tried once', async () => {
    // The optional miss notes a state_context observation, and that write fails.
    const inner = [...LOGIN_STEPS, step('tap_maybe', 'tap', { target: 'Nope', optional: true })];
    const boom = new Error('disk on fire');
    const wrapStore = (store) => {
      const addObservation = store.addObservation.bind(store);
      store.addObservation = (entry) => {
        if (entry.step_id === 'sign_in.tap_maybe') throw boom;
        return addObservation(entry);
      };
      return store;
    };
    const loaded = load(scenario([call(governed), step('after', 'press_back')]), subscenario(inner, []));
    let taps = 0;
    const err = await run(loaded, { wrapStore, methods: { tap: () => { taps += 1; } } }).catch((e) => e);
    expect(err).toBe(boom);
    expect(taps).toBe(2);
    const result = resultFile();
    expect(result.steps_executed.map((s) => [s.step_id, s.status])).toEqual([['sign_in', 'error']]);
    expect(result.steps_executed[0].error_message).toBe('mauto run aborted: disk on fire');
  });
});

describe('agnostic mode', () => {
  test('a semantic inner action resolves as it does at top level', async () => {
    const agnostic = { mode: 'platform-agnostic' };
    const asCall = await run(load(scenario([call()], [], agnostic), subscenario([step('back', 'press_back')], [])));
    const topLevel = await run({ scenario: scenario([step('back', 'press_back')], [], agnostic) });
    expect(asCall.r.exitKind).toBe('ok');
    expect(asCall.byId.sign_in.sub_steps_executed).toEqual([expect.objectContaining({ step_id: 'sign_in.back', status: 'passed' })]);
    expect(asCall.bridge.calls.filter((c) => c.method !== 'screenshot')).toEqual(topLevel.bridge.calls.filter((c) => c.method !== 'screenshot'));
  });
});
