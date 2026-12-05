'use strict';

// `mauto validate` and `mauto schema` on subscenario files (#445), through the
// real CLI (`node bin/mauto.js`) as a child process: the same envelope
// contract an agent or CI script reads.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'mauto.js');
const VALID_SCENARIO = path.join(__dirname, 'fixtures', 'scenario-valid.json');
const DANGLING_SCENARIO = path.join(__dirname, 'fixtures', 'scenario-dangling-after-step.json');
const { SCHEMA_VERSION } = require('../../src/output/envelope');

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
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-subcli-')));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const write = (name, doc) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  return file;
};

describe('mauto schema subscenario', () => {
  test('prints the subscenario schema as raw JSON', () => {
    const r = runCli(['schema', 'subscenario'], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual(require('../../src/schemas/subscenario_schema.json'));
  });
});

describe('mauto validate <subscenario>', () => {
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

describe('mauto validate <scenario> is unchanged', () => {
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
// `subscenarios/` holds the called file; `run` still refuses the call.
describe('a scenario calling a subscenario (#446)', () => {
  const CONFIG_FIXTURE = path.join(REPO_ROOT, 'tests', 'fixtures', 'config.platform-aware.json');
  let subs;
  beforeEach(() => {
    const ws = path.join(dir, '.mobile-automator');
    subs = path.join(ws, 'subscenarios');
    fs.mkdirSync(subs, { recursive: true });
    fs.copyFileSync(CONFIG_FIXTURE, path.join(ws, 'config.json'));
  });

  const call = (id) => ({ id, action: 'run_scenario', subscenario: 'login', description: 'Sign in' });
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

  test('validate passes for two calls of the same subscenario, warning that run cannot replay them yet', () => {
    fs.writeFileSync(subFile(), JSON.stringify(SUB));
    const r = runCli(['validate', write('checkout.json', caller([call('first_user'), call('second_user')]))], dir);
    expect(r.status).toBe(0);
    const env = JSON.parse(r.stdout);
    expect(env.ok).toBe(true);
    expect(env.data.valid).toBe(true);
    expect(env.data).not.toHaveProperty('kind');
    expect(env.data.warnings.map((w) => [w.code, w.step_id])).toEqual([
      ['unsupported_action', 'first_user'],
      ['unsupported_action', 'second_user'],
    ]);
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

  test('run refuses a scenario with a call, invalid_input (exit 3), before any device work', () => {
    fs.writeFileSync(subFile(), JSON.stringify(SUB));
    const r = runCli(['run', write('checkout.json', caller([call('sign_in')]))], dir);
    expect(r.status).toBe(3);
    const env = JSON.parse(r.stdout);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toBe('scenario cannot replay unattended; see data.warnings');
    expect(env.data.warnings).toEqual([expect.objectContaining({ code: 'unsupported_action', step_id: 'sign_in', action: 'run_scenario' })]);
    // Refused before the run: no result file was written.
    expect(fs.existsSync(path.join(dir, '.mobile-automator', 'results'))).toBe(false);
  });
});
