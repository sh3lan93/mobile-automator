'use strict';

// The subscenario resolver (#446): expandCalls replaces each run_scenario
// call with the subscenario's steps (as the call's sub_steps) and appends its
// assertions to the root, every id prefixed `<call id>.`. Pure apart from the
// injected reader, so these drive it with a stub `read`; the loader tests
// below drive it through loadScenario against real files.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { expandCalls, MAX_DEPTH } = require('../../../src/scenario/expand');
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

// LOGIN's required input, for a call that is meant to be clean (#448).
const WITH = { with: { email: 'qa@example.com' } };

const call = (id, subscenario = 'login', extra = {}) => ({ id, action: 'run_scenario', subscenario, description: 'Call', ...extra });

const scenario = (steps, assertions = []) => ({
  $schema_version: '2.2', scenario_id: 'checkout', steps, assertions,
});

describe('expandCalls', () => {
  test('a document with no call is returned as the same object, and nothing is read', () => {
    const doc = scenario([{ id: 'launch', action: 'launch_app', description: 'x' }]);
    const { read, calls } = reader({});
    const r = expandCalls(doc, { read });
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
    const { expanded, failure } = expandCalls(doc, { read });
    expect(failure).toBeNull();
    expect(JSON.stringify(doc)).toBe(before); // the authored document is untouched

    const callStep = expanded.steps[1];
    expect(callStep).toMatchObject({ id: 'sign_in', action: 'run_scenario', subscenario: 'login' });
    expect(callStep.expansion).toEqual({
      subscenario_id: 'login', sha256: 'a'.repeat(64),
      // #448: the input declarations a call binds, and each readable name's type.
      inputs: LOGIN.inputs,
      // #449: the output declarations a call's `outputs` maps.
      outputs: LOGIN.outputs,
      types: { email: 'string', token: 'string', display_name: 'string' },
    });
    // The readable names, in declaration order, are the keys of `types`.
    expect(Object.keys(callStep.expansion.types)).toEqual(['email', 'token', 'display_name']);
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
    const { expanded } = expandCalls(doc, { read });
    expect(expanded.steps[0].sub_steps[0].id).toBe('first_user.tap_sign_in');
    expect(expanded.steps[1].sub_steps[0].id).toBe('second_user.tap_sign_in');
    expect(expanded.assertions.map((a) => a.id)).toEqual(['first_user.name_shown', 'second_user.name_shown']);
    expect(calls.map((c) => c.id)).toEqual(['login', 'login']);
  });

  test('a call nested in a caller step\'s sub_steps is expanded in place', () => {
    const doc = scenario([{ id: 'gate', action: 'tap', target: 'x', description: 'x', sub_steps: [call('sign_in')] }]);
    const { read } = reader({ login: loaded(LOGIN) });
    const { expanded } = expandCalls(doc, { read });
    expect(expanded.steps[0].sub_steps[0].sub_steps[0].id).toBe('sign_in.tap_sign_in');
  });

  test('the reader is given the called subscenario id', () => {
    const { read, calls } = reader({ login: loaded(LOGIN) });
    expandCalls(scenario([call('sign_in')]), { read });
    expect(calls).toEqual([{ id: 'login' }]);
  });

  test('an unknown subscenario fails, naming the call step, its path and the file', () => {
    const doc = scenario([call('sign_in', 'login'), call('pay', 'payment'), call('ship', 'shipping')]);
    const { read } = reader({ login: loaded(LOGIN) });
    const { failure } = expandCalls(doc, { read });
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

  // Nesting (#450): `chain` is the subscenario ids enclosing the document,
  // itself included when it is a subscenario.
  test('a call to a subscenario already in the chain is a cycle, refused before any read', () => {
    const sub = { ...LOGIN, steps: [...LOGIN.steps, call('again', 'login')] };
    const { read, calls } = reader({ login: loaded(LOGIN) });
    const { failure } = expandCalls(sub, { read, chain: ['login'] });
    expect(failure.exitKind).toBe('invalid_input');
    expect(failure.envelope.error.message).toBe(
      'call "again" (steps[3]) to subscenario "login" makes a cycle: login -> login'
    );
    expect(failure.envelope.data).toEqual({
      valid: false,
      errors: [failure.envelope.error.message],
      call: { step_id: 'again', path: 'steps[3]', subscenario: 'login', file: null },
      chain: ['login', 'login'],
    });
    expect(failure.envelope.hint).toMatch(/cannot call itself/);
    expect(calls).toEqual([]);
  });

  test(`a call that would nest more than MAX_DEPTH (${MAX_DEPTH}) subscenarios is refused, naming the chain`, () => {
    const chain = ['s1', 's2', 's3', 's4', 's5'];
    expect(chain).toHaveLength(MAX_DEPTH);
    const sub = { ...LOGIN, subscenario_id: 's5', steps: [call('deeper', 's6')] };
    const { read, calls } = reader({ s6: loaded({ ...LOGIN, subscenario_id: 's6' }) });
    const { failure } = expandCalls(sub, { read, chain });
    expect(failure.envelope.error.message).toBe(
      'call "deeper" (steps[0]) to subscenario "s6" would nest 6 subscenarios, more than the 5 allowed: '
      + 's1 -> s2 -> s3 -> s4 -> s5 -> s6'
    );
    expect(failure.envelope.data.chain).toEqual([...chain, 's6']);
    expect(failure.envelope.data.call).toEqual({ step_id: 'deeper', path: 'steps[0]', subscenario: 's6', file: null });
    expect(calls).toEqual([]);
  });

  test('one level less is read, with the chain', () => {
    const sub = { ...LOGIN, subscenario_id: 's4', steps: [call('deeper', 's5')] };
    const seen = [];
    const read = (id, chain) => { seen.push([id, chain]); return loaded({ ...LOGIN, subscenario_id: 's5' }); };
    const { failure } = expandCalls(sub, { read, chain: ['s1', 's2', 's3', 's4'] });
    expect(failure).toBeNull();
    expect(seen).toEqual([['s5', ['s1', 's2', 's3', 's4']]]);
  });

  test('a cycle is reported with every other unresolvable call', () => {
    const sub = { ...LOGIN, steps: [call('again', 'login'), call('pay', 'payment')] };
    const { read } = reader({});
    const { failure } = expandCalls(sub, { read, chain: ['login'] });
    expect(failure.envelope.error.message).toMatch(/^call "again" .* makes a cycle: login -> login$/);
    expect(failure.envelope.data.errors).toHaveLength(2);
    expect(failure.envelope.data.errors[1]).toMatch(/^call "pay" \(steps\[1\]\) to subscenario "payment"/);
  });

  test('a subscenario with no call is returned as the same object', () => {
    const r = expandCalls(LOGIN, { read: reader({}).read, chain: ['login'] });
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
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-expand-')));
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
    // sha256 covers the file and the subscenario it reaches (#451).
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('two calls of one subscenario load, each expanded under its own prefix', () => {
    write(path.join(subs, 'login.json'), LOGIN);
    const doc = caller([call('first_user', 'login', WITH), call('second_user', 'login', WITH)]);
    const r = load(doc);
    expect(r.failure).toBeUndefined();
    expect(r.scenario).not.toEqual(doc);
    expect(r.scenario.steps.filter((s) => s.action === 'run_scenario').map((s) => s.sub_steps[0].id))
      .toEqual(['first_user.tap_sign_in', 'second_user.tap_sign_in']);
    // No duplicate ids, and the inner captures resolve in each call's scope:
    // no findings at all, since glight run replays a call (#447).
    expect(r.warnings).toEqual([]);
  });

  test('a caller may anchor to the call step, not to a step inside it', () => {
    write(path.join(subs, 'login.json'), LOGIN);
    const ok = load(caller([call('sign_in', 'login', WITH)], [{ id: 'after_call', after_step: 'sign_in', type: 'element_exists', target: 'Home', description: 'x' }]));
    expect(ok.warnings).toEqual([]);
    const bad = load(caller([call('sign_in')], [{ id: 'inner', after_step: 'sign_in.read_name', type: 'element_exists', target: 'Home', description: 'x' }]));
    expect(bad.warnings.filter((w) => w.code === 'cross_scope_reference').map((w) => w.assertion_id)).toEqual(['inner']);
  });

  test('glight run\'s strict load accepts a scenario with a call (#447)', () => {
    write(path.join(subs, 'login.json'), LOGIN);
    const r = load(caller([call('sign_in', 'login', WITH)]), { strict: true });
    expect(r.failure).toBeUndefined();
    expect(r.warnings).toEqual([]);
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

});

// Nesting (#450, PRD #443 slice S6): a subscenario may call another, through
// the same loader, up to MAX_DEPTH subscenarios in a chain, never in a cycle.
describe('nested calls (#450)', () => {
  const validators = createValidators();
  let root;
  let subs;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-nest-')));
    subs = path.join(root, '.mobile-automator', 'subscenarios');
    fs.mkdirSync(subs, { recursive: true });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const OTP = {
    $schema_version: '2.2',
    subscenario_id: 'otp',
    inputs: { code: { type: 'string' } },
    outputs: { verified_name: { type: 'string' } },
    steps: [
      { id: 'type_code', action: 'type', target: 'Code', value: '${code}', description: 'Type' },
      { id: 'read_name', action: 'capture_value', target: 'Name', capture_to: 'verified_name', description: 'Read' },
    ],
    assertions: [{ id: 'code_ok', after_step: 'type_code', type: 'element_exists', target: 'OK', description: 'x' }],
  };
  const NESTING_LOGIN = { ...LOGIN, steps: [...LOGIN.steps, call('verify', 'otp', { with: { code: '${email}' } })] };
  const sub = (doc) => {
    const file = path.join(subs, `${doc.subscenario_id}.json`);
    fs.writeFileSync(file, JSON.stringify(doc));
    return file;
  };
  const fileOf = (id) => path.join(subs, `${id}.json`);
  const doc = (steps) => ({
    $schema_version: '2.2', scenario_id: 'checkout', name: 'Checkout', description: 'd', platform: 'android',
    app_package: 'com.example.app', metadata: { app_version: '1', environment: 'ci' }, steps, assertions: [],
  });
  const load = (steps) => {
    const file = path.join(root, 'checkout.json');
    fs.writeFileSync(file, JSON.stringify(doc(steps)));
    return loadScenario(validators, file, { projectRoot: root });
  };
  const alone = (id) => loadSubscenario(validators.subscenario, fileOf(id), { projectRoot: root });
  // The refusal's own data, under every call that wrapped it.
  const innermost = (data) => (data.cause && data.cause.data ? innermost(data.cause.data) : data);
  // A subscenario of one step that calls `next`, if given.
  const link = (id, next) => ({
    $schema_version: '2.2', subscenario_id: id,
    steps: [{ id: 'tap', action: 'tap', target: 'x', description: 'x' }, ...(next ? [call('go', next)] : [])],
  });

  test('scenario -> login -> otp loads clean: every id carries every call, the nested expansion is kept', () => {
    sub(OTP);
    sub(NESTING_LOGIN);
    const r = load([call('sign_in', 'login', WITH)]);
    expect(r.failure).toBeUndefined();
    expect(r.warnings).toEqual([]);
    const signIn = r.scenario.steps[0];
    expect(signIn.expansion.subscenario_id).toBe('login');
    const verify = signIn.sub_steps[3];
    expect(verify.id).toBe('sign_in.verify');
    // Shaped exactly like a top-level call's expansion.
    expect(verify.expansion).toEqual({
      subscenario_id: 'otp',
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      inputs: OTP.inputs,
      outputs: OTP.outputs,
      types: { code: 'string', verified_name: 'string' },
    });
    expect(verify.sub_steps.map((s) => s.id)).toEqual(['sign_in.verify.type_code', 'sign_in.verify.read_name']);
    // Nested assertions prefixed at both levels, after the outer subscenario's own.
    expect(r.scenario.assertions.map((a) => [a.id, a.after_step])).toEqual([
      ['sign_in.name_shown', 'sign_in.read_name'],
      ['sign_in.verify.code_ok', 'sign_in.verify.type_code'],
    ]);
  });

  test('the outer subscenario validated on its own expands its call too', () => {
    sub(OTP);
    sub(NESTING_LOGIN);
    const r = alone('login');
    expect(r.failure).toBeUndefined();
    expect(r.warnings).toEqual([]);
    expect(r.subscenario.steps[3].sub_steps.map((s) => s.id)).toEqual(['verify.type_code', 'verify.read_name']);
  });

  test('an unknown subscenario at level 2 is reported naming both calls', () => {
    sub(NESTING_LOGIN);
    const r = load([call('sign_in', 'login', WITH)]);
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toBe(
      `call "sign_in" (steps[0]) to subscenario "login" (${fileOf('login')}): `
      + `call "verify" (steps[3]) to subscenario "otp" (${fileOf('otp')}): `
      + `no subscenario "otp": ${fileOf('otp')} does not exist`
    );
  });

  test.each([
    ['a direct self-call', [link('a', 'a')], 'a', ['a', 'a']],
    ['a two-file cycle', [link('a', 'b'), link('b', 'a')], 'a', ['a', 'b', 'a']],
    ['a three-file cycle', [link('a', 'b'), link('b', 'c'), link('c', 'a')], 'a', ['a', 'b', 'c', 'a']],
  ])('%s fails through the scenario and on its own, naming the chain', (_label, docs, first, chain) => {
    docs.forEach(sub);
    const named = `makes a cycle: ${chain.join(' -> ')}`;

    const r = load([call('start', first)]);
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toMatch(new RegExp(`^call "start" \\(steps\\[0\\]\\) to subscenario "${first}" `));
    expect(r.failure.envelope.error.message.endsWith(`call "go" (steps[1]) to subscenario "${first}" ${named}`)).toBe(true);
    expect(innermost(r.failure.envelope.data).chain).toEqual(chain);

    const own = alone(first);
    expect(own.failure.exitKind).toBe('invalid_input');
    expect(own.failure.envelope.error.message.endsWith(named)).toBe(true);
    expect(innermost(own.failure.envelope.data).chain).toEqual(chain);
  });

  test('a cycle not through the first file is named from where it is entered', () => {
    [link('b', 'c'), link('c', 'b')].forEach(sub);
    sub(link('a', 'b'));
    const own = alone('a');
    expect(own.failure.envelope.error.message.endsWith('makes a cycle: a -> b -> c -> b')).toBe(true);
  });

  // Inputs and outputs pass level by level (#448, #449): a nested call reads
  // and writes the names of the subscenario that makes it.
  test('a nested call\'s `with` reads the outer subscenario\'s input; the root\'s variable is undeclared there', () => {
    sub(OTP);
    sub(NESTING_LOGIN);
    expect(load([call('sign_in', 'login', WITH)]).warnings).toEqual([]);

    sub({ ...LOGIN, steps: [...LOGIN.steps, call('verify', 'otp', { with: { code: '${user_code}' } })] });
    const rootDoc = { ...doc([call('sign_in', 'login', WITH)]), variables: { user_code: { type: 'string', description: 'c' } } };
    fs.writeFileSync(path.join(root, 'checkout.json'), JSON.stringify(rootDoc));
    const r = loadScenario(validators, path.join(root, 'checkout.json'), { projectRoot: root });
    expect(r.failure.envelope.error.message).toMatch(/^call "sign_in" .*: subscenario has blocking findings; see data.warnings$/);
    expect(r.failure.envelope.data.cause.data.warnings).toEqual([{
      code: 'undeclared_capture_variable', action: 'run_scenario', path: 'steps[3]', step_id: 'verify',
      message: '"with.code" names variable "user_code", which the root "variables" block does not declare',
    }]);
  });

  test('a nested call\'s output into an outer variable of another type is output_type_mismatch', () => {
    sub(OTP);
    sub({
      ...LOGIN,
      variables: { ...LOGIN.variables, attempts: { type: 'integer', description: 'n' } },
      steps: [...LOGIN.steps, call('verify', 'otp', { with: { code: '${email}' }, outputs: { verified_name: 'attempts' } })],
    });
    const own = alone('login');
    expect(own.failure.envelope.data.warnings).toEqual([{
      code: 'output_type_mismatch', action: 'run_scenario', path: 'steps[3]', step_id: 'verify',
      message: 'call "verify" returns output "verified_name" of subscenario "otp", declared string, '
        + 'into variable "attempts", declared integer',
    }]);
    expect(load([call('sign_in', 'login', WITH)]).failure.envelope.data.cause.data.warnings)
      .toEqual(own.failure.envelope.data.warnings);
  });

  test('an outer output only a nested call returns is captured; the caller maps it on', () => {
    sub(OTP);
    sub({
      ...LOGIN,
      variables: {},
      steps: [LOGIN.steps[0], call('verify', 'otp', { with: { code: '${email}' }, outputs: { verified_name: 'display_name' } })],
      assertions: [],
    });
    expect(alone('login').warnings).toEqual([]);
    const rootDoc = {
      ...doc([call('sign_in', 'login', { ...WITH, outputs: { display_name: 'shown_name' } })]),
      variables: { shown_name: { type: 'string', description: 'n' } },
    };
    fs.writeFileSync(path.join(root, 'checkout.json'), JSON.stringify(rootDoc));
    expect(loadScenario(validators, path.join(root, 'checkout.json'), { projectRoot: root }).warnings).toEqual([]);
  });

  const chainOf = (n) => Array.from({ length: n }, (_, i) => link(`s${i + 1}`, i + 1 < n ? `s${i + 2}` : undefined));

  test(`a chain of ${MAX_DEPTH} subscenarios is accepted, through a scenario and on its own`, () => {
    chainOf(MAX_DEPTH).forEach(sub);
    const r = load([call('start', 's1')]);
    expect(r.failure).toBeUndefined();
    const ids = [];
    let at = r.scenario.steps[0];
    while (at) { ids.push(at.id); at = (at.sub_steps || []).find((s) => s.action === 'run_scenario'); }
    expect(ids).toEqual(['start', 'start.go', 'start.go.go', 'start.go.go.go', 'start.go.go.go.go']);
    expect(alone('s1').failure).toBeUndefined();
  });

  test(`a chain of ${MAX_DEPTH + 1} is refused, naming the chain, through a scenario and on its own`, () => {
    chainOf(MAX_DEPTH + 1).forEach(sub);
    const named = 'would nest 6 subscenarios, more than the 5 allowed: s1 -> s2 -> s3 -> s4 -> s5 -> s6';
    for (const r of [load([call('start', 's1')]), alone('s1')]) {
      expect(r.failure.exitKind).toBe('invalid_input');
      expect(r.failure.envelope.error.message.endsWith(`call "go" (steps[1]) to subscenario "s6" ${named}`)).toBe(true);
      expect(innermost(r.failure.envelope.data).chain).toEqual(['s1', 's2', 's3', 's4', 's5', 's6']);
    }
    // The count starts at the outermost subscenario: s2 on its own is a chain
    // of five and valid, and a scenario calling s2 directly loads, while s1
    // calling s2 makes the chain of six refused above.
    expect(alone('s2').failure).toBeUndefined();
    expect(load([call('start', 's2')]).failure).toBeUndefined();
  });
});

// Typed inputs (#448, PRD #443 slice S4): a call's `with` is bound to the
// subscenario's inputs before any device work, and a step or assertion inside
// a call reads only the names its subscenario declares.
describe('typed inputs through `with` (#448)', () => {
  const validators = createValidators();
  let root;
  let subs;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-inputs-')));
    subs = path.join(root, '.mobile-automator', 'subscenarios');
    fs.mkdirSync(subs, { recursive: true });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const SUB = {
    $schema_version: '2.2',
    subscenario_id: 'search',
    inputs: {
      query: { type: 'string' },
      limit: { type: 'integer', default: 10 },
      exact: { type: 'boolean', default: false },
    },
    variables: { hits: { type: 'string', description: 'Hit count' } },
    steps: [
      { id: 'type_query', action: 'type', target: 'Search', value: '${query}', description: 'Type' },
      { id: 'read_hits', action: 'capture_value', target: 'Hits', capture_to: 'hits', description: 'Read' },
    ],
    assertions: [{ id: 'hits_shown', after_step: 'read_hits', type: 'element_exists', target: '${hits} results', description: 'x' }],
  };
  const doc = (steps, variables = { user_query: { type: 'string', description: 'q' }, count: { type: 'integer', description: 'n' } }) => ({
    $schema_version: '2.2', scenario_id: 'finder', name: 'Finder', description: 'd', platform: 'android',
    app_package: 'com.example.app', metadata: { app_version: '1', environment: 'ci' }, variables, steps, assertions: [],
  });
  const search = (extra = {}) => ({ id: 'find', action: 'run_scenario', subscenario: 'search', description: 'Find', ...extra });
  const load = (scenarioDoc, sub = SUB, opts = {}) => {
    fs.writeFileSync(path.join(subs, `${sub.subscenario_id}.json`), JSON.stringify(sub));
    const file = path.join(root, 'finder.json');
    fs.writeFileSync(file, JSON.stringify(scenarioDoc));
    return loadScenario(validators, file, { projectRoot: root, ...opts });
  };

  test('literals of the right type, defaults and an exact caller reference load clean', () => {
    expect(load(doc([search({ with: { query: 'shoes' } })])).warnings).toEqual([]);
    expect(load(doc([search({ with: { query: '${user_query}', limit: '${count}', exact: true } })])).warnings).toEqual([]);
    expect(load(doc([search({ with: { query: 'size ${count}' } })])).warnings).toEqual([]);
  });

  test('the call carries its subscenario\'s input declarations', () => {
    const r = load(doc([search({ with: { query: 'shoes' } })]));
    expect(r.scenario.steps[0].expansion.inputs).toEqual(SUB.inputs);
  });

  test('a required input that is not passed: missing_input, blocking, naming call, subscenario and input', () => {
    const r = load(doc([search()]));
    expect(r.warnings).toEqual([{
      code: 'missing_input', action: 'run_scenario', path: 'steps[0]', step_id: 'find',
      message: 'call "find" to subscenario "search" does not pass required input "query"; add it to "with"',
    }]);
    const strict = load(doc([search()]), SUB, { strict: true });
    expect(strict.failure.exitKind).toBe('invalid_input');
  });

  test('a name the subscenario does not declare: unknown_input', () => {
    const r = load(doc([search({ with: { query: 'x', qeury: 'y' } })]));
    expect(r.warnings.map((w) => [w.code, w.message])).toEqual([[
      'unknown_input', 'call "find" passes "qeury" in "with", which subscenario "search" does not declare as an input',
    ]]);
  });

  test.each([
    ['a literal of another type', { query: 'x', limit: 'ten' }, 'call "find" passes input "limit" of subscenario "search" a string; the input is declared integer'],
    ['a fraction for an integer', { query: 'x', limit: 2.5 }, 'call "find" passes input "limit" of subscenario "search" a number; the input is declared integer'],
    ['a caller variable of another type', { query: '${count}' }, 'call "find" passes input "query" of subscenario "search" variable "count", declared integer; the input is declared string'],
    ['a templated string for a boolean', { query: 'x', exact: '${user_query}!' }, 'call "find" passes input "exact" of subscenario "search" a string; the input is declared boolean'],
  ])('%s: input_type_mismatch', (_label, given, message) => {
    const r = load(doc([search({ with: given })]));
    expect(r.warnings.map((w) => [w.code, w.message])).toEqual([['input_type_mismatch', message]]);
  });

  test('a `with` value that reads a name the caller does not declare: undeclared_capture_variable at with.<input>', () => {
    const r = load(doc([search({ with: { query: '${nope}' } })]));
    expect(r.warnings).toEqual([{
      code: 'undeclared_capture_variable', action: 'run_scenario', path: 'steps[0]', step_id: 'find',
      message: '"with.query" names variable "nope", which the root "variables" block does not declare',
    }]);
  });

  test('a `with` value is a string, number or boolean: anything else fails the schema', () => {
    const r = load(doc([search({ with: { query: ['x'] } })]));
    expect(r.failure.envelope.error.message).toBe('scenario failed schema validation');
  });

  test('a step inside a call that reads a name its subscenario does not declare is reported in the call\'s scope', () => {
    const sub = { ...SUB, steps: [{ ...SUB.steps[0], value: '${query} ${user_query}' }, SUB.steps[1]] };
    // The standalone file reports it too (a subscenario is never a root scenario).
    const file = path.join(subs, 'search.json');
    fs.writeFileSync(file, JSON.stringify(sub));
    const own = loadSubscenario(validators.subscenario, file, { projectRoot: root });
    expect(own.failure.envelope.data.warnings.map((w) => [w.code, w.step_id])).toEqual([['undeclared_capture_variable', 'type_query']]);

    // Through the caller the subscenario's own findings fail its load first,
    // so look at the expanded tree's check directly: the reader is the loader's.
    const { findReplayWarnings } = require('../../../src/scenario/replayability');
    const r = load(doc([search({ with: { query: 'x' } })]));
    const expanded = JSON.parse(JSON.stringify(r.scenario));
    expanded.steps[0].sub_steps[0].value = '${query} ${user_query}';
    expect(findReplayWarnings(expanded).filter((w) => w.code === 'undeclared_capture_variable')).toEqual([{
      code: 'undeclared_capture_variable', action: 'type', path: 'steps[0].sub_steps[0]', step_id: 'find.type_query',
      message: '"value" names variable "user_query", which call "find" does not declare '
        + '(a step inside a call reads only its subscenario\'s inputs, variables and outputs)',
    }]);
  });

  test('an inner assertion\'s substituted fields are checked in the call\'s scope; its naming fields are not', () => {
    const { findReplayWarnings } = require('../../../src/scenario/replayability');
    const r = load(doc([search({ with: { query: 'x' } })]));
    expect(r.warnings).toEqual([]);
    const expanded = JSON.parse(JSON.stringify(r.scenario));
    expanded.assertions[0].target = '${hits} of ${user_query}';
    expanded.assertions[0].description = '${not_checked}';
    expect(findReplayWarnings(expanded).filter((w) => w.code === 'undeclared_capture_variable')
      .map((w) => [w.assertion_id, w.message])).toEqual([[
      'find.hits_shown', '"target" names variable "user_query", which call "find" does not declare '
        + '(a step inside a call reads only its subscenario\'s inputs, variables and outputs)',
    ]]);
  });

  test('a root scenario that reads an undeclared ${name} gets no new finding (it fails at run time, as before)', () => {
    const r = load(doc([
      { id: 'typed', action: 'type', target: '${nope}', value: '${gone}', description: 'x' },
    ]));
    expect(r.warnings).toEqual([]);
  });
});

// Typed outputs (#449, PRD #443 slice S5): a call's `outputs` maps the
// subscenario's declared outputs to the caller's variables, checked before
// any device work through the same binding glight run returns them with.
describe('typed outputs through `outputs` (#449)', () => {
  const validators = createValidators();
  let root;
  let subs;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-outputs-')));
    subs = path.join(root, '.mobile-automator', 'subscenarios');
    fs.mkdirSync(subs, { recursive: true });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const SUB = {
    $schema_version: '2.2',
    subscenario_id: 'login',
    outputs: { display_name: { type: 'string' }, cart_count: { type: 'integer' } },
    steps: [
      { id: 'read_name', action: 'capture_value', target: 'Name', capture_to: 'display_name', description: 'Read' },
      { id: 'read_count', action: 'capture_value', target: 'Cart', capture_to: 'cart_count', description: 'Read' },
    ],
  };
  const VARS = {
    user_name: { type: 'string', description: 'n' },
    items: { type: 'number', description: 'c' },
    flag: { type: 'boolean', description: 'b' },
  };
  const doc = (steps, variables = VARS) => ({
    $schema_version: '2.2', scenario_id: 'checkout', name: 'Checkout', description: 'd', platform: 'android',
    app_package: 'com.example.app', metadata: { app_version: '1', environment: 'ci' }, variables, steps, assertions: [],
  });
  const signIn = (extra = {}) => ({ id: 'sign_in', action: 'run_scenario', subscenario: 'login', description: 'Sign in', ...extra });
  const load = (scenarioDoc, sub = SUB) => {
    fs.writeFileSync(path.join(subs, `${sub.subscenario_id}.json`), JSON.stringify(sub));
    const file = path.join(root, 'checkout.json');
    fs.writeFileSync(file, JSON.stringify(scenarioDoc));
    return loadScenario(validators, file, { projectRoot: root });
  };

  test('outputs mapped to declared caller variables of a fitting type load clean', () => {
    const r = load(doc([signIn({ outputs: { display_name: 'user_name', cart_count: 'items' } })]));
    expect(r.warnings).toEqual([]);
    expect(r.scenario.steps[0].expansion.outputs).toEqual(SUB.outputs);
  });

  test('a call with no `outputs`, of a subscenario with none, carries an empty block', () => {
    const sub = { ...SUB, outputs: undefined, variables: { display_name: { type: 'string', description: 'x' }, cart_count: { type: 'integer', description: 'x' } } };
    expect(load(doc([signIn()]), sub).scenario.steps[0].expansion.outputs).toEqual({});
  });

  test('an output mapped to a variable the caller does not declare: undeclared_capture_variable at outputs.<output>', () => {
    const r = load(doc([signIn({ outputs: { display_name: 'nope' } })]));
    expect(r.warnings).toEqual([{
      code: 'undeclared_capture_variable', action: 'run_scenario', path: 'steps[0]', step_id: 'sign_in',
      message: '"outputs.display_name" names variable "nope", which the root "variables" block does not declare',
    }]);
  });

  test('an output whose type does not fit the caller variable: output_type_mismatch', () => {
    const r = load(doc([signIn({ outputs: { display_name: 'flag' } })]));
    expect(r.warnings).toEqual([{
      code: 'output_type_mismatch', action: 'run_scenario', path: 'steps[0]', step_id: 'sign_in',
      message: 'call "sign_in" returns output "display_name" of subscenario "login", declared string, '
        + 'into variable "flag", declared boolean',
    }]);
  });

  test('a mapping naming an output the subscenario does not declare: unknown_output', () => {
    const r = load(doc([signIn({ outputs: { dispaly_name: 'user_name' } })]));
    expect(r.warnings).toEqual([{
      code: 'unknown_output', action: 'run_scenario', path: 'steps[0]', step_id: 'sign_in',
      message: 'call "sign_in" maps "dispaly_name" in "outputs", which subscenario "login" does not declare as an output',
    }]);
  });

  test('an `outputs` value is a variable name: anything else fails the schema', () => {
    for (const bad of [3, 'User Name', '${user_name}']) {
      const r = load(doc([signIn({ outputs: { display_name: bad } })]));
      expect(r.failure.envelope.error.message).toBe('scenario failed schema validation');
    }
  });
});
