'use strict';

// `glight run --human` (replay R6, #282): the run's envelope as a short summary
// a person reads in a CI log. src/cli.js attaches it only to what handleRun
// returns, and every such envelope carries the run's frozen data
// (src/run/summary.js); a refusal, a connect or device-lookup failure or a thrown
// error never reaches it and takes the generic render. JSON output never comes
// through here.

const { neutraliseControls } = require('./neutralise');

// A duration in seconds, to one decimal; shared with src/output/suite-human.js.
const secondsOf = (value) => `${Math.round((Number(value) || 0) * 10) / 10}s`;

function pendingLine({ assertion_id: id, type, step_id: step }) {
  const detail = [type, step == null ? null : `after ${step}`].filter((v) => v != null);
  return `  - ${id}${detail.length ? ` (${detail.join(', ')})` : ''}`;
}

function renderRunHuman(envelope) {
  const d = envelope.data;
  // A run the engine timed out on was not judged (#387), whatever status its
  // result was recorded with, so nothing below may read as the app failing.
  const noVerdict = !envelope.ok && envelope.error && envelope.error.kind === 'timeout';
  const took = `in ${secondsOf(d.duration_seconds)}`;
  const s = d.steps;
  const a = d.assertions;
  const lines = [];
  if (!envelope.ok && envelope.error) lines.push(`error [${envelope.error.kind}]: ${envelope.error.message}`);
  lines.push(`run ${d.run_id} (${d.scenario_id}): ${noVerdict ? `no verdict ${took} (recorded as ${d.status})` : `${d.status} ${took}`}`);
  lines.push(
    `steps: ${s.total} total, ${s.passed} passed, ${s.failed} failed, ${s.error} error, ${s.skipped} skipped, ${s.needs_agent} needs agent`
  );
  lines.push(`assertions: ${a.total} total, ${a.passed} passed, ${a.failed} failed, ${a.skipped} skipped, ${a.needs_agent} needs agent`);
  if (d.failed_step) lines.push(`${noVerdict ? 'stopped at step' : 'failed step'}: ${d.failed_step}`);
  if (d.failures.length) lines.push(noVerdict ? 'engine timeouts:' : 'failures:', ...d.failures.map((f) => `  - ${f}`));
  if (d.pending.length) lines.push('pending:', ...d.pending.map(pendingLine));
  lines.push(`result: ${d.result_path}`);
  if (d.junit_path) lines.push(`junit: ${d.junit_path}`);
  if (d.html_path) lines.push(`html: ${d.html_path}`);
  if (envelope.hint) lines.push(`hint: ${envelope.hint}`);
  // Failures and ids can carry device text; never let it drive the terminal (#349).
  return neutraliseControls(lines.join('\n'));
}

module.exports = { renderRunHuman, secondsOf };
