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
//   receive nothing.
// - `name_clash`: one name declared in two of inputs, variables and outputs;
//   which declaration a reference means would be ambiguous.
// - `capture_into_input`: a step captures into a name that is only an input,
//   overwriting the caller's value; captures go to variables or outputs.
//
// All three block. Their wording lives in SUBSCENARIO_CODES; findings are
// built by replayability's one constructor over CODES plus this table, so a
// subscenario's `data.warnings` entries have the scenario's shape.

const { findReplayWarnings, makeFinding, summarize, CODES } = require('./replayability');
const { flattenSteps } = require('./steps');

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
    message: (f) => `"capture_to" names input "${f.ref}", the caller's value; `
      + 'capture into a name declared in "variables" or "outputs"',
  },
};

// Every code a subscenario finding may carry.
const ALL_CODES = { ...CODES, ...SUBSCENARIO_CODES };

// The declaration blocks, in the order a clash is reported against.
const BLOCKS = ['inputs', 'variables', 'outputs'];

const namesOf = (block) => (block && typeof block === 'object' && !Array.isArray(block) ? Object.keys(block) : []);

// The names a subscenario declares: `byBlock` (block -> Set of its names),
// `readable` (every declared name, once, in declaration order: what a step or
// assertion inside it may read) and `clashes` (`{ name, first, second }` for a
// name declared again in a later block). The one reading of the declaration
// blocks: the checks below and the resolver's call scope (src/scenario/
// expand.js, #446) both take it from here.
function declaredNames(sub) {
  const firstBlock = new Map(); // name -> the first block declaring it
  const byBlock = {};
  const clashes = [];
  for (const block of BLOCKS) {
    byBlock[block] = new Set(namesOf(sub && sub[block]));
    for (const name of byBlock[block]) {
      if (firstBlock.has(name)) clashes.push({ name, first: firstBlock.get(name), second: block });
      else firstBlock.set(name, block);
    }
  }
  return { byBlock, readable: [...firstBlock.keys()], clashes };
}

function findSubscenarioWarnings(sub) {
  const { byBlock: names, readable, clashes } = declaredNames(sub);
  const findings = clashes.map(({ name, first, second }) => makeFinding('name_clash', { ref: name, first, second },
    `${second}.${name}`, {}, ALL_CODES));

  // The scenario-shaped view: every declared name is readable. Values only
  // need to exist; the reference checks read the keys. fromEntries defines
  // own properties, so a name like `__proto__` stays a name.
  const variables = Object.fromEntries(readable.map((name) => [name, {}]));
  findings.push(...findReplayWarnings({ steps: sub && sub.steps, assertions: sub && sub.assertions, variables }));

  const captured = new Set();
  for (const { step, path } of flattenSteps(sub)) {
    const name = step.capture_to;
    if (name === undefined) continue;
    captured.add(name);
    if (names.inputs.has(name) && !names.variables.has(name) && !names.outputs.has(name)) {
      const ids = step.id !== undefined ? { step_id: step.id } : {};
      findings.push(makeFinding('capture_into_input', { action: step.action, ref: name }, path, ids, ALL_CODES));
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

module.exports = { declaredNames, findSubscenarioWarnings, summarizeSubscenarioWarnings, SUBSCENARIO_CODES };
