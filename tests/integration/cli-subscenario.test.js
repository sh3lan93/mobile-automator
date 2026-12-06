'use strict';

// `glight validate` and `glight schema` on subscenario files (#445), through the
// real CLI (`node bin/glight.js`) as a child process: the same envelope
// contract an agent or CI script reads.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'glight.js');
const VALID_SCENARIO = path.join(__dirname, 'fixtures', 'scenario-valid.json');
const DANGLING_SCENARIO = path.join(__dirname, 'fixtures', 'scenario-dangling-after-step.json');
const { SCHEMA_VERSION } = require('../../src/output/envelope');
const { flattenSteps } = require('../../src/scenario/steps');

function runCli(args, cwd) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: process.env });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

const SUB = {
  $schema_version: '2.2',
  subscenario_id: 'login',
  inputs: { email: { type: 'string' } },
  outputs: { display_name: { type: 'string' } },
  steps: [
    { id: 'tap_sign_in', action: 'tap', target: 'Sign in', description: 'Open' },
    { id: 'read_name', action: 'capture_value', target: 'Name', capture_to: 'display_name', description: 'Read' },
  ],
  assertions: [{ id: 'shown', after_step: 'read_name', type: 'element_exists', description: 'x' }],
};

let dir;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-subcli-')));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const write = (name, doc) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  return file;
};

describe('glight schema subscenario', () => {
  test('prints the subscenario schema as raw JSON', () => {
    const r = runCli(['schema', 'subscenario'], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual(require('../../src/schemas/subscenario_schema.json'));
  });
});

describe('glight validate <subscenario>', () => {
  test('a valid file -> ok, kind subscenario', () => {
    const r = runCli(['validate', write('login.json', SUB)], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, data: { valid: true, kind: 'subscenario' }, schema_version: SCHEMA_VERSION });
  });

  test('an advisory finding -> ok with warnings and a hint', () => {
    const doc = { ...SUB, steps: [...SUB.steps, { id: 'w', action: 'wait_for_element', target: 'x', description: 'x' }] };
    const r = runCli(['validate', write('login.json', doc)], dir);
    expect(r.status).toBe(0);
    const env = JSON.parse(r.stdout);
    expect(env.data.kind).toBe('subscenario');
    expect(env.data.warnings.map((w) => w.code)).toEqual(['missing_wait_config']);
    expect(env.hint).toMatch(/wait_config/);
  });

  test('a blocking finding -> invalid_input (exit 3) without --strict', () => {
    const doc = { ...SUB, outputs: { ...SUB.outputs, order_no: { type: 'string' } } };
    const r = runCli(['validate', write('login.json', doc)], dir);
    expect(r.status).toBe(3);
    const env = JSON.parse(r.stdout);
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.data.warnings).toEqual([expect.objectContaining({ code: 'uncaptured_output', path: 'outputs.order_no' })]);
  });

  test('a schema-invalid file -> invalid_input with data.errors', () => {
    const r = runCli(['validate', write('login.json', { ...SUB, app_package: 'com.example.app' })], dir);
    expect(r.status).toBe(3);
    const env = JSON.parse(r.stdout);
    expect(env.error.message).toBe('subscenario failed schema validation');
    expect(env.data.errors.join('\n')).toContain('app_package');
  });

  test('a file name that is not <subscenario_id>.json -> invalid_input', () => {
    const r = runCli(['validate', write('sign_in.json', SUB)], dir);
    expect(r.status).toBe(3);
    expect(JSON.parse(r.stdout).error.message).toBe('subscenario file name "sign_in.json" does not match its subscenario_id "login"');
  });
});

describe('glight validate <scenario> is unchanged', () => {
  test('a valid scenario -> the bare envelope, no kind', () => {
    const r = runCli(['validate', VALID_SCENARIO], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, data: { valid: true }, schema_version: SCHEMA_VERSION });
  });

  test('a scenario that also carries a subscenario_id is still a scenario', () => {
    const doc = { ...JSON.parse(fs.readFileSync(VALID_SCENARIO, 'utf8')), subscenario_id: 'login' };
    const r = runCli(['validate', write('weird.json', doc)], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).data).toEqual({ valid: true });
  });

  test('warnings and --strict as before', () => {
    const warn = JSON.parse(runCli(['validate', DANGLING_SCENARIO], dir).stdout);
    expect(warn.data).not.toHaveProperty('kind');
    expect(warn.hint).toBe('1 assertion(s) run after a step that does not exist — see data.warnings');
    const strict = runCli(['validate', DANGLING_SCENARIO, '--strict'], dir);
    expect(strict.status).toBe(3);
    expect(JSON.parse(strict.stdout).error.message).toBe('scenario cannot replay unattended; see data.warnings');
  });
});

// A scenario that calls a subscenario (#446): `validate` expands the call at
// load time and checks the whole tree, inside a workspace whose
// `subscenarios/` holds the called file. Since #447 `glight run` replays a
// call, so neither `validate --strict` nor `run` refuses one.
describe('a scenario calling a subscenario (#446)', () => {
  const CONFIG_FIXTURE = path.join(REPO_ROOT, 'tests', 'fixtures', 'config.platform-aware.json');
  let subs;
  beforeEach(() => {
    const ws = path.join(dir, '.mobile-automator');
    subs = path.join(ws, 'subscenarios');
    fs.mkdirSync(subs, { recursive: true });
    fs.copyFileSync(CONFIG_FIXTURE, path.join(ws, 'config.json'));
  });

  // SUB's required input is passed (#448), so a call is clean unless a test
  // says otherwise.
  const call = (id, extra = { with: { email: 'qa@example.com' } }) => ({
    id, action: 'run_scenario', subscenario: 'login', description: 'Sign in', ...extra,
  });
  const caller = (calls) => {
    const base = JSON.parse(fs.readFileSync(VALID_SCENARIO, 'utf8'));
    return {
      ...base,
      $schema_version: '2.2',
      steps: [...base.steps, ...calls],
      assertions: [{ id: 'signed_in', after_step: calls[calls.length - 1].id, type: 'element_exists', description: 'x' }],
    };
  };
  const subFile = () => path.join(subs, 'login.json');

  test('validate --strict passes for two calls of the same subscenario, with no warning', () => {
    fs.writeFileSync(subFile(), JSON.stringify(SUB));
    const r = runCli(['validate', write('checkout.json', caller([call('first_user'), call('second_user')])), '--strict'], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, data: { valid: true }, schema_version: SCHEMA_VERSION });
  });

  test('a call that leaves a required input unset: missing_input, and --strict fails (#448)', () => {
    fs.writeFileSync(subFile(), JSON.stringify(SUB));
    const file = write('checkout.json', caller([call('sign_in', {})]));
    const r = runCli(['validate', file], dir);
    expect(r.status).toBe(0);
    const env = JSON.parse(r.stdout);
    expect(env.data.warnings).toEqual([{
      code: 'missing_input', action: 'run_scenario', path: expect.stringMatching(/^steps\[\d+\]$/), step_id: 'sign_in',
      message: 'call "sign_in" to subscenario "login" does not pass required input "email"; add it to "with"',
    }]);
    expect(env.hint).toBe('1 call(s) leave a required input unset — see data.warnings');
    const strict = runCli(['validate', file, '--strict'], dir);
    expect(strict.status).toBe(3);
    expect(JSON.parse(strict.stdout).data.warnings.map((w) => w.code)).toEqual(['missing_input']);
  });

  test('a call mapping an output the subscenario does not declare: unknown_output, and --strict fails (#449)', () => {
    fs.writeFileSync(subFile(), JSON.stringify(SUB));
    const file = write('checkout.json', caller([call('sign_in', { with: { email: 'a' }, outputs: { dispaly_name: 'user_name' } })]));
    const r = runCli(['validate', file], dir);
    expect(r.status).toBe(0);
    const env = JSON.parse(r.stdout);
    expect(env.data.warnings).toEqual([{
      code: 'unknown_output', action: 'run_scenario', path: expect.stringMatching(/^steps\[\d+\]$/), step_id: 'sign_in',
      message: 'call "sign_in" maps "dispaly_name" in "outputs", which subscenario "login" does not declare as an output',
    }]);
    expect(env.hint).toBe('1 call output(s) are not declared by the subscenario — see data.warnings');
    const strict = runCli(['validate', file, '--strict'], dir);
    expect(strict.status).toBe(3);
  });

  test('an unknown subscenario fails, naming the call step and the file', () => {
    const r = runCli(['validate', write('checkout.json', caller([call('sign_in')]))], dir);
    expect(r.status).toBe(3);
    const env = JSON.parse(r.stdout);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toContain('call "sign_in"');
    expect(env.error.message).toContain(subFile());
    expect(env.data.call).toMatchObject({ step_id: 'sign_in', subscenario: 'login', file: subFile() });
  });

  // Nesting (#450): login calls otp; a cycle back to login fails, naming the chain.
  const OTP = {
    $schema_version: '2.2',
    subscenario_id: 'otp',
    inputs: { code: { type: 'string' } },
    steps: [{ id: 'type_code', action: 'type', target: 'Code', value: '${code}', description: 'Type' }],
  };
  const nesting = (extraOtpSteps = []) => {
    fs.writeFileSync(subFile(), JSON.stringify({
      ...SUB, steps: [...SUB.steps, { id: 'verify', action: 'run_scenario', subscenario: 'otp', with: { code: '${email}' }, description: 'Verify' }],
    }));
    fs.writeFileSync(path.join(subs, 'otp.json'), JSON.stringify({ ...OTP, steps: [...OTP.steps, ...extraOtpSteps] }));
  };

  test('validate --strict passes for a scenario whose subscenario calls another (#450)', () => {
    nesting();
    const r = runCli(['validate', write('checkout.json', caller([call('sign_in')])), '--strict'], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, data: { valid: true }, schema_version: SCHEMA_VERSION });
    const own = runCli(['validate', subFile()], dir);
    expect(own.status).toBe(0);
    expect(JSON.parse(own.stdout).data).toEqual({ valid: true, kind: 'subscenario' });
  });

  // `--expanded` (#452): the document as glight run executes it, nested calls
  // prefixed again; without the flag the envelope is the bare one above.
  test('validate --expanded returns the expanded scenario, nested ids prefixed again (#452)', () => {
    nesting();
    const file = write('checkout.json', caller([call('sign_in')]));
    const r = runCli(['validate', file, '--expanded', '--strict'], dir);
    expect(r.status).toBe(0);
    const env = JSON.parse(r.stdout);
    expect(Object.keys(env.data)).toEqual(['valid', 'scenario']);
    const signIn = env.data.scenario.steps.find((s) => s.id === 'sign_in');
    expect(signIn.sub_steps.map((s) => s.id)).toEqual(['sign_in.tap_sign_in', 'sign_in.read_name', 'sign_in.verify']);
    expect(signIn.sub_steps[2].sub_steps.map((s) => s.id)).toEqual(['sign_in.verify.type_code']);
    expect(signIn.expansion).toBeDefined();
    expect(env.data.scenario.assertions.map((a) => a.id)).toEqual(['signed_in', 'sign_in.shown']);

    const own = JSON.parse(runCli(['validate', subFile(), '--expanded'], dir).stdout);
    expect(own.data.kind).toBe('subscenario');
    expect(own.data.subscenario.steps.find((s) => s.id === 'verify').sub_steps.map((s) => s.id)).toEqual(['verify.type_code']);
  });

  test('a cycle fails validation, naming the chain, through the scenario and on its own (#450)', () => {
    nesting([{ id: 'again', action: 'run_scenario', subscenario: 'login', with: { email: 'x' }, description: 'Again' }]);
    const r = runCli(['validate', write('checkout.json', caller([call('sign_in')]))], dir);
    expect(r.status).toBe(3);
    const env = JSON.parse(r.stdout);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toMatch(/^call "sign_in" .*call "verify" .*call "again" \(steps\[1\]\) to subscenario "login" makes a cycle: login -> otp -> login$/);
    const own = runCli(['validate', subFile()], dir);
    expect(own.status).toBe(3);
    expect(JSON.parse(own.stdout).error.message).toMatch(/makes a cycle: login -> otp -> login$/);
  });

  test('an invalid subscenario file fails, naming the call step and the file', () => {
    fs.writeFileSync(subFile(), JSON.stringify({ ...SUB, steps: [] }));
    const r = runCli(['validate', write('checkout.json', caller([call('sign_in')]))], dir);
    expect(r.status).toBe(3);
    const env = JSON.parse(r.stdout);
    expect(env.error.message).toBe(
      `call "sign_in" (steps[2]) to subscenario "login" (${subFile()}): subscenario failed schema validation`
    );
    expect(env.data.cause.data.errors.length).toBeGreaterThan(0);
  });
});

// The agent path (#452): an agent that runs a calling scenario by hand records
// the expanded ids `validate --expanded` showed it, and finalize --scenario
// checks them against the same expanded tree.
describe('recording a call by hand, with the expanded ids (#452)', () => {
  const CONFIG_FIXTURE = path.join(REPO_ROOT, 'tests', 'fixtures', 'config.platform-aware.json');
  const RUN_ID = 'run_20261206_120000';
  let file;
  beforeEach(() => {
    const ws = path.join(dir, '.mobile-automator');
    fs.mkdirSync(path.join(ws, 'subscenarios'), { recursive: true });
    fs.copyFileSync(CONFIG_FIXTURE, path.join(ws, 'config.json'));
    fs.writeFileSync(path.join(ws, 'subscenarios', 'login.json'), JSON.stringify(SUB));
    const base = JSON.parse(fs.readFileSync(VALID_SCENARIO, 'utf8'));
    file = write('checkout.json', {
      ...base,
      $schema_version: '2.2',
      steps: [...base.steps, { id: 'sign_in', action: 'run_scenario', subscenario: 'login', with: { email: 'qa@example.com' }, description: 'Sign in' }],
      assertions: [],
    });
  });

  const result = (...args) => runCli(['result', ...args, '--run-id', RUN_ID], dir);
  const finalize = () => result('finalize', '--scenario', file);

  // Every top-level step and the call's inner steps, as the expanded view names them.
  const recordSteps = () => {
    const view = JSON.parse(runCli(['validate', file, '--expanded'], dir).stdout).data.scenario;
    for (const { step } of flattenSteps(view)) {
      const r = result('add-step', '--step-id', step.id, '--status', 'pass');
      expect(JSON.parse(r.stdout).ok).toBe(true);
    }
    return view;
  };

  test('inner steps and the inner assertion under their expanded ids: finalize --scenario passes', () => {
    const view = recordSteps();
    expect(view.assertions.map((a) => [a.id, a.after_step])).toEqual([['sign_in.shown', 'sign_in.read_name']]);
    const a = result('add-assertion', '--assertion-id', 'sign_in.shown', '--step-id', 'sign_in.read_name',
      '--type', 'element_exists', '--pass', 'true', '--judge', 'agent');
    expect(JSON.parse(a.stdout).ok).toBe(true);
    const fin = finalize();
    const env = JSON.parse(fin.stdout);
    expect(fin.status).toBe(0);
    expect(env.ok).toBe(true);
    expect(env.data.status).toBe('passed');
    expect(env.data).not.toHaveProperty('unrecorded');
  });

  test('only the call step recorded still covers its inner steps', () => {
    const base = JSON.parse(fs.readFileSync(VALID_SCENARIO, 'utf8'));
    for (const st of base.steps) result('add-step', '--step-id', st.id, '--status', 'pass');
    result('add-step', '--step-id', 'sign_in', '--status', 'pass');
    result('add-assertion', '--assertion-id', 'sign_in.shown', '--step-id', 'sign_in.read_name',
      '--type', 'element_exists', '--pass', 'true', '--judge', 'agent');
    const fin = finalize();
    expect(fin.status).toBe(0);
    expect(JSON.parse(fin.stdout).data.status).toBe('passed');
  });

  test('a made-up expanded id is refused by the cross-check', () => {
    recordSteps();
    result('add-step', '--step-id', 'sign_in.nope', '--status', 'pass');
    result('add-assertion', '--assertion-id', 'sign_in.nope', '--step-id', 'sign_in.read_name',
      '--type', 'element_exists', '--pass', 'true', '--judge', 'agent');
    const fin = finalize();
    expect(fin.status).toBe(3);
    const env = JSON.parse(fin.stdout);
    expect(env.ok).toBe(false);
    expect(env.data.problems).toEqual([
      'step "sign_in.nope" is not in the scenario',
      'assertion "sign_in.nope" is not in the scenario',
    ]);
  });
});

// `glight subscenario list` (#453): read-only, one envelope, exit 0 even when
// an entry is invalid; no workspace fails environment like every workspace verb.
describe('glight subscenario list', () => {
  const workspace = () => {
    fs.mkdirSync(path.join(dir, '.mobile-automator', 'subscenarios'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.mobile-automator', 'config.json'), '{}');
    return path.join(dir, '.mobile-automator', 'subscenarios');
  };

  test('lists a valid and an invalid subscenario, exit 0', () => {
    const subs = workspace();
    fs.writeFileSync(path.join(subs, 'login.json'), JSON.stringify(SUB));
    fs.writeFileSync(path.join(subs, 'broken.json'), '{ nope');
    const r = runCli(['subscenario', 'list'], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({
      ok: true,
      data: {
        subscenarios: [
          {
            id: 'broken',
            file: path.join(subs, 'broken.json'),
            valid: false,
            error: { message: expect.stringMatching(/^file is not valid JSON/), hint: 'Fix the JSON syntax and try again.' },
          },
          {
            id: 'login',
            file: path.join(subs, 'login.json'),
            valid: true,
            inputs: { email: { type: 'string' } },
            outputs: { display_name: { type: 'string' } },
          },
        ],
      },
      schema_version: SCHEMA_VERSION,
    });
  });

  test('no subscenarios/ directory -> an empty list', () => {
    fs.rmSync(workspace(), { recursive: true });
    const r = runCli(['subscenario', 'list'], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).data).toEqual({ subscenarios: [] });
  });

  test('no workspace -> environment (exit 5)', () => {
    const r = runCli(['subscenario', 'list'], dir);
    expect(r.status).toBe(5);
    expect(JSON.parse(r.stdout).error.kind).toBe('environment');
  });

  test('a linked subscenarios/ directory -> environment (exit 5)', () => {
    const subs = workspace();
    fs.rmSync(subs, { recursive: true });
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-subcli-out-'));
    try {
      fs.symlinkSync(outside, subs);
      const r = runCli(['subscenario', 'list'], dir);
      expect(r.status).toBe(5);
      const env = JSON.parse(r.stdout);
      expect(env.error.kind).toBe('environment');
      expect(r.stdout).not.toContain(outside);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
