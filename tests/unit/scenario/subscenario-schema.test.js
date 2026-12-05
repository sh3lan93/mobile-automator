'use strict';

// The subscenario file kind (#445): a lighter file than a scenario, with an
// id, typed inputs and outputs, steps and assertions. Its steps and
// assertions are the scenario schema's own definitions, reached by $ref, so
// a step the scenario grammar refuses is refused here too.

const { createSubscenarioValidator } = require('../../../src/scenario/validator');

const validator = createSubscenarioValidator();

function subscenario(extra = {}) {
  return {
    $schema_version: '2.2',
    subscenario_id: 'login',
    description: 'Signs in with the given account.',
    inputs: {
      email: { type: 'string' },
      remember: { type: 'boolean', default: false, description: 'Tick "remember me"' },
    },
    variables: { otp: { type: 'string', description: 'One-time code' } },
    outputs: { display_name: { type: 'string', description: 'Name shown after sign-in' } },
    steps: [
      { id: 'tap_sign_in', action: 'tap', target: 'Sign in', description: 'Open the sign-in form' },
      { id: 'read_name', action: 'capture_value', target: 'Profile name', capture_to: 'display_name', description: 'Read the name' },
    ],
    assertions: [
      { id: 'name_shown', after_step: 'read_name', type: 'element_exists', description: 'Name is shown' },
    ],
    ...extra,
  };
}

const errorsOf = (doc) => validator.validate(doc).errors.join('\n');

describe('subscenario schema', () => {
  test('a complete subscenario is valid', () => {
    expect(validator.validate(subscenario())).toEqual({ valid: true, errors: [] });
  });

  test('only $schema_version, subscenario_id and steps are required', () => {
    const full = subscenario();
    const minimal = { $schema_version: full.$schema_version, subscenario_id: full.subscenario_id, steps: full.steps };
    expect(validator.validate(minimal).valid).toBe(true);
    for (const key of ['$schema_version', 'subscenario_id', 'steps']) {
      const doc = subscenario();
      delete doc[key];
      expect(validator.validate(doc).valid).toBe(false);
    }
  });

  test('$schema_version is 2.2 only', () => {
    for (const v of ['2.0', '2.1', '3.0']) {
      expect(validator.validate(subscenario({ $schema_version: v })).valid).toBe(false);
    }
  });

  test.each([
    ['platform', 'android'],
    ['app_package', 'com.example.app'],
    ['metadata', { app_version: 'x', environment: 'y' }],
    ['preconditions', {}],
    ['scenario_id', 'login'],
    ['name', 'Login'],
  ])('refuses the scenario-only key %s', (key, value) => {
    const r = validator.validate(subscenario({ [key]: value }));
    expect(r.valid).toBe(false);
    expect(r.errors.join('\n')).toContain(key);
  });

  test.each(['Login', 'log.in', 'log/in', '../login', '1login', ''])('refuses the id %j', (id) => {
    expect(validator.validate(subscenario({ subscenario_id: id })).valid).toBe(false);
  });

  test.each([
    ['string', 1],
    ['integer', 1.5],
    ['integer', '1'],
    ['number', 'one'],
    ['boolean', 'false'],
  ])('refuses a %s input whose default is %j', (type, def) => {
    const doc = subscenario({ inputs: { x: { type, default: def } } });
    expect(validator.validate(doc).valid).toBe(false);
  });

  test.each([
    ['string', 'a'],
    ['integer', 3],
    ['number', 1.5],
    ['boolean', true],
  ])('accepts a %s input whose default is %j', (type, def) => {
    const doc = subscenario({ inputs: { x: { type, default: def } } });
    expect(validator.validate(doc)).toEqual({ valid: true, errors: [] });
  });

  test('an input or output type outside the variable types is refused', () => {
    expect(validator.validate(subscenario({ inputs: { x: { type: 'date' } } })).valid).toBe(false);
    expect(validator.validate(subscenario({ outputs: { x: { type: 'date' } } })).valid).toBe(false);
  });

  test('an input or output carries no unknown key', () => {
    expect(validator.validate(subscenario({ inputs: { x: { type: 'string', required: true } } })).valid).toBe(false);
    expect(validator.validate(subscenario({ outputs: { x: { type: 'string', default: 'a' } } })).valid).toBe(false);
  });

  test('steps take the scenario step grammar: an unknown action is refused', () => {
    const doc = subscenario({ steps: [{ id: 's', action: 'teleport', description: 'x' }] });
    expect(errorsOf(doc)).toMatch(/action/);
  });

  test('nested sub_steps take the scenario step grammar too', () => {
    const ok = subscenario({
      steps: [{
        id: 'maybe', action: 'tap', target: 'Allow', description: 'x', optional: true,
        sub_steps: [{ id: 'inner', action: 'tap', target: 'OK', description: 'y' }],
      }],
    });
    expect(validator.validate(ok).valid).toBe(true);
    const bad = subscenario({
      steps: [{
        id: 'maybe', action: 'tap', target: 'Allow', description: 'x',
        sub_steps: [{ id: 'inner', action: 'teleport', description: 'y' }],
      }],
    });
    expect(validator.validate(bad).valid).toBe(false);
  });

  test('assertions take the scenario assertion grammar', () => {
    const doc = subscenario({ assertions: [{ id: 'a', after_step: 'tap_sign_in', type: 'telepathy', description: 'x' }] });
    expect(validator.validate(doc).valid).toBe(false);
  });

  test('an empty steps array is refused, as in a scenario', () => {
    expect(validator.validate(subscenario({ steps: [] })).valid).toBe(false);
  });
});

// The default-type branches restate the variable type enum; this keeps them
// equal, so a type added to the scenario schema cannot leave its defaults
// unchecked.
test('every variable type has exactly one default-type branch', () => {
  const scenarioSchema = require('../../../src/schemas/scenario_schema.json');
  const subSchema = require('../../../src/schemas/subscenario_schema.json');
  const types = scenarioSchema.properties.variables.additionalProperties.properties.type.enum;
  const branches = subSchema.definitions.input.allOf.map((b) => b.if.properties.type.const);
  expect([...branches].sort()).toEqual([...types].sort());
  for (const b of subSchema.definitions.input.allOf) {
    expect(b.then.properties.default.type).toBe(b.if.properties.type.const);
  }
});
