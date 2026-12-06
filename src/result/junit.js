'use strict';

// JUnit XML rendering of finalized result files (#274). Its input is what
// readFinalizedResult (src/result/store.js) guarantees: an object finalize wrote
// for the run id — NOT one valid against the result schema (a run recorded
// without --scenario-id has scenario_id null; a pre-0.38.0 file has an
// upper-case status). So the renderer tolerates: the suite is named by the run
// id when there is no scenario_id, any status other than `passed` reads red, a
// missing metadata/container is empty, and non-object entries are dropped.
// Pure: no fs, no clock, no input mutation, so the same results always render
// to the same bytes. It is consumed by `glight result export`.
// What failed, what is pending, which step a crash or observation belongs to
// and when the run status itself becomes a case is report-context.js's
// classification, shared with the HTML report (#437); this file maps it to
// JUnit elements.
//
// Mapping, one result at a time (#274, #436):
//   result                 -> <testsuite name=scenario_id, else run_id>, time
//                             from duration_seconds
//   run id, status, metadata, tags -> suite <properties> (tags joined by ",")
//   assertion_results[]    -> <testcase name=assertion_id>; failed -> <failure>,
//                             needs_agent -> <skipped>, a status none the
//                             schema knows -> <skipped>. Properties: step_id,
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
//                             actual_screenshot, reference_screenshot and
//                             diff_screenshot.
//                             Paths are emitted as recorded, cleaned like any string
//   crashes[], observations[], a step's own `observations` string
//                          -> text lines in the <system-out> of the step
//                             testcase whose step_id they name (the first one,
//                             for a step recorded twice); the rest in the
//                             suite's <system-out>
//   a step that failed or is pending and stopped inside a subscenario call
//   (the step itself or one in its inline sub-steps; report-context's inner
//   case, #454)            -> right after the step's testcase, <testcase
//                             name="step: <inner id>"> for the deepest entry
//                             it stopped at (its expanded id names the call
//                             chain): property call=<innermost call id>, the
//                             step's <failure> / <skipped>, the inner step's
//                             own error and screenshot attachment. Inner
//                             assertions are assertion testcases already,
//                             named by their expanded ids.
//
// Every top-level step is a testcase (#436); an inline step's
// `sub_steps_executed` are not, and a call's other inner steps are not. A
// step or an assertion whose status is none the schema knows is <skipped> with
// a message naming it, since only `passed` may read green (#464). Pending (#275) is rendered
// skipped, not failed: CI gates on `incomplete`'s exit code 7, and the report
// shows what still needs an agent. A step's `error` status is reported as a
// <failure> of type step_error rather than a JUnit <error>, so the counts are
// {tests, failures, skipped} and `errors` is always 0. An assertion has no
// duration, so no `time`. Children follow the JUnit XSD order: a testcase is
// properties, failure | skipped, system-out; a suite is properties, testcases,
// system-out. A value that is not a string, number or boolean is left out
// rather than stringified.
//
// tests/lint/report-coverage.test.js fails when the result schema gains a field
// that is neither rendered here nor listed there as deliberately left out.

const {
  ASSERTION_IMAGE_FIELDS, METADATA_KEYS, STEP_IMAGE_FIELDS, classifyRun, imagesOf, present, printable, printablePairs,
  seconds, stepTime, stripUnsafeChars, tagsOf,
} = require('./report-context');
const { isPlainObject } = require('../util/is-plain-object');
const { CLI_NAME } = require('../brand');

// A character XML 1.0 forbids anywhere in a document (one is enough to make
// the whole report unparseable) is dropped by stripUnsafeChars, before
// escaping: escaping does not make it legal.

// The line CI reporters (GitLab, Jenkins' junit-attachments, Allure) read to
// attach a file to a testcase is `[[ATTACHMENT|<path>]]`. It is a directive:
// the reporter uploads the file it names from the CI host. So only the
// renderer writes one (attachmentLines, below), and no recorded string can:
// clean() is the one door every string takes into the document, and it breaks
// the directive's opening. It does so AFTER dropping the illegal characters,
// since dropping one from `[\u0000[ATTACHMENT|` would put an opening together.
const ATTACHMENT_OPENING = /\[\[(?=ATTACHMENT\|)/gi;

function clean(value) {
  return stripUnsafeChars(value).replace(ATTACHMENT_OPENING, '[ [');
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

// A <system-out> line is either text or an `{ attachment }` built here from a
// recorded screenshot path; systemOutLines writes the directive around it. A
// path that could end the directive early or start a second line (`]]`, CR,
// LF) is not attached at all. That is judged on the path as it will be
// printed (cleaned): dropping the illegal character from `]\u0000]` makes a
// `]]`.
const attachable = (p) => p !== '' && !/\]\]|[\r\n]/.test(p);
const attachmentLines = (paths) =>
  paths.filter((p) => typeof p === 'string').map(clean).filter(attachable).map((p) => ({ attachment: p }));
// The image paths an entry names under `fields` (report-context.js's tables).
const imageFiles = (entry, fields) => imagesOf(entry, fields).map(({ file }) => file);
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

// A crash or typed observation (as classifyRun hands them over) as text.
const noteLines = ({ kind, entry }) => (kind === 'crash' ? crashLines(entry) : observationLines(entry));

function suiteProperties(result, metadata) {
  const props = [
    ['run_id', result.run_id],
    ['status', result.status],
  ];
  for (const key of METADATA_KEYS) {
    if (present(metadata[key])) props.push([`metadata.${key}`, metadata[key]]);
  }
  const tags = tagsOf(result);
  if (tags.length) props.push(['tags', tags.join(',')]);
  return props.filter(([, v]) => present(v));
}

// A testcase, before rendering: { name, time, properties, failure | skipped,
// pending, systemOut }. `pending` marks a <skipped> that is waiting for an
// agent, as opposed to a step that did not run. The outcome (report-context's
// classification) decides which child it gets: verdict `failure` a
// <failure>, verdict `skipped` a <skipped>, none an empty testcase.
function outcomeChild({ kind, verdict, message }, failure) {
  if (verdict === 'failure') return { failure: { message, ...failure } };
  if (verdict === 'skipped') return { skipped: { message }, ...(kind === 'pending' ? { pending: true } : {}) };
  return {};
}

function assertionCase({ assertion, outcome }) {
  const type = printable(assertion.type) ? assertion.type : null;
  const body = [];
  if (present(assertion.expected)) body.push(`expected: ${assertion.expected}`);
  if (present(assertion.actual)) body.push(`actual: ${assertion.actual}`);
  const child = outcomeChild(outcome, { type: type ? `${type}_failed` : 'assertion_failed', body: body.join('\n') });
  return {
    name: assertion.assertion_id,
    properties: printablePairs([
      ['step_id', assertion.step_id],
      ['type', assertion.type],
      ['similarity_score', assertion.similarity_score],
    ]),
    ...child,
    systemOut: child.failure ? attachmentLines(imageFiles(assertion, ASSERTION_IMAGE_FIELDS)) : [],
  };
}

// A step testcase, or a call's inner case (report-context's innerCases): the
// inner step under the call's outcome, with `call` naming the call and no
// notes of its own.
function stepCase({ step, outcome, notes = [], call }) {
  const body = [];
  if (present(step.error_message)) body.push(step.error_message);
  if (printable(step.screenshot)) body.push(`screenshot: ${step.screenshot}`);
  const child = outcomeChild(outcome, { type: outcome.kind === 'error' ? 'step_error' : 'step_failed', body: body.join('\n') });
  return {
    name: `step: ${step.step_id}`,
    time: stepTime(step),
    properties: printablePairs([
      ['retried', step.retried],
      ['retry_count', step.retry_count],
      ['call', call],
    ]),
    ...child,
    systemOut: [
      ...(child.failure ? attachmentLines(imageFiles(step, STEP_IMAGE_FIELDS)) : []),
      ...(printable(step.observations) ? [`observation: ${step.observations}`] : []),
      ...notes.flatMap(noteLines),
    ],
  };
}

// The run-status fallback (report-context's runStatusFallback) as a testcase.
const fallbackCase = (fallback) => ({
  name: 'run status',
  ...outcomeChild(fallback, { type: 'run_status', body: fallback.detail }),
});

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
  const run = classifyRun(result);
  const scenario = run.name;
  const metadata = isPlainObject(result.metadata) ? result.metadata : {};
  const executor = isPlainObject(result.executor) ? result.executor : {};
  const file = printable(executor.scenario_path) && typeof executor.scenario_path === 'string' ? executor.scenario_path : null;
  const cases = [
    ...run.assertions.map(assertionCase),
    ...run.steps.flatMap((c) => [stepCase(c), ...c.innerCases.map(stepCase)]),
    ...(run.fallback ? [fallbackCase(run.fallback)] : []),
  ];

  // classifyRun counted the same outcomes these cases are built from.
  const { tests, failures, skipped } = run.counts;

  const lines = [
    `  <testsuite${attrs([
      ['name', scenario],
      ['tests', tests],
      ['failures', failures],
      ['skipped', skipped],
      ['errors', 0],
      ['time', seconds(result.duration_seconds)],
      ['timestamp', present(metadata.timestamp) ? metadata.timestamp : null],
      ['file', file],
    ])}>`,
    ...propertiesLines(suiteProperties(result, metadata), '    '),
    ...cases.flatMap((c) => caseLines(c, { classname: scenario, file })),
    ...systemOutLines(run.rest.flatMap(noteLines), '    '),
    '  </testsuite>',
  ];

  return { lines, tests, failures, skipped, time: Number(seconds(result.duration_seconds)) };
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
      ['name', CLI_NAME],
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
