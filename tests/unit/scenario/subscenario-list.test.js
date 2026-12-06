'use strict';

// Listing the workspace's subscenarios (#453): every top-level *.json in
// `subscenarios/`, sorted, each read by id through readSubscenario (the one
// reader), a bad file listed as invalid with its failure's message and hint
// instead of failing the list. A missing directory is an empty list; a
// linked one is refused the way every workspace read is.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createSubscenarioValidator } = require('../../../src/scenario/validator');
const { listSubscenarios } = require('../../../src/scenario/subscenario-list');

const validator = createSubscenarioValidator();
const CANARY = 'SECRET-CANARY-453';

const SUB = {
  $schema_version: '2.2',
  subscenario_id: 'login',
  description: 'Signs in',
  inputs: {
    email: { type: 'string', description: 'who signs in' },
    retries: { type: 'integer', default: 2 },
    remember: { type: 'boolean', default: false },
  },
  outputs: { display_name: { type: 'string', description: 'shown name' } },
  steps: [
    { id: 'tap_sign_in', action: 'tap', target: 'Sign in', description: 'Open' },
    { id: 'read_name', action: 'capture_value', target: 'Name', capture_to: 'display_name', description: 'Read' },
  ],
  assertions: [{ id: 'shown', after_step: 'read_name', type: 'element_exists', description: 'x' }],
};

const BARE = {
  $schema_version: '2.2',
  subscenario_id: 'open_cart',
  steps: [{ id: 'tap_cart', action: 'tap', target: 'Cart', description: 'Open the cart' }],
};

let base;
let root;
let dir;
let outside;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-sublist-')));
  root = path.join(base, 'project');
  dir = path.join(root, '.mobile-automator', 'subscenarios');
  outside = path.join(base, 'outside');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(outside);
});
afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

const write = (name, doc) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2));
  return file;
};
const list = () => listSubscenarios(validator, root);

describe('listSubscenarios', () => {
  test('no subscenarios/ directory -> an empty list, and nothing is created', () => {
    fs.rmSync(dir, { recursive: true });
    const before = fs.readdirSync(path.join(root, '.mobile-automator'));
    expect(list()).toEqual({ subscenarios: [] });
    expect(fs.readdirSync(path.join(root, '.mobile-automator'))).toEqual(before);
  });

  test('an empty subscenarios/ directory -> an empty list', () => {
    expect(list()).toEqual({ subscenarios: [] });
  });

  test('a valid subscenario -> its id, file, description, input types and defaults, output types', () => {
    const file = write('login.json', SUB);
    expect(list()).toEqual({
      subscenarios: [
        {
          id: 'login',
          file,
          valid: true,
          description: 'Signs in',
          inputs: {
            email: { type: 'string' },
            retries: { type: 'integer', default: 2 },
            remember: { type: 'boolean', default: false },
          },
          outputs: { display_name: { type: 'string' } },
        },
      ],
    });
  });

  test('no description, inputs or outputs -> no description, empty inputs and outputs', () => {
    const file = write('open_cart.json', BARE);
    expect(list().subscenarios).toEqual([{ id: 'open_cart', file, valid: true, inputs: {}, outputs: {} }]);
  });

  test('sorted by file name, whatever order they were written in', () => {
    write('zeta.json', { ...BARE, subscenario_id: 'zeta' });
    write('alpha.json', { ...BARE, subscenario_id: 'alpha' });
    write('mid_one.json', { ...BARE, subscenario_id: 'mid_one' });
    expect(list().subscenarios.map((s) => s.id)).toEqual(['alpha', 'mid_one', 'zeta']);
  });

  test('only top-level *.json files: directories and other files are skipped', () => {
    write('login.json', SUB);
    write('notes.txt', 'not a subscenario');
    fs.mkdirSync(path.join(dir, 'nested.json'));
    fs.mkdirSync(path.join(dir, 'more'));
    fs.writeFileSync(path.join(dir, 'more', 'deep.json'), JSON.stringify({ ...BARE, subscenario_id: 'deep' }));
    expect(list().subscenarios.map((s) => s.id)).toEqual(['login']);
  });

  test('invalid JSON -> listed invalid with the read failure, the rest still listed', () => {
    const file = write('broken.json', '{ not json');
    write('login.json', SUB);
    const { subscenarios } = list();
    expect(subscenarios.map((s) => [s.id, s.valid])).toEqual([['broken', false], ['login', true]]);
    expect(subscenarios[0]).toEqual({
      id: 'broken',
      file,
      valid: false,
      error: { message: expect.stringMatching(/^file is not valid JSON/), hint: 'Fix the JSON syntax and try again.' },
    });
  });

  test('a schema failure -> listed invalid', () => {
    write('login.json', { ...SUB, steps: 'nope' });
    const [entry] = list().subscenarios;
    expect(entry.valid).toBe(false);
    expect(entry.error.message).toBe('subscenario failed schema validation');
    expect(entry.error.hint).toMatch(/schema/);
  });

  test('a file whose subscenario_id differs from its name -> listed invalid', () => {
    write('login.json', { ...SUB, subscenario_id: 'logout' });
    const [entry] = list().subscenarios;
    expect(entry.valid).toBe(false);
    expect(entry.error.message).toContain('"logout"');
    expect(entry.error.hint).toMatch(/Rename the file/);
  });

  test('blocking findings -> listed invalid', () => {
    write('login.json', { ...SUB, outputs: { ...SUB.outputs, order_no: { type: 'string' } } });
    const [entry] = list().subscenarios;
    expect(entry.valid).toBe(false);
    expect(entry.error.message).toBe('subscenario has blocking findings; see data.warnings');
  });

  test('a file name that is not a subscenario id -> listed invalid, its file still named', () => {
    const file = write('Bad-Name.json', { ...BARE, subscenario_id: 'bad_name' });
    const [entry] = list().subscenarios;
    expect(entry).toEqual({
      id: 'Bad-Name',
      file,
      valid: false,
      error: { message: expect.stringMatching(/^invalid subscenario id "Bad-Name"/), hint: expect.any(String) },
    });
  });

  test('a linked leaf -> listed invalid, naming the path, never what it points at', () => {
    fs.writeFileSync(path.join(outside, 'login.json'), JSON.stringify({ ...SUB, description: CANARY }));
    fs.symlinkSync(path.join(outside, 'login.json'), path.join(dir, 'login.json'));
    const [entry] = list().subscenarios;
    expect(entry.valid).toBe(false);
    expect(entry.error.message).toMatch(/^Refusing to use /);
    expect(JSON.stringify(entry)).not.toContain(CANARY);
    expect(JSON.stringify(entry)).not.toContain(outside);
  });

  test('a linked subscenarios/ directory -> refused environment, nothing listed', () => {
    fs.rmSync(dir, { recursive: true });
    fs.writeFileSync(path.join(outside, 'login.json'), JSON.stringify({ ...SUB, description: CANARY }));
    fs.symlinkSync(outside, dir);
    const r = list();
    expect(r.subscenarios).toBeUndefined();
    expect(r.failure.exitKind).toBe('environment');
    expect(r.failure.envelope.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(JSON.stringify(r)).not.toContain(outside);
  });
});
