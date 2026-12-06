'use strict';

// `glight run` replays a subscenario call (#447, PRD #443 slice S3): the call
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
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-run-call-')));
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
// the way `glight run` does (src/run/prepare.js): the expanded document.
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

  test('the executor lists the subscenario the run reached, once, with its hash (#451)', async () => {
    const loaded = load(scenario([call(), call({ id: 'sign_in_again' })], [exists('signed_in', 'sign_in')]));
    const { result, data } = await run(loaded);
    const subSha = require('crypto').createHash('sha256')
      .update(fs.readFileSync(path.join(root, '.mobile-automator', 'subscenarios', 'login.json'))).digest('hex');
    expect(result.executor.subscenarios).toEqual([{ subscenario_id: 'login', sha256: subSha }]);
    expect(result.executor.scenario_sha256).toBe(loaded.sha256);
    expect(data.executor).toEqual(result.executor);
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

  test('a value an inner step captures is recorded through the attempt, under the call\'s scope', async () => {
    const inner = [step('read_total', 'capture_value', { target: 'Email', capture_to: 'total' }), LOGIN_STEPS[1]];
    const sub = { ...subscenario(inner, []), variables: { total: { type: 'string', description: 'the total' } } };
    // The first tap (tap_submit, first attempt) fails; the second attempt passes.
    const methods = { tap: (_args, n) => { if (n === 1) throw new Error('flaky tap'); } };
    const { r, result, byId } = await run(load(scenario([call({ retry_policy: { max_attempts: 2, backoff_ms: 0 } })]), sub), { methods });
    expect(r.exitKind).toBe('ok');
    expect(byId.sign_in).toMatchObject({ status: 'passed', retry_count: 1 });
    expect(result.captured_variables).toEqual({ 'sign_in.total': 'Email' });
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
    expect(byId.sign_in.error_message).toMatch(/^subscenario "login", sub-step sign_in\.tap_submit: clear_app_data cannot be run by glight/);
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
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-run-call-out-'));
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
    expect(result.steps_executed[0].error_message).toBe('glight run aborted: disk on fire');
  });
});

// Typed inputs (#448, PRD #443 slice S4): a call's `with` is bound to the
// subscenario's inputs, and the call's steps and assertions run in a scope of
// their own: its inputs and its own variables, never the caller's.
describe('inputs and the call\'s scope (#448)', () => {
  const INPUTS = {
    email: { type: 'string' },
    button: { type: 'string', default: 'Submit' },
  };
  const SEEN = { seen: { type: 'string', description: 'what the call read' } };
  // Types the email input, taps the button input, reads Home into `seen`.
  const typed = (assertions = []) => ({
    ...subscenario([
      step('type_email', 'type', { value: '${email}' }),
      step('tap_button', 'tap', { target: '${button}' }),
      step('read_home', 'capture_value', { target: 'Home', capture_to: 'seen' }),
    ], assertions),
    inputs: INPUTS,
    variables: SEEN,
  });
  const typedValues = (bridge) => bridge.of('type').map((c) => c.args[0]);

  test('a literal is substituted, and an input left out takes its default', async () => {
    const loaded = load(scenario([call({ with: { email: 'qa@example.com' } })]), typed());
    expect(loaded.warnings).toEqual([]);
    const { r, bridge, byId } = await run(loaded);
    expect(r.exitKind).toBe('ok');
    expect(typedValues(bridge)).toEqual(['qa@example.com']);
    // `${button}` read its default, Submit, which is on screen.
    expect(byId.sign_in.sub_steps_executed.map((s) => s.status)).toEqual(['passed', 'passed', 'passed']);
  });

  test('a value built from a variable the caller captured', async () => {
    const caller = scenario([
      step('read_account', 'capture_value', { target: 'Email', capture_to: 'account' }),
      call({ with: { email: 'user-${account}', button: '${account}' } }),
    ], [], { variables: { account: { type: 'string', description: 'the account' } } });
    const { r, bridge } = await run(load(caller, typed()));
    expect(r.exitKind).toBe('ok');
    expect(typedValues(bridge)).toEqual(['user-Email']);
    // `${button}` was the caller's `${account}`: Email, also on screen.
    expect(bridge.of('tap')).toHaveLength(1);
  });

  test('two calls of one subscenario get their own inputs, and their captures are recorded apart', async () => {
    const { r, bridge, result } = await run(load(scenario([
      call({ id: 'first_user', with: { email: 'a@example.com' } }),
      call({ id: 'second_user', with: { email: 'b@example.com', button: 'Email' } }),
    ]), typed()));
    expect(r.exitKind).toBe('ok');
    expect(typedValues(bridge)).toEqual(['a@example.com', 'b@example.com']);
    expect(result.captured_variables).toEqual({ 'first_user.seen': 'Home', 'second_user.seen': 'Home' });
  });

  test('a variable captured inside the call is not visible to the caller', async () => {
    // The caller declares a `seen` of its own; the call's capture is not it.
    const caller = scenario(
      [call({ with: { email: 'a' } }), step('echo', 'type', { value: '${seen}' })],
      [],
      { variables: SEEN }
    );
    const loaded = load(caller, typed());
    expect(loaded.warnings).toEqual([]);
    const { r, byId, result } = await run(loaded);
    expect(r.exitKind).toBe('test_failed');
    expect(byId.sign_in.status).toBe('passed');
    expect(byId.echo).toMatchObject({ status: 'failed' });
    expect(byId.echo.error_message).toMatch(/^variable "seen" has no value/);
    expect(result.captured_variables).toEqual({ 'sign_in.seen': 'Home' });
  });

  test('the call\'s steps do not see the caller\'s variables', async () => {
    // Swapped into the loaded document: validate refuses the read (#448).
    const caller = scenario([
      step('read_account', 'capture_value', { target: 'Email', capture_to: 'account' }),
      call({ with: { email: 'a' } }),
    ], [], { variables: { account: { type: 'string', description: 'the account' } } });
    const loaded = load(caller, typed());
    loaded.scenario.steps[1].sub_steps[0] = { ...loaded.scenario.steps[1].sub_steps[0], value: '${account}' };
    const { r, byId } = await run(loaded);
    expect(r.exitKind).toBe('test_failed');
    expect(byId.sign_in.error_message).toMatch(/sub-step sign_in\.type_email: variable "account" has no value/);
  });

  test('a capture inside the call checks the subscenario\'s declarations, not the caller\'s', async () => {
    const loaded = load(scenario([call({ with: { email: 'a' } })], [], { variables: { other: { type: 'string', description: 'x' } } }), typed());
    loaded.scenario.steps[0].sub_steps[2] = { ...loaded.scenario.steps[0].sub_steps[2], capture_to: 'other' };
    const { byId } = await run(loaded);
    expect(byId.sign_in.error_message).toMatch(/captures to undeclared variable "other"/);
  });

  test('a `with` reading a caller variable nothing captured fails the call at once, not retried', async () => {
    const caller = scenario(
      [call({ with: { email: '${account}' }, retry_policy: { max_attempts: 3, backoff_ms: 0 } })],
      [],
      { variables: { account: { type: 'string', description: 'the account' } } }
    );
    const { r, byId, bridge } = await run(load(caller, typed()));
    expect(r.exitKind).toBe('test_failed');
    expect(byId.sign_in).toMatchObject({ status: 'failed', retry_count: 0 });
    expect(byId.sign_in.error_message).toMatch(/^variable "account" has no value/);
    expect(bridge.of('type')).toEqual([]);
  });

  test('a skipped call\'s inner assertions still read its inputs', async () => {
    const shown = { ...exists('shown', 'tap_button'), target: '${email}' };
    const { r, byId, assertions } = await run(load(scenario([
      call({ with: { email: 'Home' }, condition: { type: 'device_property', property: 'platform', value: 'ios' } }),
    ]), typed([shown])));
    expect(r.exitKind).toBe('ok');
    expect(byId.sign_in.status).toBe('skipped');
    expect(assertions.map((a) => [a.assertion_id, a.status])).toEqual([['sign_in.shown', 'passed']]);
  });

  test('a call skipped with its parent step still binds its inputs for its inner assertions', async () => {
    const shown = { ...exists('shown', 'tap_button'), target: '${email}' };
    const gate = step('gate', 'press_back', {
      condition: { type: 'device_property', property: 'platform', value: 'ios' },
      sub_steps: [call({ with: { email: 'Home' } })],
    });
    const { r, byId, assertions } = await run(load(scenario([gate]), typed([shown])));
    expect(r.exitKind).toBe('ok');
    expect(byId.gate.sub_steps_executed).toEqual([expect.objectContaining({ step_id: 'sign_in', status: 'skipped' })]);
    expect(assertions.map((a) => [a.assertion_id, a.status])).toEqual([['sign_in.shown', 'passed']]);
  });

  test('a skipped call whose `with` reads an uncaptured caller variable leaves that input without a value', async () => {
    const shown = { ...exists('shown', 'tap_button'), target: '${email}' };
    const caller = scenario(
      [call({ with: { email: '${account}' }, condition: { type: 'device_property', property: 'platform', value: 'ios' } })],
      [],
      { variables: { account: { type: 'string', description: 'the account' } } }
    );
    const { byId, assertions } = await run(load(caller, typed([shown])));
    expect(byId.sign_in.status).toBe('skipped');
    expect(assertions).toEqual([expect.objectContaining({ assertion_id: 'sign_in.shown', status: 'failed' })]);
    expect(assertions[0].message).toMatch(/variable "email" has no value/);
  });

  test('each attempt of a retried call starts from a fresh scope', async () => {
    // Attempt 1 captures `seen`, then tap_submit fails; attempt 2's first
    // assertion reads `seen` before anything captured it again.
    const inner = [
      step('tap_email', 'tap', { target: 'Email' }),
      step('read_seen', 'capture_value', { target: 'Email', capture_to: 'seen' }),
      step('tap_submit', 'tap', { target: 'Submit' }),
    ];
    const early = { ...exists('early', 'tap_email'), target: '${seen}' };
    const sub = { ...subscenario(inner, [early]), variables: SEEN };
    const methods = { tap: (_args, n) => { if (n === 2) throw new Error('flaky tap'); } };
    const { byId, assertions } = await run(
      load(scenario([call({ retry_policy: { max_attempts: 2, backoff_ms: 0 } })]), sub),
      { methods }
    );
    expect(byId.sign_in).toMatchObject({ status: 'passed', retry_count: 1 });
    expect(assertions.map((a) => [a.assertion_id, a.status])).toEqual([['sign_in.early', 'failed']]);
    expect(assertions[0].message).toMatch(/variable "seen" has no value/);
  });
});

// Outputs (#449, PRD #443 slice S5): a call that passes writes each mapped
// output its subscenario captured into the caller's variable, which later
// caller steps and assertions read; a call that does not pass writes nothing.
describe('outputs returned to the caller (#449)', () => {
  const OUTPUTS = { display_name: { type: 'string' } };
  const USER = { user_name: { type: 'string', description: 'the signed-in name' } };
  // Reads the display name (by `pattern`), then taps Submit.
  const returning = (readStep = {}, pattern = '^User ') => ({
    ...subscenario([
      step('read_name', 'capture_value', { target_pattern: pattern, capture_to: 'display_name', ...readStep }),
      LOGIN_STEPS[1],
    ], []),
    outputs: OUTPUTS,
  });
  const NAMED = [[el('User Ann'), el('Submit'), el('Home')]];
  // The caller: the call mapping display_name to user_name, then a step and
  // an assertion reading `${user_name}`.
  const caller = (callExtra = {}, before = []) => scenario(
    [...before, call({ outputs: { display_name: 'user_name' }, ...callExtra }), step('echo', 'type', { value: '${user_name}' })],
    [{ ...exists('greeted', 'echo'), target: '${user_name}' }],
    { variables: USER }
  );
  const typedValues = (bridge) => bridge.of('type').map((c) => c.args[0]);

  test('a passing call\'s output is read by later caller steps and assertions, and recorded under both names', async () => {
    const loaded = load(caller(), returning());
    expect(loaded.warnings).toEqual([]);
    const { r, bridge, result, assertions } = await run(loaded, { elements: NAMED });
    expect(r.exitKind).toBe('ok');
    expect(typedValues(bridge)).toEqual(['User Ann']);
    expect(assertions.map((a) => [a.assertion_id, a.status])).toEqual([['greeted', 'passed']]);
    expect(result.captured_variables).toEqual({ 'sign_in.display_name': 'User Ann', user_name: 'User Ann' });
  });

  test('an output the call does not map is not returned', async () => {
    const loaded = load(caller({ outputs: {} }), returning());
    const { byId, result } = await run(loaded, { elements: NAMED });
    expect(byId.echo.error_message).toMatch(/^variable "user_name" has no value/);
    expect(result.captured_variables).toEqual({ 'sign_in.display_name': 'User Ann' });
  });

  test('a call skipped by its condition returns nothing: a later read fails as an undefined variable', async () => {
    const loaded = load(caller({ condition: { type: 'device_property', property: 'platform', value: 'ios' } }), returning());
    const { r, byId, result } = await run(loaded, { elements: NAMED });
    expect(r.exitKind).toBe('test_failed');
    expect(byId.sign_in.status).toBe('skipped');
    expect(byId.echo.status).toBe('failed');
    expect(byId.echo.error_message).toMatch(/^variable "user_name" has no value/);
    expect(result.captured_variables || {}).toEqual({});
  });

  test('a skipped call leaves a value the caller captured earlier as it was', async () => {
    const before = [step('read_user', 'capture_value', { target: 'Home', capture_to: 'user_name' })];
    const loaded = load(caller({ condition: { type: 'device_property', property: 'platform', value: 'ios' } }, before), returning());
    const { r, bridge } = await run(loaded, { elements: NAMED });
    expect(r.exitKind).toBe('ok');
    expect(typedValues(bridge)).toEqual(['Home']);
  });

  test('an optional call that fails returns nothing, though its inner capture is recorded', async () => {
    const loaded = load(caller({ optional: true }), returning());
    const { byId, result } = await run(loaded, { elements: [[el('User Ann'), el('Home')]] });
    expect(byId.sign_in.status).toBe('skipped');
    expect(byId.echo.error_message).toMatch(/^variable "user_name" has no value/);
    expect(result.captured_variables).toEqual({ 'sign_in.display_name': 'User Ann' });
  });

  test('a retried call returns its last attempt\'s value only', async () => {
    // Attempt 1 reads User Ann, then its tap fails; attempt 2 reads User Bob.
    const screens = (n) => (n === 1 ? NAMED[0] : [el('User Bob'), el('Submit'), el('Home')]);
    const methods = { tap: (_args, n) => { if (n === 1) throw new Error('flaky tap'); } };
    const loaded = load(caller({ retry_policy: { max_attempts: 2, backoff_ms: 0 } }), returning());
    const { r, bridge, byId, result } = await run(loaded, { elements: screens, methods });
    expect(r.exitKind).toBe('ok');
    expect(byId.sign_in).toMatchObject({ status: 'passed', retry_count: 1 });
    expect(typedValues(bridge)).toEqual(['User Bob']);
    expect(result.captured_variables).toEqual({ 'sign_in.display_name': 'User Bob', user_name: 'User Bob' });
  });

  test('a passing call whose capture step was skipped returns nothing for that output', async () => {
    const skipped = { condition: { type: 'device_property', property: 'platform', value: 'ios' } };
    const loaded = load(caller(), returning(skipped));
    expect(loaded.warnings).toEqual([]);
    const { byId, result } = await run(loaded, { elements: NAMED });
    expect(byId.sign_in.status).toBe('passed');
    expect(byId.echo.error_message).toMatch(/^variable "user_name" has no value/);
    expect(result.captured_variables || {}).toEqual({});
  });

  test('a passing call whose capture step was skipped leaves the caller\'s earlier value as it was', async () => {
    const skipped = { condition: { type: 'device_property', property: 'platform', value: 'ios' } };
    const before = [step('read_user', 'capture_value', { target: 'Home', capture_to: 'user_name' })];
    const { r, bridge, result } = await run(load(caller({}, before), returning(skipped)), { elements: NAMED });
    expect(r.exitKind).toBe('ok');
    expect(typedValues(bridge)).toEqual(['Home']);
    expect(result.captured_variables).toEqual({ user_name: 'Home' });
  });
});

// Nesting (#450): a call inside a call runs as a call inside a call. Each
// level binds its inputs from its caller's scope and returns its outputs to
// it, and every record carries the ids of every enclosing call.
describe('a call inside a call (#450)', () => {
  const OTP = {
    $schema_version: '2.2',
    subscenario_id: 'otp',
    inputs: { code: { type: 'string' } },
    outputs: { verified_name: { type: 'string' } },
    steps: [
      step('type_code', 'type', { value: '${code}' }),
      step('read_name', 'capture_value', { target: 'Home', capture_to: 'verified_name' }),
    ],
    assertions: [exists('home_seen', 'read_name')],
  };
  const LOGIN = {
    ...subscenario([
      LOGIN_STEPS[1],
      step('verify', 'run_scenario', { subscenario: 'otp', with: { code: '${email}' }, outputs: { verified_name: 'display_name' } }),
    ], []),
    inputs: { email: { type: 'string' } },
    outputs: { display_name: { type: 'string' } },
  };
  const caller = scenario([
    step('read_account', 'capture_value', { target: 'Email', capture_to: 'account' }),
    call({ with: { email: 'user-${account}' }, outputs: { display_name: 'final_name' } }),
    step('echo', 'type', { value: '${final_name}' }),
  ], [], {
    variables: {
      account: { type: 'string', description: 'the account' },
      final_name: { type: 'string', description: 'what the nested call read' },
    },
  });

  test('values pass down two levels and back up, every record under every enclosing call', async () => {
    fs.writeFileSync(path.join(root, '.mobile-automator', 'subscenarios', 'otp.json'), JSON.stringify(OTP));
    const loaded = load(caller, LOGIN);
    expect(loaded.warnings).toEqual([]);
    const { r, bridge, byId, result, assertions } = await run(loaded);

    expect(r.exitKind).toBe('ok');
    // The root's value reached the inner `type` through both inputs; the
    // inner capture came back through both outputs to the root's later step.
    expect(bridge.of('type').map((c) => c.args[0])).toEqual(['user-Email', 'Home']);
    expect(result.captured_variables).toEqual({
      account: 'Email',
      'sign_in.verify.verified_name': 'Home',
      'sign_in.display_name': 'Home',
      final_name: 'Home',
    });
    expect(byId.sign_in.sub_steps_executed.map((s) => [s.step_id, s.status])).toEqual([
      ['sign_in.tap_submit', 'passed'], ['sign_in.verify', 'passed'],
    ]);
    expect(byId.sign_in.sub_steps_executed[1].sub_steps_executed.map((s) => [s.step_id, s.status])).toEqual([
      ['sign_in.verify.type_code', 'passed'], ['sign_in.verify.read_name', 'passed'],
    ]);
    expect(assertions.map((a) => [a.assertion_id, a.step_id, a.status])).toEqual([
      ['sign_in.verify.home_seen', 'sign_in.verify.read_name', 'passed'],
    ]);
  });

  test('a failing step two levels down fails both calls, naming each', async () => {
    fs.writeFileSync(path.join(root, '.mobile-automator', 'subscenarios', 'otp.json'), JSON.stringify({
      ...OTP, steps: [OTP.steps[0], step('read_name', 'capture_value', { target: 'Nowhere', capture_to: 'verified_name' })],
    }));
    const { r, byId } = await run(load(caller, LOGIN));
    expect(r.exitKind).toBe('test_failed');
    expect(byId.sign_in.status).toBe('failed');
    expect(byId.sign_in.error_message).toMatch(/subscenario "login", .*sign_in\.verify/);
    expect(byId.sign_in.sub_steps_executed[1].error_message).toMatch(/subscenario "otp", .*sign_in\.verify\.read_name/);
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

// The agent path (#452): `glight validate --expanded` hands the agent the tree
// `glight run` executes, so the ids it reads there, in document order, are
// the ids a run records, id for id. Two calls, one nesting a third
// subscenario.
describe('validate --expanded names the ids a run records (#452)', () => {
  const { handleValidate } = require('../../../src/cli');
  const { flattenSteps } = require('../../../src/scenario/steps');

  const recordedIds = (records) => records.flatMap((s) => [s.step_id, ...recordedIds(s.sub_steps_executed || [])]);

  test('flattened view ids equal the recorded step ids, nested calls included', async () => {
    const OTP = {
      $schema_version: '2.2',
      subscenario_id: 'otp',
      steps: [step('tap_code', 'tap', { target: 'Email' }), step('tap_go', 'tap', { target: 'Submit' })],
      assertions: [exists('home_seen', 'tap_go')],
    };
    const LOGIN = subscenario([
      LOGIN_STEPS[0],
      step('verify', 'run_scenario', { subscenario: 'otp' }),
      LOGIN_STEPS[1],
    ]);
    fs.writeFileSync(path.join(root, '.mobile-automator', 'subscenarios', 'otp.json'), JSON.stringify(OTP));
    const loaded = load(scenario([
      step('first', 'press_back'),
      call(),
      step('confirm', 'run_scenario', { subscenario: 'otp' }),
      step('last', 'press_back'),
    ], [exists('signed_in', 'sign_in')]), LOGIN);

    const view = handleValidate({ validators, projectRoot: root }, loaded.file, { expanded: true, strict: true });
    expect(view.exitKind).toBe('ok');
    const viewIds = flattenSteps(view.envelope.data.scenario).map((e) => e.step.id);

    const { r, result, assertions } = await run(loaded);
    expect(r.exitKind).toBe('ok');
    expect(recordedIds(result.steps_executed)).toEqual(viewIds);
    expect(viewIds).toEqual([
      'first',
      'sign_in', 'sign_in.tap_email', 'sign_in.verify', 'sign_in.verify.tap_code', 'sign_in.verify.tap_go', 'sign_in.tap_submit',
      'confirm', 'confirm.tap_code', 'confirm.tap_go',
      'last',
    ]);
    // The assertions too: the view's root list is the run's, id for id.
    expect(assertions.map((a) => a.assertion_id).sort())
      .toEqual(view.envelope.data.scenario.assertions.map((a) => a.id).sort());
  });
});

// A stop two levels down (#452): the call's record holds the nested call's
// entry last, and that entry's own `sub_steps_executed` holds the deeper
// stop. The pending hint names the deepest stopped step and everything that
// already ran on the way; the agent finishes with ordinary verbs.
describe('a call stopped inside a nested call (#452)', () => {
  const { handleResultAddStep, handleResultAddAssertion, handleResultFinalize } = require('../../../src/cli');
  const OTP = {
    $schema_version: '2.2',
    subscenario_id: 'otp',
    steps: [step('tap_code', 'tap', { target: 'Email' }), step('tap_go', 'tap', { target: 'Submit' }), step('tap_after', 'tap', { target: 'Submit' })],
    assertions: [exists('home_seen', 'tap_after')],
  };
  const LOGIN = subscenario([LOGIN_STEPS[0], step('verify', 'run_scenario', { subscenario: 'otp' }), LOGIN_STEPS[1]], []);

  // The loader refuses an unsupported action, so swap one into the loaded
  // tree two levels down, as the one-level test above does.
  async function stopped() {
    fs.writeFileSync(path.join(root, '.mobile-automator', 'subscenarios', 'otp.json'), JSON.stringify(OTP));
    const loaded = load(scenario([call(), step('after', 'press_back')], [exists('signed_in', 'after')]), LOGIN);
    const inner = loaded.scenario.steps[0].sub_steps[1].sub_steps;
    inner[1] = { ...inner[1], action: 'clear_app_data' };
    return { loaded, ...(await run(loaded)) };
  }

  test('the record holds the deeper stop, and the hint names the deepest stopped step', async () => {
    const { r, byId } = await stopped();
    expect(r.exitKind).toBe('incomplete');
    expect(byId.sign_in).toMatchObject({ status: 'skipped', needs_agent: true });
    const verify = byId.sign_in.sub_steps_executed[1];
    expect(verify.step_id).toBe('sign_in.verify');
    expect(verify.sub_steps_executed.map((s) => [s.step_id, s.status])).toEqual([
      ['sign_in.verify.tap_code', 'passed'], ['sign_in.verify.tap_go', 'skipped'],
    ]);
    expect(r.envelope.hint).toContain(
      'Step sign_in stopped at its sub-step sign_in.verify.tap_go; glight run already ran sign_in.tap_email, sign_in.verify.tap_code. ' +
      'Do sign_in.verify.tap_go and every later sub-step of sign_in, then record sign_in once (not its sub-steps):'
    );
    expect(r.envelope.hint).toContain(`glight result add-step --run-id ${RUN_ID} --step-id sign_in --status <pass|fail|skipped>`);
  });

  test('the agent records the call step and the rest with ordinary verbs; finalize --scenario passes', async () => {
    const { loaded } = await stopped();
    const deps = { resultStoreFactory: (o) => new ResultStore(o), projectRoot: root, validators };
    const add = (fn, opts) => expect(fn(deps, { runId: RUN_ID, ...opts }).exitKind).toBe('ok');
    add(handleResultAddStep, { stepId: 'sign_in', status: 'pass' });
    add(handleResultAddStep, { stepId: 'after', status: 'pass' });
    add(handleResultAddAssertion, { assertionId: 'sign_in.verify.home_seen', stepId: 'sign_in.verify.tap_after', type: 'element_exists', pass: 'true', judge: 'agent' });
    add(handleResultAddAssertion, { assertionId: 'signed_in', stepId: 'after', type: 'element_exists', pass: 'true', judge: 'agent' });
    const fin = handleResultFinalize(deps, { runId: RUN_ID, scenario: loaded.file });
    expect(fin.exitKind).toBe('ok');
    expect(fin.envelope.data.status).toBe('passed');
    // The handover note lists every sub-step already run, the nested level too.
    const result = JSON.parse(fs.readFileSync(path.join(root, '.mobile-automator', 'results', `${RUN_ID}.json`), 'utf8'));
    expect(result.observations).toContainEqual(expect.objectContaining({
      type: 'state_context',
      step_id: 'sign_in',
      message: expect.stringContaining('it had already run sub-steps sign_in.tap_email, sign_in.verify.tap_code.'),
    }));
  });
});
