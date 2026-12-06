'use strict';

// `glight suite <path...>` (#438) through the real program, on a scripted fake
// bridge: the refusals before any device work, and a two-scenario suite (one
// passing, one failing) that exits 6 with two result files and one JUnit
// report holding a <testsuite> per scenario.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildProgram } = require('../../../src/cli');
const { exitCodeFor, render } = require('../../../src/output/envelope');
const { SUITE_DATA_KEYS } = require('../../../src/run/suite/summary');
const { renderSuiteHuman } = require('../../../src/output/suite-human');
const { callTimeoutError } = require('../../../src/device/device-call');
const { runTracePath } = require('../../../src/observe/paths');
const { readTrace } = require('../../../src/observe/trace');
const { makeFakeBridge, makeFakeClock, homeElements } = require('../../helpers/fake-bridge');

const ENV_KEYS = ['GLIGHT_RUN_ID', 'GLIGHT_LOG_DIR', 'GLIGHT_LOG_LEVEL'];

let saved;
let root;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-suite-verb-'));
  fs.mkdirSync(path.join(root, '.mobile-automator'));
  fs.writeFileSync(path.join(root, '.mobile-automator', 'config.json'), '{}');
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  fs.rmSync(root, { recursive: true, force: true });
});

function scenario(id, { target = 'More', tags } = {}) {
  return {
    $schema_version: '2.1',
    scenario_id: id,
    name: id,
    description: 'd',
    platform: 'android',
    app_package: 'com.example.app',
    mode: 'platform-agnostic',
    metadata: { app_version: 'debug', environment: 'ci' },
    steps: [
      { id: 'launch', action: 'launch_app', description: 'Launch' },
      { id: 'tap_more', action: 'tap', description: 'Tap', target },
    ],
    assertions: [],
    ...(tags ? { tags } : {}),
  };
}

function write(rel, sc) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof sc === 'string' ? sc : JSON.stringify(sc));
  return file;
}

async function suiteCli(args, { bridge = makeFakeBridge({ elements: [homeElements()] }) } = {}) {
  const emitted = [];
  const factory = jest.fn(async () => ({ bridge, close: async () => {} }));
  await buildProgram({
    projectRoot: root,
    deviceBridgeFactory: factory,
    emit: (r) => emitted.push(r),
    clock: makeFakeClock(),
    platform: 'darwin',
  }).parseAsync(['node', 'glight', 'suite', ...args]);
  expect(emitted).toHaveLength(1);
  return { r: emitted[0], factory, bridge };
}

const results = () => {
  const dir = path.join(root, '.mobile-automator', 'results');
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};

describe('glight suite — refusals before any device work', () => {
  test('a scenario that fails its strict load refuses the whole suite, exit 3, nothing run', async () => {
    write('flows/a.json', scenario('a'));
    write('flows/b.json', '{ nope');
    const { r, factory } = await suiteCli([path.join(root, 'flows')]);
    expect(r.exitKind).toBe('invalid_input');
    expect(exitCodeFor(r.exitKind)).toBe(3);
    expect(factory).not.toHaveBeenCalled();
    expect(results()).toEqual([]);
  });

  test('an empty selection is invalid_input', async () => {
    write('flows/a.json', scenario('a', { tags: ['smoke'] }));
    const { r, factory } = await suiteCli([path.join(root, 'flows'), '--include-tags', 'nightly']);
    expect(r.exitKind).toBe('invalid_input');
    expect(r.envelope.error.message).toBe('no scenario selected');
    expect(factory).not.toHaveBeenCalled();
  });

  test.each([
    [['--timeout-ms', '0'], 'invalid --timeout-ms "0"'],
    [['--judge', 'agent'], 'unknown --judge "agent"'],
  ])('%j is invalid_input before the scenarios are read', async (flags, message) => {
    // The scenario path does not exist: the option refusal comes first.
    const { r, factory } = await suiteCli([path.join(root, 'missing.json'), ...flags]);
    expect(r.envelope.error.message).toBe(message);
    expect(factory).not.toHaveBeenCalled();
  });

  test('--junit into a missing directory is invalid_input naming the suite', async () => {
    write('a.json', scenario('a'));
    const { r, factory } = await suiteCli([path.join(root, 'a.json'), '--junit', path.join(root, 'nope', 'r.xml')]);
    expect(r.exitKind).toBe('invalid_input');
    expect(r.envelope.hint).toMatch(/glight suite writes the report there/);
    expect(factory).not.toHaveBeenCalled();
  });

  test('outside a workspace it fails environment', async () => {
    fs.rmSync(path.join(root, '.mobile-automator'), { recursive: true });
    const emitted = [];
    await buildProgram({ cwd: root, workspace: { kind: 'none', searched: [root] }, emit: (r) => emitted.push(r), platform: 'darwin' })
      .parseAsync(['node', 'glight', 'suite', path.join(root, 'a.json')]);
    expect(emitted[0].exitKind).toBe('environment');
  });
});

describe('glight suite — a suite', () => {
  test('one passing, one failing: exit 6, two result files, one JUnit with a <testsuite> per scenario', async () => {
    write('flows/a_pass.json', scenario('a_pass'));
    write('flows/b_fail.json', scenario('b_fail', { target: 'Definitely Not On Screen' }));
    const junit = path.join(root, 'suite.xml');
    const { r, factory } = await suiteCli([path.join(root, 'flows'), '--junit', junit]);

    expect(factory).toHaveBeenCalledTimes(1);
    expect(r.exitKind).toBe('test_failed');
    expect(exitCodeFor(r.exitKind)).toBe(6);
    expect(r.runOutcome).toBe(true);
    const { data } = r.envelope;
    expect(Object.keys(data)).toEqual([...SUITE_DATA_KEYS]);
    expect(data.status).toBe('failed');
    expect(data.totals).toEqual({ scenarios: 2, passed: 1, failed: 1, incomplete: 0, no_verdict: 0, not_run: 0 });
    expect(data.scenarios.map((s) => [s.scenario_id, s.file, s.status, s.error_kind])).toEqual([
      ['a_pass', path.join('flows', 'a_pass.json'), 'passed', null],
      ['b_fail', path.join('flows', 'b_fail.json'), 'failed', 'test_failed'],
    ]);
    expect(data.junit_path).toBe(junit);
    expect(data.html_path).toBeNull();

    // Two distinct run ids, each a finalized result file.
    const ids = data.scenarios.map((s) => s.run_id);
    expect(new Set(ids).size).toBe(2);
    expect(results()).toEqual(ids.map((id) => `${id}.json`).sort());
    for (const s of data.scenarios) {
      const file = JSON.parse(fs.readFileSync(path.join(root, s.result_path), 'utf8'));
      expect(file).toMatchObject({ run_id: s.run_id, scenario_id: s.scenario_id, status: s.status });
      // Each scenario stamped its own run trace.
      const events = readTrace(runTracePath(root, s.run_id), { projectRoot: root }).events;
      expect(events.filter((e) => e.event === 'run.start')).toHaveLength(1);
    }

    const xml = fs.readFileSync(junit, 'utf8');
    expect(xml.match(/<testsuite /g)).toHaveLength(2);
    expect(xml).toContain('a_pass');
    expect(xml).toContain('b_fail');
  });

  // #454: each result renders through the one report path, so a call's
  // inner step reaches the merged reports beside a plain scenario's suite.
  test('a scenario with a failing subscenario call: the merged reports show the inner step it stopped at', async () => {
    write('.mobile-automator/subscenarios/login.json', {
      $schema_version: '2.2',
      subscenario_id: 'login',
      steps: [
        { id: 'tap_more', action: 'tap', description: 'Tap', target: 'More' },
        { id: 'tap_submit', action: 'tap', description: 'Tap', target: 'Definitely Not On Screen' },
      ],
      assertions: [],
    });
    write('flows/a_pass.json', scenario('a_pass'));
    write('flows/b_call.json', {
      ...scenario('b_call'),
      $schema_version: '2.2',
      steps: [
        { id: 'launch', action: 'launch_app', description: 'Launch' },
        { id: 'sign_in', action: 'run_scenario', description: 'Sign in', subscenario: 'login' },
      ],
    });
    const junit = path.join(root, 'suite.xml');
    const html = path.join(root, 'suite.html');
    const { r } = await suiteCli([path.join(root, 'flows'), '--junit', junit, '--html', html]);

    expect(r.envelope.data.scenarios.map((s) => [s.scenario_id, s.status])).toEqual([['a_pass', 'passed'], ['b_call', 'failed']]);
    const xml = fs.readFileSync(junit, 'utf8');
    expect(xml.match(/<testsuite /g)).toHaveLength(2);
    expect(xml).toContain('<testcase name="step: sign_in.tap_submit" classname="b_call"');
    expect(xml).toContain('<property name="call" value="sign_in"/>');
    const page = fs.readFileSync(html, 'utf8');
    expect(page).toContain('<details open><summary>inner steps (2)</summary>');
    expect(page).toContain('<code>sign_in.tap_submit</code>');
  });

  test('--fail-fast leaves the scenarios after the first failure not run', async () => {
    write('flows/a_fail.json', scenario('a_fail', { target: 'Definitely Not On Screen' }));
    write('flows/b_pass.json', scenario('b_pass'));
    const { r } = await suiteCli([path.join(root, 'flows'), '--fail-fast']);
    expect(r.envelope.data.scenarios.map((s) => s.status)).toEqual(['failed', 'not_run']);
    expect(results()).toHaveLength(1);
  });

  test('--exclude-tags drops a tagged scenario', async () => {
    write('flows/a.json', scenario('a', { tags: ['slow'] }));
    write('flows/b.json', scenario('b'));
    const { r } = await suiteCli([path.join(root, 'flows'), '--exclude-tags', 'slow']);
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.scenarios.map((s) => s.scenario_id)).toEqual(['b']);
  });

  test('an engine timeout stops the suite with exit 2 and no crash probe', async () => {
    write('flows/a.json', scenario('a'));
    write('flows/b.json', scenario('b'));
    const bridge = makeFakeBridge({
      elements: [homeElements()],
      methods: { tap: () => { throw callTimeoutError('mobile_click_on_screen_at_coordinates', 60000); }, listCrashes: () => [] },
    });
    const { r } = await suiteCli([path.join(root, 'flows')], { bridge });
    expect(r.exitKind).toBe('timeout');
    expect(exitCodeFor(r.exitKind)).toBe(2);
    expect(r.envelope.data.scenarios.map((s) => [s.status, s.error_kind])).toEqual([['error', 'timeout'], ['not_run', null]]);
    expect(Object.keys(r.envelope.data)).toEqual([...SUITE_DATA_KEYS]);
    expect(bridge.of('listCrashes')).toEqual([]);
  });

  test('--human renders the suite summary', async () => {
    write('flows/a_pass.json', scenario('a_pass'));
    write('flows/b_fail.json', scenario('b_fail', { target: 'Definitely Not On Screen' }));
    const { r } = await suiteCli([path.join(root, 'flows')]);
    expect(r.renderHuman).toBe(renderSuiteHuman);
    const text = renderSuiteHuman(r.envelope);
    expect(text).toMatch(/^error \[test_failed\]: suite failed/);
    expect(text).toMatch(/suite failed in .*: 2 scenarios, 1 passed, 1 failed/);
    expect(text).toMatch(/passed\s+a_pass/);
    expect(text).toMatch(/failed\s+b_fail/);
    // JSON output is unchanged by a renderer.
    expect(JSON.parse(render(r.envelope, { human: false }))).toEqual(r.envelope);
  });
});
