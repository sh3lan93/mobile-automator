'use strict';

// The subscenario resolver (#446, PRD #443): expands every `run_scenario`
// call in a loaded document, so the reference and replayability checks, and
// every consumer of the loader after them, see one ordinary step tree. Pure
// apart from the injected reader; load.js's checkDoc is its one caller, for
// both file kinds.
//
// A call step `{ id: C, action: 'run_scenario', subscenario: S }` becomes the
// authored call step plus
//   - `sub_steps`: S's steps, every id prefixed `C.` (recursively, with a
//     `previous_step_skipped` condition's `step_id`);
//   - `expansion: { subscenario_id, sha256, inputs, outputs, types }`: which
//     file, its hash, S's input declarations, which the call's `with` binds
//     to (src/scenario/inputs.js, #448), S's output declarations, which the
//     call's `outputs` maps to the caller's variables (#449), and `types`:
//     each name a step or assertion inside the call may read (S's declared
//     names, in declaration order, src/scenario/variables.js declaredNames)
//     -> its declared type.
// S's assertions are appended to the root `assertions`, `id` and
// `after_step` prefixed. `.` cannot appear in an authored id, so an expanded
// id never collides with an authored one, and an id's scope (the call it is
// inside) is everything before its last `.` (see references.js).
//
// A document with no call is returned as the same object, so 2.0 and 2.1
// scenarios load exactly as before.

const { fail } = require('../output/envelope');
const { flattenSteps } = require('./steps');
const { declaredNames } = require('./variables');
const { invalidInput } = require('./invalid-input');
const { scopedName } = require('./references');

const CALL_ACTION = 'run_scenario';

function prefixStep(step, scope) {
  if (!step || typeof step !== 'object') return step;
  const out = { ...step, id: scopedName(scope, step.id) };
  const cond = step.condition;
  if (cond && typeof cond === 'object' && cond.type === 'previous_step_skipped' && typeof cond.step_id === 'string') {
    out.condition = { ...cond, step_id: scopedName(scope, cond.step_id) };
  }
  if (Array.isArray(step.sub_steps)) out.sub_steps = step.sub_steps.map((s) => prefixStep(s, scope));
  return out;
}

function prefixAssertion(assertion, scope) {
  if (!assertion || typeof assertion !== 'object') return assertion;
  const out = { ...assertion };
  if (typeof assertion.id === 'string') out.id = scopedName(scope, assertion.id);
  if (typeof assertion.after_step === 'string') out.after_step = scopedName(scope, assertion.after_step);
  return out;
}

// What a failed read said: its kind, message and hint, plus its data when it
// had some.
function causeOf(failure) {
  const { error, hint, data } = failure.envelope;
  const cause = { kind: error.kind, message: error.message, hint };
  if (data !== undefined) cause.data = data;
  return cause;
}

// One unresolvable call, worded once: the call step, its path, the
// subscenario and its file, then what the read said.
function unresolved({ step, path }, read) {
  const file = read.file === undefined ? null : read.file;
  const cause = causeOf(read.failure);
  const where = file ? ` (${file})` : '';
  return {
    message: `call "${step.id}" (${path}) to subscenario "${step.subscenario}"${where}: ${cause.message}`,
    call: { step_id: step.id, path, subscenario: step.subscenario, file },
    cause,
    exitKind: read.failure.exitKind,
  };
}

// The failure for every unresolvable call: the first one's kind, message and
// hint, `data.call` and `data.cause` for it, `data.errors` naming them all.
function unresolvedFailure(all) {
  const [first] = all;
  return {
    failure: {
      envelope: fail(first.cause.kind, first.message, first.cause.hint, {
        valid: false, errors: all.map((u) => u.message), call: first.call, cause: first.cause,
      }),
      exitKind: first.exitKind,
    },
  };
}

// A subscenario calling a subscenario is refused for now; the nesting slice
// (S6, #450) replaces this with depth and cycle checks.
function nestedCallRefusal(sub, { step, path }) {
  return invalidInput(
    `subscenario "${sub.subscenario_id}" calls subscenario "${step.subscenario}" at step "${step.id}" (${path}): `
      + 'a subscenario cannot call another subscenario yet',
    `Copy the steps of "${step.subscenario}" into "${sub.subscenario_id}" in place of the call.`,
    { valid: false, errors: [], call: { step_id: step.id, path, subscenario: step.subscenario } }
  );
}

// `doc` is schema-valid. `kind` is the file kind ('scenario' or
// 'subscenario'); `read(id)` returns a loaded subscenario (already checked
// and expanded through the same loader, plus `file`) or `{ failure, file }`.
// Returns `{ expanded, failure: null }` or `{ failure }`.
function expandCalls(doc, { kind, read }) {
  const calls = flattenSteps(doc).filter(({ step }) => step.action === CALL_ACTION);
  if (calls.length === 0) return { expanded: doc, failure: null };
  if (kind === 'subscenario') return nestedCallRefusal(doc, calls[0]);

  const resolved = new Map(); // call step object -> its loaded subscenario
  const failed = [];
  for (const entry of calls) {
    const { step } = entry;
    const loaded = read(step.subscenario);
    if (loaded.failure) failed.push(unresolved(entry, loaded));
    else resolved.set(step, loaded);
  }
  if (failed.length > 0) return unresolvedFailure(failed);

  // Rebuilt depth-first in document order, so the appended assertions follow
  // the order of the calls.
  const inner = [];
  const expandSteps = (steps) => steps.map((step) => {
    if (!step) return step;
    const loaded = resolved.get(step);
    if (loaded) {
      const sub = loaded.subscenario;
      if (Array.isArray(sub.assertions)) inner.push(...sub.assertions.map((a) => prefixAssertion(a, step.id)));
      const { types } = declaredNames(sub);
      return {
        ...step,
        sub_steps: sub.steps.map((s) => prefixStep(s, step.id)),
        expansion: {
          subscenario_id: sub.subscenario_id,
          sha256: loaded.sha256,
          inputs: sub.inputs === undefined ? {} : sub.inputs,
          outputs: sub.outputs === undefined ? {} : sub.outputs,
          types,
        },
      };
    }
    return Array.isArray(step.sub_steps) ? { ...step, sub_steps: expandSteps(step.sub_steps) } : step;
  });

  const expanded = { ...doc, steps: expandSteps(doc.steps) };
  if (inner.length > 0) expanded.assertions = [...(Array.isArray(doc.assertions) ? doc.assertions : []), ...inner];
  return { expanded, failure: null };
}

// Every subscenario an expanded document reaches (#451): each call's
// `expansion` as `{ subscenario_id, sha256 }`, in depth-first document order,
// each subscenario once (its first call). The walk is flattenSteps', so a
// call at any depth (inside a caller step, or inside another call) is
// reached. Empty for a document with no call. The one list the loader's hash,
// the result's executor and finalize's refusal all read.
function subscenariosUsed(doc) {
  const seen = new Map();
  for (const { step } of flattenSteps(doc)) {
    const { expansion } = step;
    if (!expansion || typeof expansion !== 'object' || seen.has(expansion.subscenario_id)) continue;
    seen.set(expansion.subscenario_id, { subscenario_id: expansion.subscenario_id, sha256: expansion.sha256 });
  }
  return [...seen.values()];
}

module.exports = { expandCalls, subscenariosUsed };
