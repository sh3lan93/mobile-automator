'use strict';

// Binding a call's `with` to the called subscenario's declared inputs (#448,
// PRD #443 slice S4). The one binding path: the static checks
// (references.js) report its problems before any device work, and the
// runner (src/run/tree.js) takes its values to build the call's scope, so
// what validate accepts is what glight run binds. Outputs (S5, #449) bind
// the other way through bindOutputs below: the same static checks report its
// problems, and the runner writes its pairs into the caller's variables when
// the call passes.
//
// An input's value is the one `with` gives, else its `default`; an input
// with neither is missing. A `with` value is a literal of the input's type,
// or a string that reads the CALLER's variables through `${name}`: exactly
// `${x}` takes x's declared type, any other string with a reference is a
// string. A subscenario never reads its caller's variables itself; this is
// the one way a caller's value gets in.

const { variableReferences } = require('./variables');
const { isPlainObject } = require('../util/is-plain-object');

// The declared type a literal value has, read as JSON Schema reads it.
function literalType(value, expected) {
  if (typeof value === 'number') return expected === 'integer' && Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

// Whether a value of type `actual` may bind to an input of type `expected`:
// an integer is a number too.
const fits = (actual, expected) => actual === expected || (actual === 'integer' && expected === 'number');

// The problems with one given value for the declared input `input`.
// `typeOf(name)` is the caller scope's declared type for a name it may read,
// undefined when it may not.
function valueProblems(input, value, expected, typeOf) {
  if (typeof value !== 'string') {
    const actual = literalType(value, expected);
    return fits(actual, expected) ? [] : [{ code: 'input_type_mismatch', input, expected, actual }];
  }
  const refs = variableReferences(value);
  const unreadable = refs.filter((name) => typeOf(name) === undefined);
  if (unreadable.length > 0) return unreadable.map((ref) => ({ code: 'undeclared_capture_variable', input, ref }));
  // Exactly `${x}`: the value is x's, so is its type.
  if (refs.length === 1 && value === `\${${refs[0]}}`) {
    const actual = typeOf(refs[0]);
    return fits(actual, expected) ? [] : [{ code: 'input_type_mismatch', input, expected, actual, variable: refs[0] }];
  }
  return expected === 'string' ? [] : [{ code: 'input_type_mismatch', input, expected, actual: 'string' }];
}

// `declarations` is the subscenario's `inputs` block (name -> `{ type,
// default? }`), `given` the call's `with`, `typeOf(name)` the caller scope's
// type lookup. Returns `{ values, problems }`: `values` holds each declared
// input's given value (strings as written: the caller substitutes them) or
// its default, and nothing for one with neither; `problems` lists, in order,
// `{ code: 'missing_input', input }` for each required input not given,
// `{ code: 'unknown_input', input }` for each given name not declared, and per
// given value `{ code: 'input_type_mismatch', input, expected, actual,
// variable? }` or `{ code: 'undeclared_capture_variable', input, ref }`.
function bindInputs(declarations, given, typeOf) {
  const decls = isPlainObject(declarations) ? declarations : {};
  const args = isPlainObject(given) ? given : {};
  const bound = []; // [name, value] pairs, made an object with fromEntries
  const missing = [];
  const checked = [];

  for (const name of Object.keys(decls)) {
    const decl = isPlainObject(decls[name]) ? decls[name] : {};
    if (Object.hasOwn(args, name)) {
      bound.push([name, args[name]]);
      checked.push(...valueProblems(name, args[name], decl.type, typeOf));
    } else if (Object.hasOwn(decl, 'default')) {
      bound.push([name, decl.default]);
    } else {
      missing.push({ code: 'missing_input', input: name });
    }
  }
  const unknown = Object.keys(args).filter((name) => !Object.hasOwn(decls, name))
    .map((name) => ({ code: 'unknown_input', input: name }));
  const problems = [...missing, ...unknown, ...checked];
  // fromEntries defines own properties, so an input named like `__proto__`
  // stays a name instead of setting the object's prototype.
  return { values: Object.fromEntries(bound), problems };
}

// `declarations` is the subscenario's `outputs` block (name -> `{ type }`),
// `mapping` the call's `outputs` (output name -> caller variable name),
// `typeOf(name)` the caller scope's type lookup. Returns `{ pairs, problems }`:
// `pairs` holds `[output, callerVariable]` for each mapped output the
// subscenario declares, in mapping order (what the runner returns to the
// caller); `problems` lists, in order, `{ code: 'unknown_output', output }`
// for each mapped name not declared, then per pair `{ code:
// 'undeclared_capture_variable', output, ref }` for a caller variable the
// caller does not declare, or `{ code: 'output_type_mismatch', output,
// expected, actual, variable }` when the output's type does not fit the
// caller variable's (`expected`: the variable's type, `actual`: the output's).
function bindOutputs(declarations, mapping, typeOf) {
  const decls = isPlainObject(declarations) ? declarations : {};
  const mapped = isPlainObject(mapping) ? mapping : {};
  const pairs = [];
  const unknown = [];
  const checked = [];

  for (const output of Object.keys(mapped)) {
    if (!Object.hasOwn(decls, output)) {
      unknown.push({ code: 'unknown_output', output });
      continue;
    }
    const variable = mapped[output];
    pairs.push([output, variable]);
    const expected = typeOf(variable);
    const actual = isPlainObject(decls[output]) ? decls[output].type : undefined;
    if (expected === undefined) {
      checked.push({ code: 'undeclared_capture_variable', output, ref: variable });
    } else if (!fits(actual, expected)) {
      checked.push({ code: 'output_type_mismatch', output, expected, actual, variable });
    }
  }
  return { pairs, problems: [...unknown, ...checked] };
}

module.exports = { bindInputs, bindOutputs };
