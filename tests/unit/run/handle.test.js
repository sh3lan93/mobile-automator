'use strict';

// handleRun: a run always ends finalized. An unexpected error (a store write,
// a bug) must not leave the result file `_in_progress`, and must still reach
// withEnvelope as the error it was.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { ResultStore } = require('../../../src/result/store');
const { finalizeRun } = require('../../../src/cli');
const { RUN_DATA_KEYS } = require('../../../src/run/summary');
const { replay } = require('../../helpers/replay');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');

const RUN_ID = 'run_20261111_110000';

let root;
const afterEachCleanup = [];
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-handle-run-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  for (const d of afterEachCleanup.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const scenario = {
  $schema_version: '2.1',
  scenario_id: 'demo',
  app_package: 'com.example.app',
  steps: [{ id: 'tap_more', action: 'tap', description: 'd', target: 'More' }],
  assertions: [{ id: 'a', after_step: 'tap_more', type: 'element_exists', description: 'd', element_description: 'More' }],
};

function deps(resultStoreFactory, finalize = jest.fn(finalizeRun)) {
  return {
    bridge: makeFakeBridge({ elements: [[el('More')]] }),
    resultStoreFactory,
    memoryStoreFactory: null,
    projectRoot: root,
    finalizeRun: finalize,
    clock: makeFakeClock(),
  };
}

// The scenario as prepareRun hands it over: parsed, plus its file and hash.
function prepared(sc, name = 'demo.json', dir = root) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(sc));
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return { scenario: sc, runId: RUN_ID, file, sha256, deviceId: 'emulator-5554' };
}

const resultFile = () => JSON.parse(fs.readFileSync(path.join(root, '.mobile-automator', 'results', `${RUN_ID}.json`), 'utf8'));

test('a passing run is finalized once and reported ok', async () => {
  const d = deps((args) => new ResultStore(args));
  const r = await replay(d, prepared(scenario));
  expect(r.exitKind).toBe('ok');
  expect(d.finalizeRun).toHaveBeenCalledTimes(1);
  expect(resultFile().status).toBe('passed');
});

// #436: the scenario's tags reach the result file, for the JUnit report.
test('the scenario\'s tags are written to the result file; a scenario without tags writes none', async () => {
  await replay(deps((args) => new ResultStore(args)), prepared({ ...scenario, tags: ['smoke', 'p0'] }));
  expect(resultFile().tags).toEqual(['smoke', 'p0']);
  fs.rmSync(path.join(root, '.mobile-automator'), { recursive: true, force: true });
  await replay(deps((args) => new ResultStore(args)), prepared(scenario));
  expect(resultFile()).not.toHaveProperty('tags');
});

test.each([
  ['ok', scenario, {}],
  ['test_failed', { ...scenario, steps: [{ ...scenario.steps[0], target: 'Nope' }] }, {}],
  ['environment', scenario, { junitPath: 'r.xml' }],
])('every result says it is a run outcome: %s (#387)', async (kind, sc, input) => {
  const d = { ...deps((args) => new ResultStore(args)), writeFile: () => { throw new Error('disk full'); } };
  expect(await replay(d, { ...prepared(sc), ...input })).toMatchObject({ exitKind: kind, runOutcome: true });
});

test('a store whose addAssertion throws: the run is still finalized, and the original error propagates', async () => {
  const boom = new Error('disk full');
  const d = deps((args) => {
    const store = new ResultStore(args);
    store.addAssertion = () => { throw boom; };
    return store;
  });
  await expect(replay(d, prepared(scenario))).rejects.toBe(boom);
  expect(d.finalizeRun).toHaveBeenCalledTimes(1);
  const file = resultFile();
  expect(file).not.toHaveProperty('_in_progress');
  expect(file.status).toBe('error');
  // The aborted run still says who ran it, against what.
  expect(file.executor).toMatchObject({ kind: 'runner', scenario_path: 'demo.json' });
  expect(file.steps_executed.at(-1)).toMatchObject({ step_id: 'tap_more', status: 'error', error_message: 'glight run aborted: disk full' });
});

test('a finalize that also throws does not mask the original error', async () => {
  const boom = new Error('disk full');
  const d = deps(
    (args) => {
      const store = new ResultStore(args);
      store.addAssertion = () => { throw boom; };
      return store;
    },
    jest.fn(() => { throw new Error('finalize broke too'); })
  );
  await expect(replay(d, prepared(scenario))).rejects.toBe(boom);
  expect(d.finalizeRun).toHaveBeenCalledTimes(1);
});

describe('provenance and the incomplete run (#275)', () => {
  const tier2 = {
    ...scenario,
    assertions: [
      ...scenario.assertions,
      { id: 'looks', after_step: 'tap_more', type: 'visual_state', description: 'd', expected_visual_state: 'loaded' },
    ],
  };

  test('the executor is the runner, with the device, the platform and the scenario path + sha256', async () => {
    const d = deps((args) => new ResultStore(args));
    const p = prepared(scenario);
    const r = await replay(d, p);
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.pending).toEqual([]);
    expect(r.envelope.data.executor).toMatchObject({
      kind: 'runner',
      platform: 'android',
      device_id: 'emulator-5554',
      scenario_path: 'demo.json',
      scenario_sha256: p.sha256,
    });
    expect(resultFile().executor).toEqual(r.envelope.data.executor);
  });

  test('a scenario outside the project root is recorded by its absolute path', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-handle-outside-'));
    try {
      const r = await replay(deps((args) => new ResultStore(args)), prepared(scenario, 'x.json', outside));
      expect(r.envelope.data.executor.scenario_path).toBe(path.join(outside, 'x.json'));
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('a relative scenario file resolves against the cwd dep, recorded relative to the root', async () => {
    const sub = path.join(root, 'sub');
    fs.mkdirSync(sub);
    const p = prepared(scenario);
    const r = await replay({ ...deps((args) => new ResultStore(args)), cwd: sub }, { ...p, file: path.join('..', 'demo.json') });
    expect(r.envelope.data.executor.scenario_path).toBe('demo.json');
  });

  test('a platform the bridge cannot report is recorded null, hinted, and the run goes on', async () => {
    const d = deps((args) => new ResultStore(args));
    const unknown = Object.assign(new Error('Cannot determine the platform of device "x".'), { code: 'platform_unknown' });
    d.bridge = makeFakeBridge({ elements: [[el('More')]], methods: { getDeviceInfo: () => { throw unknown; } } });
    const r = await replay(d, prepared(scenario));
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.executor.platform).toBeNull();
    expect(r.envelope.hint).toContain('platform unknown: the bridge could not report it');
    expect(resultFile().metadata).toMatchObject({ device_model: 'unknown', api_level: 'unknown' });
  });

  test('any other device-lookup failure propagates instead of becoming a null platform', async () => {
    const d = deps((args) => new ResultStore(args));
    d.bridge = makeFakeBridge({ elements: [[el('More')]], methods: { getDeviceInfo: () => { throw new Error('no device'); } } });
    await expect(replay(d, prepared(scenario))).rejects.toThrow('no device');
  });

  test('a Tier-2 assertion nobody judged: incomplete (exit kind), data.pending, and the commands that complete it', async () => {
    const d = deps((args) => new ResultStore(args));
    const r = await replay(d, prepared(tier2));
    expect(r.exitKind).toBe('incomplete');
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error).toMatchObject({ kind: 'incomplete', message: `run ${RUN_ID} incomplete: 1 assertion(s) need agent judgment` });
    expect(r.envelope.data).toMatchObject({
      status: 'incomplete',
      failures: [],
      pending: [{ assertion_id: 'looks', step_id: 'tap_more', type: 'visual_state' }],
    });
    expect(r.envelope.hint).toContain(`--assertion-id looks --type visual_state --pass <true|false> --judge agent`);
    expect(r.envelope.hint).toContain(`glight result finalize --run-id ${RUN_ID} --scenario ${path.join(root, 'demo.json')}`);
    expect(resultFile().status).toBe('incomplete');
  });

  test('a step that needs an agent: incomplete (exit kind), and the hint says what to do by hand', async () => {
    const d = deps((args) => new ResultStore(args));
    const needsHand = { ...scenario, steps: [{ id: 'wifi_off', action: 'disable_wifi', description: 'd' }], assertions: [] };
    const r = await replay(d, prepared(needsHand));
    expect(r.exitKind).toBe('incomplete');
    expect(r.envelope.error).toMatchObject({ kind: 'incomplete', message: `run ${RUN_ID} incomplete` });
    expect(r.envelope.data).toMatchObject({ status: 'incomplete', failed_step: null, failures: [], pending: [] });
    expect(r.envelope.hint).toContain('Pending step wifi_off: disable_wifi cannot be run by glight');
    expect(r.envelope.hint).toContain(`glight result finalize --run-id ${RUN_ID} --scenario ${path.join(root, 'demo.json')}`);
    expect(resultFile().steps_executed[0]).toMatchObject({ step_id: 'wifi_off', status: 'skipped', needs_agent: true });
  });

  // #329: a sub-step the runner cannot perform leaves its PARENT pending. The
  // hint must say which sub-step stopped it and which already ran, and the
  // agent records the parent (never the sub-step) to complete the run.
  test('a sub-step that needs an agent: the hint names it and the parent is what gets recorded', async () => {
    const d = deps((args) => new ResultStore(args));
    const nested = {
      ...scenario,
      steps: [{
        id: 'offline', action: 'tap', description: 'd', target: 'More',
        sub_steps: [
          { id: 'open_more', action: 'tap', description: 'd', target: 'More' },
          { id: 'wifi_off', action: 'disable_wifi', description: 'd' },
          { id: 'retry', action: 'tap', description: 'd', target: 'More' },
        ],
      }],
      assertions: [],
    };
    d.bridge = makeFakeBridge({ elements: [[el('More')]] });
    const r = await replay(d, prepared(nested));
    expect(r.exitKind).toBe('incomplete');
    expect(r.envelope.hint).toContain('Pending step offline: sub-step wifi_off: disable_wifi cannot be run by glight');
    expect(r.envelope.hint).toContain(
      'Step offline stopped at its sub-step wifi_off; glight run already ran open_more. ' +
      'Do wifi_off and every later sub-step of offline, then record offline once (not its sub-steps):'
    );
    expect(r.envelope.hint).toContain(`glight result add-step --run-id ${RUN_ID} --step-id offline --status <pass|fail|skipped>`);

    const store = new ResultStore({ runId: RUN_ID, projectRoot: root });
    store.addStep({ step_id: 'offline', status: 'pass' });
    const result = store.finalize();
    expect(result.status).toBe('passed');
    expect(result.steps_executed).toHaveLength(1);
    expect(result.observations).toContainEqual({
      type: 'state_context',
      step_id: 'offline',
      message: expect.stringMatching(/glight run left step 'offline' to the agent .*sub-step wifi_off.*; it had already run sub-steps open_more\. The agent recorded it passed\./),
    });
  });

  test('a failure beside a pending assertion is test_failed, still listing what is pending', async () => {
    const d = deps((args) => new ResultStore(args));
    d.bridge = makeFakeBridge({ elements: [[el('More')]] });
    const failing = {
      ...tier2,
      assertions: [
        { id: 'a', after_step: 'tap_more', type: 'element_exists', description: 'd', element_description: 'Nope' },
        tier2.assertions[1],
      ],
    };
    const r = await replay(d, prepared(failing));
    expect(r.exitKind).toBe('test_failed');
    expect(r.envelope.data.status).toBe('failed');
    expect(r.envelope.data.pending).toEqual([{ assertion_id: 'looks', step_id: 'tap_more', type: 'visual_state' }]);
  });
});

describe('result metadata (#389)', () => {
  const { createCliAjv } = require('../../../src/schemas/cli-ajv');
  const { toJUnit } = require('../../../src/result/junit');
  const validate = (() => {
    const ajv = createCliAjv();
    ajv.addFormat('date-time', true);
    return ajv.compile(require('../../../src/schemas/result_schema.json'));
  })();
  const fileStore = (args) => new ResultStore(args);
  const fails = { ...scenario, steps: [{ id: 'tap_x', action: 'tap', description: 'd', target: 'Nope' }], assertions: [] };
  const pends = { ...scenario, steps: [{ id: 'wifi_off', action: 'disable_wifi', description: 'd' }], assertions: [] };
  const flags = { appVersion: '1.2.3', environment: 'staging' };
  const filled = {
    app_version: '1.2.3', device_model: 'Pixel 9 Pro', api_level: '36', environment: 'staging', timestamp: expect.any(String),
  };

  test.each([
    ['passed', scenario, 'ok'],
    ['failed', fails, 'test_failed'],
    ['incomplete', pends, 'incomplete'],
  ])('a %s run records the device and the flags, in a schema-valid file', async (_label, sc, exitKind) => {
    const r = await replay(deps(fileStore), { ...prepared(sc), ...flags });
    expect(r.exitKind).toBe(exitKind);
    expect(resultFile().metadata).toEqual(filled);
    expect(validate(resultFile())).toBe(true);
  });

  test('an aborted run records them too', async () => {
    const d = deps((args) => {
      const store = new ResultStore(args);
      store.addAssertion = () => { throw new Error('disk full'); };
      return store;
    });
    await expect(replay(d, { ...prepared(scenario), ...flags })).rejects.toThrow('disk full');
    expect(resultFile().metadata).toEqual(filled);
  });

  // A field added to the shared list must be given a source here too.
  test('the runner supplies every metadata field, and has a source for each', async () => {
    const { METADATA_FIELDS } = require('../../../src/result/metadata');
    const d = deps(fileStore);
    await replay(d, { ...prepared(scenario), ...flags });
    const { metadata } = d.finalizeRun.mock.calls[0][1];
    expect(Object.keys(metadata)).toEqual([...METADATA_FIELDS]);
    expect(METADATA_FIELDS.filter((field) => metadata[field] === 'unknown')).toEqual([]);
  });

  test('an iOS device records its model and OS version', async () => {
    const d = { ...deps(fileStore), bridge: makeFakeBridge({ elements: [[el('More')]], platform: 'ios' }) };
    const r = await replay(d, prepared(scenario));
    expect(r.envelope.data.executor.platform).toBe('ios');
    expect(resultFile().metadata).toMatchObject({ device_model: 'iPhone 15', api_level: '17.0' });
  });

  test('the platform and the metadata come from one device lookup', async () => {
    const d = deps(fileStore);
    await replay(d, prepared(scenario));
    expect(d.bridge.of('getDeviceInfo')).toHaveLength(1);
    expect(d.bridge.of('getPlatform')).toHaveLength(0);
  });

  test('omitted flags are unknown, never the scenario\'s design-time metadata', async () => {
    const d = deps(fileStore);
    await replay(d, prepared({ ...scenario, metadata: { app_version: '9.9', environment: 'design' } }));
    expect(d.finalizeRun.mock.calls[0][1].metadata).toEqual({
      app_version: 'unknown', device_model: 'Pixel 9 Pro', api_level: '36', environment: 'unknown',
    });
    expect(resultFile().metadata).toMatchObject({ app_version: 'unknown', environment: 'unknown' });
  });

  test('a reused run id: metadata is all the latest run\'s, the executor and earlier steps stay the first run\'s', async () => {
    await replay(deps(fileStore), { ...prepared(scenario), ...flags });
    const { executor, steps_executed: steps } = resultFile();
    const d = { ...deps(fileStore), bridge: makeFakeBridge({ elements: [[el('More')]], platform: 'ios' }) };
    await replay(d, { ...prepared(scenario), deviceId: 'sim-1', appVersion: '2.0' });
    const file = resultFile();
    expect(file.metadata).toEqual({
      app_version: '2.0', device_model: 'iPhone 15', api_level: '17.0', environment: 'unknown', timestamp: expect.any(String),
    });
    expect(executor).toMatchObject({ platform: 'android', device_id: 'emulator-5554' });
    expect(file.executor).toEqual(executor);
    expect(file.steps_executed[0]).toEqual(steps[0]);
  });

  test('a reused run id on an unknown device clears the first run\'s device and flags', async () => {
    await replay(deps(fileStore), { ...prepared(scenario), ...flags });
    const unknown = Object.assign(new Error('x'), { code: 'platform_unknown' });
    const d = { ...deps(fileStore), bridge: makeFakeBridge({ elements: [[el('More')]], methods: { getDeviceInfo: () => { throw unknown; } } }) };
    await replay(d, { ...prepared(scenario), appVersion: '' });
    expect(resultFile().metadata).toMatchObject({
      app_version: 'unknown', device_model: 'unknown', api_level: 'unknown', environment: 'unknown',
    });
  });

  test('the JUnit report carries it as properties', async () => {
    await replay(deps(fileStore), { ...prepared(scenario), ...flags });
    const { xml } = toJUnit([resultFile()]);
    for (const [name, value] of [['app_version', '1.2.3'], ['device_model', 'Pixel 9 Pro'], ['api_level', '36'], ['environment', 'staging']]) {
      expect(xml).toContain(`<property name="metadata.${name}" value="${value}"/>`);
    }
  });

  // The whole path from the engine's captured device list.
  test.each([
    ['android-default', 'Pixel_9_Pro', 'Pixel 9 Pro', '36'],
    ['android-legacy', 'emulator-5554', 'Pixel 9 Pro', '36'],
    ['ios-sim', 'C6C6FFB9-7382-456B-9EE8-0047C8EEA80B', 'iPhone 15', '17.0'],
  ])('%s through the real bridge', async (source, device, model, level) => {
    const { DeviceBridge } = require('../../../src/device/bridge');
    const listing = JSON.parse(fs.readFileSync(
      path.join(__dirname, '..', '..', 'fixtures', 'device', 'mobile-mcp-1.0.13', `${source}.devices.txt`), 'utf8'
    ));
    const real = new DeviceBridge({ call: async () => listing, device });
    const d = { ...deps(fileStore), bridge: makeFakeBridge({ elements: [[el('More')]], methods: { getDeviceInfo: () => real.getDeviceInfo() } }) };
    await replay(d, prepared(scenario));
    expect(resultFile().metadata).toMatchObject({ device_model: model, api_level: level });
  });
});

describe('the frozen data shape (#282)', () => {
  const KEYS = [
    'run_id', 'scenario_id', 'status', 'result_path', 'duration_seconds', 'steps', 'assertions',
    'failed_step', 'failures', 'pending', 'junit_path', 'html_path', 'executor',
  ];

  test('a passed run carries exactly the frozen keys, with counts from the result file', async () => {
    const r = await replay(deps((args) => new ResultStore(args)), prepared(scenario));
    expect(r.exitKind).toBe('ok');
    expect(Object.keys(r.envelope.data)).toEqual(KEYS);
    expect(r.envelope.data).not.toHaveProperty('measurements');
    expect(r.envelope.data.steps).toEqual({ total: 1, passed: 1, failed: 0, error: 0, skipped: 0, needs_agent: 0 });
    expect(r.envelope.data.assertions).toEqual({ total: 1, passed: 1, failed: 0, skipped: 0, needs_agent: 0 });
    expect(r.envelope.data.junit_path).toBeNull();
    expect(r.envelope.data.html_path).toBeNull();
    expect(r.envelope.data.duration_seconds).toBe(resultFile().duration_seconds);
  });

  test('a failed run carries exactly the frozen keys', async () => {
    const failing = { ...scenario, steps: [{ id: 'tap_x', action: 'tap', description: 'd', target: 'Nope' }], assertions: [] };
    const r = await replay(deps((args) => new ResultStore(args)), prepared(failing));
    expect(r.exitKind).toBe('test_failed');
    expect(Object.keys(r.envelope.data)).toEqual(KEYS);
    expect(r.envelope.data.steps).toMatchObject({ total: 1, failed: 1 });
    expect(r.envelope.data.failed_step).toBe('tap_x');
  });

  test('an incomplete run carries exactly the frozen keys; a needs_agent step counts once', async () => {
    const needsHand = { ...scenario, steps: [{ id: 'wifi_off', action: 'disable_wifi', description: 'd' }], assertions: [] };
    const r = await replay(deps((args) => new ResultStore(args)), prepared(needsHand));
    expect(r.exitKind).toBe('incomplete');
    expect(Object.keys(r.envelope.data)).toEqual(KEYS);
    expect(r.envelope.data.steps).toEqual({ total: 1, passed: 0, failed: 0, error: 0, skipped: 0, needs_agent: 1 });
  });
});

describe('--html (#437)', () => {
  const { toJUnit } = require('../../../src/result/junit');
  const { toHtml } = require('../../../src/result/html');
  const { loadReportImages } = require('../../../src/result/report-images');
  const failing = { ...scenario, steps: [{ id: 'tap_x', action: 'tap', description: 'd', target: 'Nope' }], assertions: [] };
  const expectedHtml = () => toHtml([resultFile()], { images: loadReportImages(root, [resultFile()]) }).html;

  test.each([
    ['passed', scenario, 'ok'],
    ['failed', failing, 'test_failed'],
  ])('a %s run writes the report glight result export --format html would render, and names it', async (_label, sc, exitKind) => {
    const htmlPath = path.join(root, 'report.html');
    const r = await replay(deps((args) => new ResultStore(args)), { ...prepared(sc), htmlPath });
    expect(r.exitKind).toBe(exitKind);
    expect(r.envelope.data.html_path).toBe(htmlPath);
    expect(r.envelope.data.junit_path).toBeNull();
    expect(fs.readFileSync(htmlPath, 'utf8')).toBe(expectedHtml());
    expect(fs.readFileSync(htmlPath, 'utf8')).toMatch(/^<!doctype html>/);
  });

  test('--junit and --html together: both written, both named, JUnit first', async () => {
    const writeFile = jest.fn();
    const junitPath = path.join(root, 'r.xml');
    const htmlPath = path.join(root, 'r.html');
    const r = await replay({ ...deps((args) => new ResultStore(args)), writeFile }, { ...prepared(scenario), junitPath, htmlPath });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data).toMatchObject({ junit_path: junitPath, html_path: htmlPath });
    expect(writeFile.mock.calls).toEqual([
      [root, junitPath, toJUnit([resultFile()]).xml],
      [root, htmlPath, expectedHtml()],
    ]);
  });

  test('an HTML write that fails is environment, with the full data, html_path null and the written JUnit named', async () => {
    const junitPath = path.join(root, 'r.xml');
    const htmlPath = path.join(root, 'r.html');
    const writeFile = jest.fn((_root, file) => {
      if (file === htmlPath) throw new Error('EACCES');
    });
    const d = { ...deps((args) => new ResultStore(args)), writeFile };
    const r = await replay(d, { ...prepared(failing), junitPath, htmlPath });
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.error.message).toBe(`could not write the HTML report to ${htmlPath}: EACCES`);
    const resultPath = path.join('.mobile-automator', 'results', `${RUN_ID}.json`);
    expect(r.envelope.hint).toContain(`the run is failed and its result is saved to ${resultPath}.`);
    expect(r.envelope.data).toMatchObject({ status: 'failed', junit_path: junitPath, html_path: null, result_path: resultPath });
    expect(d.finalizeRun).toHaveBeenCalledTimes(1);
  });

  test('a JUnit write that fails stops before the HTML one: both paths null', async () => {
    const writeFile = jest.fn(() => { throw new Error('EROFS'); });
    const r = await replay(
      { ...deps((args) => new ResultStore(args)), writeFile },
      { ...prepared(scenario), junitPath: path.join(root, 'r.xml'), htmlPath: path.join(root, 'r.html') }
    );
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.error.message).toMatch(/^could not write the JUnit report to /);
    expect(r.envelope.data).toMatchObject({ junit_path: null, html_path: null });
    expect(writeFile).toHaveBeenCalledTimes(1);
  });

  test('an HTML path through a symlinked workspace directory is refused, never followed', async () => {
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-handle-run-outside-')));
    afterEachCleanup.push(outside);
    const ws = path.join(root, '.mobile-automator');
    fs.mkdirSync(ws);
    fs.symlinkSync(outside, path.join(ws, 'reports'));
    const htmlPath = path.join(ws, 'reports', 'r.html');
    const r = await replay(deps((args) => new ResultStore(args)), { ...prepared(scenario), htmlPath });
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.error.message).toMatch(/^Refusing to use workspace path /);
    expect(r.envelope.data).toMatchObject({ status: 'passed', html_path: null });
    expect(fs.readdirSync(outside)).toEqual([]);
  });
});

describe('--junit (#282)', () => {
  const { toJUnit } = require('../../../src/result/junit');
  const failing = { ...scenario, steps: [{ id: 'tap_x', action: 'tap', description: 'd', target: 'Nope' }], assertions: [] };

  test.each([
    ['passed', scenario, 'ok'],
    ['failed', failing, 'test_failed'],
  ])('a %s run writes the report glight result export would render, and names it', async (_label, sc, exitKind) => {
    const junitPath = path.join(root, 'report.xml');
    const r = await replay(deps((args) => new ResultStore(args)), { ...prepared(sc), junitPath });
    expect(r.exitKind).toBe(exitKind);
    expect(r.envelope.data.junit_path).toBe(junitPath);
    expect(fs.readFileSync(junitPath, 'utf8')).toBe(toJUnit([resultFile()]).xml);
  });

  test('a write that fails is environment, after finalize, with the full data and junit_path null', async () => {
    // Outside the project: in it, the walk would refuse the file itself (#362).
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-handle-run-elsewhere-'));
    afterEachCleanup.push(elsewhere);
    const junitPath = path.join(elsewhere, 'gone', 'report.xml');
    // The parent turns into a file after prepareRun checked it.
    fs.writeFileSync(path.join(elsewhere, 'gone'), 'x');
    const d = deps((args) => new ResultStore(args));
    const r = await replay(d, { ...prepared(scenario), junitPath });
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error.message).toMatch(new RegExp(`^could not write the JUnit report to ${junitPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: `));
    const resultPath = path.join('.mobile-automator', 'results', `${RUN_ID}.json`);
    expect(r.envelope.hint).toContain(resultPath);
    expect(r.envelope.data).toMatchObject({ status: 'passed', junit_path: null, result_path: resultPath });
    expect(d.finalizeRun).toHaveBeenCalledTimes(1);
    expect(resultFile().status).toBe('passed');
  });

  test('the writer is injectable; its failure overrides a test_failed exit too', async () => {
    const d = { ...deps((args) => new ResultStore(args)), writeFile: () => { throw new Error('EACCES'); } };
    const r = await replay(d, { ...prepared(failing), junitPath: path.join(root, 'r.xml') });
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.error.message).toBe(`could not write the JUnit report to ${path.join(root, 'r.xml')}: EACCES`);
    expect(r.envelope.data.status).toBe('failed');
  });

  test('the writer is called with the project root, the path and the report', async () => {
    const writeFile = jest.fn();
    const junitPath = path.join(root, 'r.xml');
    await replay({ ...deps((args) => new ResultStore(args)), writeFile }, { ...prepared(scenario), junitPath });
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile).toHaveBeenCalledWith(root, junitPath, toJUnit([resultFile()]).xml);
  });

  // #347: --junit is a path the user chose; one that lands in the workspace is
  // written through safe-fs, so a committed link on the way is refused, never
  // followed. The default writer (no writeFile injected) is the one under test.
  describe('a report path inside the workspace (#347)', () => {
    let outside;
    beforeEach(() => {
      outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-handle-run-outside-')));
      fs.writeFileSync(path.join(outside, 'r.xml'), 'SECRET-CANARY');
    });
    afterEach(() => {
      fs.rmSync(outside, { recursive: true, force: true });
    });

    test('through a symlinked directory: environment, the refusal\'s hint plus the saved result, the outside unchanged', async () => {
      const ws = path.join(root, '.mobile-automator');
      fs.mkdirSync(ws);
      fs.symlinkSync(outside, path.join(ws, 'reports'));
      const junitPath = path.join(ws, 'reports', 'r.xml');
      const d = deps((args) => new ResultStore(args));

      const r = await replay(d, { ...prepared(scenario), junitPath });

      expect(r.exitKind).toBe('environment');
      expect(r.envelope.ok).toBe(false);
      expect(r.envelope.error.kind).toBe('environment');
      expect(r.envelope.error.message).toMatch(/^Refusing to use workspace path /);
      expect(r.envelope.error.message).toContain(path.join(ws, 'reports'));
      const resultPath = path.join('.mobile-automator', 'results', `${RUN_ID}.json`);
      expect(r.envelope.hint).toMatch(/never follows links/);
      expect(r.envelope.hint).not.toMatch(/Check the directory exists and is writable/);
      expect(r.envelope.hint).toContain(`The run is passed and its result is saved to ${resultPath}.`);
      expect(r.envelope.data).toMatchObject({ status: 'passed', junit_path: null, result_path: resultPath });
      expect(JSON.stringify(r)).not.toContain('SECRET-CANARY');
      expect(fs.readdirSync(outside)).toEqual(['r.xml']);
      expect(fs.readFileSync(path.join(outside, 'r.xml'), 'utf8')).toBe('SECRET-CANARY');
      expect(resultFile().status).toBe('passed');
    });

    test('a clean workspace path is written', async () => {
      const junitPath = path.join(root, '.mobile-automator', 'reports', 'r.xml');
      const r = await replay(deps((args) => new ResultStore(args)), { ...prepared(scenario), junitPath });
      expect(r.exitKind).toBe('ok');
      expect(r.envelope.data.junit_path).toBe(junitPath);
      expect(fs.readFileSync(junitPath, 'utf8')).toBe(toJUnit([resultFile()]).xml);
    });
  });
});

// #438: the report writer both verbs share. `glight suite` hands it every
// scenario's result and gets one merged document per format.
describe('writeReports (#438)', () => {
  const { writeReports } = require('../../../src/run/handle');
  const { REPORTS } = require('../../../src/result/reports');
  const results = [
    { run_id: 'run_20261205_100000', scenario_id: 'a', status: 'passed', steps_executed: [], assertion_results: [] },
    { run_id: 'run_20261205_100001', scenario_id: 'b', status: 'failed', steps_executed: [], assertion_results: [] },
  ];

  test('renders every result into one document per requested format, in registry order', () => {
    const writeFile = jest.fn();
    const requested = Object.fromEntries(REPORTS.map(({ option, format }) => [option, path.join(root, `r.${format}`)]));
    const { paths, failed } = writeReports({ projectRoot: root, writeFile, results }, requested);
    expect(failed).toBeUndefined();
    expect(paths).toEqual(requested);
    expect(writeFile.mock.calls).toEqual(REPORTS.map(({ option, render }) => [root, requested[option], render(root, results).document]));
    const xml = writeFile.mock.calls[0][2];
    expect(xml.match(/<testsuite /g)).toHaveLength(2);
  });

  test('a failed write is returned with the paths written before it', () => {
    const err = new Error('EROFS');
    const requested = { junitPath: path.join(root, 'r.xml'), htmlPath: path.join(root, 'r.html') };
    const writeFile = (_r, file) => { if (file === requested.htmlPath) throw err; };
    expect(writeReports({ projectRoot: root, writeFile, results }, requested)).toEqual({
      paths: { junitPath: requested.junitPath, htmlPath: null },
      failed: { err, label: 'HTML', file: requested.htmlPath },
    });
  });
});

// #438: `glight suite` renders its merged report from what each run finalized,
// never by reading the files back, so replayAndFinalize hands the result over.
// handleRun keeps it out of what `glight run` emits.
describe('the finalized result (#438)', () => {
  const { replayAndFinalize, handleRun } = require('../../../src/run/handle');
  const failing = { ...scenario, steps: [{ ...scenario.steps[0], target: 'Nope' }] };

  test.each([
    ['ok', scenario],
    ['test_failed', failing],
  ])('replayAndFinalize returns the result it finalized: %s', async (kind, sc) => {
    const r = await replayAndFinalize(deps((args) => new ResultStore(args)), { ...prepared(sc), device: null });
    expect(r.exitKind).toBe(kind);
    expect(r.result).toEqual(resultFile());
  });

  test('replayAndFinalize returns the run outcome only: no envelope, no report written', async () => {
    const writeFile = jest.fn();
    const d = { ...deps((args) => new ResultStore(args)), writeFile };
    const r = await replayAndFinalize(d, { ...prepared(failing), device: null, junitPath: 'r.xml', htmlPath: 'r.html' });
    expect(Object.keys(r).sort()).toEqual(['data', 'exitKind', 'hints', 'result', 'timeoutHint']);
    expect(writeFile).not.toHaveBeenCalled();
    expect(r.exitKind).toBe('test_failed');
    // The run's frozen data, with no report named.
    expect(Object.keys(r.data)).toEqual([...RUN_DATA_KEYS]);
    expect(r.data).toMatchObject({ run_id: RUN_ID, status: 'failed', junit_path: null, html_path: null });
    expect(r.data.failures).not.toHaveLength(0);
  });

  test('handleRun\'s data is the outcome\'s, with the written reports named', async () => {
    const junitPath = path.join(root, 'r.xml');
    const d = { ...deps((args) => new ResultStore(args)), writeFile: jest.fn() };
    const outcome = await replayAndFinalize(d, { ...prepared(failing), device: null });
    fs.rmSync(path.join(root, '.mobile-automator'), { recursive: true, force: true });
    const r = await handleRun({ ...d, bridge: makeFakeBridge({ elements: [[el('More')]] }) }, { ...prepared(failing), device: null, junitPath });
    expect(r.envelope.data).toEqual({ ...outcome.data, junit_path: junitPath });
    expect(Object.keys(r.envelope.data)).toEqual([...RUN_DATA_KEYS]);
  });

  test('handleRun returns only the envelope, the exit kind and runOutcome', async () => {
    const r = await handleRun(deps((args) => new ResultStore(args)), { ...prepared(failing), device: null });
    expect(Object.keys(r).sort()).toEqual(['envelope', 'exitKind', 'runOutcome']);
  });
});

// #438: the hints that are about the run as a whole (the store's warnings,
// "platform unknown"), apart from the sentences that say where to look in this
// run's data, so `glight suite` can carry them without those.
describe('the finalize-level hints (#438)', () => {
  const { replayAndFinalize, handleRun } = require('../../../src/run/handle');
  const failing = { ...scenario, steps: [{ ...scenario.steps[0], target: 'Nope' }] };

  test('a failed run on an unknown platform: hints holds "platform unknown", never the data.failures sentence', async () => {
    const r = await replayAndFinalize(deps((args) => new ResultStore(args)), { ...prepared(failing), device: null });
    expect(r.exitKind).toBe('test_failed');
    expect(r.hints).toEqual(['platform unknown: the bridge could not report it']);
    const run = await handleRun(deps((args) => new ResultStore(args)), { ...prepared(failing), device: null });
    expect(run.envelope.hint).toContain('See data.failures');
  });

  test('a passing run on a known platform has none', async () => {
    const r = await replayAndFinalize(deps((args) => new ResultStore(args)), { ...prepared(scenario), device: { platform: 'android' } });
    expect(r.hints).toEqual([]);
  });
});

// #438: a run with no verdict hands over the engine timeout's own hint, so
// `glight suite` can carry it; any other run hands over null.
describe('the engine-timeout hint (#438)', () => {
  const { replayAndFinalize } = require('../../../src/run/handle');
  const { callTimeoutError } = require('../../../src/device/device-call');
  const timedOut = (methods) => ({
    ...deps((args) => new ResultStore(args)),
    bridge: makeFakeBridge({ elements: [[el('More')]], methods }),
  });

  test('a run with no verdict: timeoutHint is the timeout error\'s own hint', async () => {
    const r = await replayAndFinalize(
      timedOut({ tap: () => { throw callTimeoutError('mobile_click_on_screen_at_coordinates', 60000); } }),
      { ...prepared(scenario), device: { platform: 'android' } }
    );
    expect(r.exitKind).toBe('timeout');
    expect(r.timeoutHint).toBe(callTimeoutError('x', 1).hint);
  });

  test('a failed and a passed run: timeoutHint is null', async () => {
    const failing = { ...scenario, steps: [{ ...scenario.steps[0], target: 'Nope' }] };
    for (const sc of [scenario, failing]) {
      const r = await replayAndFinalize(deps((args) => new ResultStore(args)), { ...prepared(sc), device: null });
      expect(r.timeoutHint).toBeNull();
    }
  });
});
