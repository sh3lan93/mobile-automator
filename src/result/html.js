'use strict';

// HTML rendering of finalized result files (#437): one self-contained page a
// person opens from a CI artifact. Its input is what toJUnit takes (see the
// header of src/result/junit.js): finalized results, NOT ones valid against
// the result schema, tolerated the same way. What each step and assertion
// came to, which step a crash or observation belongs to, and when the run
// status itself becomes a row is report-context.js's classification, the one
// the JUnit export reads too, so the two reports count alike: the counts
// returned here mean exactly what toJUnit's do.
//
// Pure: no fs, no clock, no input mutation, so the same results and images
// always render to the same bytes. The screenshots come in `images`, the Map
// loadReportImages (src/result/report-images.js) builds:
// path -> { dataUri } | { unavailable: reason }. A path missing from it, or
// unavailable, is a text note naming the path; only a `data:image/png;base64,`
// URI is ever an <img> source.
//
// Per run: a header (scenario, run id, status badge, duration, tags, summary,
// metadata, executor), every top-level step (status, duration, retries,
// condition, error, its own observations, the crashes and observations naming
// it, its screenshot), every assertion (status, type, step, judge, expected,
// actual, message, similarity score, reference and actual screenshots; no
// diff image, #458), the run-status row when report-context adds one, then
// the crashes and observations no step claimed. Several runs get a summary
// table on top linking to `#run-<index>`.
//
// A subscenario call (report-context's `tree`, #454), the top-level step
// itself or one inside its inline sub-steps, holds its inner steps in the
// top-level step's row as a <details> group, each inner step with its
// outcome's badge, error and screenshot, and an inner step with entries of
// its own (a call inside the call) as a group inside the group. Every group
// is open when the run stopped under its own node (report-context's
// `stopped`), closed otherwise, and a call's group is named by the call
// unless the call is the row's step. Inline sub-steps outside a call are not
// shown, and a run without a call renders exactly as before.
//
// Safety, structurally: every value from a result passes through escapeHtml
// (unsafe characters stripped, `& < > " '` escaped) and lands only in text or
// in a quoted alt; nothing from a result becomes a tag, an attribute name, a
// class, an id, a URL or a style. Classes come from STATUS_CLASS, ids from the
// run's index. The document has no script and no external URL, and its
// Content-Security-Policy forbids both anyway, so a missed escape still cannot
// load or run anything. `needs_agent` is pending (its own colour and label),
// never passed or failed, and only an explicit `passed` is ever green.
//
// tests/lint/report-coverage.test.js fails when the result schema gains a
// field that is neither rendered here nor listed there as deliberately left
// out.
//
//   toHtml(results, { images = new Map() } = {})
//     -> { html, suites, tests, failures, skipped }

const {
  ASSERTION_IMAGE_FIELDS, METADATA_KEYS, STEP_IMAGE_FIELDS, callNodes, classifyRun, imagesOf, objectsOf, printable, printablePairs,
  seconds, stepTime, stripUnsafeChars, tagsOf,
} = require('./report-context');
const { isPlainObject } = require('../util/is-plain-object');
const { ownValue } = require('../util/own-key');
const { CLI_NAME } = require('../brand');

const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

// The executor fields shown, in this order.
const EXECUTOR_KEYS = ['kind', 'mauto_version', 'engine', 'platform', 'device_id', 'scenario_path', 'scenario_sha256', 'mode'];

// An executor field whose name is not what the report shows. `mauto_version`
// is a frozen result-schema name, so the field keeps it; the label a person
// reads names the command as it is now.
const EXECUTOR_LABELS = { mauto_version: `${CLI_NAME} version` };
const executorLabel = (key) => `executor ${ownValue(EXECUTOR_LABELS, key) || key.replace(/_/g, ' ')}`;

// The executor's subscenarios (#451) as one fact: `login <sha256>, cart
// <sha256>`, null when there are none. An entry without a string id and hash
// is left out.
function executorSubscenarios(executor) {
  const isText = (v) => printable(v) && typeof v === 'string';
  const shown = objectsOf(executor.subscenarios)
    .filter((s) => isText(s.subscenario_id) && isText(s.sha256))
    .map((s) => `${s.subscenario_id} ${s.sha256}`);
  return shown.length ? shown.join(', ') : null;
}

// A status or outcome kind -> its CSS class. Anything not listed is
// st-unknown, which is styled red: an unknown status never reads green.
const STATUS_CLASS = Object.freeze({
  passed: 'st-passed',
  failed: 'st-failed',
  error: 'st-failed',
  pending: 'st-pending',
  incomplete: 'st-pending',
  skipped: 'st-skipped',
});
const statusClass = (status) => (typeof status === 'string' ? ownValue(STATUS_CLASS, status, 'st-unknown') : 'st-unknown');

// What a data URI must look like to become an <img> source.
const PNG_DATA_URI = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

const STYLE = `
:root { color-scheme: light; }
body { font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #1f2328; background: #f6f8fa; margin: 0; padding: 24px; }
main { max-width: 1100px; margin: 0 auto; }
h1 { font-size: 22px; margin: 0 0 4px; }
h2 { font-size: 18px; margin: 0 0 12px; display: flex; gap: 10px; align-items: center; }
h3 { font-size: 15px; margin: 20px 0 8px; }
code, pre { font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
pre { background: #f6f8fa; border: 1px solid #d0d7de; border-radius: 6px; padding: 8px; white-space: pre-wrap; word-break: break-word; margin: 6px 0; }
.totals { color: #59636e; margin: 0 0 16px; }
.run { background: #fff; border: 1px solid #d0d7de; border-radius: 8px; padding: 16px 20px; margin: 16px 0; }
.facts { display: grid; grid-template-columns: max-content 1fr; gap: 2px 16px; margin: 0; }
.facts dt { color: #59636e; }
.facts dd { margin: 0; word-break: break-word; }
.cases { list-style: none; padding: 0; margin: 0; }
.case { border: 1px solid #d0d7de; border-left-width: 6px; border-radius: 6px; padding: 8px 12px; margin: 6px 0; }
.case .head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.case .facts { margin-top: 6px; }
.dur { color: #59636e; }
.badge { display: inline-block; border-radius: 10px; padding: 1px 9px; font-size: 12px; font-weight: 600; color: #fff; }
.note { margin: 6px 0; }
.note-label { font-weight: 600; }
.missing { color: #59636e; font-style: italic; }
.shots { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 6px; }
figure { margin: 0; }
figcaption { color: #59636e; font-size: 12px; }
img { max-width: 320px; max-height: 560px; border: 1px solid #d0d7de; border-radius: 4px; }
table.summary { border-collapse: collapse; width: 100%; background: #fff; margin-bottom: 16px; }
table.summary th, table.summary td { border: 1px solid #d0d7de; padding: 4px 8px; text-align: left; }
.badge.st-passed { background: #1a7f37; } .case.st-passed { border-left-color: #1a7f37; }
.badge.st-failed { background: #cf222e; } .case.st-failed { border-left-color: #cf222e; }
.badge.st-pending { background: #9a6700; } .case.st-pending { border-left-color: #d4a72c; }
.badge.st-skipped { background: #6e7781; } .case.st-skipped { border-left-color: #afb8c1; }
.badge.st-unknown { background: #82071e; } .case.st-unknown { border-left-color: #82071e; border-left-style: dashed; }
`;

// Characters no report may carry are dropped; the five that could open
// markup or close an attribute are escaped.
function escapeHtml(value) {
  return stripUnsafeChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// A printable result value as escaped text, else null.
const text = (value) => (printable(value) ? escapeHtml(value) : null);
const yesNo = (value) => (typeof value === 'boolean' ? (value ? 'yes' : 'no') : value);

const badge = (cls, label) => `<span class="badge ${cls}">${escapeHtml(label)}</span>`;

// A <dl> of [label, value] pairs, without those whose value cannot be
// printed (printablePairs). Labels are this file's own, never the result's.
function factList(pairs) {
  const shown = printablePairs(pairs);
  if (!shown.length) return '';
  return `<dl class="facts">${shown.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>`;
}

function image(images, file, caption) {
  if (!printable(file) || typeof file !== 'string') return '';
  const found = images.get(file);
  const uri = found && typeof found.dataUri === 'string' && PNG_DATA_URI.test(found.dataUri) ? found.dataUri : null;
  const label = `${caption}: ${file}`;
  if (uri) return `<figure><img src="${uri}" alt="${escapeHtml(label)}"><figcaption>${escapeHtml(label)}</figcaption></figure>`;
  const reason = found && printable(found.unavailable) ? found.unavailable : 'not loaded';
  return `<p class="missing">${escapeHtml(`${label} (image unavailable: ${reason})`)}</p>`;
}

const shots = (figures) => (figures.some(Boolean) ? `<div class="shots">${figures.join('')}</div>` : '');

function crashHtml(crash) {
  const facts = factList([
    ['crash id', crash.crash_id],
    ['process', crash.process],
    ['step', crash.step_id],
    ['timestamp', crash.timestamp],
    ['detected at', crash.detected_at],
    ['report', crash.report_path],
  ]);
  const excerpt = text(crash.excerpt);
  return `<div class="note"><span class="note-label">crash</span>${facts}${excerpt ? `<pre>${excerpt}</pre>` : ''}</div>`;
}

function observationHtml(observation) {
  const type = text(observation.type);
  const message = text(observation.message);
  const step = text(observation.step_id);
  return `<p class="note"><span class="note-label">observation${type ? ` (${type})` : ''}${step ? ` on ${step}` : ''}</span>${
    message ? `: ${message}` : ''}</p>`;
}

const noteHtml = ({ kind, entry }) => (kind === 'crash' ? crashHtml(entry) : observationHtml(entry));

// The badge label of an outcome: its kind, or for an unrecognised one the
// status it carried.
function outcomeLabel(outcome, status) {
  return outcome.kind === 'unrecognised' ? `unrecognised: ${printable(status) ? status : String(status)}` : outcome.kind;
}

function caseHtml({ cls, label, name, duration, facts, message, extra }) {
  return [
    `<li class="case ${cls}">`,
    `<div class="head">${badge(cls, label)} <code>${escapeHtml(name)}</code>${duration === null ? '' : ` <span class="dur">${escapeHtml(duration)} s</span>`}</div>`,
    facts,
    message,
    extra,
    '</li>',
  ].join('');
}

// The outcome's own message, when it says something the facts do not.
const outcomeMessage = (outcome) => (outcome.verdict && printable(outcome.message)
  ? `<p class="note"><span class="note-label">${escapeHtml(outcome.verdict === 'failure' ? 'failure' : outcome.kind)}</span>: ${escapeHtml(outcome.message)}</p>`
  : '');

// The title of a group: a call's names the call, unless the call is the
// step whose row holds it.
const INNER_TITLE = 'inner steps';
const titleOf = (node) => (node.isCall ? `${node.entry.step_id}: ${INNER_TITLE}` : INNER_TITLE);

// The entries of a tree node (report-context's stepTree) as a <details> group
// titled `title`, open when the run stopped under the node, each entry as a
// case coloured and labelled by its outcome as a top-level step is (only
// `passed` is green, #464), with its error, its screenshot and, when it has
// entries of its own, its own group, open and titled by its own flags.
function groupOf(node, images, title) {
  const steps = node.inner.map((n) => caseHtml({
    cls: statusClass(n.outcome.kind),
    label: outcomeLabel(n.outcome, n.entry.status),
    name: n.entry.step_id,
    duration: null,
    facts: '',
    message: text(n.entry.error_message) ? `<p class="note"><span class="note-label">error</span>: ${text(n.entry.error_message)}</p>` : '',
    extra: [
      shots(imagesOf(n.entry, STEP_IMAGE_FIELDS).map(({ file, caption }) => image(images, file, caption))),
      n.inner.length ? groupOf(n, images, titleOf(n)) : '',
    ].join(''),
  }));
  return `<details${node.stopped ? ' open' : ''}><summary>${escapeHtml(`${title} (${node.inner.length})`)}</summary><ol class="cases">${steps.join('')}</ol></details>`;
}

// The groups in a top-level step's row: the step's own when it is a call,
// else one per call in its inline sub-steps, named by the call.
const callGroups = (tree, images) => (tree.isCall
  ? [groupOf(tree, images, INNER_TITLE)]
  : callNodes(tree).map((c) => groupOf(c, images, titleOf(c))));

function stepHtml({ step, outcome, notes, tree }, images) {
  return caseHtml({
    cls: statusClass(outcome.kind),
    label: outcomeLabel(outcome, step.status),
    name: step.step_id,
    duration: stepTime(step),
    facts: factList([
      ['retried', yesNo(step.retried)],
      ['retry count', step.retry_count],
      ['condition evaluated', yesNo(step.condition_evaluated)],
    ]),
    message: outcomeMessage(outcome),
    extra: [
      text(step.observations) ? `<p class="note"><span class="note-label">observation</span>: ${text(step.observations)}</p>` : '',
      ...notes.map(noteHtml),
      shots(imagesOf(step, STEP_IMAGE_FIELDS).map(({ file, caption }) => image(images, file, caption))),
      ...callGroups(tree, images),
    ].join(''),
  });
}

function judgedBy(assertion) {
  const judge = isPlainObject(assertion.judge) ? assertion.judge : {};
  const parts = [judge.by, judge.name, judge.version].filter(printable).map(String);
  if (typeof assertion.mechanical === 'boolean') parts.push(assertion.mechanical ? '(mechanical)' : '(agent)');
  return parts.length ? parts.join(' ') : null;
}

function assertionHtml({ assertion, outcome }, images) {
  return caseHtml({
    cls: statusClass(outcome.kind),
    label: outcomeLabel(outcome, assertion.status),
    name: assertion.assertion_id,
    duration: null,
    facts: factList([
      ['type', assertion.type],
      ['step', assertion.step_id],
      ['judged by', judgedBy(assertion)],
      ['expected', assertion.expected],
      ['actual', assertion.actual],
      ['message', assertion.message],
      ['similarity score', assertion.similarity_score],
    ]),
    message: outcome.kind === 'failed' ? '' : outcomeMessage(outcome),
    extra: shots(imagesOf(assertion, ASSERTION_IMAGE_FIELDS).map(({ file, caption }) => image(images, file, caption))),
  });
}

function fallbackHtml(fallback) {
  return caseHtml({
    cls: statusClass(fallback.kind),
    label: fallback.kind,
    name: 'run status',
    duration: null,
    facts: '',
    message: outcomeMessage(fallback),
    extra: '',
  });
}

// The run's badge: its own status, except that `passed` over a recorded
// failure is not shown green.
function runClass(result, run) {
  const cls = statusClass(result.status);
  return cls === 'st-passed' && run.counts.failures > 0 ? 'st-unknown' : cls;
}

const statusLabel = (result) => (printable(result.status) ? result.status : String(result.status));

function section(title, items) {
  return items.length ? `<h3>${escapeHtml(title)} (${items.length})</h3><ol class="cases">${items.join('')}</ol>` : '';
}

function runHtml({ result, run }, index, images) {
  const metadata = isPlainObject(result.metadata) ? result.metadata : {};
  const executor = isPlainObject(result.executor) ? result.executor : {};
  const tags = tagsOf(result);
  const unclaimedCrashes = run.rest.filter((n) => n.kind === 'crash');
  const unclaimedObservations = run.rest.filter((n) => n.kind === 'observation');
  return [
    `<section class="run" id="run-${index}">`,
    `<h2>${badge(runClass(result, run), statusLabel(result))} ${escapeHtml(run.name)}</h2>`,
    factList([
      ['run id', result.run_id],
      ['status', result.status],
      ['duration', `${seconds(result.duration_seconds)} s`],
      ['tags', tags.length ? tags.join(', ') : null],
      ['summary', result.summary],
      ...METADATA_KEYS.map((key) => [key.replace(/_/g, ' '), metadata[key]]),
      ...EXECUTOR_KEYS.map((key) => [executorLabel(key), executor[key]]),
      ['executor subscenarios', executorSubscenarios(executor)],
    ]),
    section('Steps', run.steps.map((c) => stepHtml(c, images))),
    section('Assertions', run.assertions.map((c) => assertionHtml(c, images))),
    run.fallback ? section('Run status', [fallbackHtml(run.fallback)]) : '',
    unclaimedCrashes.length ? `<h3>Crashes (${unclaimedCrashes.length})</h3>${unclaimedCrashes.map(noteHtml).join('')}` : '',
    unclaimedObservations.length
      ? `<h3>Observations (${unclaimedObservations.length})</h3>${unclaimedObservations.map(noteHtml).join('')}`
      : '',
    '</section>',
  ].join('\n');
}

function summaryTable(runs) {
  const rows = runs.map(({ result, run }, index) => {
    const cls = runClass(result, run);
    return `<tr><td><a href="#run-${index}">${escapeHtml(run.name)}</a></td><td><code>${text(result.run_id) || ''}</code></td><td>${
      badge(cls, statusLabel(result))}</td><td>${seconds(result.duration_seconds)} s</td><td>${run.steps.length}</td><td>${
      run.assertions.length}</td><td>${run.counts.failures}</td><td>${run.counts.skipped}</td></tr>`;
  });
  return [
    '<table class="summary">',
    '<thead><tr><th>Scenario</th><th>Run id</th><th>Status</th><th>Duration</th><th>Steps</th><th>Assertions</th><th>Failures</th><th>Skipped / pending</th></tr></thead>',
    `<tbody>${rows.join('')}</tbody>`,
    '</table>',
  ].join('\n');
}

function toHtml(results, { images = new Map() } = {}) {
  const runs = results.map((result) => ({ result, run: classifyRun(result) }));
  const total = (key) => runs.reduce((sum, { run }) => sum + run.counts[key], 0);
  const counts = { suites: runs.length, tests: total('tests'), failures: total('failures'), skipped: total('skipped') };
  const title = runs.length === 1 ? `glight report: ${runs[0].run.name}` : 'glight report';

  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    '<h1>glight report</h1>',
    `<p class="totals">${counts.suites} run(s), ${counts.tests} case(s), ${counts.failures} failing, ${counts.skipped} skipped or pending</p>`,
    runs.length > 1 ? summaryTable(runs) : '',
    ...runs.map((entry, index) => runHtml(entry, index, images)),
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');

  return { html, ...counts };
}

module.exports = { toHtml };
