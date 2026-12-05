'use strict';

// `${name}` substitution: how a scenario's step `value` / `target` and its
// assertions' string fields read a variable captured earlier in the run
// (capture_value). The syntax is `${name}` with a declared variable's name
// (`^[a-z][a-z0-9_]*$`); it is deliberately not `{{name}}`, which the guide
// placeholder guard owns. There is no escape: a literal `${name}` in a field
// cannot be expressed, and a name that has no value is an error rather than
// being left in the text, so a scenario can never pass by typing a template.

const { ownValue } = require('../util/own-key');
const { scopedName } = require('../scenario/references');
// The syntax and which fields read it are the scenario layer's, so validate
// checks exactly what is substituted here (#448).
const { VARIABLE_REFERENCE, stepReferenceFields, assertionReferenceFields } = require('../scenario/variables');

// A reference to a variable nothing has captured. Fatal: retrying cannot
// capture it, so the step fails at once.
class UndefinedVariableError extends Error {
  constructor(name) {
    super(`variable "${name}" has no value: capture it with a capture_value step before using \${${name}}`);
    this.name = 'UndefinedVariableError';
    this.fatal = true;
    this.variable = name;
  }
}

function substitute(text, variables = {}) {
  return text.replace(VARIABLE_REFERENCE, (_match, name) => {
    const value = ownValue(variables, name);
    if (value === undefined || value === null) throw new UndefinedVariableError(name);
    return String(value);
  });
}

// A copy of `object` with each of its fields in `keys` (string-valued, by
// the scenario layer's definition) substituted.
function substituteFields(object, variables, keys) {
  const out = { ...object };
  for (const key of keys) out[key] = substitute(out[key], variables);
  return out;
}

// A step's fields that read variables: what it types and what it targets.
const substituteStep = (step, variables) => substituteFields(step, variables, stepReferenceFields(step));

// An assertion's string fields, except the ones that name rather than say.
const substituteAssertion = (assertion, variables) => substituteFields(assertion, variables, assertionReferenceFields(assertion));

// Give variable `name` of ctx's scope `value`: the value later steps read,
// and the capture the result records under the name qualified by the scope
// (`<call id>.<name>` inside a call, #448). The one write of a variable:
// capture_value (src/run/actions/capture.js) and a call's returned outputs
// (src/run/tree.js returnOutputs, #449) both make it here.
function setVariable(ctx, name, value) {
  ctx.variables[name] = value;
  ctx.store.captureVariable(scopedName(ctx.scope, name), value);
}

module.exports = { substitute, substituteStep, substituteAssertion, setVariable, UndefinedVariableError };
