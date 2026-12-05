'use strict';

// What a report says about a finalized result, before any format: the one
// reading shared by the JUnit renderer (src/result/junit.js, #436) and the
// HTML renderer (src/result/html.js, #437), so the two can never disagree on
// what failed, what is pending, or what a step's crashes are.
//
// Its input is what readFinalizedResult (src/result/store.js) guarantees: an
// object finalize wrote for the run id, NOT one valid against the result
// schema. So a missing container is empty, a non-object entry is dropped, a
// value is printed only when it is a string, number or boolean, and any status
// other than the ones outcome.js names is never read as passed. Pure: no fs,
// no clock, no input mutation, no escaping (each renderer escapes for its own
// format).
//
//   classifyRun(result) -> {
//     name,        scenario_id, else run_id
//     steps:       [{ step, outcome, notes, tree, innerCases }]
//                  one per top-level step object
//     assertions:  [{ assertion, outcome }]     one per assertion object
//     fallback:    null | { kind, verdict, message, detail }
//     rest:        [{ kind: 'crash' | 'observation', entry }] no step claimed
//     counts:      { tests, failures, skipped, inner }
//   }
//
// A subscenario call (#447, #454) is one step record whose
// `sub_steps_executed` hold the subscenario's steps under their expanded ids,
// `<call id>.<inner id>` (src/scenario/expand.js). No result field says a
// step is a call: an entry is one when an entry under it is in its scope
// (isCallEntry, through references.js's scopeOf: an id's scope is everything
// before its last `.`). An authored id cannot contain the separator, so an
// inline `sub_steps` parent is never a call, and a result without a call
// classifies exactly as before. A call can be the top-level step itself or
// any entry in its inline `sub_steps_executed`, at any depth.
//
// Each step gets its `tree`, built once (stepTree): every node is
// { entry, outcome, isCall, stopped, inner }, the step at the root and its
// entries under it at every depth. `outcome` is the entry read as a
// top-level step is (stepOutcome), `isCall` says the entry is a call, and
// `stopped` says the step's run ended at or under it: the root when the step
// failed or is pending, then the entry that stopped each stopped node
// (outcome.js's stoppedSubStep: the last one, src/run/tree.js). Every entry
// inside a call is an inner step, a call inside it included; callNodes are
// the outermost calls of a tree.
// `innerCases` is [] or, for a step that stopped inside a call, one case:
// the deepest stopped node, as { step: its entry, call: id of the innermost
// call on the stopped path, outcome: the step's own }. An inner entry
// records neither `needs_agent` nor a duration, and the step's kind is what
// that entry did (src/run/actions/call.js, src/run/tree.js). A step that
// passed or was skipped, `optional` over a failing inner step included,
// stopped nowhere and adds none, so an inner entry never turns a run red.
// Inner cases are counted with the others, and `counts.inner` says how many
// there are.
//
// An outcome is { kind, verdict, message }. `kind` is what happened, for a
// report to show: passed, failed, error, pending (needs_agent), skipped, or
// unrecognised. `verdict` is how it counts: 'failure', 'skipped' or null
// (green). Any unrecognised status, a step's or an assertion's, counts
// skipped, since only `passed` may read green (#464): a renderer shows it as
// unrecognised, never passed.

const { METADATA_FIELDS } = require('./metadata');
const {
  isErroredStep, isFailingAssertion, isFailingStep, isPassedAssertion, isPassedStep, isPendingAssertion, isPendingStep,
  isSkippedStep, stoppedSubStep,
} = require('./outcome');
const { scopeOf } = require('../scenario/references');
const { asArray } = require('../util/as-array');
const { isPlainObject } = require('../util/is-plain-object');

// Characters no report may carry: C0 controls other than tab/LF/CR, lone
// surrogates, U+FFFE and U+FFFF. XML 1.0 forbids them anywhere in a document
// and HTML parsers mangle them; a crash excerpt or an OCR'd label can carry
// any of them, so every renderer drops them before escaping.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

// `value` as a string, without the characters above.
const stripUnsafeChars = (value) => String(value).replace(UNSAFE_CHARS, '');

// The metadata a report shows, in this order.
const METADATA_KEYS = [...METADATA_FIELDS, 'timestamp'];

const present = (v) => v !== undefined && v !== null && v !== '';

// A value the report can print: a non-empty string, a number or a boolean.
// Results are read as written (see the header), so a field may hold anything.
const printable = (v) => present(v) && ['string', 'number', 'boolean'].includes(typeof v);

// [name, value] pairs, without those whose value cannot be printed.
const printablePairs = (pairs) => pairs.filter(([, v]) => printable(v));

// A container as an array of its object entries; anything else is empty.
const objectsOf = (value) => asArray(value).filter(isPlainObject);

// The screenshots a report shows, as [field, caption] in display order: the
// one list of which result fields name an image. loadReportImages
// (src/result/report-images.js) loads exactly these, the HTML renderer
// (src/result/html.js) shows exactly these, and the JUnit renderer
// (src/result/junit.js) attaches exactly these, in this order, so an image
// field cannot be shown without being loaded, or reach one report and not the
// other.
const STEP_IMAGE_FIELDS = Object.freeze([['screenshot', 'screenshot']]);
const ASSERTION_IMAGE_FIELDS = Object.freeze([
  ['actual_screenshot', 'actual'],
  ['reference_screenshot', 'reference'],
  ['diff_screenshot', 'diff'],
]);

// The images `entry` (a step or an assertion object) names under `fields`:
// [{ file, caption }], one per field, `file` as written (it may be anything).
const imagesOf = (entry, fields) => fields.map(([field, caption]) => ({ file: entry[field], caption }));

// Whether `entry` (a step record or one of its entries) is a subscenario
// call: an entry under it has an id inside its own (see the header).
// The root scope is '', so an id that is not a non-empty string is never a
// call (it would claim every root-scope entry).
function isCallEntry(entry) {
  if (typeof entry.step_id !== 'string' || entry.step_id === '') return false;
  return objectsOf(entry.sub_steps_executed).some((e) => scopeOf(e.step_id) === entry.step_id);
}

// A step that failed or is pending stopped somewhere; any other did not.
const halts = (outcome) => outcome.verdict === FAILURE || outcome.kind === STEP_KINDS.pending;

// `entry` and its entries as tree nodes (see the header), `stopped` saying
// whether the run stopped at or under it.
function nodeOf(entry, stopped) {
  const sub = stopped ? stoppedSubStep(entry) : null;
  return {
    entry,
    outcome: stepOutcome(entry),
    isCall: isCallEntry(entry),
    stopped,
    inner: objectsOf(entry.sub_steps_executed).map((e) => nodeOf(e, sub !== null && e === sub.stopped)),
  };
}

// A top-level step's tree: the one walk over its entries.
const stepTree = (step) => nodeOf(step, halts(stepOutcome(step)));

// The outermost call nodes of a tree, its root included (a call inside a
// call is in the outer one's tree).
const callNodes = (node) => (node.isCall ? [node] : node.inner.flatMap(callNodes));

// Every entry under the nodes `nodes`, depth first.
const entriesUnder = (nodes) => nodes.flatMap(({ entry, inner }) => [entry, ...entriesUnder(inner)]);

// Every image a step or an assertion of `result` names, steps first, each
// step's own before those of the inner steps of the calls in it.
const resultImages = (result) => [
  ...objectsOf(result.steps_executed).flatMap((step) => [step, ...entriesUnder(callNodes(stepTree(step)).flatMap((c) => c.inner))])
    .flatMap((step) => imagesOf(step, STEP_IMAGE_FIELDS)),
  ...objectsOf(result.assertion_results).flatMap((assertion) => imagesOf(assertion, ASSERTION_IMAGE_FIELDS)),
];

// Seconds as a plain decimal, rounded to the millisecond so summed floats do
// not render as 50.50000000001.
function seconds(value) {
  const n = Number(value);
  return String(Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : 0);
}

// A step's duration in seconds (as `seconds` renders it), or null when it
// records none.
function stepTime(step) {
  const ms = step.step_duration_ms;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? seconds(ms / 1000) : null;
}

// The result's tags (#436): its non-empty string entries, in order.
const tagsOf = (result) => asArray(result.tags).filter((tag) => present(tag) && typeof tag === 'string');

// The run's display name: its scenario, else its run id (a run recorded
// without --scenario-id has scenario_id null).
const runName = (result) => result.scenario_id ?? result.run_id;

const FAILURE = 'failure';
const SKIPPED = 'skipped';

// Every `kind` stepOutcome / assertionOutcome can return, and nothing else:
// the outcomes below name a kind only through these, so a new kind is added
// here first, where a reader of the kinds (src/run/summary.js's count
// tables) is checked against it.
const kindsOf = (...kinds) => Object.freeze(Object.fromEntries(kinds.map((kind) => [kind, kind])));
const STEP_KINDS = kindsOf('passed', 'failed', 'error', 'skipped', 'pending', 'unrecognised');
const ASSERTION_KINDS = kindsOf('passed', 'failed', 'pending', 'unrecognised');

function stepOutcome(step) {
  if (isFailingStep(step)) {
    return {
      kind: isErroredStep(step) ? STEP_KINDS.error : STEP_KINDS.failed,
      verdict: FAILURE,
      message: step.error_message || `step ${step.step_id} ${step.status}`,
    };
  }
  if (isPendingStep(step)) return { kind: STEP_KINDS.pending, verdict: SKIPPED, message: `step ${step.step_id} needs agent judgment` };
  if (isSkippedStep(step)) return { kind: STEP_KINDS.skipped, verdict: SKIPPED, message: `step ${step.step_id} was skipped` };
  if (isPassedStep(step)) return { kind: STEP_KINDS.passed, verdict: null, message: null };
  return {
    kind: STEP_KINDS.unrecognised,
    verdict: SKIPPED,
    message: `step ${step.step_id} has an unrecognised status (${String(step.status)})`,
  };
}

function assertionOutcome(assertion) {
  const type = printable(assertion.type) ? assertion.type : null;
  if (isFailingAssertion(assertion)) {
    return { kind: ASSERTION_KINDS.failed, verdict: FAILURE, message: assertion.message || `${assertion.assertion_id} failed` };
  }
  if (isPendingAssertion(assertion)) {
    return {
      kind: ASSERTION_KINDS.pending,
      verdict: SKIPPED,
      message: `${assertion.assertion_id} needs agent judgment${type ? ` (${type})` : ''}`,
    };
  }
  if (isPassedAssertion(assertion)) return { kind: ASSERTION_KINDS.passed, verdict: null, message: null };
  return {
    kind: ASSERTION_KINDS.unrecognised,
    verdict: SKIPPED,
    message: `${assertion.assertion_id} has an unrecognised status (${String(assertion.status)})`,
  };
}

// A red result must never render as a green report. When the run says
// anything but passed yet recorded nothing that fails (e.g. an agent
// finalized with --status failed after an abort, or a pre-0.38.0 "FAILED"),
// the status itself becomes the failure. `incomplete` is not red: its
// pending entries already count skipped, and only when none was recorded does
// the status itself become a pending entry, so it never reads green either.
// A step that was merely skipped is not pending (#436), so it does not stand
// in for the status. `outcomes` are every step's and assertion's outcome.
function runStatusFallback(result, outcomes) {
  const failing = outcomes.some((o) => o.verdict === FAILURE);
  if (result.status === 'incomplete') {
    if (failing || outcomes.some((o) => o.kind === 'pending')) return null;
    return {
      kind: 'pending',
      verdict: SKIPPED,
      message: 'result status is incomplete but no pending step or assertion was recorded',
      detail: null,
    };
  }
  if (result.status === 'passed' || failing) return null;
  return {
    kind: 'failed',
    verdict: FAILURE,
    message: `result status is ${result.status} but no failed step or assertion was recorded`,
    detail: result.summary,
  };
}

// The run's crashes and typed observations, split by where they are shown:
// `forStep(id)` hands over the entries naming that step, once (so the first
// of a step recorded twice gets them), crashes before observations, and
// `rest()` is everything no step claimed.
function runNotes(result, stepIds) {
  const byStep = new Map();
  const unclaimed = [];
  const file = (entry) => {
    if (!stepIds.has(entry.entry.step_id)) return unclaimed.push(entry);
    return byStep.set(entry.entry.step_id, [...(byStep.get(entry.entry.step_id) || []), entry]);
  };
  for (const crash of objectsOf(result.crashes)) file({ kind: 'crash', entry: crash });
  for (const observation of objectsOf(result.observations)) file({ kind: 'observation', entry: observation });
  return {
    forStep(id) {
      const entries = byStep.get(id) || [];
      byStep.delete(id);
      return entries;
    },
    rest: () => unclaimed,
  };
}

// The stopped nodes from `node` down: it, then its stopped entry, and so on.
const stoppedPath = (node) => {
  const next = node.inner.find((n) => n.stopped);
  return next ? [node, ...stoppedPath(next)] : [node];
};

// A step's inner cases (see the header): the deepest stopped node, under the
// innermost call on the stopped path, when there is one.
function innerCasesOf(tree) {
  if (!tree.stopped) return [];
  const path = stoppedPath(tree);
  const calls = path.filter((n) => n.isCall);
  if (!calls.length) return [];
  return [{ step: path[path.length - 1].entry, call: calls[calls.length - 1].entry.step_id, outcome: tree.outcome }];
}

function classifiedStep(step, notes) {
  const tree = stepTree(step);
  return { step, outcome: tree.outcome, notes: notes.forStep(step.step_id), tree, innerCases: innerCasesOf(tree) };
}

function classifyRun(result) {
  const stepObjects = objectsOf(result.steps_executed);
  const notes = runNotes(result, new Set(stepObjects.map((step) => step.step_id)));
  const steps = stepObjects.map((step) => classifiedStep(step, notes));
  const assertions = objectsOf(result.assertion_results).map((assertion) => ({
    assertion,
    outcome: assertionOutcome(assertion),
  }));
  const innerCases = steps.flatMap((s) => s.innerCases);
  const outcomes = [...assertions, ...steps, ...innerCases].map((c) => c.outcome);
  const fallback = runStatusFallback(result, outcomes);
  const all = fallback ? [...outcomes, fallback] : outcomes;
  return {
    name: runName(result),
    steps,
    assertions,
    fallback,
    rest: notes.rest(),
    counts: {
      tests: all.length,
      failures: all.filter((o) => o.verdict === FAILURE).length,
      skipped: all.filter((o) => o.verdict === SKIPPED).length,
      inner: innerCases.length,
    },
  };
}

module.exports = {
  METADATA_KEYS,
  present,
  printable,
  printablePairs,
  objectsOf,
  STEP_IMAGE_FIELDS,
  ASSERTION_IMAGE_FIELDS,
  imagesOf,
  isCallEntry,
  stepTree,
  callNodes,
  resultImages,
  seconds,
  stepTime,
  stripUnsafeChars,
  tagsOf,
  runName,
  STEP_KINDS,
  ASSERTION_KINDS,
  stepOutcome,
  assertionOutcome,
  runStatusFallback,
  runNotes,
  classifyRun,
};
