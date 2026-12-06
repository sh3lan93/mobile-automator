'use strict';

// Subscenario provenance (#451): which subscenarios a loaded scenario reaches
// (subscenariosUsed), and a loaded scenario's sha256 covering every one of
// them, so editing a reached subscenario changes the scenario's hash.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { subscenariosUsed } = require('../../../src/scenario/expand');
const { loadScenario } = require('../../../src/scenario/load');
const { createValidators } = require('../../../src/scenario/validator');

const callStep = (id, subscenarioId, sha256, extra = {}) => ({
  id, action: 'run_scenario', subscenario: subscenarioId, description: 'Call',
  expansion: { subscenario_id: subscenarioId, sha256, inputs: {}, types: {} },
  sub_steps: [],
  ...extra,
});

describe('subscenariosUsed', () => {
  test('a scenario with no call reaches none', () => {
    expect(subscenariosUsed({ steps: [{ id: 'launch', action: 'launch_app' }] })).toEqual([]);
    expect(subscenariosUsed({})).toEqual([]);
    expect(subscenariosUsed(null)).toEqual([]);
  });

  test('each reached subscenario once, in document order, with its hash', () => {
    const doc = {
      steps: [
        callStep('first', 'login', 'a'.repeat(64)),
        { id: 'between', action: 'tap' },
        callStep('cart_call', 'cart', 'b'.repeat(64)),
        callStep('second', 'login', 'a'.repeat(64)),
      ],
    };
    expect(subscenariosUsed(doc)).toEqual([
      { subscenario_id: 'login', sha256: 'a'.repeat(64) },
      { subscenario_id: 'cart', sha256: 'b'.repeat(64) },
    ]);
  });

  test('a call nested in sub_steps (a caller step, or a call inside a call) is reached', () => {
    const inner = callStep('outer.inner', 'cart', 'b'.repeat(64));
    const doc = {
      steps: [
        { id: 'group', action: 'tap', sub_steps: [callStep('outer', 'login', 'a'.repeat(64), { sub_steps: [inner] })] },
      ],
    };
    expect(subscenariosUsed(doc).map((s) => s.subscenario_id)).toEqual(['login', 'cart']);
  });
});

describe('loadScenario: sha256 covers every reached subscenario (#451)', () => {
  const validators = createValidators();
  let base;
  let root;
  let subs;
  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-provenance-')));
    root = path.join(base, 'project');
    subs = path.join(root, '.mobile-automator', 'subscenarios');
    fs.mkdirSync(subs, { recursive: true });
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  const sub = (id, target = 'Sign in') => ({
    $schema_version: '2.2', subscenario_id: id,
    steps: [{ id: 'tap_it', action: 'tap', target, description: 'Tap' }],
  });
  const writeSub = (doc) => fs.writeFileSync(path.join(subs, `${doc.subscenario_id}.json`), JSON.stringify(doc, null, 2));
  const SCENARIO = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', '..', 'integration', 'fixtures', 'scenario-valid.json'), 'utf8'
  ));
  const scenarioFile = (steps) => {
    const file = path.join(root, 'checkout.json');
    fs.writeFileSync(file, JSON.stringify({ ...SCENARIO, $schema_version: '2.2', steps: [...SCENARIO.steps, ...steps] }));
    return file;
  };
  const call = (id, subscenarioId) => ({ id, action: 'run_scenario', subscenario: subscenarioId, description: 'Call' });
  const load = (file) => {
    const r = loadScenario(validators, file, { projectRoot: root });
    expect(r.failure).toBeUndefined();
    return r;
  };
  const hashOf = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

  test('a scenario with no call hashes as its file bytes, exactly as before', () => {
    const file = scenarioFile([]);
    expect(load(file).sha256).toBe(hashOf(file));
  });

  test('a scenario with a call does not hash as its file bytes alone', () => {
    writeSub(sub('login'));
    const file = scenarioFile([call('sign_in', 'login')]);
    expect(load(file).sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(load(file).sha256).not.toBe(hashOf(file));
  });

  test('editing one byte of a reached subscenario changes the scenario\'s hash', () => {
    writeSub(sub('login', 'Sign in'));
    const file = scenarioFile([call('sign_in', 'login')]);
    const before = load(file).sha256;
    writeSub(sub('login', 'Sign In'));
    expect(load(file).sha256).not.toBe(before);
  });

  test('editing a subscenario the scenario does not reach leaves its hash alone', () => {
    writeSub(sub('login'));
    writeSub(sub('cart', 'Cart'));
    const file = scenarioFile([call('sign_in', 'login')]);
    const before = load(file).sha256;
    writeSub(sub('cart', 'Basket'));
    expect(load(file).sha256).toBe(before);
  });

  test('a subscenario reached only through a nested call (#450) is listed, and editing it changes the hash', () => {
    writeSub(sub('otp', 'Verify'));
    writeSub({ ...sub('login'), steps: [...sub('login').steps, call('verify', 'otp')] });
    const file = scenarioFile([call('sign_in', 'login')]);
    const before = load(file);
    expect(subscenariosUsed(before.scenario).map((s) => s.subscenario_id)).toEqual(['login', 'otp']);
    writeSub(sub('otp', 'Confirm'));
    expect(load(file).sha256).not.toBe(before.sha256);
  });

  test('the same files hash the same on every load', () => {
    writeSub(sub('login'));
    writeSub(sub('cart', 'Cart'));
    const file = scenarioFile([call('sign_in', 'login'), call('add', 'cart'), call('again', 'login')]);
    expect(load(file).sha256).toBe(load(file).sha256);
    expect(subscenariosUsed(load(file).scenario).map((s) => s.subscenario_id)).toEqual(['login', 'cart']);
  });
});
