'use strict';

// The subscenario resolver (#446): expandCalls replaces each run_scenario
// call with the subscenario's steps (as the call's sub_steps) and appends its
// assertions to the root, every id prefixed `<call id>.`. Pure apart from the
// injected reader, so these drive it with a stub `read`; the loader tests
// below drive it through loadScenario against real files.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { expandCalls } = require('../../../src/scenario/expand');
const { loadScenario, loadSubscenario } = require('../../../src/scenario/load');
const { createValidators } = require('../../../src/scenario/validator');

const LOGIN = {
  $schema_version: '2.2',
  subscenario_id: 'login',
  inputs: { email: { type: 'string' } },
  variables: { token: { type: 'string', description: 'Session token' } },
  outputs: { display_name: { type: 'string' } },
  steps: [
    { id: 'tap_sign_in', action: 'tap', target: 'Sign in', description: 'Open' },
    {
      id: 'maybe_consent', action: 'tap', target: 'Agree', description: 'Consent',
      condition: { type: 'element_visible', element_description: 'Agree' },
      sub_steps: [
        {
          id: 'after_consent', action: 'tap', target: 'Next', description: 'Next',
          condition: { type: 'previous_step_skipped', step_id: 'tap_sign_in' },
        },
      ],
    },
    { id: 'read_name', action: 'capture_value', target: 'Name', capture_to: 'display_name', description: 'Read' },
  ],
  assertions: [{ id: 'name_shown', after_step: 'read_name', type: 'element_exists', target: 'Name', description: 'x' }],
};

const loaded = (sub) => ({ kind: 'subscenario', subscenario: sub, sha256: 'a'.repeat(64), warnings: [], hint: null, file: `/ws/subscenarios/${sub.subscenario_id}.json` });

// A stub reader over a table of subscenarios; records each call.
function reader(table) {
  const calls = [];
  const read = (id) => {
    calls.push({ id });
    if (Object.hasOwn(table, id)) return table[id];
    return {
      failure: {
        envelope: { ok: false, error: { kind: 'invalid_input', message: `no subscenario "${id}": /ws/subscenarios/${id}.json does not exist` }, hint: 'Create it.' },
        exitKind: 'invalid_input',
      },
      file: `/ws/subscenarios/${id}.json`,
    };
  };
  return { read, calls };
}

const call = (id, subscenario = 'login', extra = {}) => ({ id, action: 'run_scenario', subscenario, description: 'Call', ...extra });

const scenario = (steps, assertions = []) => ({
  $schema_version: '2.2', scenario_id: 'checkout', steps, assertions,
});

describe('expandCalls', () => {
  test('a document with no call is returned as the same object, and nothing is read', () => {
    const doc = scenario([{ id: 'launch', action: 'launch_app', description: 'x' }]);
    const { read, calls } = reader({});
    const r = expandCalls(doc, { kind: 'scenario', read });
    expect(r.failure).toBeNull();
    expect(r.expanded).toBe(doc);
    expect(calls).toEqual([]);
  });

  test('one call: inner steps become the call\'s sub_steps, every id prefixed, assertions appended', () => {
    const doc = scenario(
      [{ id: 'launch', action: 'launch_app', description: 'x' }, call('sign_in')],
      [{ id: 'home', after_step: 'sign_in', type: 'element_exists', target: 'Home', description: 'x' }]
    );
    const before = JSON.stringify(doc);
    const { read } = reader({ login: loaded(LOGIN) });
    const { expanded, failure } = expandCalls(doc, { kind: 'scenario', read });
    expect(failure).toBeNull();
    expect(JSON.stringify(doc)).toBe(before); // the authored document is untouched

    const callStep = expanded.steps[1];
    expect(callStep).toMatchObject({ id: 'sign_in', action: 'run_scenario', subscenario: 'login' });
    expect(callStep.expansion).toEqual({
      subscenario_id: 'login', sha256: 'a'.repeat(64), variables: ['email', 'token', 'display_name'],
    });
    expect(callStep.sub_steps.map((s) => s.id)).toEqual(['sign_in.tap_sign_in', 'sign_in.maybe_consent', 'sign_in.read_name']);
    const nested = callStep.sub_steps[1].sub_steps[0];
    expect(nested.id).toBe('sign_in.after_consent');
    expect(nested.condition).toEqual({ type: 'previous_step_skipped', step_id: 'sign_in.tap_sign_in' });
    // A condition of another type keeps its fields as they are.
    expect(callStep.sub_steps[1].condition).toEqual(LOGIN.steps[1].condition);

    expect(expanded.assertions).toEqual([
      doc.assertions[0],
      { ...LOGIN.assertions[0], id: 'sign_in.name_shown', after_step: 'sign_in.read_name' },
    ]);
  });

  test('two calls of the same subscenario expand under distinct prefixes', () => {
    const doc = scenario([call('first_user'), call('second_user')]);
    const { read, calls } = reader({ login: loaded(LOGIN) });
    const { expanded } = expandCalls(doc, { kind: 'scenario', read });
    expect(expanded.steps[0].sub_steps[0].id).toBe('first_user.tap_sign_in');
    expect(expanded.steps[1].sub_steps[0].id).toBe('second_user.tap_sign_in');
    expect(expanded.assertions.map((a) => a.id)).toEqual(['first_user.name_shown', 'second_user.name_shown']);
    expect(calls.map((c) => c.id)).toEqual(['login', 'login']);
  });

  test('a call nested in a caller step\'s sub_steps is expanded in place', () => {
    const doc = scenario([{ id: 'gate', action: 'tap', target: 'x', description: 'x', sub_steps: [call('sign_in')] }]);
    const { read } = reader({ login: loaded(LOGIN) });
    const { expanded } = expandCalls(doc, { kind: 'scenario', read });
    expect(expanded.steps[0].sub_steps[0].sub_steps[0].id).toBe('sign_in.tap_sign_in');
  });

  test('the reader is given the called subscenario id', () => {
    const { read, calls } = reader({ login: loaded(LOGIN) });
    expandCalls(scenario([call('sign_in')]), { kind: 'scenario', read });
    expect(calls).toEqual([{ id: 'login' }]);
  });

  test('an unknown subscenario fails, naming the call step, its path and the file', () => {
    const doc = scenario([call('sign_in', 'login'), call('pay', 'payment'), call('ship', 'shipping')]);
    const { read } = reader({ login: loaded(LOGIN) });
    const { failure } = expandCalls(doc, { kind: 'scenario', read });
    expect(failure.exitKind).toBe('invalid_input');
    const env = failure.envelope;
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toBe(
      'call "pay" (steps[1]) to subscenario "payment" (/ws/subscenarios/payment.json): '
      + 'no subscenario "payment": /ws/subscenarios/payment.json does not exist'
    );
    expect(env.hint).toBe('Create it.');
    expect(env.data.valid).toBe(false);
    expect(env.data.call).toEqual({ step_id: 'pay', path: 'steps[1]', subscenario: 'payment', file: '/ws/subscenarios/payment.json' });
    expect(env.data.cause).toEqual({
      kind: 'invalid_input',
      message: 'no subscenario "payment": /ws/subscenarios/payment.json does not exist',
      hint: 'Create it.',
    });
    // Every unresolvable call is listed, not only the first.
    expect(env.data.errors).toHaveLength(2);
    expect(env.data.errors[1]).toMatch(/^call "ship" \(steps\[2\]\) to subscenario "shipping"/);
  });

  test('a call inside a subscenario is refused, naming the subscenario, the call and its path', () => {
    const sub = { ...LOGIN, steps: [...LOGIN.steps, call('nested', 'other')] };
    const { read, calls } = reader({});
    const { failure } = expandCalls(sub, { kind: 'subscenario', read });
    expect(failure.exitKind).toBe('invalid_input');
    expect(failure.envelope.error.message).toBe(
      'subscenario "login" calls subscenario "other" at step "nested" (steps[3]): '
      + 'a subscenario cannot call another subscenario yet'
    );
    expect(failure.envelope.data.call).toEqual({ step_id: 'nested', path: 'steps[3]', subscenario: 'other' });
    expect(calls).toEqual([]);
  });

  test('a subscenario with no call is returned as the same object', () => {
    const r = expandCalls(LOGIN, { kind: 'subscenario', read: reader({}).read });
    expect(r.expanded).toBe(LOGIN);
  });
});

// Through the loader, against real files in a workspace.
describe('loadScenario expands calls (#446)', () => {
  const validators = createValidators();
  let base;
  let root;
  let subs;
  beforeEach(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-expand-')));
    root = path.join(base, 'project');
    subs = path.join(root, '.mobile-automator', 'subscenarios');
    fs.mkdirSync(subs, { recursive: true });
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  const write = (file, doc) => {
    fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2));
    return file;
  };
  const SCENARIO_21 = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', '..', 'integration', 'fixtures', 'scenario-valid.json'), 'utf8'
  ));
  const caller = (steps, assertions = []) => ({
    ...SCENARIO_21, $schema_version: '2.2', steps: [...SCENARIO_21.steps, ...steps],
    assertions: [...SCENARIO_21.assertions, ...assertions],
  });
  const load = (doc, opts = {}) => loadScenario(validators, write(path.join(root, 'checkout.json'), doc), { projectRoot: root, ...opts });

  test.each(['2.0', '2.1'])('a %s scenario with no call loads unchanged, as the parsed object itself', (version) => {
    const doc = { ...SCENARIO_21, $schema_version: version };
    const r = load(doc);
    expect(r.failure).toBeUndefined();
    expect(r.scenario).toEqual(doc);
    expect(Object.keys(r).sort()).toEqual(['hint', 'kind', 'scenario', 'sha256', 'warnings']);
    expect(r.warnings).toEqual([]);
  });

  test('with no call, the success\'s document is the very object parsed from the file', () => {
    const doc = { ...SCENARIO_21, $schema_version: '2.1' };
    const parse = jest.spyOn(JSON, 'parse');
    try {
      const r = load(doc);
      const parsed = parse.mock.results.map((x) => x.value).find((v) => v && v.scenario_id === doc.scenario_id);
      expect(parsed).toBeDefined();
      expect(r.scenario).toBe(parsed);
    } finally {
      parse.mockRestore();
    }
  });

  test('a subscenario with no call loads as the parsed object', () => {
    const file = write(path.join(subs, 'login.json'), LOGIN);
    const r = loadSubscenario(validators.subscenario, file, { projectRoot: root });
    expect(r.failure).toBeUndefined();
    expect(r.subscenario).toEqual(LOGIN);
    expect(r).not.toHaveProperty('expanded');
  });

  test('a scenario with a call loads as the expanded document', () => {
    write(path.join(subs, 'login.json'), LOGIN);
    const doc = caller([call('sign_in')]);
    const r = load(doc);
    expect(r.failure).toBeUndefined();
    expect(r).not.toHaveProperty('expanded');
    const callStep = r.scenario.steps.find((s) => s.id === 'sign_in');
    expect(callStep.expansion).toMatchObject({ subscenario_id: 'login' });
    expect(callStep.sub_steps.map((s) => s.id)).toEqual(['sign_in.tap_sign_in', 'sign_in.maybe_consent', 'sign_in.read_name']);
    expect(r.scenario.assertions.map((a) => a.id)).toContain('sign_in.name_shown');
    // sha256 is still the hash of the authored file.
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('two calls of one subscenario load, each expanded under its own prefix', () => {
    write(path.join(subs, 'login.json'), LOGIN);
    const doc = caller([call('first_user'), call('second_user')]);
    const r = load(doc);
    expect(r.failure).toBeUndefined();
    expect(r.scenario).not.toEqual(doc);
    expect(r.scenario.steps.filter((s) => s.action === 'run_scenario').map((s) => s.sub_steps[0].id))
      .toEqual(['first_user.tap_sign_in', 'second_user.tap_sign_in']);
    // No duplicate ids, and the inner captures resolve in each call's scope:
    // the only findings are the two calls, which mauto run cannot replay yet.
    expect(r.warnings.map((w) => w.code)).toEqual(['unsupported_action', 'unsupported_action']);
    // The call itself is not executable by mauto run yet: the advisory that
    // makes `mauto run` (strict) refuse it.
    expect(r.warnings.filter((w) => w.code === 'unsupported_action').map((w) => w.step_id))
      .toEqual(['first_user', 'second_user']);
  });

  test('a caller may anchor to the call step, not to a step inside it', () => {
    write(path.join(subs, 'login.json'), LOGIN);
    const ok = load(caller([call('sign_in')], [{ id: 'after_call', after_step: 'sign_in', type: 'element_exists', target: 'Home', description: 'x' }]));
    expect(ok.warnings.map((w) => w.code)).toEqual(['unsupported_action']);
    const bad = load(caller([call('sign_in')], [{ id: 'inner', after_step: 'sign_in.read_name', type: 'element_exists', target: 'Home', description: 'x' }]));
    expect(bad.warnings.filter((w) => w.code === 'cross_scope_reference').map((w) => w.assertion_id)).toEqual(['inner']);
  });

  test('mauto run\'s strict load refuses a scenario with a call', () => {
    write(path.join(subs, 'login.json'), LOGIN);
    const r = load(caller([call('sign_in')]), { strict: true });
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.data.warnings.map((w) => w.code)).toContain('unsupported_action');
  });

  test('an unknown id fails, naming the call step and the file', () => {
    const r = load(caller([call('sign_in')]));
    expect(r.failure.exitKind).toBe('invalid_input');
    const file = path.join(subs, 'login.json');
    expect(r.failure.envelope.error.message).toBe(
      `call "sign_in" (steps[${SCENARIO_21.steps.length}]) to subscenario "login" (${file}): `
      + `no subscenario "login": ${file} does not exist`
    );
  });

  test.each([
    ['fails its schema', { ...LOGIN, steps: [] }, /subscenario failed schema validation/],
    ['has a blocking finding', { ...LOGIN, outputs: { ...LOGIN.outputs, order_no: { type: 'string' } } }, /blocking findings/],
    ['is named for another id', { ...LOGIN, subscenario_id: 'logout' }, /does not match its subscenario_id/],
    ['is not JSON', '{', /not valid JSON/],
  ])('a subscenario file that %s fails the caller, naming the call and the file', (_label, sub, cause) => {
    const file = write(path.join(subs, 'login.json'), sub);
    const r = load(caller([call('sign_in')]));
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toMatch(/^call "sign_in" \(steps\[\d+\]\) to subscenario "login"/);
    expect(r.failure.envelope.error.message).toContain(file);
    expect(r.failure.envelope.error.message).toMatch(cause);
    expect(r.failure.envelope.data.call.file).toBe(file);
  });

  test('a linked subscenario file is refused environment, through the call', () => {
    const outside = path.join(base, 'outside.json');
    write(outside, LOGIN);
    fs.symlinkSync(outside, path.join(subs, 'login.json'));
    const r = load(caller([call('sign_in')]));
    expect(r.failure.exitKind).toBe('environment');
    expect(r.failure.envelope.data.call.step_id).toBe('sign_in');
  });

  test('a traversing id is refused by the schema before any read', () => {
    const r = load(caller([call('sign_in', '../login')]));
    expect(r.failure.envelope.error.message).toBe('scenario failed schema validation');
  });

  test('no workspace: a call cannot be resolved', () => {
    write(path.join(subs, 'login.json'), LOGIN);
    const r = load(caller([call('sign_in')]), { projectRoot: null });
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toMatch(/no workspace: cannot resolve subscenario "login"$/);
  });

  test('a subscenario file that calls another is refused, through its caller too', () => {
    write(path.join(subs, 'login.json'), { ...LOGIN, steps: [...LOGIN.steps, call('nested', 'other')] });
    const direct = loadSubscenario(validators.subscenario, path.join(subs, 'login.json'), { projectRoot: root });
    expect(direct.failure.envelope.error.message).toMatch(/a subscenario cannot call another subscenario yet$/);
    const r = load(caller([call('sign_in')]));
    expect(r.failure.envelope.error.message).toMatch(/^call "sign_in" .*a subscenario cannot call another subscenario yet$/);
  });
});
