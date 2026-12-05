'use strict';

// Reference checks for a subscenario file (#445). A subscenario's steps and
// assertions are scenario steps and assertions, so it gets the scenario's own
// findings (duplicate step ids, a dangling `after_step`, an undeclared
// variable, …) by running findReplayWarnings over a scenario-shaped view of
// it: its steps and assertions, with `variables` the union of its inputs,
// variables and outputs, the names a step or assertion may read. Three
// findings are its own:
//
// - `uncaptured_output`: an output no step captures, so the caller would
//   receive nothing. A call the subscenario makes captures the caller
//   variables its `outputs` maps (#450).
// - `name_clash`: one name declared in two of inputs, variables and outputs;
//   which declaration a reference means would be ambiguous.
// - `capture_into_input`: a step captures (`capture_to`, or a call's
//   `outputs` mapping) into a name that is only an input, overwriting the
//   caller's value; captures go to variables or outputs.
//
// The checks run over the expanded subscenario (load.js), so a call it makes
// carries the called subscenario's steps; only its own-scope steps write its
// names (ownCaptures).
//
// All three block. Their wording lives in SUBSCENARIO_CODES; findings are
// built by replayability's one constructor over CODES plus this table, so a
// subscenario's `data.warnings` entries have the scenario's shape.

const { findReplayWarnings, makeFinding, summarize, CODES } = require('./replayability');
const { flattenSteps } = require('./steps');
const { declaredNames } = require('./variables');
const { scopeOf } = require('./references');
const { isPlainObject } = require('../util/is-plain-object');

const SUBSCENARIO_CODES = {
  uncaptured_output: {
    blocking: true,
    clause: (n) => `${n} output(s) are never captured by a step`,
    message: (f) => `output "${f.ref}" is not captured by any step; `
      + 'capture it with a step\'s "capture_to", or remove it from "outputs"',
  },
  name_clash: {
    blocking: true,
    clause: (n) => `${n} name(s) are declared in more than one of inputs, variables and outputs`,
    message: (f) => `"${f.ref}" is declared in "${f.first}" and again in "${f.second}"; `
      + 'a name may be declared in only one of them',
  },
  capture_into_input: {
    blocking: true,
    clause: (n) => `${n} step(s) capture into an input`,
    message: (f) => `"${f.field}" names input "${f.ref}", the caller's value; `
      + 'capture into a name declared in "variables" or "outputs"',
  },
};

// Every code a subscenario finding may carry.
const ALL_CODES = { ...CODES, ...SUBSCENARIO_CODES };

// Every write into one of the subscenario's own names: a step of its own
// scope (references.js scopeOf; a step inside a call it makes writes the
// called subscenario's names) capturing with `capture_to`, and a call it
// makes returning an output into the caller variable its `outputs` maps it
// to (#450). Each as `{ step, path, field, name }`, `field` the step's field
// that names it.
function ownCaptures(sub) {
  const writes = [];
  for (const { step, path } of flattenSteps(sub)) {
    if (scopeOf(step.id) !== '') continue;
    if (step.capture_to !== undefined) writes.push({ step, path, field: 'capture_to', name: step.capture_to });
    if (step.expansion && isPlainObject(step.outputs)) {
      for (const [output, name] of Object.entries(step.outputs)) {
        writes.push({ step, path, field: `outputs.${output}`, name });
      }
    }
  }
  return writes;
}

function findSubscenarioWarnings(sub) {
  const { byBlock: names, readable, types, clashes } = declaredNames(sub);
  const findings = clashes.map(({ name, first, second }) => makeFinding('name_clash', { ref: name, first, second },
    `${second}.${name}`, {}, ALL_CODES));

  // The scenario-shaped view: every declared name is readable, with its
  // type. Its top level is a subscenario's own scope, so its `${name}` reads
  // are checked too (`checkRootReads`, #448). fromEntries defines own
  // properties, so a name like `__proto__` stays a name.
  const variables = Object.fromEntries(readable.map((name) => [name, { type: types[name] }]));
  findings.push(...findReplayWarnings(
    { steps: sub && sub.steps, assertions: sub && sub.assertions, variables },
    { checkRootReads: true },
  ));

  const captured = new Set();
  for (const { step, path, field, name } of ownCaptures(sub)) {
    captured.add(name);
    if (names.inputs.has(name) && !names.variables.has(name) && !names.outputs.has(name)) {
      const ids = step.id !== undefined ? { step_id: step.id } : {};
      findings.push(makeFinding('capture_into_input', { action: step.action, field, ref: name }, path, ids, ALL_CODES));
    }
  }

  for (const name of names.outputs) {
    if (!captured.has(name)) {
      findings.push(makeFinding('uncaptured_output', { ref: name }, `outputs.${name}`, {}, ALL_CODES));
    }
  }

  return findings;
}

// summarize over every code a subscenario finding may carry.
function summarizeSubscenarioWarnings(findings) {
  return summarize(findings, ALL_CODES);
}

module.exports = { findSubscenarioWarnings, summarizeSubscenarioWarnings, SUBSCENARIO_CODES };
