'use strict';

// Subscenario provenance in the result (#451): executor.subscenarios lists
// each subscenario the scenario reaches with its hash, the store keeps it as
// it keeps the scenario hash, and finalize's "scenario changed" refusal names
// what changed.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildExecutor } = require('../../../src/result/executor');
const { scenarioMismatch } = require('../../../src/result/scenario-check');
const { ResultStore } = require('../../../src/result/store');
const { createCliAjv } = require('../../../src/schemas/cli-ajv');
const schema = require('../../../src/schemas/result_schema.json');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-subprov-'));

const call = (id, subscenarioId, sha256) => ({
  id, action: 'run_scenario', subscenario: subscenarioId,
  expansion: { subscenario_id: subscenarioId, sha256, inputs: {}, types: {} },
  sub_steps: [{ id: `${id}.tap`, action: 'tap' }],
});
const NO_CALL = { scenario_id: 'checkout', steps: [{ id: 'launch', action: 'launch_app' }], assertions: [] };
const withCalls = (...calls) => ({ ...NO_CALL, steps: [...NO_CALL.steps, ...calls] });
const LOGIN = { subscenario_id: 'login', sha256: 'a'.repeat(64) };
const CART = { subscenario_id: 'cart', sha256: 'b'.repeat(64) };

describe('buildExecutor: subscenarios (#451)', () => {
  test('no scenario, or a scenario with no call: no subscenarios key, the shape as before', () => {
    const projectRoot = tmp();
    const keys = Object.keys(buildExecutor({ kind: 'agent', projectRoot, env: {} }));
    expect(keys).not.toContain('subscenarios');
    expect(Object.keys(buildExecutor({ kind: 'agent', projectRoot, env: {}, scenario: NO_CALL }))).toEqual(keys);
  });

  test('a scenario with calls: each reached subscenario once, with its hash', () => {
    const scenario = withCalls(call('sign_in', 'login', LOGIN.sha256), call('add', 'cart', CART.sha256), call('again', 'login', LOGIN.sha256));
    const e = buildExecutor({ kind: 'runner', projectRoot: tmp(), env: {}, scenario });
    expect(e.subscenarios).toEqual([LOGIN, CART]);
  });
});

describe('the result schema accepts executor.subscenarios (#451)', () => {
  const ajv = createCliAjv();
  ajv.addFormat('date-time', true);
  const validate = ajv.compile(schema);
  const passed = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'passed.json'), 'utf8'));
  const withExecutor = (extra) => ({ ...passed, executor: { kind: 'runner', mauto_version: '1.0.0', ...extra } });

  test('a list of id and hash validates', () => {
    expect(validate(withExecutor({ subscenarios: [LOGIN, CART] }))).toBe(true);
  });

  test.each([
    ['an entry without sha256', [{ subscenario_id: 'login' }]],
    ['an entry without subscenario_id', [{ sha256: 'a' }]],
    ['a list of strings', ['login']],
  ])('rejects %s', (_name, subscenarios) => {
    expect(validate(withExecutor({ subscenarios }))).toBe(false);
  });
});

describe('mergeExecutor keeps subscenarios with the scenario hash (#451)', () => {
  const EXECUTOR = {
    kind: 'agent', mauto_version: '1.0.0', engine: 'mobilecli', platform: null, device_id: null,
    scenario_path: null, scenario_sha256: null, mode: 'platform-aware',
  };
  let n = 0;
  const store = (projectRoot) => {
    n += 1;
    return new ResultStore({ runId: `run_20261205_0000${String(n).padStart(2, '0')}`, scenarioId: 'checkout', projectRoot });
  };

  test('a first executor without a scenario gains the scenario and its subscenarios from a later finalize', () => {
    const first = store(tmp());
    first.finalize({ executor: EXECUTOR });
    const later = new ResultStore({ runId: first.runId, projectRoot: first.projectRoot });
    const result = later.finalize({
      executor: { ...EXECUTOR, scenario_path: 'c.json', scenario_sha256: 'c'.repeat(64), subscenarios: [LOGIN] },
    });
    expect(result.executor).toEqual({ ...EXECUTOR, scenario_path: 'c.json', scenario_sha256: 'c'.repeat(64), subscenarios: [LOGIN] });
  });

  test('a later scenario without subscenarios adds no key', () => {
    const first = store(tmp());
    first.finalize({ executor: EXECUTOR });
    const later = new ResultStore({ runId: first.runId, projectRoot: first.projectRoot });
    const result = later.finalize({ executor: { ...EXECUTOR, scenario_path: 'c.json', scenario_sha256: 'c'.repeat(64) } });
    expect(result.executor).not.toHaveProperty('subscenarios');
  });
});

describe('scenarioMismatch names what changed (#451)', () => {
  const recorded = (executor) => ({ scenario_id: 'checkout', steps: [], assertions: [], executor });
  const RECORDED = 'e'.repeat(64);
  const NOW = 'f'.repeat(64);
  const executor = (subscenarios) => ({
    kind: 'runner', scenario_path: 'c.json', scenario_sha256: RECORDED, ...(subscenarios ? { subscenarios } : {}),
  });

  test('a subscenario whose hash changed is named', () => {
    const scenario = withCalls(call('sign_in', 'login', 'c'.repeat(64)), call('add', 'cart', CART.sha256));
    const m = scenarioMismatch(recorded(executor([LOGIN, CART])), { scenario, sha256: NOW });
    expect(m.message).toBe('the scenario changed since the run: subscenario "login" changed');
    expect(m.data).toEqual({
      recorded_sha256: RECORDED,
      scenario_sha256: NOW,
      changed: { scenario_file: false, subscenarios: [{ subscenario_id: 'login', change: 'changed' }] },
    });
  });

  test('added and removed subscenarios are named', () => {
    const scenario = withCalls(call('add', 'cart', CART.sha256));
    const m = scenarioMismatch(recorded(executor([LOGIN])), { scenario, sha256: NOW });
    expect(m.message).toBe('the scenario changed since the run: subscenario "cart" added, subscenario "login" removed');
    expect(m.data.changed.subscenarios).toEqual([
      { subscenario_id: 'cart', change: 'added' },
      { subscenario_id: 'login', change: 'removed' },
    ]);
  });

  test('every subscenario the same: the scenario file itself changed', () => {
    const scenario = withCalls(call('sign_in', 'login', LOGIN.sha256));
    const m = scenarioMismatch(recorded(executor([LOGIN])), { scenario, sha256: NOW });
    expect(m.message).toBe('the scenario changed since the run: the scenario file changed');
    expect(m.data.changed).toEqual({ scenario_file: true, subscenarios: [] });
  });

  test('a run recorded with no subscenarios list, against a scenario with no call: the file changed', () => {
    const m = scenarioMismatch(recorded(executor(null)), { scenario: NO_CALL, sha256: NOW });
    expect(m.message).toBe('the scenario changed since the run: the scenario file changed');
    expect(m.data).toEqual({ recorded_sha256: RECORDED, scenario_sha256: NOW, changed: { scenario_file: true, subscenarios: [] } });
  });

  test('the same hash: no refusal, whatever the lists say', () => {
    const scenario = withCalls(call('sign_in', 'login', LOGIN.sha256));
    expect(scenarioMismatch(recorded({ ...executor([LOGIN]), scenario_sha256: NOW }), { scenario, sha256: NOW })).toBeNull();
  });
});
