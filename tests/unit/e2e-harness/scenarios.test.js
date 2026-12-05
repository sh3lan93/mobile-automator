'use strict';

// The sample-app scenarios the real-device E2E runs, checked against the
// schema and against the probe screens captured from a real device. The
// device run is the real test; this catches a target that cannot possibly
// resolve, or resolves to the wrong element, before a 10-minute emulator job.

const fs = require('fs');
const os = require('os');
const path = require('path');

const evaluator = require('../../../src/assertion/evaluator');
const { createValidators } = require('../../../src/scenario/validator');
const { loadScenario, readSubscenario } = require('../../../src/scenario/load');
const { flattenSteps } = require('../../../src/scenario/steps');
const { jsonFileNames } = require('../../../src/util/json-file-names');
const { resolveTarget } = require('../../../src/run/resolve');
const { ACTION_CATALOG } = require('../../../src/device/action-catalog');
const { ResultStore } = require('../../../src/result/store');
const { finalizeRun } = require('../../../src/cli');
const { replay } = require('../../helpers/replay');
const { makeFakeBridge, makeFakeClock } = require('../../helpers/fake-bridge');
const { homeElements, moreElements } = require('./fixtures');

// The screen the probe fixtures were captured on; a run always passes it.
const SIZE = { width: 1280, height: 2856 };

const SCENARIOS = path.join(__dirname, '..', '..', '..', 'sample-app', 'scenarios');
const SUBSCENARIOS = path.join(SCENARIOS, 'subscenarios');
const GOLDEN_DIR = path.join(SCENARIOS, 'golden');
const CONFIG_FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'config.platform-agnostic.json');
const load = (name) => JSON.parse(fs.readFileSync(path.join(SCENARIOS, name), 'utf8'));
const validators = createValidators();
const CALL_ACTION = 'run_scenario';
// The harness runs each scenario through `mauto run` (#283), which executes
// every catalog action except the ones no verb reaches.
const runnable = (action) =>
  Object.prototype.hasOwnProperty.call(ACTION_CATALOG, action) && ACTION_CATALOG[action].resolution !== 'unsupported';
const OS_ID_SHAPE = /^[a-z0-9]+(_[a-z0-9]+)+$/; // e.g. bottom_nav_home

// Every scenario in scenarios/ is pre-flighted here, discovered the same way
// the runner (run-e2e.mjs) and the lint guard (e2e-agnostic.test.js) discover
// them — readdirSync — so a new scenario cannot reach the 10-minute emulator
// job, or silently skip an assertion (an `after_step` matching no step is
// never run, and the run passes), without passing these checks first.
const scenarioFiles = fs
  .readdirSync(SCENARIOS)
  .filter((f) => f.endsWith('.json'))
  .map((f) => path.basename(f));
// The subscenarios the harness copies into the workspace's subscenarios/
// (#455), listed as the CLI lists them. Never discovered as scenarios:
// subscenarios/ is a directory, not a top-level *.json.
const subscenarioFiles = jsonFileNames(SUBSCENARIOS);

// A scratch workspace laid out as run-e2e.mjs lays it out: the subscenarios
// in .mobile-automator/subscenarios/, so a scenario's calls resolve through
// the CLI's own loader (`mauto validate` / `mauto run`), never a hand-rolled
// expansion.
let root;
beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-e2e-scenarios-')));
  const subDir = path.join(root, '.mobile-automator', 'subscenarios');
  fs.mkdirSync(subDir, { recursive: true });
  fs.copyFileSync(CONFIG_FIXTURE, path.join(root, '.mobile-automator', 'config.json'));
  for (const f of subscenarioFiles) fs.copyFileSync(path.join(SUBSCENARIOS, f), path.join(subDir, f));
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

// `mauto validate --strict <file>` in that workspace: the expanded document,
// or a thrown failure naming the envelope.
function loadStrict(file) {
  const loaded = loadScenario(validators, path.join(SCENARIOS, file), { projectRoot: root, strict: true });
  if (loaded.failure) throw new Error(`${file}: ${JSON.stringify(loaded.failure.envelope)}`);
  return loaded;
}

describe('scenario discovery', () => {
  test('finds the shipped scenarios (the per-scenario checks below are not vacuous)', () => {
    expect(scenarioFiles).toEqual(expect.arrayContaining(['smoke_nav.json', 'golden_search_empty.json', 'subscenario_tabs.json']));
  });

  test('finds the shipped subscenarios, and never as scenarios', () => {
    expect(subscenarioFiles).toEqual(['open_tab.json', 'visit_tab.json']);
    for (const f of subscenarioFiles) expect(scenarioFiles).not.toContain(f);
  });
});

describe.each(subscenarioFiles)('subscenarios/%s', (file) => {
  test('validates as a subscenario through the loader a call uses, with no finding', () => {
    const loaded = readSubscenario(validators.subscenario, root, path.basename(file, '.json'), []);
    expect(loaded.failure).toBeUndefined();
    expect(loaded.kind).toBe('subscenario');
    expect(loaded.warnings).toEqual([]);
  });
});

describe.each(scenarioFiles)('%s', (file) => {
  const sc = load(file);
  // The tree `mauto run` executes: every call expanded (validate --expanded).
  const expanded = () => loadStrict(file).scenario;
  const calls = () => flattenSteps(sc).filter(({ step }) => step.action === CALL_ACTION);

  // 2.2 only where it is needed: a scenario that calls a subscenario must be
  // 2.2 (the first version with run_scenario); every other one stays 2.1, so
  // the E2E keeps proving that 2.1 files replay unchanged (backwards
  // compatibility is a locked invariant).
  test('is a valid platform-agnostic scenario, 2.2 exactly when it calls a subscenario', () => {
    expect(loadStrict(file).warnings).toEqual([]);
    expect(sc.$schema_version).toBe(calls().length > 0 ? '2.2' : '2.1');
    expect(sc.mode).toBe('platform-agnostic');
  });

  test('uses only actions `mauto run` executes, inside its calls too', () => {
    for (const { step } of flattenSteps(expanded())) expect([step.action, runnable(step.action)]).toEqual([step.action, true]);
  });

  test('targets are on-screen strings, not OS element ids, inside its calls too', () => {
    const tree = expanded();
    const targets = [
      ...flattenSteps(tree).map(({ step }) => step.target),
      ...(tree.assertions || []).map((a) => a.element_description),
    ].filter(Boolean);
    for (const t of targets) expect(t).not.toMatch(OS_ID_SHAPE);
  });

  test('every assertion follows a real step, inside its calls too', () => {
    const tree = expanded();
    const ids = new Set(flattenSteps(tree).map(({ step }) => step.id));
    for (const a of tree.assertions || []) expect([a.id, ids.has(a.after_step)]).toEqual([a.id, true]);
  });

  test('is tagged golden if and only if a golden fixture exists for it', () => {
    // The golden gate (lib/golden.js) is the `golden` tag, loud in both
    // directions; the shipped data must agree with itself.
    const tagged = (sc.tags || []).includes('golden');
    const fixture = path.join(GOLDEN_DIR, `${sc.scenario_id}.result.json`);
    expect(fs.existsSync(fixture)).toBe(tagged);
  });
});

describe('smoke_nav against the probe screens', () => {
  const sc = load('smoke_nav.json');
  const target = (id) => sc.steps.find((s) => s.id === id).target;

  test('"Home" alone would hit the leaked "Home & Kitchen" tile (#251), which is why the Home tab is targeted by its tab label', () => {
    expect(resolveTarget(moreElements(), 'Home', evaluator, { screenSize: SIZE }).element.text).toBe('Home & Kitchen');
    expect(resolveTarget(moreElements(), target('tap_home'), evaluator, { screenSize: SIZE }).element.accessibility_label).toMatch(/^Home\nTab 1 of 3/);
  });

  test('"More" from Home and "Categories" from More resolve to their nav items', () => {
    expect(resolveTarget(homeElements(), target('tap_more'), evaluator, { screenSize: SIZE }).element.accessibility_label).toMatch(/^More\nTab 3 of 3/);
    expect(resolveTarget(moreElements(), target('tap_categories'), evaluator, { screenSize: SIZE }).element.accessibility_label).toMatch(/^Categories\nTab 2 of 3/);
  });

  test('the header assertions discriminate the active tab', () => {
    const a = (id) => sc.assertions.find((x) => x.id === id);
    const check = (assertion, elements) =>
      evaluator.evaluate(
        { type: assertion.type, target: assertion.element_description, expected: assertion.expected_value },
        { elements }
      ).pass;
    // On More, the header is found before the nav label and reads exactly "More".
    expect(check(a('more_tab_active'), moreElements())).toBe(true);
    // On Home, the only "More" is the nav label, so the same assertion fails.
    expect(check(a('more_tab_active'), homeElements())).toBe(false);
    expect(check(a('home_tab_active'), homeElements())).toBe(true);
    expect(check(a('home_tab_active'), moreElements())).toBe(false);
  });
});

// subscenario_tabs (#455): the More tab through a nested call. The tab name
// goes in two levels (visit_tab -> open_tab) and the header comes back two
// levels; only targets smoke_nav already proves on every leg.
describe('subscenario_tabs against the probe screens', () => {
  const APP = load('subscenario_tabs.json').app_package;
  const innerStep = (tree, id) => flattenSteps(tree).find(({ step }) => step.id === id).step;

  test('the expanded tree nests open_tab inside visit_tab under the call\'s ids', () => {
    const tree = loadStrict('subscenario_tabs.json').scenario;
    expect(flattenSteps(tree).map(({ step }) => step.id)).toEqual([
      'launch', 'wait_home', 'visit_more', 'visit_more.open', 'visit_more.open.tap_tab', 'visit_more.open.read_header', 'tap_home',
    ]);
    expect(innerStep(tree, 'visit_more').expansion.subscenario_id).toBe('visit_tab');
    expect(innerStep(tree, 'visit_more.open').expansion.subscenario_id).toBe('open_tab');
    // Unsubstituted: the input is bound when the call runs.
    expect(innerStep(tree, 'visit_more.open.tap_tab').target).toBe('${tab}');
  });

  test('"More" taps the nav item from Home and reads the app-bar header on More', () => {
    const sc = load('subscenario_tabs.json');
    const tab = sc.steps.find((s) => s.id === 'visit_more').with.tab;
    expect(resolveTarget(homeElements(), tab, evaluator, { screenSize: SIZE }).element.accessibility_label).toMatch(/^More\nTab 3 of 3/);
    expect(evaluator.textOf(resolveTarget(moreElements(), tab, evaluator, { screenSize: SIZE }).element)).toBe('More');
  });

  test('replayed on a fake device, the input reaches the tap and the header comes back to the root', async () => {
    const loaded = loadStrict('subscenario_tabs.json');
    // Home until the first tap (More), More until the second (Home).
    let taps = 0;
    const bridge = makeFakeBridge({
      elements: () => (taps === 1 ? moreElements() : homeElements()),
      methods: { tap: () => { taps += 1; return null; }, getForegroundApp: () => APP },
    });
    const runId = 'run_20261206_120000';
    const r = await replay(
      {
        bridge,
        resultStoreFactory: (args) => new ResultStore(args),
        memoryStoreFactory: null,
        projectRoot: root,
        finalizeRun,
        clock: makeFakeClock(),
      },
      { scenario: loaded.scenario, runId, file: path.join(SCENARIOS, 'subscenario_tabs.json'), sha256: loaded.sha256, deviceId: null }
    );
    const result = JSON.parse(fs.readFileSync(path.join(root, '.mobile-automator', 'results', `${runId}.json`), 'utf8'));

    expect(r.exitKind).toBe('ok');
    // The input "More" reached open_tab's tap: it hit the More nav item.
    const moreNav = resolveTarget(homeElements(), 'More', evaluator, { screenSize: SIZE }).element.center;
    expect(bridge.of('tap')[0].args[0]).toEqual({ x: moreNav[0], y: moreNav[1] });
    // The header came back through both outputs to the root variable.
    expect(result.captured_variables).toEqual({
      'visit_more.open.header': 'More',
      'visit_more.header': 'More',
      more_header: 'More',
    });
    expect(result.assertion_results.map((a) => [a.assertion_id, a.status])).toEqual([['more_header_returned', 'passed']]);
    expect(result.executor.subscenarios.map((s) => s.subscenario_id)).toEqual(['visit_tab', 'open_tab']);
  });
});
