'use strict';

// bindInputs (#448, PRD #443 slice S4): the one binding of a call's `with`
// to a subscenario's declared inputs. The static checks (references.js) and
// the runner (src/run/tree.js) both call it; these drive it directly.

const { bindInputs, bindOutputs } = require('../../../src/scenario/inputs');
const { variableReferences } = require('../../../src/scenario/variables');

const DECLS = {
  email: { type: 'string' },
  count: { type: 'integer', default: 1 },
  ratio: { type: 'number' },
  remember: { type: 'boolean', default: false },
};
// The caller's scope: name -> declared type.
const CALLER = { user_email: 'string', qty: 'integer', price: 'number', flag: 'boolean' };
const typeOf = (name) => (Object.hasOwn(CALLER, name) ? CALLER[name] : undefined);
const bind = (given, decls = DECLS) => bindInputs(decls, given, typeOf);
const codes = (r) => r.problems.map((p) => [p.code, p.input]);

describe('values', () => {
  test('a given value wins; an input left out takes its default; one with neither has no value', () => {
    const r = bind({ email: 'qa@example.com', ratio: 0.5 });
    expect(r.values).toEqual({ email: 'qa@example.com', count: 1, ratio: 0.5, remember: false });
    expect(r.problems).toEqual([]);
    const missing = bind({ ratio: 2 });
    expect(missing.values).not.toHaveProperty('email');
  });

  test('a given value overrides the default, false and 0 included', () => {
    expect(bind({ email: 'a', ratio: 0, count: 0, remember: true }).values)
      .toEqual({ email: 'a', count: 0, ratio: 0, remember: true });
  });

  test('a string value is returned as written; the caller substitutes it', () => {
    expect(bind({ email: '${user_email}', ratio: 1 }).values.email).toBe('${user_email}');
  });

  test('an input named __proto__ is bound as an own key, not as the prototype', () => {
    const decls = JSON.parse('{"__proto__": {"type": "string"}, "constructor": {"type": "string", "default": "d"}}');
    const r = bindInputs(decls, JSON.parse('{"__proto__": "x"}'), typeOf);
    expect(Object.getPrototypeOf(r.values)).toBe(Object.prototype);
    expect(Object.entries(r.values)).toEqual([['__proto__', 'x'], ['constructor', 'd']]);
  });

  test('no declarations and nothing given binds nothing', () => {
    expect(bindInputs(undefined, undefined, typeOf)).toEqual({ values: {}, problems: [] });
  });
});

describe('missing and unknown inputs', () => {
  test('a required input that is not given is missing', () => {
    expect(codes(bind({ ratio: 1 }))).toEqual([['missing_input', 'email']]);
  });

  test('every required input missing is reported, in declaration order', () => {
    expect(codes(bind(undefined))).toEqual([['missing_input', 'email'], ['missing_input', 'ratio']]);
  });

  test('a given name the subscenario does not declare is unknown', () => {
    expect(codes(bind({ email: 'a', ratio: 1, emial: 'x' }))).toEqual([['unknown_input', 'emial']]);
  });

  test('an inherited key is neither declared nor given', () => {
    expect(codes(bind({ email: 'a', ratio: 1, constructor: 'x' }))).toEqual([['unknown_input', 'constructor']]);
    expect(codes(bindInputs({}, { toString: 'x' }, typeOf))).toEqual([['unknown_input', 'toString']]);
  });
});

describe('literal type mismatches', () => {
  test.each([
    ['string input, number', { email: 5 }, 'email', 'string', 'number'],
    ['string input, boolean', { email: true }, 'email', 'string', 'boolean'],
    ['integer input, fraction', { count: 1.5 }, 'count', 'integer', 'number'],
    ['integer input, string', { count: '3' }, 'count', 'integer', 'string'],
    ['number input, string', { ratio: '0.5' }, 'ratio', 'number', 'string'],
    ['number input, boolean', { ratio: false }, 'ratio', 'number', 'boolean'],
    ['boolean input, string', { remember: 'true' }, 'remember', 'boolean', 'string'],
    ['boolean input, number', { remember: 1 }, 'remember', 'boolean', 'number'],
  ])('%s', (_name, given, input, expected, actual) => {
    const r = bind({ email: 'a', ratio: 1, ...given });
    expect(r.problems).toEqual([{ code: 'input_type_mismatch', input, expected, actual }]);
  });

  test('an integer value is a number too', () => {
    expect(bind({ email: 'a', ratio: 3 }).problems).toEqual([]);
  });
});

describe('references to the caller\'s variables', () => {
  test('an exact ${x} takes x\'s declared type', () => {
    expect(bind({ email: '${user_email}', ratio: '${price}', count: '${qty}', remember: '${flag}' }).problems).toEqual([]);
  });

  test('an integer variable fits a number input, as an integer literal does', () => {
    expect(bind({ email: 'a', ratio: '${qty}' }).problems).toEqual([]);
  });

  test('an exact ${x} of another type is a mismatch naming the variable', () => {
    expect(bind({ email: 'a', ratio: 1, count: '${price}' }).problems).toEqual([
      { code: 'input_type_mismatch', input: 'count', expected: 'integer', actual: 'number', variable: 'price' },
    ]);
  });

  test('a templated string is a string: fine for a string input, a mismatch otherwise', () => {
    expect(bind({ email: 'user+${qty}@example.com', ratio: 1 }).problems).toEqual([]);
    expect(bind({ email: 'a', ratio: '${price}0' }).problems).toEqual([
      { code: 'input_type_mismatch', input: 'ratio', expected: 'number', actual: 'string' },
    ]);
  });

  test('a reference to a name the caller cannot read is undeclared, not also a mismatch', () => {
    expect(bind({ email: 'a', ratio: '${nope}' }).problems).toEqual([
      { code: 'undeclared_capture_variable', input: 'ratio', ref: 'nope' },
    ]);
    expect(bind({ email: '${user_email}-${nope}-${gone}', ratio: 1 }).problems).toEqual([
      { code: 'undeclared_capture_variable', input: 'email', ref: 'nope' },
      { code: 'undeclared_capture_variable', input: 'email', ref: 'gone' },
    ]);
  });

  test('an unknown input\'s value is not checked', () => {
    expect(codes(bind({ email: 'a', ratio: 1, extra: '${nope}' }))).toEqual([['unknown_input', 'extra']]);
  });
});

describe('variableReferences', () => {
  test('names every ${name} in order, and nothing in text without one', () => {
    expect(variableReferences('a ${one} b ${two_2} ${one}')).toEqual(['one', 'two_2', 'one']);
    expect(variableReferences('plain $ {x} ${Upper}')).toEqual([]);
  });

  test('is stateless across calls (the shared regex is global)', () => {
    expect(variableReferences('${a}')).toEqual(['a']);
    expect(variableReferences('${a}')).toEqual(['a']);
  });
});

// bindOutputs (#449, PRD #443 slice S5): the one binding of a call's
// `outputs` (subscenario output -> caller variable) to the subscenario's
// declared outputs, against the caller scope's declared types.
describe('bindOutputs', () => {
  const OUTS = { display_name: { type: 'string' }, total: { type: 'integer' }, ratio: { type: 'number' } };
  const out = (mapping, decls = OUTS) => bindOutputs(decls, mapping, typeOf);

  test('a mapped declared output to a declared caller variable of its type pairs, in mapping order', () => {
    expect(out({ total: 'qty', display_name: 'user_email' })).toEqual({
      pairs: [['total', 'qty'], ['display_name', 'user_email']],
      problems: [],
    });
  });

  test('no mapping and no declarations bind nothing', () => {
    expect(bindOutputs(undefined, undefined, typeOf)).toEqual({ pairs: [], problems: [] });
    expect(out(undefined)).toEqual({ pairs: [], problems: [] });
  });

  test('a mapped name the subscenario does not declare: unknown_output, and no pair', () => {
    expect(out({ dispaly_name: 'user_email' })).toEqual({
      pairs: [],
      problems: [{ code: 'unknown_output', output: 'dispaly_name' }],
    });
  });

  test('a caller variable the caller does not declare: undeclared_capture_variable', () => {
    expect(out({ display_name: 'nope' }).problems).toEqual([
      { code: 'undeclared_capture_variable', output: 'display_name', ref: 'nope' },
    ]);
  });

  test('an output of another type than the caller variable: output_type_mismatch', () => {
    expect(out({ display_name: 'qty' }).problems).toEqual([
      { code: 'output_type_mismatch', output: 'display_name', expected: 'integer', actual: 'string', variable: 'qty' },
    ]);
  });

  test('an integer output fits a number variable; a number output does not fit an integer one', () => {
    expect(out({ total: 'price' }).problems).toEqual([]);
    expect(out({ ratio: 'qty' }).problems).toEqual([
      { code: 'output_type_mismatch', output: 'ratio', expected: 'integer', actual: 'number', variable: 'qty' },
    ]);
  });

  test('unknown outputs are reported before the per-pair problems', () => {
    expect(out({ display_name: 'qty', nope: 'flag', total: 'missing' }).problems.map((p) => p.code))
      .toEqual(['unknown_output', 'output_type_mismatch', 'undeclared_capture_variable']);
  });

  test('an output named __proto__ is a name, not the prototype', () => {
    const decls = JSON.parse('{"__proto__": {"type": "string"}}');
    expect(bindOutputs(decls, JSON.parse('{"__proto__": "user_email", "constructor": "user_email"}'), typeOf)).toEqual({
      pairs: [['__proto__', 'user_email']],
      problems: [{ code: 'unknown_output', output: 'constructor' }],
    });
  });
});
