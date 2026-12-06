'use strict';

// Shared by the guards that check scenario files for platform-agnostic
// selectors: tests/lint/e2e-agnostic.test.js (Sample Shop),
// tests/lint/showcase-scenarios.test.js (the showcase app) and
// tests/lint/case-study-scenarios.test.js (the Notesnook case study). One
// copy, so the guards cannot drift on what counts as an OS element id, which
// scenario fields name an element, or which assertions `glight run` can judge.
//
// Pure data and functions only, no jest globals, the same way docs-corpus.js
// and workflow-guard.js are.

// OS element-id vocabulary. Comments included where it is applied: a comment
// explaining "match on the id when the label is missing" is the first draft of
// the regression.
const { flattenSteps } = require('../../src/scenario/steps');
const { MECHANICAL_TYPES } = require('../../src/assertion/evaluator');

const OS_ID_TOKEN = /identifier|resource[-_]id/i;

// The scenario fields that name or describe an element.
const STEP_FIELDS = ['target'];
const ASSERTION_FIELDS = ['target', 'element_description', 'expected_value', 'expected_substring', 'expected_text', 'label_value'];

/**
 * Every string a scenario uses to name or describe an element, with where it
 * sits (`step <id>.<field>` / `assertion <id>.<field>`) and the step it is
 * anchored to: `kind` is `step` or `assertion`, and `step` is the step's own
 * id or the assertion's `after_step`. Steps come from `flattenSteps`
 * (`src/scenario/steps.js`), so `sub_steps` are included, in document order.
 *
 * @param {object} scenario
 * @returns {{ where: string, value: string, kind: 'step'|'assertion', step: string }[]}
 */
function targetValues(scenario) {
  return valuesOf(scenario, STEP_FIELDS, ASSERTION_FIELDS);
}

// The regex fields matched against element text: a step's `target_pattern`
// (src/run/resolve.js) and a `pattern_match` assertion's `pattern`.
const STEP_PATTERN_FIELDS = ['target_pattern'];
const ASSERTION_PATTERN_FIELDS = ['pattern'];

/**
 * Every regex a scenario matches against element text, in the same shape as
 * `targetValues`.
 *
 * @param {object} scenario
 * @returns {{ where: string, value: string, kind: 'step'|'assertion', step: string }[]}
 */
function patternValues(scenario) {
  return valuesOf(scenario, STEP_PATTERN_FIELDS, ASSERTION_PATTERN_FIELDS);
}

function valuesOf(scenario, stepFields, assertionFields) {
  const out = [];
  const add = (where, value, kind, step) => {
    if (typeof value === 'string') out.push({ where, value, kind, step });
  };
  for (const { step } of flattenSteps(scenario)) for (const f of stepFields) add(`step ${step.id}.${f}`, step[f], 'step', step.id);
  for (const a of scenario.assertions || []) for (const f of assertionFields) add(`assertion ${a.id}.${f}`, a[f], 'assertion', a.after_step);
  return out;
}

/**
 * Every line of a file's text that names an OS element id, as
 * `<file>:<line>: <trimmed text>`. Comments included: the whole text is read.
 *
 * @param {string} file  the name to report the line under
 * @param {string} raw   the file's text
 * @returns {string[]}
 */
function osIdLines(file, raw) {
  return raw
    .split('\n')
    .map((line, i) => [line, i + 1])
    .filter(([line]) => OS_ID_TOKEN.test(line))
    .map(([line, n]) => `${file}:${n}: ${line.trim()}`);
}

/**
 * Every assertion `glight run` cannot judge by itself (a type outside
 * `MECHANICAL_TYPES`, src/assertion/evaluator.js), as `<id>: <type>`. One
 * such assertion ends the replay `incomplete`.
 *
 * @param {object} scenario
 * @returns {string[]}
 */
function nonMechanicalAssertions(scenario) {
  return (scenario.assertions || [])
    .filter((a) => !MECHANICAL_TYPES.has(a.type))
    .map((a) => `${a.id}: ${a.type}`);
}

module.exports = {
  OS_ID_TOKEN,
  STEP_FIELDS,
  ASSERTION_FIELDS,
  targetValues,
  patternValues,
  osIdLines,
  nonMechanicalAssertions,
};
