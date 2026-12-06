'use strict';

const { targetActions, waitActions } = require('../device/action-catalog');
const { bindInputs, bindOutputs } = require('./inputs');
const { blockTypes, variableReferences, stepReferenceFields, assertionReferenceFields } = require('./variables');
const { isPlainObject } = require('../util/is-plain-object');

// Referential checks for scenarios (#272). The schema types every reference as
// a bare string, so a scenario whose ids, targets and variables do not line up
// still validates -- and the gap surfaces mid-run, on a device. This module
// reports those gaps as finding descriptors -- `{ code, fields }`, plus `path`
// and `ids` for assertions -- and `replayability.js` turns them into warnings
// with its one constructor, during its one walk over the steps, so `validate`
// sees one finding list in one shape.
//
// Every code but `missing_wait_config` is blocking: the step or assertion has
// nothing to resolve against, so it cannot replay unattended. A wait without
// `wait_config` still runs on the default timeout, so that one is advisory.
//
// Scope (#446): an expanded subscenario call (src/scenario/expand.js) puts
// the subscenario's steps under ids `<call id>.<inner id>`, and `.` cannot
// appear in an authored id, so an id's scope is everything before its last
// `.` (the root scope, '', when it has none): lexical, no flag. A step or
// assertion reads the variables of its scope (the call step's
// `expansion.types`, or the root `variables`) and anchors (`after_step`,
// a `previous_step_skipped` condition) only to a step of its own scope; a
// caller may anchor to the call step itself, never to a step inside it.
//
// Inputs (#448): a call's `with` is bound to its subscenario's inputs by
// inputs.js's bindInputs, the binding glight run uses, against the types of
// the caller's scope; its problems are `missing_input`, `unknown_input`,
// `input_type_mismatch` and, for a `with` value reading a name the caller
// cannot, `undeclared_capture_variable` at `with.<input>`. Inside a
// subscenario every `${name}` a step's `value`/`target` or an assertion's
// substituted fields read must be readable there too: in a call's scope
// always, and at the root scope only when the caller asks (`checkRootReads`,
// which subscenario-checks.js passes for a subscenario file checked on its
// own). A root scenario's `${name}` reads are not checked: they never were,
// and glight run fails one with no value as before.
//
// Outputs (#449): a call's `outputs` is bound to its subscenario's outputs by
// inputs.js's bindOutputs, the binding glight run returns them with, against
// the types of the caller's scope; its problems are `unknown_output`,
// `output_type_mismatch` and, for a caller variable the caller does not
// declare, `undeclared_capture_variable` at `outputs.<output>`.

// Which step actions need a target, and which take `wait_config`, are catalog
// facts (src/device/action-catalog.js), not restated here.
const TARGET_ACTIONS = new Set(targetActions());
const WAIT_ACTIONS = new Set(waitActions());

// A condition or assertion of these types reads a variable, so it must name one.
const CONDITION_TYPES_NEEDING_VARIABLE = new Set(['variable_value']);
const ASSERTION_TYPES_NEEDING_VARIABLE = new Set(['value_matches_variable']);

// The separator between a call's id and an inner id: the one definition,
// which expand.js prefixes with.
const SCOPE_SEPARATOR = '.';

// The scope an id is in: the call it is inside, '' for the root.
function scopeOf(id) {
  if (typeof id !== 'string') return '';
  const at = id.lastIndexOf(SCOPE_SEPARATOR);
  return at === -1 ? '' : id.slice(0, at);
}

// The id of `id` inside `scope` (the root, '', leaves it as it is): how an
// expanded step id is formed (expand.js) and how a capture inside a call is
// recorded (src/run/actions/capture.js, #448).
const scopedName = (scope, id) => (scope ? `${scope}${SCOPE_SEPARATOR}${id}` : id);

// The names a step or assertion in `scope` may read: name -> declared type.
const readableIn = (index, scope) => index.variables.get(scope) || new Map();

// Whether the `${name}` reads in `scope` are checked: inside a call, or at
// the root when the index was built with `checkRootReads`.
const checksReads = (index, scope) => scope !== '' || index.checkRootReads;

// Finding fields for a variable name that is undeclared in `scope`, or absent
// where its type requires one (an empty name counts as absent there); null
// when fine.
function variableFields(field, name, required, index, scope) {
  const ref = required && name === '' ? undefined : name;
  if (ref === undefined ? !required : readableIn(index, scope).has(ref)) return null;
  return scope === '' ? { field, ref } : { field, ref, scope };
}

// Finding fields for an anchor (`field`) from `scope` to step `ref`, which is
// declared, in another scope; null when it is in the same one. `call` names
// the call inside `scope` that holds `ref`, when `ref` is inside one.
function crossScopeFields(field, ref, scope) {
  const refScope = scopeOf(ref);
  if (refScope === scope) return null;
  const within = scope === '' ? '' : `${scope}${SCOPE_SEPARATOR}`;
  if (!refScope.startsWith(within)) return { field, ref, scope };
  const rest = refScope.slice(within.length);
  const end = rest.indexOf(SCOPE_SEPARATOR);
  return { field, ref, call: `${within}${end === -1 ? rest : rest.slice(0, end)}` };
}

const REFERENCE_CODES = {
  duplicate_step_id: {
    blocking: true,
    clause: (n) => `${n} step id(s) are declared more than once`,
    message: (f) => `step id "${f.ref}" is already used by ${f.firstPath}; `
      + 'step ids must be unique so assertions and conditions can name one step',
  },
  dangling_after_step: {
    blocking: true,
    clause: (n) => `${n} assertion(s) run after a step that does not exist`,
    message: (f) => (f.ref === undefined
      ? 'assertion has no "after_step"; name the step it runs after'
      : `assertion runs after step "${f.ref}", which no step declares`),
  },
  missing_target: {
    blocking: true,
    clause: (n) => `${n} step(s) have no target to resolve`,
    message: (f) => `${f.action} has no "target" (or "target_pattern"), so there is no element to resolve`,
  },
  missing_input: {
    blocking: true,
    clause: (n) => `${n} call(s) leave a required input unset`,
    message: (f) => `call "${f.call}" to subscenario "${f.subscenario}" does not pass required input "${f.ref}"; `
      + 'add it to "with"',
  },
  unknown_input: {
    blocking: true,
    clause: (n) => `${n} call input(s) are not declared by the subscenario`,
    message: (f) => `call "${f.call}" passes "${f.ref}" in "with", which subscenario "${f.subscenario}" `
      + 'does not declare as an input',
  },
  input_type_mismatch: {
    blocking: true,
    clause: (n) => `${n} call input(s) have the wrong type`,
    message: (f) => `call "${f.call}" passes input "${f.ref}" of subscenario "${f.subscenario}" `
      + `${f.variable === undefined ? `a ${f.actual}` : `variable "${f.variable}", declared ${f.actual}`}; `
      + `the input is declared ${f.expected}`,
  },
  unknown_output: {
    blocking: true,
    clause: (n) => `${n} call output(s) are not declared by the subscenario`,
    message: (f) => `call "${f.call}" maps "${f.ref}" in "outputs", which subscenario "${f.subscenario}" `
      + 'does not declare as an output',
  },
  output_type_mismatch: {
    blocking: true,
    clause: (n) => `${n} call output(s) have the wrong type for the variable they go to`,
    message: (f) => `call "${f.call}" returns output "${f.ref}" of subscenario "${f.subscenario}", declared ${f.actual}, `
      + `into variable "${f.variable}", declared ${f.expected}`,
  },
  undeclared_capture_variable: {
    blocking: true,
    clause: (n) => `${n} variable reference(s) are not declared in "variables"`,
    message: (f) => {
      if (f.ref === undefined) return `"${f.field}" is required here but has no variable name`;
      if (f.scope === undefined) return `"${f.field}" names variable "${f.ref}", which the root "variables" block does not declare`;
      return `"${f.field}" names variable "${f.ref}", which call "${f.scope}" does not declare `
        + '(a step inside a call reads only its subscenario\'s inputs, variables and outputs)';
    },
  },
  dangling_condition_step: {
    blocking: true,
    clause: (n) => `${n} condition(s) refer to a step that has not run`,
    message: (f) => (f.ref === undefined
      ? 'previous_step_skipped condition has no "step_id"; name an earlier step'
      : `previous_step_skipped condition names step "${f.ref}", which is not an earlier step`),
  },
  cross_scope_reference: {
    blocking: true,
    clause: (n) => `${n} reference(s) name a step in another call's scope`,
    message: (f) => (f.call !== undefined
      ? `${f.field} names step "${f.ref}" inside call "${f.call}"; a caller can anchor only to the call step`
      : `${f.field} names step "${f.ref}" outside call "${f.scope}"; `
        + 'a step or assertion inside a call can anchor only to steps of the same call'),
  },
  missing_wait_config: {
    blocking: false,
    clause: (n) => `${n} wait step(s) have no wait_config; the default timeout applies`,
    message: (f) => `${f.action} has no "wait_config", so it waits for the default timeout; `
      + 'set "wait_config" to make the wait explicit',
  },
};

const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;

// Finding fields for each name a `${name}` in `object`'s `fields` reads that
// `scope` cannot, once per field and name; none outside a subscenario.
function readFields(object, fields, index, scope) {
  if (!checksReads(index, scope)) return [];
  const out = [];
  for (const field of fields) {
    for (const name of new Set(variableReferences(object[field]))) {
      const f = variableFields(field, name, true, index, scope);
      if (f) out.push(f);
    }
  }
  return out;
}

// Descriptors for an expanded call's `with` (#448) and `outputs` (#449):
// bindInputs's problems, then bindOutputs's, each in its order, against the
// types of the caller's `scope`. A problem names its input or output as
// `ref`, except a caller variable the caller cannot read, which is reported
// as any undeclared variable is, at `with.<input>` / `outputs.<output>`.
function callReferences(step, index, scope) {
  const { inputs, outputs, subscenario_id: subscenario } = step.expansion;
  const typeOf = (name) => readableIn(index, scope).get(name);
  const descriptors = (problems, block, nameKey) => problems.map((p) => {
    const { code, [nameKey]: name, ...detail } = p;
    if (code === 'undeclared_capture_variable') {
      return { code, fields: variableFields(`${block}.${name}`, p.ref, true, index, scope) };
    }
    return { code, fields: { ref: name, call: step.id, subscenario, ...detail } };
  });
  return [
    ...descriptors(bindInputs(inputs, step.with, typeOf).problems, 'with', 'input'),
    ...descriptors(bindOutputs(outputs, step.outputs, typeOf).problems, 'outputs', 'output'),
  ];
}

// Indexes the flattened step list (see `steps.js`): `after_step` and duplicate
// detection need every step, and a condition's step must come earlier, i.e.
// at a lower position in `entries`. `checkRootReads` checks the `${name}`
// reads of the root scope too (see checksReads): true for a subscenario
// file's own top level, false (the default) for a scenario's.
function referenceIndex(scenario, entries, { checkRootReads = false } = {}) {
  const firstPathById = new Map();
  const orderById = new Map();
  entries.forEach(({ step, path }, position) => {
    if (typeof step.id === 'string' && !firstPathById.has(step.id)) {
      firstPathById.set(step.id, path);
      orderById.set(step.id, position);
    }
  });

  // scope -> the names readable there, each with its declared type: the
  // root's `variables`, and each expanded call's `expansion.types` under the
  // call step's id.
  const rootTypes = blockTypes(scenario && scenario.variables);
  const variables = new Map([['', new Map(Object.entries(rootTypes))]]);
  for (const { step } of entries) {
    const expansion = step.expansion;
    if (typeof step.id === 'string' && expansion && isPlainObject(expansion.types)) {
      variables.set(step.id, new Map(Object.entries(expansion.types)));
    }
  }
  return { firstPathById, orderById, variables, checkRootReads };
}

// Descriptors for one step; the caller supplies its path, action and id.
// `position` is its index in the flattened step list, the same numbering
// `orderById` uses.
function stepReferences(step, position, index) {
  const findings = [];
  const add = (code, fields) => findings.push({ code, fields });

  const firstPath = index.firstPathById.get(step.id);
  if (firstPath !== undefined && index.orderById.get(step.id) !== position) {
    add('duplicate_step_id', { ref: step.id, firstPath });
  }

  if (TARGET_ACTIONS.has(step.action) && !isNonEmptyString(step.target) && !isNonEmptyString(step.target_pattern)) {
    add('missing_target', {});
  }

  if (WAIT_ACTIONS.has(step.action) && !step.wait_config) {
    add('missing_wait_config', {});
  }

  const scope = scopeOf(step.id);
  const captureFields = variableFields('capture_to', step.capture_to, false, index, scope);
  if (captureFields) add('undeclared_capture_variable', captureFields);
  for (const fields of readFields(step, stepReferenceFields(step), index, scope)) add('undeclared_capture_variable', fields);
  if (step.expansion && typeof step.expansion === 'object') {
    for (const r of callReferences(step, index, scope)) add(r.code, r.fields);
  }

  const cond = step.condition;
  if (cond && typeof cond === 'object') {
    const fields = variableFields('condition.variable_name', cond.variable_name,
      CONDITION_TYPES_NEEDING_VARIABLE.has(cond.type), index, scope);
    if (fields) add('undeclared_capture_variable', fields);
    if (cond.type === 'previous_step_skipped') {
      const order = index.orderById.get(cond.step_id);
      const cross = order === undefined ? null : crossScopeFields('condition.step_id', cond.step_id, scope);
      if (cross) {
        add('cross_scope_reference', cross);
      } else if (order === undefined || order >= position) {
        add('dangling_condition_step', { ref: cond.step_id });
      }
    }
  }

  return findings;
}

// Descriptors for the root `assertions` array, in order, each with its path
// and `assertion_id`.
function assertionReferences(scenario, index) {
  const assertions = scenario && scenario.assertions;
  if (!Array.isArray(assertions)) return [];
  const findings = [];
  assertions.forEach((a, i) => {
    if (!a) return;
    const path = `assertions[${i}]`;
    const ids = a.id !== undefined ? { assertion_id: a.id } : {};
    const scope = scopeOf(a.id);
    if (!index.firstPathById.has(a.after_step)) {
      findings.push({ code: 'dangling_after_step', fields: { ref: a.after_step }, path, ids });
    } else {
      const cross = crossScopeFields('after_step', a.after_step, scope);
      if (cross) findings.push({ code: 'cross_scope_reference', fields: cross, path, ids });
    }
    const fields = variableFields('variable_name', a.variable_name,
      ASSERTION_TYPES_NEEDING_VARIABLE.has(a.type), index, scope);
    if (fields) findings.push({ code: 'undeclared_capture_variable', fields, path, ids });
    for (const read of readFields(a, assertionReferenceFields(a), index, scope)) {
      findings.push({ code: 'undeclared_capture_variable', fields: read, path, ids });
    }
  });
  return findings;
}

module.exports = {
  SCOPE_SEPARATOR,
  scopeOf,
  scopedName,
  REFERENCE_CODES,
  referenceIndex,
  stepReferences,
  assertionReferences,
};
