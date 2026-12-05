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
// Nesting (#450): a subscenario may call another. The loader reads a called
// subscenario through itself, so it arrives already expanded, and prefixing
// its steps again gives an inner id every enclosing call (`C.D.x`); a nested
// call keeps its `expansion` block, shaped as a top-level call's. `chain`
// (the subscenarios enclosing the document) refuses a cycle and a chain
// deeper than MAX_DEPTH before any read; an outer level reports the refusal
// as it reports any unresolvable call, so the message names every call on
// the way down.
//
// A document with no call is returned as the same object, so 2.0 and 2.1
// scenarios load exactly as before.

const { fail } = require('../output/envelope');
const { flattenSteps } = require('./steps');
const { declaredNames } = require('./variables');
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

// The most subscenarios one chain of calls may nest (#450): a scenario ->
// s1 -> … -> s5 loads; s5 calling another is refused. The count starts at
// the outermost subscenario of the load: one validated on its own is the
// first of its chain, so it is valid when a scenario calls it directly, but
// each subscenario above it in a caller's chain uses one more level.
const MAX_DEPTH = 5;

// What a failed read said: its kind, message and hint, plus its data when it
// had some.
function causeOf(failure) {
  const { error, hint, data } = failure.envelope;
  const cause = { kind: error.kind, message: error.message, hint };
  if (data !== undefined) cause.data = data;
  return cause;
}

// A call that cannot be expanded is described as `{ kind, message, hint,
// call, detail, exitKind }`; unresolvedFailure builds the one failure from
// them all. `detail` is what data carries beside `call`: the read's `cause`,
// or the refused `chain`.

// A call, named once for every descriptor: `at` heads its message (the call
// step, its path, the subscenario and its file when one was read) and
// `call` is its `data.call`, `file` null when nothing was read.
function callRef({ step, path }, file = null) {
  const where = file ? ` (${file})` : '';
  return {
    at: `call "${step.id}" (${path}) to subscenario "${step.subscenario}"${where}`,
    call: { step_id: step.id, path, subscenario: step.subscenario, file },
  };
}

// One unresolvable call: its callRef, then what the read said.
function unresolved(entry, read) {
  const cause = causeOf(read.failure);
  const { at, call } = callRef(entry, read.file === undefined ? null : read.file);
  return {
    kind: cause.kind,
    message: `${at}: ${cause.message}`,
    hint: cause.hint,
    call,
    detail: { cause },
    exitKind: read.failure.exitKind,
  };
}

// The refusal of a call that `chain` (the subscenarios enclosing it) cannot
// take, before any read: a subscenario already in the chain is a cycle
// (checked first, so a self-call is never reported as too deep), and a chain
// already MAX_DEPTH long cannot nest another. Null when the call may be read.
function chainRefusal(entry, chain) {
  const { step } = entry;
  const named = [...chain, step.subscenario];
  const { at, call } = callRef(entry);
  let message;
  let hint;
  if (chain.includes(step.subscenario)) {
    message = `${at} makes a cycle: ${named.join(' -> ')}`;
    hint = 'A subscenario cannot call itself, directly or through the subscenarios it calls; '
      + `remove the call "${step.id}" or break the cycle elsewhere in the chain.`;
  } else if (chain.length >= MAX_DEPTH) {
    message = `${at} would nest ${named.length} subscenarios, more than the ${MAX_DEPTH} allowed: ${named.join(' -> ')}`;
    hint = `Copy the steps of "${step.subscenario}" into "${chain[chain.length - 1]}" in place of the call, `
      + 'or call it from higher in the chain.';
  } else {
    return null;
  }
  return {
    kind: 'invalid_input',
    message,
    hint,
    call,
    detail: { chain: named },
    exitKind: 'invalid_input',
  };
}

// The failure for every call that cannot be expanded: the first one's kind,
// message, hint, `data.call` and detail, `data.errors` naming them all.
function unresolvedFailure(all) {
  const [first] = all;
  return {
    failure: {
      envelope: fail(first.kind, first.message, first.hint, {
        valid: false, errors: all.map((u) => u.message), call: first.call, ...first.detail,
      }),
      exitKind: first.exitKind,
    },
  };
}

// `doc` is schema-valid. `chain` is the subscenario ids enclosing `doc`,
// `doc`'s own last when it is a subscenario ([] for a scenario). `read(id, chain)`
// returns a loaded subscenario (already checked and expanded through the
// same loader, with `chain` enclosing it, plus `file`) or `{ failure, file }`.
// Returns `{ expanded, failure: null }` or `{ failure }`: every call that
// cannot be expanded (chainRefusal, or a failed read) is named in
// `data.errors`; the rest of the failure is the first one's.
function expandCalls(doc, { read, chain = [] }) {
  const calls = flattenSteps(doc).filter(({ step }) => step.action === CALL_ACTION);
  if (calls.length === 0) return { expanded: doc, failure: null };

  const resolved = new Map(); // call step object -> its loaded subscenario
  const failed = [];
  for (const entry of calls) {
    const refused = chainRefusal(entry, chain);
    if (refused) {
      failed.push(refused);
      continue;
    }
    const loaded = read(entry.step.subscenario, chain);
    if (loaded.failure) failed.push(unresolved(entry, loaded));
    else resolved.set(entry.step, loaded);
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

module.exports = { expandCalls, subscenariosUsed, MAX_DEPTH };
