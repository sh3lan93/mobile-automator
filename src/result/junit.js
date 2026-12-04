'use strict';

// JUnit XML rendering of finalized result files (#274). Its input is what
// readFinalizedResult (src/result/store.js) guarantees: an object finalize wrote
// for the run id — NOT one valid against the result schema (a run recorded
// without --scenario-id has scenario_id null; a pre-0.38.0 file has an
// upper-case status). So the renderer tolerates: the suite is named by the run
// id when there is no scenario_id, any status other than `passed` reads red, a
// missing metadata/container is empty, and non-object entries are dropped.
// Pure: no fs, no clock, no input mutation, so the same results always render
// to the same bytes. It is consumed by `mauto result export`.
//
// Mapping, one result at a time (#274, #436):
//   result                 -> <testsuite name=scenario_id, else run_id>, time
//                             from duration_seconds
//   run id, status, metadata, tags -> suite <properties> (tags joined by ",")
//   assertion_results[]    -> <testcase name=assertion_id>; failed -> <failure>,
//                             needs_agent -> <skipped>. Properties: step_id,
//                             type, similarity_score
//   steps_executed[]       -> <testcase name="step: <id>">, every step:
//                             passed -> empty, failed / error -> <failure>,
//                             needs_agent -> <skipped>, skipped -> <skipped>.
//                             time from step_duration_ms. Properties: retried,
//                             retry_count
//   executor.scenario_path -> `file` on the suite and on every testcase
//   evidence               -> one `[[ATTACHMENT|<path>]]` line each in the
//                             testcase's <system-out>: a failed or errored
//                             step's screenshot, a failed assertion's
//                             actual_screenshot and reference_screenshot.
//                             Paths are emitted as recorded, cleaned like any string
//   crashes[], observations[], a step's own `observations` string
//                          -> text lines in the <system-out> of the step
//                             testcase whose step_id they name (the first one,
//                             for a step recorded twice); the rest in the
//                             suite's <system-out>
//
// Every top-level step is a testcase (#436); `sub_steps_executed` are not. A
// step whose status is none the schema knows is <skipped> with a message
// naming it, since only `passed` may read green. Pending (#275) is rendered
// skipped, not failed: CI gates on `incomplete`'s exit code 7, and the report
// shows what still needs an agent. A step's `error` status is reported as a
// <failure> of type step_error rather than a JUnit <error>, so the counts are
// {tests, failures, skipped} and `errors` is always 0. An assertion has no
// duration, so no `time`. Children follow the JUnit XSD order: a testcase is
// properties, failure | skipped, system-out; a suite is properties, testcases,
// system-out. A value that is not a string, number or boolean is left out
// rather than stringified.
//
// tests/lint/junit-coverage.test.js fails when the result schema gains a field
// that is neither rendered here nor listed there as deliberately left out.

const { METADATA_FIELDS } = require('./metadata');
const {
  isErroredStep, isFailingAssertion, isFailingStep, isPassedStep, isPendingAssertion, isPendingStep, isSkippedStep,
} = require('./outcome');
const { asArray } = require('../util/as-array');
const { isPlainObject } = require('../util/is-plain-object');

// Characters XML 1.0 forbids anywhere in a document: C0 controls other than
// tab/LF/CR, lone surrogates, U+FFFE and U+FFFF. A crash excerpt or an OCR'd
// label can carry any of them, and one is enough to make the whole report
// unparseable, so they are dropped rather than escaped (escaping does not make
// them legal).
// eslint-disable-next-line no-control-regex
const ILLEGAL_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

const METADATA_KEYS = [...METADATA_FIELDS, 'timestamp'];

// The line CI reporters (GitLab, Jenkins' junit-attachments, Allure) read to
// attach a file to a testcase is `[[ATTACHMENT|<path>]]`. It is a directive:
// the reporter uploads the file it names from the CI host. So only the
// renderer writes one (attachmentLines, below), and no recorded string can:
// clean() is the one door every string takes into the document, and it breaks
// the directive's opening. It does so AFTER dropping the illegal characters,
// since dropping one from `[\u0000[ATTACHMENT|` would put an opening together.
const ATTACHMENT_OPENING = /\[\[(?=ATTACHMENT\|)/gi;

function clean(value) {
  return String(value).replace(ILLEGAL_XML_CHARS, '').replace(ATTACHMENT_OPENING, '[ [');
}

function escapeText(value) {
  return clean(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Attribute values additionally escape quotes, and encode whitespace a parser
// would otherwise normalise to a space, so a multi-line message survives.
function escapeAttr(value) {
  return escapeText(value)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\n/g, '&#10;')
    .replace(/\r/g, '&#13;')
    .replace(/\t/g, '&#9;');
}

function attrs(pairs) {
  return pairs
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
    .join('');
}

const present = (v) => v !== undefined && v !== null && v !== '';

// A value the report can print: a non-empty string, a number or a boolean.
// Results are read as written (see the header), so a field may hold anything.
const printable = (v) => present(v) && ['string', 'number', 'boolean'].includes(typeof v);

// [name, value] pairs, without those whose value cannot be printed.
const printablePairs = (pairs) => pairs.filter(([, v]) => printable(v));

// A container as an array of its object entries; anything else is empty.
const objectsOf = (value) => asArray(value).filter(isPlainObject);

// Seconds as a plain decimal, rounded to the millisecond so summed floats do
// not render as 50.50000000001.
function seconds(value) {
  const n = Number(value);
  return String(Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : 0);
}

// A step's duration as a `time` value, or null when it records none.
function stepTime(step) {
  const ms = step.step_duration_ms;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? seconds(ms / 1000) : null;
}

// A <system-out> line is either text or an `{ attachment }` built here from a
// recorded screenshot path; systemOutLines writes the directive around it. A
// path that could end the directive early or start a second line (`]]`, CR,
// LF) is not attached at all. That is judged on the path as it will be
// printed (cleaned): dropping the illegal character from `]\u0000]` makes a
// `]]`.
const attachable = (p) => p !== '' && !/\]\]|[\r\n]/.test(p);
const attachmentLines = (paths) =>
  paths.filter((p) => typeof p === 'string').map(clean).filter(attachable).map((p) => ({ attachment: p }));
const systemOutLine = (line) => (isPlainObject(line) ? `[[ATTACHMENT|${escapeText(line.attachment)}]]` : escapeText(line));

// "label (key: value, ...)", with only the details that can be printed.
function labelled(label, details) {
  const shown = printablePairs(details).map(([k, v]) => `${k}: ${v}`);
  return shown.length ? `${label} (${shown.join(', ')})` : label;
}

function crashLines(crash) {
  const head = labelled('crash', [
    ['id', crash.crash_id],
    ['process', crash.process],
    ['step', crash.step_id],
    ['timestamp', crash.timestamp],
    ['detected_at', crash.detected_at],
    ['report', crash.report_path],
  ]);
  return printable(crash.excerpt) ? [head, String(crash.excerpt)] : [head];
}

function observationLines(observation) {
  const head = labelled('observation', [['type', observation.type], ['step', observation.step_id]]);
  return [printable(observation.message) ? `${head}: ${observation.message}` : head];
}

// The run's crashes and typed observations as text, split by where they are
// shown: `forStep(id)` hands over the lines naming that step, once, and
// `rest()` is everything no step claimed.
function runNotes(result, stepIds) {
  const byStep = new Map();
  const unclaimed = [];
  const file = (entry, lines) => {
    if (!stepIds.has(entry.step_id)) return unclaimed.push(...lines);
    return byStep.set(entry.step_id, [...(byStep.get(entry.step_id) || []), ...lines]);
  };
  for (const crash of objectsOf(result.crashes)) file(crash, crashLines(crash));
  for (const observation of objectsOf(result.observations)) file(observation, observationLines(observation));
  return {
    forStep(id) {
      const lines = byStep.get(id) || [];
      byStep.delete(id);
      return lines;
    },
    rest: () => unclaimed,
  };
}

function suiteProperties(result, metadata) {
  const props = [
    ['run_id', result.run_id],
    ['status', result.status],
  ];
  for (const key of METADATA_KEYS) {
    if (present(metadata[key])) props.push([`metadata.${key}`, metadata[key]]);
  }
  const tags = asArray(result.tags).filter((tag) => present(tag) && typeof tag === 'string');
  if (tags.length) props.push(['tags', tags.join(',')]);
  return props.filter(([, v]) => present(v));
}

// A testcase, before rendering: { name, time, properties, failure | skipped,
// pending, systemOut }. `pending` marks a <skipped> that is waiting for an
// agent, as opposed to a step that did not run.
function assertionCase(assertion) {
  const testcase = {
    name: assertion.assertion_id,
    properties: printablePairs([
      ['step_id', assertion.step_id],
      ['type', assertion.type],
      ['similarity_score', assertion.similarity_score],
    ]),
    systemOut: [],
  };
  const type = printable(assertion.type) ? assertion.type : null;
  if (isFailingAssertion(assertion)) {
    const body = [];
    if (present(assertion.expected)) body.push(`expected: ${assertion.expected}`);
    if (present(assertion.actual)) body.push(`actual: ${assertion.actual}`);
    testcase.failure = {
      type: type ? `${type}_failed` : 'assertion_failed',
      message: assertion.message || `${assertion.assertion_id} failed`,
      body: body.join('\n'),
    };
    testcase.systemOut = attachmentLines([assertion.actual_screenshot, assertion.reference_screenshot]);
  } else if (isPendingAssertion(assertion)) {
    testcase.skipped = { message: `${assertion.assertion_id} needs agent judgment${type ? ` (${type})` : ''}` };
    testcase.pending = true;
  }
  return testcase;
}

function stepOutcome(step) {
  if (isFailingStep(step)) {
    const body = [];
    if (present(step.error_message)) body.push(step.error_message);
    if (printable(step.screenshot)) body.push(`screenshot: ${step.screenshot}`);
    return {
      failure: {
        type: isErroredStep(step) ? 'step_error' : 'step_failed',
        message: step.error_message || `step ${step.step_id} ${step.status}`,
        body: body.join('\n'),
      },
    };
  }
  if (isPendingStep(step)) return { skipped: { message: `step ${step.step_id} needs agent judgment` }, pending: true };
  if (isSkippedStep(step)) return { skipped: { message: `step ${step.step_id} was skipped` } };
  if (isPassedStep(step)) return {};
  return { skipped: { message: `step ${step.step_id} has an unrecognised status (${String(step.status)})` } };
}

function stepCase(step, notes) {
  const outcome = stepOutcome(step);
  return {
    name: `step: ${step.step_id}`,
    time: stepTime(step),
    properties: printablePairs([
      ['retried', step.retried],
      ['retry_count', step.retry_count],
    ]),
    ...outcome,
    systemOut: [
      ...(outcome.failure ? attachmentLines([step.screenshot]) : []),
      ...(printable(step.observations) ? [`observation: ${step.observations}`] : []),
      ...notes.forStep(step.step_id),
    ],
  };
}

// The elements shared by a testcase and a suite, in the XSD's order.
function propertiesLines(props, indent) {
  if (!props.length) return [];
  return [
    `${indent}<properties>`,
    ...props.map(([name, value]) => `${indent}  <property${attrs([['name', name], ['value', value]])}/>`),
    `${indent}</properties>`,
  ];
}

function systemOutLines(lines, indent) {
  return lines.length ? [`${indent}<system-out>${lines.map(systemOutLine).join('\n')}</system-out>`] : [];
}

function caseLines(testcase, { classname, file }) {
  const open = `    <testcase${attrs([
    ['name', testcase.name],
    ['classname', classname],
    ['file', file],
    ['time', testcase.time],
  ])}`;
  const children = [...propertiesLines(testcase.properties || [], '      ')];
  if (testcase.failure) {
    const { type, message, body } = testcase.failure;
    children.push(`      <failure${attrs([['message', message], ['type', type]])}>${escapeText(body)}</failure>`);
  } else if (testcase.skipped) {
    children.push(`      <skipped${attrs([['message', testcase.skipped.message]])}/>`);
  }
  children.push(...systemOutLines(testcase.systemOut || [], '      '));
  return children.length ? [`${open}>`, ...children, '    </testcase>'] : [`${open}/>`];
}

function suiteFor(result) {
  const scenario = result.scenario_id ?? result.run_id;
  const metadata = isPlainObject(result.metadata) ? result.metadata : {};
  const executor = isPlainObject(result.executor) ? result.executor : {};
  const file = printable(executor.scenario_path) && typeof executor.scenario_path === 'string' ? executor.scenario_path : null;
  const steps = objectsOf(result.steps_executed);
  const notes = runNotes(result, new Set(steps.map((step) => step.step_id)));
  const cases = [
    ...objectsOf(result.assertion_results).map(assertionCase),
    ...steps.map((step) => stepCase(step, notes)),
  ];

  // A red result must never render as a green report. When the run says
  // anything but passed yet recorded nothing that fails (e.g. an agent
  // finalized with --status failed after an abort, or a pre-0.38.0 "FAILED"),
  // the status itself becomes the failure. `incomplete` is not red: its
  // pending cases are already skipped, and only when none was recorded does
  // the status itself become a skipped case, so it never reads green either.
  // A step that was merely skipped is not pending (#436), so it does not
  // stand in for the status.
  if (result.status === 'incomplete') {
    if (!cases.some((c) => c.failure || c.pending)) {
      cases.push({
        name: 'run status',
        skipped: { message: 'result status is incomplete but no pending step or assertion was recorded' },
      });
    }
  } else if (result.status !== 'passed' && !cases.some((c) => c.failure)) {
    cases.push({
      name: 'run status',
      failure: {
        type: 'run_status',
        message: `result status is ${result.status} but no failed step or assertion was recorded`,
        body: result.summary,
      },
    });
  }

  const failures = cases.filter((c) => c.failure).length;
  const skipped = cases.filter((c) => c.skipped).length;

  const lines = [
    `  <testsuite${attrs([
      ['name', scenario],
      ['tests', cases.length],
      ['failures', failures],
      ['skipped', skipped],
      ['errors', 0],
      ['time', seconds(result.duration_seconds)],
      ['timestamp', present(metadata.timestamp) ? metadata.timestamp : null],
      ['file', file],
    ])}>`,
    ...propertiesLines(suiteProperties(result, metadata), '    '),
    ...cases.flatMap((c) => caseLines(c, { classname: scenario, file })),
    ...systemOutLines(notes.rest(), '    '),
    '  </testsuite>',
  ];

  return { lines, tests: cases.length, failures, skipped, time: Number(seconds(result.duration_seconds)) };
}

// toJUnit(results) -> { xml, suites, tests, failures, skipped }
function toJUnit(results) {
  const suites = results.map(suiteFor);
  const total = (key) => suites.reduce((sum, s) => sum + s[key], 0);
  const tests = total('tests');
  const failures = total('failures');
  const skipped = total('skipped');

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites${attrs([
      ['name', 'mauto'],
      ['tests', tests],
      ['failures', failures],
      ['skipped', skipped],
      ['errors', 0],
      ['time', seconds(total('time'))],
    ])}>`,
    ...suites.flatMap((s) => s.lines),
    '</testsuites>',
    '',
  ].join('\n');

  return { xml, suites: suites.length, tests, failures, skipped };
}

module.exports = { toJUnit };
