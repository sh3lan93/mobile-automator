'use strict';

// The in-process runner behind `glight run`, ported case for case from the
// real-device harness's executor tests (retired with the executor in replay
// R7, #283, when the harness became a caller of `glight run`).
// The harness drove `glight` subprocesses; the runner drives a DeviceBridge and
// a ResultStore directly, so these tests use a scripted fake bridge and a real
// ResultStore on a temp workspace, and assert on the result file it writes.

const fs = require('fs');
const os = require('os');
const path = require('path');

const evaluator = require('../../../src/assertion/evaluator');
const catalog = require('../../../src/device/action-catalog');
const { ResultStore } = require('../../../src/result/store');
const { workspaceDir } = require('../../../src/workspace/layout');
const { runScenario } = require('../../../src/run/runner');
const { runSettings } = require('../../../src/run/settings');
const { makeFakeBridge, makeFakeClock, homeElements, el } = require('../../helpers/fake-bridge');
const { tmpDir, snapshot } = require('../../helpers/workspace-safety');

const RUN_ID = 'run_20261021_120000';

function scenario(steps, assertions = []) {
  return {
    $schema_version: '2.1',
    scenario_id: 'demo',
    app_package: 'com.example.app',
    steps,
    assertions,
  };
}

let projectRoot;
beforeEach(() => {
  projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-run-'));
});
afterEach(() => {
  fs.rmSync(projectRoot, { recursive: true, force: true });
});

async function exec(sc, bridge, extra = {}) {
  const store = new ResultStore({ runId: RUN_ID, scenarioId: sc.scenario_id, projectRoot });
  const traced = [];
  const r = await runScenario({
    scenario: sc,
    bridge,
    store,
    evaluator,
    catalog,
    projectRoot,
    runId: RUN_ID,
    clock: makeFakeClock(),
    settings: runSettings(null),
    trace: { start: () => traced.push('start'), step: (ok) => traced.push({ step: ok }) },
    ...extra,
  });
  // What the runner recorded, before anything finalizes it.
  const file = JSON.parse(fs.readFileSync(store.file, 'utf8'));
  // The run status is not the runner's to decide: finalize derives it from
  // the records (deriveRunStatus), exactly as finalizeRun does for `glight run`.
  const finalized = store.finalize();
  return { outcome: r, ...r, failures: r.failures.map((f) => f.message), file, finalized, traced, store };
}

describe('runScenario', () => {
  // executor: "launch_app launches the app package, then gates on a non-empty element list"
  test('launch_app cold-starts the app package, then gates on a non-empty element list', async () => {
    const b = makeFakeBridge({ elements: [[], [], homeElements()] });
    const r = await exec(scenario([{ id: 'launch', action: 'launch_app', description: 'd' }]), b);
    expect(r.finalized.status).toBe('passed');
    expect(b.calls[0]).toEqual({ method: 'restartApp', args: ['com.example.app'] });
    expect(b.of('listElements')).toHaveLength(3);
  });

  // executor: "launch_app with cold %s passes --resume only when cold === false"
  test.each([
    ['absent', {}, 'restartApp'],
    ['true', { cold: true }, 'restartApp'],
    ['false', { cold: false }, 'launchApp'],
  ])('launch_app with cold %s resumes only when cold === false', async (_label, extra, method) => {
    const b = makeFakeBridge({ elements: [homeElements()] });
    const r = await exec(scenario([{ id: 'launch', action: 'launch_app', description: 'd', ...extra }]), b);
    expect(r.finalized.status).toBe('passed');
    expect(b.calls[0]).toEqual({ method, args: ['com.example.app'] });
    expect(b.methods()).not.toContain(method === 'launchApp' ? 'restartApp' : 'launchApp');
  });

  // executor: "drift gate: zero elements after a successful launch fails with the drift message, never "not found""
  test('drift gate: zero elements after a successful launch fails with the drift message, never "not found"', async () => {
    const b = makeFakeBridge({ elements: [[]] });
    const r = await exec(scenario([{ id: 'launch', action: 'launch_app', description: 'd' }]), b);
    expect(r.finalized.status).toBe('failed');
    expect(r.failures.join('\n')).toContain('engine returned zero elements after a successful launch of com.example.app');
    expect(r.failures.join('\n')).not.toMatch(/not found/i);
    expect(r.file.steps_executed).toHaveLength(1);
    expect(r.file.steps_executed[0].status).toBe('failed');
    expect(r.file.steps_executed[0].error_message).toContain('zero elements');
  });

  // executor: "the drift gate is not retried: a retry_policy cannot paper over it"
  test('the drift gate is not retried: a retry_policy cannot paper over it', async () => {
    const b = makeFakeBridge({ elements: [[]] });
    const r = await exec(
      scenario([{ id: 'launch', action: 'launch_app', description: 'd', on_failure: 'retry', retry_policy: { max_attempts: 3, backoff_ms: 10 } }]),
      b
    );
    expect(b.of('restartApp')).toHaveLength(1);
    expect(r.file.steps_executed[0].retry_count).toBe(0);
  });

  // executor: "tap resolves the target through the CLI matcher and taps its center"
  test('tap resolves the target through the CLI matcher and taps its center', async () => {
    const elements = homeElements();
    const more = elements.find((e) => evaluator.matches(e, 'More'));
    const b = makeFakeBridge({ elements: [elements] });
    const r = await exec(scenario([{ id: 'tap_more', action: 'tap', description: 'd', target: 'More' }]), b);
    expect(r.finalized.status).toBe('passed');
    expect(b.of('tap')).toEqual([{ method: 'tap', args: [{ x: more.center[0], y: more.center[1] }] }]);
  });

  // #421: on a search screen the default engine lists an off-screen copy of a
  // result (parked right of the 1280-wide screen) before the visible one. The
  // run taps the visible copy, and an element_visible assertion passes on it.
  test('tap skips an off-screen copy listed first and lands on the on-screen one (#421)', async () => {
    const off = el('Groceries', { bounds: [1328, 561, 2513, 621], center: [1920, 591] });
    const on = el('Groceries', { bounds: [40, 900, 1240, 960], center: [640, 930] });
    const b = makeFakeBridge({ elements: [[off, on]], screenSize: { width: 1280, height: 2856 } });
    const r = await exec(
      scenario(
        [{ id: 'open', action: 'tap', description: 'd', target: 'Groceries' }],
        [{ id: 'shown', after_step: 'open', type: 'element_visible', description: 'd', element_description: 'Groceries' }]
      ),
      b
    );
    expect(r.finalized.status).toBe('passed');
    expect(b.of('tap')).toEqual([{ method: 'tap', args: [{ x: 640, y: 930 }] }]);
  });

  // #421: a step's element_visible condition reads the screen size through the
  // runner's condition env, so an off-screen-only match skips the step.
  test('an element_visible condition is false when the only match is off-screen (#421)', async () => {
    const off = el('Promo', { bounds: [1328, 561, 2513, 621], center: [1920, 591] });
    const b = makeFakeBridge({ elements: [[off]], screenSize: { width: 1280, height: 2856 } });
    const r = await exec(
      scenario([{ id: 'close_promo', action: 'tap', description: 'd', target: 'Promo', condition: { type: 'element_visible', element_description: 'Promo' } }]),
      b
    );
    expect(r.file.steps_executed[0].status).toBe('skipped');
    expect(b.of('tap')).toHaveLength(0);
  });

  // executor: "tap on a missing target fails the step and lists what was on screen"
  test('tap on a missing target fails the step and lists what was on screen', async () => {
    const b = makeFakeBridge({ elements: [[el('Sample Shop')]] });
    const r = await exec(scenario([{ id: 'tap_x', action: 'tap', description: 'd', target: 'Checkout' }]), b);
    expect(r.finalized.status).toBe('failed');
    expect(r.failures.join('\n')).toContain('Sample Shop');
    expect(b.methods()).not.toContain('tap');
  });

  // executor: "wait_for_element polls until the target appears"
  test('wait_for_element polls until the target appears', async () => {
    const b = makeFakeBridge({ elements: [[el('Loading')], [el('Loading')], [el('Sample Shop')]] });
    const r = await exec(
      scenario([{ id: 'wait_home', action: 'wait_for_element', description: 'd', target: 'Sample Shop', wait_config: { type: 'element_visible', timeout_ms: 30000 } }]),
      b
    );
    expect(r.finalized.status).toBe('passed');
    expect(b.of('listElements')).toHaveLength(3);
  });

  // executor: "wait_for_element times out at wait_config.timeout_ms"
  test('wait_for_element times out at wait_config.timeout_ms', async () => {
    const b = makeFakeBridge({ elements: [[el('Loading')]] });
    const r = await exec(
      scenario([{ id: 'wait_home', action: 'wait_for_element', description: 'd', target: 'Sample Shop', wait_config: { type: 'element_visible', timeout_ms: 3000 } }]),
      b
    );
    expect(r.finalized.status).toBe('failed');
    expect(r.failures.join('\n')).toMatch(/timed out after 3000ms: no element matches target "Sample Shop"/);
    // 3000ms at a 1500ms poll: t=0, 1500, 3000.
    expect(b.of('listElements')).toHaveLength(3);
  });

  // executor: "type sends the step value; semantic actions go through press"
  test('type sends the step value; semantic actions go through pressSemantic', async () => {
    const b = makeFakeBridge({ platform: 'android' });
    const r = await exec(
      scenario([
        { id: 'type_q', action: 'type', description: 'd', value: 'zzzz' },
        { id: 'hide', action: 'dismiss_keyboard', description: 'd' },
        { id: 'back', action: 'press_back', description: 'd' },
      ]),
      b
    );
    expect(r.finalized.status).toBe('passed');
    const input = b.calls.filter((c) => c.method !== 'getPlatform');
    expect(input).toEqual([
      { method: 'type', args: ['zzzz'] },
      { method: 'pressButton', args: ['BACK'] },
      { method: 'pressButton', args: ['BACK'] },
    ]);
  });

  // executor: "an action the harness does not implement is a step error, not a silent pass"
  test('an action the runner does not implement is a step error, not a silent pass', async () => {
    const b = makeFakeBridge();
    const r = await exec(
      scenario([{ id: 'mystery', action: 'teleport', description: 'd', on_failure: 'retry', retry_policy: { max_attempts: 3 } }]),
      b
    );
    expect(r.finalized.status).toBe('failed');
    expect(r.failures.join('\n')).toContain('action "teleport" is not supported by glight run yet');
    expect(r.file.steps_executed[0].retry_count).toBe(0);
    // Nothing reached the device except the failure evidence.
    expect(b.methods()).toEqual(['screenshot']);
  });

  // executor: "retry_policy: retries with backoff and records the attempt count on pass"
  test('retry_policy: retries with backoff and records the attempt count on pass', async () => {
    const clock = makeFakeClock();
    const b = makeFakeBridge({
      elements: [[el('Home')]],
      methods: {
        tap: (_args, n) => {
          if (n < 3) throw new Error('flaky device');
          return null;
        },
      },
    });
    const r = await exec(
      scenario([{ id: 'tap_home', action: 'tap', description: 'd', target: 'Home', on_failure: 'retry', retry_policy: { max_attempts: 3, backoff_ms: 500 } }]),
      b,
      { clock }
    );
    expect(r.finalized.status).toBe('passed');
    expect(r.file.steps_executed[0]).toMatchObject({ status: 'passed', retried: true, retry_count: 2 });
    // Two backoffs of 500ms between three attempts.
    expect(clock.now()).toBe(1000);
  });

  // executor: "stops after the first failed step and still finalizes as failed"
  test('stops after the first failed step and reports the run failed', async () => {
    const b = makeFakeBridge({
      elements: [[el('Home')]],
      methods: { tap: () => { throw new Error('tap broke'); } },
    });
    const r = await exec(
      scenario([
        { id: 'tap_home', action: 'tap', description: 'd', target: 'Home' },
        { id: 'type_q', action: 'type', description: 'd', value: 'never' },
      ]),
      b
    );
    expect(r.finalized.status).toBe('failed');
    expect(r.failedStep).toBe('tap_home');
    expect(r.failures.join('\n')).toContain('tap broke');
    expect(b.methods()).not.toContain('type');
    expect(r.file.steps_executed.map((s) => s.step_id)).toEqual(['tap_home']);
    // A failed step always gets evidence, checkpoint or not.
    const rel = path.relative(projectRoot, path.join(workspaceDir(projectRoot), 'screenshots', 'demo', RUN_ID, 'step_tap_home_failure.png'));
    expect(r.file.steps_executed[0].screenshot).toBe(rel);
    // The runner records; finalize belongs to the CLI (finalizeRun).
    expect(r.file).not.toHaveProperty('status');
  });

  // executor: "checkpoint captures a screenshot under screenshots/<scenario>/<run>/ and records it"
  test('checkpoint captures a screenshot under screenshots/<scenario>/<run>/ and records it', async () => {
    const b = makeFakeBridge({ elements: [[el('Home')]] });
    await exec(scenario([{ id: 'tap_home', action: 'tap', description: 'd', target: 'Home', checkpoint: true }]), b);
    const abs = path.join(workspaceDir(projectRoot), 'screenshots', 'demo', RUN_ID, 'step_tap_home.png');
    expect(b.of('screenshot')).toEqual([{ method: 'screenshot', args: [abs] }]);
    expect(fs.existsSync(abs)).toBe(true);
    const r = JSON.parse(fs.readFileSync(path.join(workspaceDir(projectRoot), 'results', `${RUN_ID}.json`), 'utf8'));
    expect(r.steps_executed[0].screenshot).toBe(path.relative(projectRoot, abs));
  });

  test('a failed screenshot is noted on the step as a state_context observation, not fatal', async () => {
    const b = makeFakeBridge({
      elements: [[el('Home')]],
      methods: { screenshot: () => { throw new Error('no disk'); } },
    });
    const r = await exec(scenario([{ id: 'tap_home', action: 'tap', description: 'd', target: 'Home', checkpoint: true }]), b);
    expect(r.finalized.status).toBe('passed');
    expect(r.file.steps_executed[0].screenshot).toBeNull();
    const rel = path.join('.mobile-automator', 'screenshots', 'demo', RUN_ID, 'step_tap_home.png');
    expect(r.file.observations).toEqual([
      { type: 'state_context', step_id: 'tap_home', message: `screenshot ${rel} failed: no disk` },
    ]);
  });

  // #347: the engine writes step evidence wherever it is told, so a committed
  // `screenshots -> elsewhere` would land it there. The refusal is noted on
  // the step like any capture failure; the device is never asked.
  test('a screenshots/ dir planted as a link is refused: no capture, a note on the step, outside empty', async () => {
    const outside = tmpDir('glight-run-outside-');
    fs.mkdirSync(workspaceDir(projectRoot), { recursive: true });
    fs.symlinkSync(outside, path.join(workspaceDir(projectRoot), 'screenshots'));
    const b = makeFakeBridge({ elements: [[el('Home')]] });

    const r = await exec(scenario([{ id: 'tap_home', action: 'tap', description: 'd', target: 'Home', checkpoint: true }]), b);

    expect(r.finalized.status).toBe('passed');
    expect(r.file.steps_executed[0].screenshot).toBeNull();
    expect(b.of('screenshot')).toEqual([]);
    expect(snapshot(outside)).toEqual({});
    const rel = path.join('.mobile-automator', 'screenshots', 'demo', RUN_ID, 'step_tap_home.png');
    const [note] = r.file.observations;
    expect(note).toMatchObject({ type: 'state_context', step_id: 'tap_home' });
    expect(note.message).toMatch(new RegExp(`^screenshot ${rel.replace(/[.]/g, '\\.')} failed: Refusing to use workspace path `));
  });

  test('an ambiguous tap target is recorded as exactly one state_context observation on its step', async () => {
    const b = makeFakeBridge({ elements: [[el('Home', { center: [1, 2] }), el('Home again', { center: [3, 4] })]] });
    const r = await exec(scenario([{ id: 'tap_home', action: 'tap', description: 'd', target: 'Home' }]), b);
    expect(r.file.observations).toEqual([
      { type: 'state_context', step_id: 'tap_home', message: 'target "Home" matched 2 elements; used the first' },
    ]);
  });

  test('an ambiguous target resolved on every retry is still noted once', async () => {
    const b = makeFakeBridge({
      elements: [[el('Home'), el('Home again')]],
      methods: { tap: (_args, n) => { if (n < 2) throw new Error('flaky'); return null; } },
    });
    const r = await exec(
      scenario([{ id: 'tap_home', action: 'tap', description: 'd', target: 'Home', retry_policy: { max_attempts: 2, backoff_ms: 0 } }]),
      b
    );
    expect(r.file.observations.filter((o) => o.type === 'state_context')).toHaveLength(1);
  });

  test('an unambiguous tap target records no observation', async () => {
    const b = makeFakeBridge({ elements: [[el('Home'), el('More')]] });
    const r = await exec(scenario([{ id: 'tap_home', action: 'tap', description: 'd', target: 'Home' }]), b);
    expect(r.file.observations).toEqual([]);
  });

  test('a screenshot directory that cannot be created is not fatal: the step is still recorded', async () => {
    // A file where the screenshots directory should be makes mkdir throw.
    fs.mkdirSync(workspaceDir(projectRoot), { recursive: true });
    fs.writeFileSync(path.join(workspaceDir(projectRoot), 'screenshots'), 'not a directory');
    const b = makeFakeBridge({ elements: [[el('Home')]] });
    const r = await exec(
      scenario([
        { id: 'tap_home', action: 'tap', description: 'd', target: 'Home', checkpoint: true },
        { id: 'back', action: 'press_back', description: 'd' },
      ]),
      b
    );
    expect(r.file.steps_executed.map((s) => [s.step_id, s.status, s.screenshot])).toEqual([
      ['tap_home', 'passed', null],
      ['back', 'passed', null],
    ]);
    expect(r.finalized.status).toBe('passed');
  });

  test('an unexpected error records the running step as error, then propagates', async () => {
    const b = makeFakeBridge({ elements: [[el('More')]] });
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'demo', projectRoot });
    store.addAssertion = () => { throw new Error('disk full'); };
    await expect(
      runScenario({
        scenario: scenario(
          [{ id: 'tap_more', action: 'tap', description: 'd', target: 'More' }],
          [{ id: 'a', after_step: 'tap_more', type: 'element_exists', description: 'd', element_description: 'More' }]
        ),
        bridge: b, store, evaluator, catalog, projectRoot, runId: RUN_ID, clock: makeFakeClock(), settings: runSettings(null),
      })
    ).rejects.toThrow('disk full');
    const file = JSON.parse(fs.readFileSync(store.file, 'utf8'));
    expect(file.steps_executed.map((s) => [s.step_id, s.status, s.error_message])).toEqual([
      ['tap_more', 'passed', null],
      ['tap_more', 'error', 'glight run aborted: disk full'],
    ]);
  });

  test('a store that cannot record the abort does not mask the original error', async () => {
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'demo', projectRoot });
    store.addStep = () => { throw new Error('read-only'); };
    await expect(
      runScenario({
        scenario: scenario([{ id: 'back', action: 'press_back', description: 'd' }]),
        bridge: makeFakeBridge(), store, evaluator, catalog, projectRoot, runId: RUN_ID, clock: makeFakeClock(), settings: runSettings(null),
      })
    ).rejects.toThrow('read-only');
  });

  // executor: "assertions run after their step via assert, then add-assertion records the verdict"
  test('assertions run after their step through the evaluator, and the verdict is recorded', async () => {
    const b = makeFakeBridge({ elements: [[el('More'), el('No products match your search')]] });
    const r = await exec(
      scenario(
        [{ id: 'tap_more', action: 'tap', description: 'd', target: 'More' }],
        [
          { id: 'more_header', after_step: 'tap_more', type: 'element_text', description: 'd', element_description: 'More', expected_value: 'More' },
          { id: 'no_results', after_step: 'tap_more', type: 'text_contains', description: 'd', expected_substring: 'No products match' },
        ]
      ),
      b
    );
    expect(r.finalized.status).toBe('passed');
    expect(r.file.assertion_results).toEqual([
      expect.objectContaining({ assertion_id: 'more_header', status: 'passed', expected: 'More', message: "Element 'More' text equals 'More'." }),
      expect.objectContaining({ assertion_id: 'no_results', status: 'passed', expected: 'No products match' }),
    ]);
    // The step is recorded before its assertions, which read the screen after it.
    // A tap reads the screen size with the list, to resolve on-screen targets only (#421).
    expect(b.methods()).toEqual(['listElements', 'getScreenSize', 'tap', 'listElements', 'listElements']);
  });

  // executor: "a failed assertion fails the scenario without stopping later steps"
  test('a failed assertion fails the scenario without stopping later steps', async () => {
    const b = makeFakeBridge({ elements: [[el('More', { text: 'Mehr', accessibility_label: 'More' })]] });
    const r = await exec(
      scenario(
        [
          { id: 'tap_more', action: 'tap', description: 'd', target: 'More' },
          { id: 'hide', action: 'dismiss_keyboard', description: 'd' },
        ],
        [{ id: 'hdr', after_step: 'tap_more', type: 'element_text', description: 'd', element_description: 'More', expected_value: 'More' }]
      ),
      b
    );
    expect(r.finalized.status).toBe('failed');
    // Failed on an assertion, not a step.
    expect(r.failedStep).toBeNull();
    expect(b.methods()).toContain('pressButton');
    expect(r.file.assertion_results[0].status).toBe('failed');
    expect(r.failures.join('\n')).toContain('hdr');
  });

  // Replay R2 (#275): a Tier-2 assertion is pending, never a
  // failure and never a silent pass.
  describe('assertion provenance (#275)', () => {
    const tier2 = scenario(
      [{ id: 'hide', action: 'dismiss_keyboard', description: 'd' }],
      [{ id: 'looks', after_step: 'hide', type: 'visual_state', description: 'd', expected_visual_state: 'loaded' }]
    );

    test('a Tier-2 assertion is always recorded needs_agent, judge.by none, and is not a failure', async () => {
      const r = await exec(tier2, makeFakeBridge());
      expect(r.file.assertion_results).toEqual([
        expect.objectContaining({
          assertion_id: 'looks',
          step_id: 'hide',
          type: 'visual_state',
          status: 'needs_agent',
          mechanical: false,
          judge: { by: 'none' },
        }),
      ]);
      expect(r.file.assertion_results[0].message).toMatch(/^needs agent judgment \(.+\)$/);
      expect(r.failures).toEqual([]);
      expect(r.finalized.status).toBe('incomplete');
    });

    test('a mechanical verdict is recorded mechanical, judge.by mauto', async () => {
      const r = await exec(
        scenario(
          [{ id: 'hide', action: 'dismiss_keyboard', description: 'd' }],
          [{ id: 'there', after_step: 'hide', type: 'element_exists', description: 'd', element_description: 'Home' }]
        ),
        makeFakeBridge({ elements: [[el('Home')]] })
      );
      expect(r.file.assertion_results[0]).toMatchObject({ status: 'passed', mechanical: true, judge: { by: 'mauto' } });
    });

    // R5a (#276): screen_title is decided by glight against the screen size,
    // which is fetched only for the types that need it. Each case runs in its
    // own workspace (beforeEach), so its verdict is assertion_results[0].
    const titled = (expected_text) => scenario(
      [{ id: 'hide', action: 'dismiss_keyboard', description: 'd' }],
      [{ id: 'titled', after_step: 'hide', type: 'screen_title', description: 'd', expected_text }]
    );

    test('screen_title passes mechanically when the title sits in the top band', async () => {
      const b = makeFakeBridge({ elements: [homeElements()], screenSize: { width: 1280, height: 2856 } });
      const r = await exec(titled('Sample Shop'), b);
      expect(r.file.assertion_results).toHaveLength(1);
      expect(r.file.assertion_results[0]).toMatchObject({
        type: 'screen_title', status: 'passed', mechanical: true, judge: { by: 'mauto' }, expected: 'Sample Shop',
      });
      expect(b.of('getScreenSize')).toHaveLength(1);
    });

    test('screen_title fails mechanically when no element carries the title', async () => {
      const b = makeFakeBridge({ elements: [homeElements()] });
      const r = await exec(titled('Checkout'), b);
      expect(r.file.assertion_results).toHaveLength(1);
      expect(r.file.assertion_results[0]).toMatchObject({
        type: 'screen_title', status: 'failed', mechanical: true, judge: { by: 'mauto' }, expected: 'Checkout',
      });
      expect(b.of('getScreenSize')).toHaveLength(1);
    });

    test('types that need no screen size never fetch it', async () => {
      const b = makeFakeBridge({ elements: [[el('Allow'), el('Deny'), el('Allow camera access?')]] });
      const r = await exec(
        scenario(
          [{ id: 'hide', action: 'dismiss_keyboard', description: 'd' }],
          [
            { id: 'there', after_step: 'hide', type: 'element_exists', description: 'd', element_description: 'Allow' },
            { id: 'asked', after_step: 'hide', type: 'permission_dialog_shown', description: 'd', permission_name: 'camera' },
          ]
        ),
        b
      );
      expect(r.file.assertion_results.map((a) => [a.assertion_id, a.status, a.judge])).toEqual([
        ['there', 'passed', { by: 'mauto' }],
        ['asked', 'passed', { by: 'mauto' }],
      ]);
      expect(b.of('getScreenSize')).toHaveLength(0);
    });
  });

  // executor: "every verb carries GLIGHT_RUN_ID so the run has a trace"
  test('the run is traced: run.start first, then one run.step per recorded step', async () => {
    const b = makeFakeBridge({ elements: [[el('Home')]], methods: { tap: () => { throw new Error('tap broke'); } } });
    const r = await exec(
      scenario([
        { id: 'hide', action: 'dismiss_keyboard', description: 'd' },
        { id: 'tap_home', action: 'tap', description: 'd', target: 'Home' },
        { id: 'never', action: 'press_back', description: 'd' },
      ]),
      b
    );
    expect(r.traced).toEqual(['start', { step: true }, { step: false }]);
  });

  // executor: "assert and finalize accept test_failed; every other verb accepts nothing"
  test('a failed mechanical assertion is persisted as a failed verdict, not thrown', async () => {
    const b = makeFakeBridge({ elements: [[el('Other')]] });
    const r = await exec(
      scenario(
        [{ id: 'hide', action: 'dismiss_keyboard', description: 'd' }],
        [{ id: 'gone', after_step: 'hide', type: 'element_exists', description: 'd', element_description: 'More' }]
      ),
      b
    );
    expect(r.file.assertion_results).toEqual([
      expect.objectContaining({ assertion_id: 'gone', status: 'failed', expected: null }),
    ]);
  });

  // executor: "a failed-assert verdict returned through the accepted path is recorded as --pass false"
  test('a mechanical false verdict is recorded failed with the evaluator message', async () => {
    const b = makeFakeBridge({ elements: [[el('X', { accessibility_label: 'More' })]] });
    const r = await exec(
      scenario(
        [{ id: 'tap_more', action: 'tap', description: 'd', target: 'More' }],
        [{ id: 'hdr', after_step: 'tap_more', type: 'element_text', description: 'd', element_description: 'More', expected_value: 'More' }]
      ),
      b
    );
    expect(r.finalized.status).toBe('failed');
    expect(r.file.assertion_results[0]).toMatchObject({ status: 'failed', message: "Element 'More' text is 'X', expected 'More'." });
  });

  test('an evaluator that throws records the assertion failed as errored', async () => {
    const b = makeFakeBridge();
    const broken = { ...evaluator, evaluate: () => { throw new Error('boom'); } };
    const r = await exec(
      scenario(
        [{ id: 'hide', action: 'dismiss_keyboard', description: 'd' }],
        [{ id: 'a', after_step: 'hide', type: 'element_exists', description: 'd', element_description: 'More' }]
      ),
      b,
      { evaluator: broken }
    );
    expect(r.finalized.status).toBe('failed');
    expect(r.file.assertion_results[0]).toMatchObject({ status: 'failed', message: 'assertion errored: boom' });
  });

  // executor: "returns the result file path under the workspace"
  test('records into the store it was given: results/<run_id>.json under the workspace', async () => {
    const r = await exec(scenario([{ id: 'hide', action: 'dismiss_keyboard', description: 'd' }]), makeFakeBridge());
    expect(r.store.file).toBe(path.join(workspaceDir(projectRoot), 'results', `${RUN_ID}.json`));
    expect(r.file.run_id).toBe(RUN_ID);
    expect(r.outcome).toEqual({ failures: [], failedStep: null });
    expect(r.finalized.status).toBe('passed');
  });
});

// executor: describe('makeRunId') — the id format now lives in src/run/run-id.js
// and is covered by tests/unit/run/run-id.test.js.
