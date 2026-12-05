'use strict';

// Walking a step and its sub_steps. step.js runs ONE step's own work; this is
// where a step with `sub_steps` becomes a tree: children run after a parent
// that passed, are skipped (assertions and all) under a parent that was, and
// are summarised on the parent's record as `sub_steps_executed`. The runner
// resolves the top-level handler; a sub-step's is resolved here, from the same
// action table.
//
// A step's action may run its sub_steps itself, through `ctx.runSubSteps()`
// (a subscenario call does, #447: src/run/actions/call.js). Then the children
// are recorded from that run, and the step's condition, retry_policy and
// optional cover them through runOne like any action. Otherwise children run
// after a parent that passed and are skipped under one that was skipped. This
// file never names an action: whether the action ran its children is the
// only test.
//
// `afterStep(stepId, recordCtx)` evaluates the assertions that follow a step,
// recording through `recordCtx` (the runner's ctx, or an attempt's). It is
// passed down rather than kept on ctx, because only the runner knows the
// scenario's assertions.

const { runOne, recordedStatus, isTimedOutOutcome } = require('./step');
const { handlerFor } = require('./actions');
const { RunAbortError } = require('./fatal');
const { substitute, setVariable, UndefinedVariableError } = require('./variables');
const { bindInputs, bindOutputs } = require('../scenario/inputs');
const { ownValue } = require('../util/own-key');

const hasSubSteps = (step) => Array.isArray(step.sub_steps) && step.sub_steps.length > 0;

// The ctx a step's children run in (#448). Children share their parent's
// scope, except under an expanded subscenario call (the loader set
// `expansion` on it): there they get a FRESH scope, built for each attempt,
// holding only the call's bound inputs (src/scenario/inputs.js bindInputs,
// the binding validate checks, each string substituted against the CALLER's
// variables) plus whatever the call's own steps capture, and declaring the
// subscenario's names (`expansion.types`) for capture_value. So the call
// never reads the caller's variables, the caller sees none of the call's
// captures but the outputs it maps (returnOutputs, #449), and two calls of
// one subscenario cannot affect each other.
// `scope` qualifies what a capture records (`<call id>.<name>`): the call
// step's id, which the loader already prefixed with every enclosing call's
// (src/scenario/expand.js), so a call inside a call records
// `<outer>.<inner>.<name>` (#450).
//
// A `with` value that reads a caller variable with no value throws
// UndefinedVariableError (fatal: the call fails, not retried), except when
// `skipping`: a skipped call's inner steps run nothing, and its inner
// assertions are still evaluated, so the input is just left without a value.
function childScope(step, ctx, { skipping = false } = {}) {
  const { expansion } = step;
  if (!expansion) return ctx;
  const typeOf = (name) => ownValue(ctx.declaredVariables, name);
  const { values } = bindInputs(expansion.inputs, step.with, typeOf);
  // Built with fromEntries, so an input named like `__proto__` stays a name.
  const variables = Object.fromEntries(Object.entries(values).flatMap(([name, value]) => {
    try {
      return [[name, typeof value === 'string' ? substitute(value, ctx.variables) : value]];
    } catch (err) {
      if (!(skipping && err instanceof UndefinedVariableError)) throw err;
      return [];
    }
  }));
  return { ...ctx, variables, declaredVariables: expansion.types, scope: step.id };
}

// A passed call returns its outputs (#449): each pair of bindOutputs (the
// binding validate checks) whose output the call's scope captured is written
// to the caller's variable, in `ctx` (the CALLER's: the runner's, or the
// attempt's of an enclosing call), and recorded under the variable's name in
// the caller's scope. An output nothing captured (its capture step skipped)
// writes nothing, so the variable keeps whatever value it had, as after a
// skipped capture_value. Only the attempt that decided the call is read.
function returnOutputs(step, callScope, ctx) {
  const typeOf = (name) => ownValue(ctx.declaredVariables, name);
  for (const [output, variable] of bindOutputs(step.expansion.outputs, step.outputs, typeOf).pairs) {
    const value = ownValue(callScope.variables, output);
    if (value === undefined || value === null) continue;
    setVariable(ctx, variable, value);
  }
}

// What a parent keeps of a sub-step it ran.
function entryOf(record) {
  return {
    step_id: record.step_id,
    status: record.status,
    screenshot: record.screenshot,
    error_message: record.error_message,
    ...(record.sub_steps_executed ? { sub_steps_executed: record.sub_steps_executed } : {}),
  };
}

// A step that never ran because its parent did not: recorded skipped, like
// everything under it, and its assertions still evaluated (they describe the
// screen the scenario expects either way).
async function skipNode(step, ctx, afterStep) {
  ctx.state.setStatus(step.id, 'skipped');
  const entry = { step_id: step.id, status: 'skipped', screenshot: null, error_message: null };
  if (hasSubSteps(step)) entry.sub_steps_executed = await skipAll(step.sub_steps, childScope(step, ctx, { skipping: true }), afterStep);
  await afterStep(step.id, ctx);
  return entry;
}

async function skipAll(steps, ctx, afterStep) {
  const entries = [];
  for (const step of steps) entries.push(await skipNode(step, ctx, afterStep));
  return entries;
}

// Write what a step noted on the way (each as a state_context observation)
// and stamp the run trace: ok for everything but a failure.
function settle(step, { outcome, notes }, ctx) {
  for (const message of notes) ctx.store.addObservation({ type: 'state_context', step_id: step.id, message });
  ctx.trace.step(outcome.kind !== 'failed');
}

// Run `steps` in order through `ctx`, each settled, followed by its
// assertions and summarised as an entry, stopping at the first that failed or
// needs an agent. Returns { entries, stopped }: `stopped` is that step with
// its { record, outcome }, or null. The one walk over sub_steps, whether the
// parent runs them after itself or its action runs them.
async function runChildren(steps, ctx, afterStep) {
  const entries = [];
  for (const child of steps) {
    const done = await runNode(child, handlerFor(child.action), ctx, afterStep);
    settle(child, done, ctx);
    // A sub-step the engine timed out on left a screen nobody established, so
    // its assertions would only blame the app for it (#387).
    if (!isTimedOutOutcome(done.outcome)) await afterStep(child.id, ctx);
    entries.push(entryOf(done.record));
    const { kind } = done.outcome;
    if (kind === 'failed' || kind === 'needs_agent') return { entries, stopped: { step: child, ...done } };
  }
  return { entries, stopped: null };
}

// The error message of a step whose sub-step `stopped` it: which sub-step, and
// which subscenario when the step is an expanded one (the loader sets
// `expansion` on it), then the sub-step's own message. The one wording, for
// sub_steps run after their parent and for those an action ran.
function stoppedMessage(parent, stopped) {
  const scope = parent.expansion ? `subscenario "${parent.expansion.subscenario_id}", ` : '';
  return `${scope}sub-step ${stopped.step.id}: ${stopped.record.error_message}`;
}

// The writes the sub-step walk makes (runChildren down: settle,
// runAssertion, capture_value's captureVariable), by receiver: what an
// attempt holds back. HELD_CTX_WRITES are the write callbacks on the runner's
// ctx itself (runAssertion's recordFailure). tests/lint/run-attempt-recorder.test.js
// fails when code under src/run or src/assertion calls a ResultStore write or
// a trace stamp not listed here (outside its allowlist of top-level writes),
// and when the runner's ctx carries a function that is neither listed here
// nor a reviewed read.
const HELD_STORE_WRITES = Object.freeze(['addAssertion', 'addObservation', 'captureVariable']);
const HELD_TRACE_WRITES = Object.freeze(['step']);
const HELD_CTX_WRITES = Object.freeze(['recordFailure']);

// A ctx for one attempt at running sub_steps from an action: every write the
// walk makes through it (store writes, trace stamps, run failures) is held
// back, in order, until flushInto(target) makes them through `target`
// (another attempt's ctx, for a call inside a call), so only the attempt
// that decided the step is recorded. Its `store` and `trace` have only the
// held writes above and forward nothing else: a write the walk starts making
// elsewhere is a TypeError, not a write that slips past the attempt. What is
// not a write is not held back: screenshots (files) and the run's variables
// and state, which later sub-steps read.
function attemptRecorder(ctx) {
  const writes = [];
  const held = (write) => (...args) => { writes.push((target) => write(target, ...args)); };
  // One held write per name, made through `receiver(target)` at flush.
  const holding = (names, receiver) => Object.freeze(Object.fromEntries(
    names.map((name) => [name, held((target, ...args) => receiver(target)[name](...args))])
  ));
  return {
    ctx: {
      ...ctx,
      ...holding(HELD_CTX_WRITES, (target) => target),
      store: holding(HELD_STORE_WRITES, (target) => target.store),
      trace: holding(HELD_TRACE_WRITES, (target) => target.trace),
    },
    flushInto(target) {
      for (const write of writes) write(target);
    },
  };
}

// Run a step and its sub_steps: through its action when the action runs them
// (`ctx.runSubSteps()`; each call is one attempt, and only the last attempt's
// writes are recorded, so a retried step records each sub-step's once), else
// after it, when it passed, stopping at the first that failed or needs an
// agent: the parent then takes that sub-step's kind and error (so `fatal` and
// `needsAgent` stay on the one real error), and its message says which
// sub-step. Writes nothing for `step` itself; returns { record, outcome,
// notes } for the caller to commit. An error that escapes the sub-step walk
// is not the step's failure: it propagates from here as it was thrown.
async function runNode(step, perform, ctx, afterStep) {
  const children = hasSubSteps(step) ? step.sub_steps : [];
  let ran = null;
  const runSubSteps = async () => {
    const buffer = attemptRecorder(ctx);
    // Bound here, before the walk: a `with` that cannot be bound is the
    // action's failure (it throws to the action), not an escaped error.
    const scoped = childScope(step, buffer.ctx);
    let result;
    try {
      result = await runChildren(children, scoped, afterStep);
    } catch (err) {
      // What the attempt recorded before the error is kept, as it would be
      // inline; a write that fails here must not replace the error.
      try {
        buffer.flushInto(ctx);
      } catch {
        // The escaped error is the one worth reporting.
      }
      throw new RunAbortError(err);
    }
    ran = { ...result, buffer, scope: scoped };
    return result;
  };
  let node;
  try {
    node = await runOne(step, { ...ctx, runSubSteps }, perform);
  } catch (err) {
    throw err instanceof RunAbortError ? err.cause : err;
  }
  const { record } = node;
  ctx.state.setStatus(step.id, record.status);
  if (ran) {
    ran.buffer.flushInto(ctx);
    // Only a call that passed returns its outputs: a skipped one (its
    // condition, or `optional` after a failure) and a failed one return none.
    if (step.expansion && node.outcome.kind === 'passed') returnOutputs(step, ran.scope, ctx);
    record.sub_steps_executed = ran.entries;
    // The action threw the stopped sub-step's own error; the record says
    // which sub-step it was (also when `optional` skipped the step for it).
    if (ran.stopped && node.outcome.kind !== 'passed') record.error_message = stoppedMessage(step, ran.stopped);
    return node;
  }
  if (!hasSubSteps(step)) return node;

  if (node.outcome.kind === 'skipped') {
    record.sub_steps_executed = await skipAll(step.sub_steps, childScope(step, ctx, { skipping: true }), afterStep);
  } else if (node.outcome.kind === 'passed') {
    const { entries, stopped } = await runChildren(step.sub_steps, childScope(step, ctx), afterStep);
    record.sub_steps_executed = entries;
    if (stopped) {
      node.outcome = stopped.outcome;
      record.status = recordedStatus(stopped.outcome);
      record.error_message = stoppedMessage(step, stopped);
      if (stopped.outcome.kind === 'needs_agent') record.needs_agent = true;
      ctx.state.setStatus(step.id, record.status);
    }
  }
  return node;
}

// Run a top-level step (or precondition) and its sub_steps, and record it.
async function runStep(step, perform, ctx, afterStep) {
  const node = await runNode(step, perform, ctx, afterStep);
  ctx.store.addStep(node.record);
  settle(step, node, ctx);
  return node;
}

module.exports = { runStep, HELD_STORE_WRITES, HELD_TRACE_WRITES, HELD_CTX_WRITES };
