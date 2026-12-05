'use strict';

// The reference checks a subscenario gets (#445): the scenario's own
// findings, run over a scenario-shaped view in which inputs, variables and
// outputs are all readable names, plus three of its own: an output no step
// captures, a name declared twice across inputs / variables / outputs, and a
// capture into an input (the caller's value, not the subscenario's).

const {
  findSubscenarioWarnings,
  summarizeSubscenarioWarnings,
  SUBSCENARIO_CODES,
} = require('../../../src/scenario/subscenario-checks');
const { CODES } = require('../../../src/scenario/replayability');

const step = (id, extra = {}) => ({ id, action: 'tap', target: id, description: id, ...extra });

function subscenario(extra = {}) {
  return {
    $schema_version: '2.2',
    subscenario_id: 'login',
    inputs: { email: { type: 'string' } },
    variables: { otp: { type: 'string', description: 'code' } },
    outputs: { display_name: { type: 'string' } },
    steps: [
      step('enter_email'),
      step('read_otp', { action: 'capture_value', capture_to: 'otp' }),
      step('read_name', { action: 'capture_value', capture_to: 'display_name' }),
    ],
    assertions: [{ id: 'shown', after_step: 'read_name', type: 'element_exists', description: 'x' }],
    ...extra,
  };
}

const codesOf = (doc) => findSubscenarioWarnings(doc).map((f) => f.code);
const only = (doc, code) => findSubscenarioWarnings(doc).filter((f) => f.code === code);

describe('findSubscenarioWarnings', () => {
  test('a clean subscenario has no findings', () => {
    expect(findSubscenarioWarnings(subscenario())).toEqual([]);
  });

  test('tolerates missing or malformed blocks', () => {
    expect(findSubscenarioWarnings({ steps: [step('a')] })).toEqual([]);
    expect(findSubscenarioWarnings({ steps: 'x', inputs: 3, variables: [], outputs: null })).toEqual([]);
  });

  test('a duplicate step id is reported as in a scenario', () => {
    const doc = subscenario();
    doc.steps.push(step('enter_email'));
    expect(only(doc, 'duplicate_step_id')).toEqual([
      expect.objectContaining({ path: 'steps[3]', step_id: 'enter_email' }),
    ]);
  });

  test('a dangling after_step is reported as in a scenario', () => {
    const doc = subscenario({ assertions: [{ id: 'a', after_step: 'nope', type: 'element_exists', description: 'x' }] });
    expect(only(doc, 'dangling_after_step')).toEqual([
      expect.objectContaining({ path: 'assertions[0]', assertion_id: 'a' }),
    ]);
  });

  test('a reference to an input, a variable or an output resolves', () => {
    const doc = subscenario({
      steps: [
        ...subscenario().steps,
        step('when_email', { condition: { type: 'variable_value', variable_name: 'email' } }),
      ],
      assertions: [
        { id: 'a1', after_step: 'read_name', type: 'value_matches_variable', variable_name: 'display_name', description: 'x' },
        { id: 'a2', after_step: 'read_name', type: 'value_matches_variable', variable_name: 'otp', description: 'x' },
        { id: 'a3', after_step: 'read_name', type: 'value_matches_variable', variable_name: 'email', description: 'x' },
      ],
    });
    expect(findSubscenarioWarnings(doc)).toEqual([]);
  });

  test('a name like __proto__ or constructor is an ordinary name', () => {
    const doc = subscenario({
      inputs: JSON.parse('{"__proto__": {"type": "string"}, "constructor": {"type": "string"}}'),
      assertions: [
        { id: 'a1', after_step: 'read_name', type: 'value_matches_variable', variable_name: '__proto__', description: 'x' },
        { id: 'a2', after_step: 'read_name', type: 'value_matches_variable', variable_name: 'toString', description: 'x' },
      ],
    });
    expect(findSubscenarioWarnings(doc).map((f) => f.path)).toEqual(['assertions[1]']);
  });

  test('a reference to an undeclared name is reported', () => {
    const doc = subscenario({
      assertions: [{ id: 'a', after_step: 'read_name', type: 'value_matches_variable', variable_name: 'ghost', description: 'x' }],
    });
    expect(codesOf(doc)).toEqual(['undeclared_capture_variable']);
  });

  describe('uncaptured_output', () => {
    test('an output no step captures, in declaration order', () => {
      const doc = subscenario({ outputs: { display_name: { type: 'string' }, order_no: { type: 'string' }, total: { type: 'number' } } });
      expect(only(doc, 'uncaptured_output').map((f) => f.path)).toEqual(['outputs.order_no', 'outputs.total']);
      expect(only(doc, 'uncaptured_output')[0].message).toContain('"order_no"');
    });

    test('a capture inside sub_steps counts', () => {
      const doc = subscenario({
        steps: [
          step('outer', {
            sub_steps: [
              step('read_otp', { action: 'capture_value', capture_to: 'otp' }),
              step('read_name', { action: 'capture_value', capture_to: 'display_name' }),
            ],
          }),
        ],
      });
      expect(findSubscenarioWarnings(doc)).toEqual([]);
    });
  });

  describe('name_clash', () => {
    test.each([
      ['inputs', 'variables'],
      ['inputs', 'outputs'],
      ['variables', 'outputs'],
    ])('a name in both %s and %s', (first, second) => {
      const doc = subscenario();
      doc[first] = { ...doc[first], shared: { type: 'string', description: 'x' } };
      doc[second] = { ...doc[second], shared: { type: 'string', description: 'x' } };
      if (second === 'outputs' || first === 'outputs') {
        doc.steps.push(step('read_shared', { action: 'capture_value', capture_to: 'shared' }));
      }
      const clash = only(doc, 'name_clash');
      expect(clash).toEqual([expect.objectContaining({ path: `${second}.shared` })]);
      expect(clash[0].message).toContain(`"${first}"`);
      expect(clash[0].message).toContain(`"${second}"`);
    });

    test('a name in all three is reported once per repeat', () => {
      const shared = { type: 'string', description: 'x' };
      const doc = subscenario({
        inputs: { s: shared }, variables: { s: shared }, outputs: { s: { type: 'string' } },
        steps: [step('read', { action: 'capture_value', capture_to: 's' })],
        assertions: [],
      });
      expect(only(doc, 'name_clash').map((f) => f.path)).toEqual(['variables.s', 'outputs.s']);
    });
  });

  describe('capture_into_input', () => {
    test('a capture into an input-only name is reported on the step', () => {
      const doc = subscenario();
      doc.steps.push(step('overwrite', { action: 'capture_value', capture_to: 'email' }));
      expect(only(doc, 'capture_into_input')).toEqual([
        expect.objectContaining({ path: 'steps[3]', step_id: 'overwrite', action: 'capture_value' }),
      ]);
      expect(only(doc, 'capture_into_input')[0].message).toBe(
        '"capture_to" names input "email", the caller\'s value; capture into a name declared in "variables" or "outputs"'
      );
      expect(codesOf(doc)).not.toContain('undeclared_capture_variable');
    });

    test('a capture into a name that is also an output is not', () => {
      const doc = subscenario({ inputs: { display_name: { type: 'string' } } });
      expect(codesOf(doc)).toEqual(['name_clash']);
    });
  });
});

// Nesting (#450): the checks run over the EXPANDED subscenario, so a call
// it makes carries the called subscenario's steps under `<call id>.` ids.
// Only the subscenario's own steps capture into its names; a nested call
// writes them through its `outputs` mapping.
describe('a subscenario that calls another (#450)', () => {
  const OTP_OUTPUTS = { verified_name: { type: 'string' } };
  // An expanded call, as expand.js builds it, to a subscenario whose one
  // step captures `inner` (one of its outputs by default).
  const nestedCall = (outputs, inner = 'verified_name') => step('verify', {
    action: 'run_scenario', subscenario: 'otp', outputs, target: undefined,
    expansion: {
      subscenario_id: 'otp', sha256: 'a'.repeat(64), inputs: {}, outputs: OTP_OUTPUTS,
      types: { verified_name: 'string', [inner]: 'string' },
    },
    sub_steps: [step('verify.read', { action: 'capture_value', capture_to: inner })],
  });

  test('an output only a nested call returns, through its `outputs`, is captured', () => {
    const doc = subscenario({ steps: [step('enter_email'), nestedCall({ verified_name: 'display_name' })], assertions: [] });
    expect(findSubscenarioWarnings(doc)).toEqual([]);
  });

  test('an inner step capturing a name the outer subscenario declares is not an outer capture', () => {
    const doc = subscenario({
      variables: {},
      steps: [step('enter_email'), nestedCall({}, 'display_name')],
      assertions: [],
    });
    expect(codesOf(doc)).toEqual(['uncaptured_output']);
  });

  test('an inner step capturing a name equal to an outer input is not flagged on the outer', () => {
    const doc = subscenario({
      variables: {},
      outputs: {},
      steps: [step('enter_email'), nestedCall({}, 'email')],
      assertions: [],
    });
    expect(findSubscenarioWarnings(doc)).toEqual([]);
  });

  test('a nested call mapping an output into an input is capture_into_input, naming the mapping', () => {
    const doc = subscenario({ steps: [...subscenario().steps, nestedCall({ verified_name: 'email' })], assertions: [] });
    expect(only(doc, 'capture_into_input')).toEqual([{
      code: 'capture_into_input', action: 'run_scenario', path: 'steps[3]', step_id: 'verify',
      message: '"outputs.verified_name" names input "email", the caller\'s value; '
        + 'capture into a name declared in "variables" or "outputs"',
    }]);
  });
});

describe('codes', () => {
  test('every subscenario code is new, blocking and worded', () => {
    for (const [code, row] of Object.entries(SUBSCENARIO_CODES)) {
      expect(CODES[code]).toBeUndefined();
      expect(row.blocking).toBe(true);
      expect(typeof row.clause(2)).toBe('string');
    }
    expect(Object.keys(SUBSCENARIO_CODES).sort()).toEqual(['capture_into_input', 'name_clash', 'uncaptured_output']);
  });

  test('summarize counts the subscenario codes as blocking, scenario ones as before', () => {
    const doc = subscenario({ outputs: { display_name: { type: 'string' }, order_no: { type: 'string' } } });
    doc.steps.push(step('wait', { action: 'wait_for_element' }));
    const { blocking, hint } = summarizeSubscenarioWarnings(findSubscenarioWarnings(doc));
    expect(blocking.map((f) => f.code)).toEqual(['uncaptured_output']);
    expect(hint).toBe(
      '1 output(s) are never captured by a step — see data.warnings; '
      + '1 wait step(s) have no wait_config; the default timeout applies — see data.warnings'
    );
  });
});
