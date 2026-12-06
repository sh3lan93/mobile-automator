'use strict';

const { findReplayWarnings, isBlocking, CODES } = require('../../../src/scenario/replayability');
const { REFERENCE_CODES } = require('../../../src/scenario/references');
const { targetActions, waitActions } = require('../../../src/device/action-catalog');

const codesOf = (scenario) => findReplayWarnings(scenario).map((f) => f.code);
const only = (scenario, code) => findReplayWarnings(scenario).filter((f) => f.code === code);

describe('reference codes', () => {
  test('are merged into the replayability CODES', () => {
    for (const code of Object.keys(REFERENCE_CODES)) {
      expect(CODES[code]).toBe(REFERENCE_CODES[code]);
    }
  });

  test('missing_wait_config is advisory; every other reference code blocks --strict', () => {
    const blocking = Object.keys(REFERENCE_CODES).filter((c) => isBlocking({ code: c })).sort();
    expect(blocking).toEqual([
      'cross_scope_reference',
      'dangling_after_step',
      'dangling_condition_step',
      'duplicate_step_id',
      'input_type_mismatch',
      'missing_input',
      'missing_target',
      'output_type_mismatch',
      'undeclared_capture_variable',
      'unknown_input',
      'unknown_output',
    ]);
    expect(isBlocking({ code: 'missing_wait_config' })).toBe(false);
  });

  test('tolerates missing or malformed steps, assertions and variables', () => {
    expect(findReplayWarnings({})).toEqual([]);
    expect(findReplayWarnings({ steps: 'x', assertions: 'y', variables: 3 })).toEqual([]);
    expect(findReplayWarnings({ steps: [null], assertions: [null] })).toEqual([]);
  });
});

describe('duplicate_step_id', () => {
  test('reports every repeat after the first, naming the first path', () => {
    const w = only({
      steps: [
        { id: 'a', action: 'launch_app' },
        { id: 'a', action: 'press_back' },
        { id: 'a', action: 'press_back' },
      ],
    }, 'duplicate_step_id');
    expect(w.map((f) => f.path)).toEqual(['steps[1]', 'steps[2]']);
    expect(w[0]).toMatchObject({ step_id: 'a', action: 'press_back' });
    expect(w[0].message).toContain('steps[0]');
  });

  test('detects a repeat between the top level and sub_steps', () => {
    const w = only({
      steps: [
        { id: 'a', action: 'launch_app', sub_steps: [{ id: 'b', action: 'press_back' }] },
        { id: 'b', action: 'press_back' },
      ],
    }, 'duplicate_step_id');
    expect(w.map((f) => f.path)).toEqual(['steps[1]']);
    expect(w[0].message).toContain('steps[0].sub_steps[0]');
  });

  test('unique ids -> none', () => {
    expect(only({ steps: [{ id: 'a', action: 'launch_app' }, { id: 'b', action: 'press_back' }] },
      'duplicate_step_id')).toEqual([]);
  });
});

describe('dangling_after_step', () => {
  test('an assertion naming no step is reported with its assertion path and id', () => {
    const w = only({
      steps: [{ id: 's1', action: 'launch_app' }],
      assertions: [
        { id: 'ok', after_step: 's1', type: 'visual_state' },
        { id: 'bad', after_step: 'nope', type: 'visual_state' },
      ],
    }, 'dangling_after_step');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ path: 'assertions[1]', assertion_id: 'bad' });
    expect(w[0]).not.toHaveProperty('step_id');
    expect(w[0]).not.toHaveProperty('action');
    expect(w[0].message).toContain('nope');
  });

  test('a step declared inside sub_steps is a valid after_step', () => {
    expect(only({
      steps: [{ id: 'p', action: 'launch_app', sub_steps: [{ id: 'kid', action: 'press_back' }] }],
      assertions: [{ id: 'a', after_step: 'kid', type: 'visual_state' }],
    }, 'dangling_after_step')).toEqual([]);
  });

  test('a missing after_step is dangling too', () => {
    expect(only({ steps: [], assertions: [{ id: 'a', type: 'visual_state' }] },
      'dangling_after_step')).toHaveLength(1);
  });
});

describe('missing_target', () => {
  const TARGET_ACTIONS = targetActions();
  const waitConfig = { type: 'element_visible', timeout_ms: 5000 };

  test.each(TARGET_ACTIONS)('%s without a target is reported', (action) => {
    const w = only({ steps: [{ id: 's', action, wait_config: waitConfig }] }, 'missing_target');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ action, path: 'steps[0]', step_id: 's' });
  });

  test.each(TARGET_ACTIONS)('%s with a target is not', (action) => {
    expect(only({ steps: [{ id: 's', action, target: 'Login', wait_config: waitConfig }] },
      'missing_target')).toEqual([]);
  });

  test('target_pattern alone satisfies it', () => {
    expect(only({ steps: [{ id: 's', action: 'tap', target_pattern: '\\d+ points' }] },
      'missing_target')).toEqual([]);
  });

  test('an empty-string target is still missing', () => {
    expect(only({ steps: [{ id: 's', action: 'tap', target: '' }] }, 'missing_target')).toHaveLength(1);
  });

  test('actions that take no target are not reported', () => {
    expect(only({ steps: [{ id: 's', action: 'press_back' }, { id: 't', action: 'swipe' }] },
      'missing_target')).toEqual([]);
  });

  test('recurses into sub_steps', () => {
    const w = only({
      steps: [{ id: 'p', action: 'launch_app', sub_steps: [{ id: 'k', action: 'tap' }] }],
    }, 'missing_target');
    expect(w.map((f) => f.path)).toEqual(['steps[0].sub_steps[0]']);
  });
});

describe('undeclared_capture_variable', () => {
  test('capture_to not declared in root variables', () => {
    const w = only({
      variables: { total: { type: 'string', description: 'd' } },
      steps: [
        { id: 'a', action: 'capture_value', target: 'Total', capture_to: 'total' },
        { id: 'b', action: 'capture_value', target: 'Count', capture_to: 'count' },
      ],
    }, 'undeclared_capture_variable');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ path: 'steps[1]', step_id: 'b' });
    expect(w[0].message).toContain('count');
  });

  test('condition.variable_name not declared (inside sub_steps)', () => {
    const w = only({
      steps: [{
        id: 'p', action: 'launch_app',
        sub_steps: [{ id: 'k', action: 'press_back', condition: { type: 'variable_value', variable_name: 'ghost' } }],
      }],
    }, 'undeclared_capture_variable');
    expect(w.map((f) => f.path)).toEqual(['steps[0].sub_steps[0]']);
    expect(w[0].message).toContain('ghost');
  });

  test('assertion variable_name not declared', () => {
    const w = only({
      steps: [{ id: 's', action: 'launch_app' }],
      assertions: [{ id: 'a', after_step: 's', type: 'value_matches_variable', variable_name: 'ghost' }],
    }, 'undeclared_capture_variable');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ path: 'assertions[0]', assertion_id: 'a' });
  });

  describe('a required variable name that is missing', () => {
    const cond = (variable_name) => ({
      steps: [{ id: 'k', action: 'press_back', condition: { type: 'variable_value', ...variable_name } }],
    });
    const assertion = (extra) => ({
      steps: [{ id: 's', action: 'launch_app' }],
      assertions: [{ id: 'a', after_step: 's', ...extra }],
    });

    test.each([['absent', {}], ['empty', { variable_name: '' }]])('variable_value condition, name %s', (_n, name) => {
      const w = only(cond(name), 'undeclared_capture_variable');
      expect(w).toHaveLength(1);
      expect(w[0].message).toContain('"condition.variable_name"');
      expect(w[0].message).toContain('has no');
    });

    test.each([['absent', {}], ['empty', { variable_name: '' }]])('value_matches_variable assertion, name %s', (_n, name) => {
      const w = only(assertion({ type: 'value_matches_variable', ...name }), 'undeclared_capture_variable');
      expect(w).toHaveLength(1);
      expect(w[0]).toMatchObject({ path: 'assertions[0]', assertion_id: 'a' });
      expect(w[0].message).toContain('has no');
    });

    test('an assertion type that does not need a variable and names none -> none', () => {
      expect(only(assertion({ type: 'element_exists' }), 'undeclared_capture_variable')).toEqual([]);
    });

    test('an assertion type that does not need a variable but names an undeclared one -> one', () => {
      expect(only(assertion({ type: 'element_exists', variable_name: 'ghost' }), 'undeclared_capture_variable'))
        .toHaveLength(1);
    });
  });

  test('declared variables are not reported', () => {
    expect(only({
      variables: { v: { type: 'string', description: 'd' } },
      steps: [
        { id: 'a', action: 'capture_value', target: 'T', capture_to: 'v' },
        { id: 'b', action: 'press_back', condition: { type: 'variable_value', variable_name: 'v' } },
      ],
      assertions: [{ id: 'x', after_step: 'a', type: 'value_matches_variable', variable_name: 'v' }],
    }, 'undeclared_capture_variable')).toEqual([]);
  });

  test('an inherited object key is not a declaration', () => {
    expect(only({ steps: [{ id: 'a', action: 'capture_value', target: 'T', capture_to: 'constructor' }] },
      'undeclared_capture_variable')).toHaveLength(1);
  });
});

describe('dangling_condition_step', () => {
  const skipped = (stepId) => ({ type: 'previous_step_skipped', step_id: stepId });

  test('an earlier step is fine', () => {
    expect(only({
      steps: [
        { id: 'a', action: 'launch_app' },
        { id: 'b', action: 'press_back', condition: skipped('a') },
      ],
    }, 'dangling_condition_step')).toEqual([]);
  });

  test('the parent of a sub_step precedes it', () => {
    expect(only({
      steps: [{ id: 'p', action: 'launch_app', sub_steps: [{ id: 'k', action: 'press_back', condition: skipped('p') }] }],
    }, 'dangling_condition_step')).toEqual([]);
  });

  test.each([
    ['unknown', 'nope'],
    ['self', 'b'],
    ['forward', 'c'],
  ])('%s step_id is reported', (_label, ref) => {
    const w = only({
      steps: [
        { id: 'a', action: 'launch_app' },
        { id: 'b', action: 'press_back', condition: skipped(ref) },
        { id: 'c', action: 'press_back' },
      ],
    }, 'dangling_condition_step');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ path: 'steps[1]', step_id: 'b' });
    expect(w[0].message).toContain(ref);
  });

  test('earlier vs later is document order across nesting levels', () => {
    const w = only({
      steps: [
        { id: 'a', action: 'press_back', condition: skipped('later_kid') },
        { id: 'p', action: 'launch_app', sub_steps: [{ id: 'later_kid', action: 'press_back' }] },
        { id: 'z', action: 'press_back', condition: skipped('later_kid') },
      ],
    }, 'dangling_condition_step');
    expect(w.map((f) => f.path)).toEqual(['steps[0]']);
  });

  test('a repeated id resolves to its first declaration', () => {
    const w = only({
      steps: [
        { id: 'b', action: 'press_back', condition: skipped('x') },
        { id: 'x', action: 'launch_app' },
        { id: 'x', action: 'press_back', condition: skipped('x') },
      ],
    }, 'dangling_condition_step');
    expect(w.map((f) => f.path)).toEqual(['steps[0]']);
  });

  test('a missing step_id is reported', () => {
    expect(only({ steps: [{ id: 'a', action: 'press_back', condition: { type: 'previous_step_skipped' } }] },
      'dangling_condition_step')).toHaveLength(1);
  });

  test('other condition types ignore step_id', () => {
    expect(only({ steps: [{ id: 'a', action: 'press_back', condition: { type: 'device_property', step_id: 'x' } }] },
      'dangling_condition_step')).toEqual([]);
  });
});

describe('missing_wait_config', () => {
  test.each(waitActions())(
    '%s without wait_config is reported as advisory',
    (action) => {
      const w = only({ steps: [{ id: 'w', action, target: 'Spinner' }] }, 'missing_wait_config');
      expect(w).toHaveLength(1);
      expect(w[0]).toMatchObject({ action, path: 'steps[0]', step_id: 'w' });
      expect(isBlocking(w[0])).toBe(false);
    }
  );

  test('with wait_config -> none', () => {
    expect(only({
      steps: [{ id: 'w', action: 'wait_for_loading_complete', wait_config: { type: 'loading_complete', timeout_ms: 5000 } }],
    }, 'missing_wait_config')).toEqual([]);
  });
});

describe('ordering', () => {
  test('step findings interleave in document order, assertions come last', () => {
    const w = findReplayWarnings({
      steps: [
        { id: 'a', action: 'launch_app' },
        { id: 'b', action: 'tap', sub_steps: [{ id: 'a', action: 'press_back' }] },
        { id: 'c', action: 'wait_for_element', target: 'X' },
      ],
      assertions: [{ id: 'x', after_step: 'zzz', type: 'visual_state' }],
    });
    expect(w.map((f) => [f.code, f.path])).toEqual([
      ['missing_target', 'steps[1]'],
      ['duplicate_step_id', 'steps[1].sub_steps[0]'],
      ['missing_wait_config', 'steps[2]'],
      ['dangling_after_step', 'assertions[0]'],
    ]);
  });

  test('a scenario with no gaps yields no findings', () => {
    expect(codesOf({
      steps: [{ id: 'a', action: 'launch_app' }, { id: 'b', action: 'tap', target: 'Go' }],
      assertions: [{ id: 'x', after_step: 'b', type: 'visual_state' }],
    })).toEqual([]);
  });
});

describe('module seam', () => {
  const { flattenSteps } = require('../../../src/scenario/steps');
  const references = require('../../../src/scenario/references');

  test('returns finding descriptors, never built warnings: replayability owns the one constructor', () => {
    expect(references).not.toHaveProperty('makeFinding');
    const scenario = {
      steps: [{ id: 'a', action: 'tap' }, { id: 'a', action: 'wait_for_element', target: 'X' }],
      assertions: [{ id: 'x', after_step: 'zzz', type: 'visual_state' }],
    };
    const entries = flattenSteps(scenario);
    const index = references.referenceIndex(scenario, entries);
    expect(references.stepReferences(entries[1].step, 1, index)).toEqual([
      { code: 'duplicate_step_id', fields: { ref: 'a', firstPath: 'steps[0]' } },
      { code: 'missing_wait_config', fields: {} },
    ]);
    expect(references.assertionReferences(scenario, index)).toEqual([
      { code: 'dangling_after_step', fields: { ref: 'zzz' }, path: 'assertions[0]', ids: { assertion_id: 'x' } },
    ]);
  });

  test('step and assertion warnings share one shape', () => {
    const w = findReplayWarnings({
      steps: [{ id: 's', action: 'clear_app_data' }, { action: 'tap' }],
      assertions: [{ after_step: 'nope', type: 'visual_state' }],
    });
    expect(w).toEqual([
      { code: 'unsupported_action', action: 'clear_app_data', path: 'steps[0]', message: expect.any(String), step_id: 's' },
      { code: 'missing_target', action: 'tap', path: 'steps[1]', message: expect.any(String) },
      { code: 'dangling_after_step', path: 'assertions[0]', message: expect.any(String) },
    ]);
    for (const f of w) expect(f.message).toBe(CODES[f.code].message({ action: f.action, ref: 'nope' }));
  });
});

// Scope (#446): an expanded id's scope is everything before its last '.',
// the call it is inside; the root scope has none. A step or assertion reads
// the variables of its scope (a call's `expansion.types`, or the root
// `variables`) and anchors only to steps of its own scope.
describe('scope of an expanded call', () => {
  // What expandCalls makes of `{ id: 'sign_in', action: 'run_scenario', subscenario: 'login' }`.
  const expandedCall = (extraInner = []) => ({
    id: 'sign_in', action: 'run_scenario', subscenario: 'login',
    expansion: { subscenario_id: 'login', sha256: 'a'.repeat(64), types: { email: 'string', display_name: 'string' } },
    sub_steps: [
      { id: 'sign_in.tap_submit', action: 'tap', target: 'Submit' },
      { id: 'sign_in.read_name', action: 'capture_value', target: 'Name', capture_to: 'display_name' },
      ...extraInner,
    ],
  });
  // The call itself is unsupported by glight run yet; these are about references.
  const refCodes = (doc) => codesOf(doc).filter((c) => c !== 'unsupported_action');
  const scenario = ({ steps = [], assertions = [], variables = { user_name: {} } } = {}) => ({
    variables,
    steps: [{ id: 'launch', action: 'launch_app' }, expandedCall(), ...steps],
    assertions,
  });

  test('a caller assertion may anchor to the call step', () => {
    expect(refCodes(scenario({ assertions: [{ id: 'home', after_step: 'sign_in', type: 'element_exists' }] }))).toEqual([]);
  });

  test('a caller assertion anchored to an inner step is cross_scope_reference', () => {
    const w = only(scenario({ assertions: [{ id: 'home', after_step: 'sign_in.tap_submit', type: 'element_exists' }] }),
      'cross_scope_reference');
    expect(w).toEqual([{
      code: 'cross_scope_reference',
      path: 'assertions[0]',
      message: 'after_step names step "sign_in.tap_submit" inside call "sign_in"; a caller can anchor only to the call step',
      assertion_id: 'home',
    }]);
    expect(refCodes(scenario({ assertions: [{ id: 'home', after_step: 'sign_in.tap_submit', type: 'element_exists' }] })))
      .not.toContain('dangling_after_step');
  });

  test('an inner assertion anchored to an inner step is fine', () => {
    expect(refCodes(scenario({ assertions: [{ id: 'sign_in.shown', after_step: 'sign_in.read_name', type: 'element_exists' }] })))
      .toEqual([]);
  });

  test('a caller previous_step_skipped condition naming an inner step is cross_scope_reference', () => {
    const w = only(scenario({
      steps: [{ id: 'later', action: 'press_back', condition: { type: 'previous_step_skipped', step_id: 'sign_in.tap_submit' } }],
    }), 'cross_scope_reference');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ step_id: 'later', path: 'steps[2]' });
    expect(w[0].message).toBe('condition.step_id names step "sign_in.tap_submit" inside call "sign_in"; '
      + 'a caller can anchor only to the call step');
  });

  test('a caller condition naming the call step is fine', () => {
    expect(refCodes(scenario({
      steps: [{ id: 'later', action: 'press_back', condition: { type: 'previous_step_skipped', step_id: 'sign_in' } }],
    }))).toEqual([]);
  });

  test('an inner step naming a caller step is cross_scope_reference too', () => {
    const doc = scenario();
    doc.steps[1].sub_steps.push({
      id: 'sign_in.after', action: 'press_back', condition: { type: 'previous_step_skipped', step_id: 'launch' },
    });
    const w = only(doc, 'cross_scope_reference');
    expect(w).toHaveLength(1);
    expect(w[0].message).toBe('condition.step_id names step "launch" outside call "sign_in"; '
      + 'a step or assertion inside a call can anchor only to steps of the same call');
  });

  test('inner steps read the call\'s variables, not the caller\'s', () => {
    // display_name is the subscenario's; the caller does not declare it.
    expect(refCodes(scenario())).toEqual([]);
    const doc = scenario();
    doc.steps[1].sub_steps.push({ id: 'sign_in.leak', action: 'capture_value', target: 'x', capture_to: 'user_name' });
    const w = only(doc, 'undeclared_capture_variable');
    expect(w.map((f) => f.step_id)).toEqual(['sign_in.leak']);
  });

  test('the caller does not see the call\'s variables', () => {
    const w = only(scenario({ steps: [{ id: 'grab', action: 'capture_value', target: 'x', capture_to: 'display_name' }] }),
      'undeclared_capture_variable');
    expect(w.map((f) => f.step_id)).toEqual(['grab']);
    const a = only(scenario({
      assertions: [{ id: 'check', after_step: 'sign_in', type: 'value_matches_variable', variable_name: 'display_name' }],
    }), 'undeclared_capture_variable');
    expect(a.map((f) => f.assertion_id)).toEqual(['check']);
  });

  // #448: inside a call, a `${name}` read must be readable in the call's scope.
  test('an inner step\'s value or target reading a caller variable is undeclared in the call\'s scope', () => {
    const doc = scenario();
    doc.steps[1].sub_steps.push({ id: 'sign_in.type', action: 'type', target: 'Email ${email}', value: '${user_name}' });
    const w = only(doc, 'undeclared_capture_variable');
    expect(w.map((f) => [f.step_id, f.message])).toEqual([[
      'sign_in.type', '"value" names variable "user_name", which call "sign_in" does not declare '
        + '(a step inside a call reads only its subscenario\'s inputs, variables and outputs)',
    ]]);
  });

  test('a name read twice in one field is reported once', () => {
    const doc = scenario();
    doc.steps[1].sub_steps.push({ id: 'sign_in.type', action: 'type', target: 'x', value: '${nope}${nope}' });
    expect(only(doc, 'undeclared_capture_variable')).toHaveLength(1);
  });

  test('the root scope\'s ${name} reads are not checked', () => {
    expect(refCodes(scenario({ steps: [{ id: 'typed', action: 'type', target: 'x', value: '${nope}' }] }))).toEqual([]);
  });

  // A call inside a call (#450): the scope index types each call's names, so
  // a `with` inside a call is checked against the call's declarations, not
  // the root's (#448). Through real files: expand.test.js, nested calls.
  test('a `with` inside a call is typed against that call\'s declarations', () => {
    const inner = (given) => ({
      id: 'sign_in.nested', action: 'run_scenario', subscenario: 'search', with: given,
      expansion: { subscenario_id: 'search', sha256: 'b'.repeat(64), inputs: { q: { type: 'integer' } }, types: { q: 'integer' } },
      sub_steps: [],
    });
    const doc = (given) => {
      const d = scenario({ variables: { email: { type: 'integer' } } });
      d.steps[1].sub_steps.push(inner(given));
      return d;
    };
    // `email` is the call's string input, whatever the root declares.
    expect(only(doc({ q: '${email}' }), 'input_type_mismatch').map((f) => f.message)).toEqual([
      'call "sign_in.nested" passes input "q" of subscenario "search" variable "email", declared string; the input is declared integer',
    ]);
    expect(only(doc({ q: 3 }), 'input_type_mismatch')).toEqual([]);
  });

  // #449: likewise a call's `outputs` inside a call goes to that call's names.
  test('an `outputs` inside a call is typed against that call\'s declarations', () => {
    const inner = (mapping) => ({
      id: 'sign_in.nested', action: 'run_scenario', subscenario: 'search', outputs: mapping,
      expansion: {
        subscenario_id: 'search', sha256: 'b'.repeat(64), inputs: {}, outputs: { hits: { type: 'integer' } }, types: { hits: 'integer' },
      },
      sub_steps: [],
    });
    const doc = (mapping) => {
      const d = scenario({ variables: { email: { type: 'integer' }, user_name: { type: 'integer' } } });
      d.steps[1].sub_steps.push(inner(mapping));
      return d;
    };
    expect(only(doc({ hits: 'email' }), 'output_type_mismatch').map((f) => f.message)).toEqual([
      'call "sign_in.nested" returns output "hits" of subscenario "search", declared integer, into variable "email", declared string',
    ]);
    expect(only(doc({ hits: 'user_name' }), 'undeclared_capture_variable').map((f) => f.message)).toEqual([
      '"outputs.hits" names variable "user_name", which call "sign_in" does not declare '
        + '(a step inside a call reads only its subscenario\'s inputs, variables and outputs)',
    ]);
  });

  test('an inner assertion reads the call\'s variables', () => {
    expect(refCodes(scenario({
      assertions: [{ id: 'sign_in.check', after_step: 'sign_in.read_name', type: 'value_matches_variable', variable_name: 'display_name' }],
    }))).toEqual([]);
  });
});
