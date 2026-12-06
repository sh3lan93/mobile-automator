'use strict';

// Loading a subscenario file (#445): the same read, hash and parse as a
// scenario (one helper in load.js), then its schema, the file name / id
// match and its reference checks. The store reads one by id from the
// workspace's `subscenarios/` directory through the same link-refusing
// reader, refusing an id that is not one snake_case path segment before any
// filesystem access.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createSubscenarioValidator } = require('../../../src/scenario/validator');
const { loadSubscenario, loadValidatable, readSubscenario } = require('../../../src/scenario/load');
const { ScenarioValidator } = require('../../../src/scenario/validator');
const { subscenarioPath } = require('../../../src/scenario/subscenario-store');

const validator = createSubscenarioValidator();
const CANARY = 'SECRET-CANARY-445';

const SUB = {
  $schema_version: '2.2',
  subscenario_id: 'login',
  description: 'Signs in — ünïcødé ✓',
  inputs: { email: { type: 'string' } },
  outputs: { display_name: { type: 'string' } },
  steps: [
    { id: 'tap_sign_in', action: 'tap', target: 'Sign in', description: 'Open' },
    { id: 'read_name', action: 'capture_value', target: 'Name', capture_to: 'display_name', description: 'Read' },
  ],
  assertions: [{ id: 'shown', after_step: 'read_name', type: 'element_exists', description: 'x' }],
};

let base;
let root;
let dir;
let outside;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-subload-')));
  root = path.join(base, 'project');
  dir = path.join(root, '.mobile-automator', 'subscenarios');
  outside = path.join(base, 'outside');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(outside);
});
afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const write = (file, doc) => {
  fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2));
  return file;
};
const load = (file, opts = {}) => loadSubscenario(validator, file, { projectRoot: root, ...opts });

describe('loadSubscenario', () => {
  test('a valid file -> the parsed subscenario, its byte hash, no warnings', () => {
    const file = write(path.join(dir, 'login.json'), SUB);
    const r = load(file);
    expect(r.failure).toBeUndefined();
    expect(r.subscenario).toEqual(SUB);
    expect(r.sha256).toBe(sha(file));
    expect(r.warnings).toEqual([]);
    expect(r.hint).toBeNull();
  });

  test('advisory findings come back as warnings with a hint', () => {
    const doc = { ...SUB, steps: [...SUB.steps, { id: 'wait', action: 'wait_for_element', target: 'x', description: 'x' }] };
    const r = load(write(path.join(dir, 'login.json'), doc));
    expect(r.failure).toBeUndefined();
    expect(r.warnings.map((w) => w.code)).toEqual(['missing_wait_config']);
    expect(r.hint).toMatch(/wait_config/);
  });

  test('a blocking finding fails invalid_input with data.warnings, no --strict needed', () => {
    const doc = { ...SUB, outputs: { ...SUB.outputs, order_no: { type: 'string' } } };
    const r = load(write(path.join(dir, 'login.json'), doc));
    expect(r.subscenario).toBeUndefined();
    expect(r.failure.exitKind).toBe('invalid_input');
    const env = r.failure.envelope;
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toBe('subscenario has blocking findings; see data.warnings');
    expect(env.hint).toBe('1 output(s) are never captured by a step — see data.warnings');
    expect(env.data).toEqual({
      valid: false,
      errors: [],
      warnings: [expect.objectContaining({ code: 'uncaptured_output', path: 'outputs.order_no' })],
    });
  });

  test('a schema-invalid file fails invalid_input with data.errors', () => {
    const r = load(write(path.join(dir, 'login.json'), { ...SUB, platform: 'android' }));
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toBe('subscenario failed schema validation');
    expect(r.failure.envelope.data.valid).toBe(false);
    expect(r.failure.envelope.data.errors.join('\n')).toContain('platform');
  });

  test('a file name other than <subscenario_id>.json is refused, naming both', () => {
    const r = load(write(path.join(dir, 'sign_in.json'), SUB));
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toContain('sign_in.json');
    expect(r.failure.envelope.error.message).toContain('"login"');
    expect(r.failure.envelope.hint).toContain('login.json');
  });

  // The order of the checks: schema, then the file name, then the findings.
  test('a schema-invalid file with the wrong name fails on the schema first', () => {
    const r = load(write(path.join(dir, 'sign_in.json'), { ...SUB, platform: 'android' }));
    expect(r.failure.envelope.error.message).toBe('subscenario failed schema validation');
  });

  test('a wrong name is refused before any blocking finding', () => {
    const doc = { ...SUB, outputs: { ...SUB.outputs, order_no: { type: 'string' } } };
    const r = load(write(path.join(dir, 'sign_in.json'), doc));
    expect(r.failure.envelope.error.message).toContain('does not match its subscenario_id');
  });

  test('the name check applies outside the workspace too', () => {
    expect(load(write(path.join(outside, 'other.json'), SUB)).failure.exitKind).toBe('invalid_input');
    expect(load(write(path.join(outside, 'login.json'), SUB)).failure).toBeUndefined();
  });

  test('bad JSON and an unreadable file read as a scenario\'s do', () => {
    const bad = load(write(path.join(dir, 'login.json'), '{ nope'));
    expect(bad.failure.envelope.error.message).toMatch(/^file is not valid JSON/);
    const missing = load(path.join(outside, 'none.json'));
    expect(missing.failure.envelope.error.message).toMatch(/^cannot read file: ENOENT/);
  });

  test('a linked file inside the checkout is refused environment', () => {
    write(path.join(outside, 'login.json'), { ...SUB, description: CANARY });
    fs.symlinkSync(path.join(outside, 'login.json'), path.join(dir, 'login.json'));
    const r = load(path.join(dir, 'login.json'));
    expect(r.failure.exitKind).toBe('environment');
    expect(r.failure.envelope.error.message).toMatch(/^Refusing to use /);
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(JSON.stringify(r)).not.toContain(outside);
  });

  test('projectRoot is required', () => {
    expect(() => loadSubscenario(validator, path.join(outside, 'x.json'), {})).toThrow(TypeError);
  });
});

describe('subscenario store', () => {
  test('subscenarioPath is subscenarios/<id>.json in the workspace', () => {
    expect(subscenarioPath(root, 'login')).toBe(path.join(dir, 'login.json'));
  });

  test('reads a subscenario by id', () => {
    const file = write(path.join(dir, 'login.json'), SUB);
    const r = readSubscenario(validator, root, 'login');
    expect(r.failure).toBeUndefined();
    expect(r.subscenario.subscenario_id).toBe('login');
    expect(r.sha256).toBe(sha(file));
  });

  test('a file whose id differs from its name is refused', () => {
    write(path.join(dir, 'login.json'), { ...SUB, subscenario_id: 'logout' });
    const r = readSubscenario(validator, root, 'login');
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toContain('"logout"');
  });

  test.each(['../login', 'a/b', '.', '..', '', 'a\\b', 'Login', 'log.in', 'a\0b', 'constructor_', 7, null, undefined])(
    'refuses the id %j before any filesystem access',
    (id) => {
      if (id === 'constructor_') {
        // A well-formed id is not refused; it is simply absent.
        expect(readSubscenario(validator, root, id).failure.envelope.error.message).toMatch(/no subscenario "constructor_"/);
        return;
      }
      const spy = jest.spyOn(fs, 'openSync');
      try {
        const r = readSubscenario(validator, root, id);
        expect(r.failure.exitKind).toBe('invalid_input');
        expect(r.failure.envelope.error.message).toMatch(/^invalid subscenario id/);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    }
  );

  test('an absent id is a clear not-found', () => {
    const r = readSubscenario(validator, root, 'login');
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toBe(`no subscenario "login": ${path.join(dir, 'login.json')} does not exist`);
    expect(r.failure.envelope.hint).toMatch(/subscenarios/);
  });

  test('no subscenarios/ directory -> not-found, and nothing is created', () => {
    fs.rmSync(dir, { recursive: true });
    const before = fs.readdirSync(path.join(root, '.mobile-automator'));
    const r = readSubscenario(validator, root, 'login');
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.error.message).toMatch(/^no subscenario "login"/);
    expect(fs.readdirSync(path.join(root, '.mobile-automator'))).toEqual(before);
  });

  test('a linked subscenarios/ directory is refused environment', () => {
    fs.rmSync(dir, { recursive: true });
    write(path.join(outside, 'login.json'), { ...SUB, description: CANARY });
    fs.symlinkSync(outside, dir);
    const r = readSubscenario(validator, root, 'login');
    expect(r.failure.exitKind).toBe('environment');
    expect(JSON.stringify(r)).not.toContain(CANARY);
  });

  test('the result names the file read, on success and on failure', () => {
    const file = path.join(dir, 'login.json');
    expect(readSubscenario(validator, root, 'login').file).toBe(file);
    write(file, SUB);
    expect(readSubscenario(validator, root, 'login').file).toBe(file);
    expect(readSubscenario(validator, root, '../x').file).toBeNull();
  });

  test('no workspace (a null projectRoot) is refused before any filesystem access (#446)', () => {
    const spy = jest.spyOn(fs, 'openSync');
    try {
      const r = readSubscenario(validator, null, 'login');
      expect(r.failure.exitKind).toBe('invalid_input');
      expect(r.failure.envelope.error.message).toBe('no workspace: cannot resolve subscenario "login"');
      expect(r.file).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test('a linked leaf is refused environment', () => {
    write(path.join(outside, 'login.json'), { ...SUB, description: CANARY });
    fs.symlinkSync(path.join(outside, 'login.json'), path.join(dir, 'login.json'));
    expect(readSubscenario(validator, root, 'login').failure.exitKind).toBe('environment');
  });
});

// `validate`'s load: one read, then the kind the file declares.
describe('loadValidatable', () => {
  const SCENARIO = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', '..', 'integration', 'fixtures', 'scenario-valid.json'), 'utf8'
  ));
  const scenarioValidator = new ScenarioValidator();
  // The real subscenario validator behind a stub that counts its validate()
  // calls: a scenario file must never reach it.
  const validate = (file, opts = {}) => {
    const calls = [];
    const subscenario = { validate: (doc) => { calls.push(doc); return validator.validate(doc); } };
    const r = loadValidatable(
      { scenario: scenarioValidator, subscenario },
      file,
      { projectRoot: root, ...opts }
    );
    return { r, subscenarioValidated: calls.length };
  };

  test('a subscenario file is checked as one and says so', () => {
    const file = write(path.join(dir, 'login.json'), SUB);
    const { r, subscenarioValidated } = validate(file);
    expect(r.kind).toBe('subscenario');
    expect(r.subscenario).toEqual(SUB);
    expect(r.sha256).toBe(sha(file));
    expect(subscenarioValidated).toBe(1);
  });

  test('a scenario file is checked as one and never calls the subscenario validator', () => {
    const file = write(path.join(root, 'smoke.json'), SCENARIO);
    const { r, subscenarioValidated } = validate(file);
    expect(r.kind).toBe('scenario');
    expect(r.scenario).toEqual(SCENARIO);
    expect(r.sha256).toBe(sha(file));
    expect(subscenarioValidated).toBe(0);
  });

  test('a file with both ids stays a scenario', () => {
    const file = write(path.join(root, 'smoke.json'), { ...SCENARIO, subscenario_id: 'login' });
    expect(validate(file).r.kind).toBe('scenario');
  });

  // `strict` reaches only a scenario: a subscenario's advisory findings stay
  // warnings under it, and its blocking ones fail without it.
  test('strict changes nothing for a subscenario', () => {
    const advisory = { ...SUB, steps: [...SUB.steps, { id: 'wait', action: 'wait_for_element', target: 'x', description: 'x' }] };
    const ok = validate(write(path.join(dir, 'login.json'), advisory), { strict: true }).r;
    expect(ok.kind).toBe('subscenario');
    expect(ok.warnings.map((w) => w.code)).toEqual(['missing_wait_config']);
    const blocking = { ...SUB, outputs: { ...SUB.outputs, order_no: { type: 'string' } } };
    const bad = validate(write(path.join(dir, 'login.json'), blocking), { strict: false }).r;
    expect(bad.failure.envelope.error.message).toBe('subscenario has blocking findings; see data.warnings');
  });

  test('a scenario with a blocking finding passes without strict and fails with it', () => {
    const doc = { ...SCENARIO, steps: [...SCENARIO.steps, { id: 'wipe', action: 'clear_app_data', target_package: SCENARIO.app_package, description: 'Clear' }] };
    const file = write(path.join(root, 'smoke.json'), doc);
    const lax = validate(file).r;
    expect(lax.kind).toBe('scenario');
    expect(lax.warnings.length).toBeGreaterThan(0);
    const strict = validate(file, { strict: true }).r;
    expect(strict.failure.envelope.error.message).toBe('scenario cannot replay unattended; see data.warnings');
  });

  test('unparseable JSON fails before any kind is chosen', () => {
    const file = write(path.join(dir, 'login.json'), '{ nope');
    const { r, subscenarioValidated } = validate(file);
    expect(r.failure.envelope.error.message).toMatch(/^file is not valid JSON: /);
    expect(subscenarioValidated).toBe(0);
  });
});
