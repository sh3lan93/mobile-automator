'use strict';

// `mauto suite --human` (#438): the suite's envelope as a short table a person
// reads in a CI log, as src/output/run-human.js is for `mauto run`. src/cli.js
// attaches it only to what handleSuite returns, and every such envelope carries
// the suite's frozen data (src/run/suite/summary.js); a refusal, a connect or
// device-lookup failure or a thrown error takes the generic render. JSON output
// never comes through here.

const { neutraliseControls } = require('./neutralise');

const secondsOf = (value) => `${Math.round((Number(value) || 0) * 10) / 10}s`;

// A scenario's row label: a run the engine timed out on was not judged
// (#387), whatever status its result was recorded with.
function labelOf({ status, error_kind: kind }) {
  if (kind === 'timeout') return 'no verdict';
  if (status === 'not_run') return 'not run';
  return status;
}

function renderSuiteHuman(envelope) {
  const d = envelope.data;
  const t = d.totals;
  const lines = [];
  if (!envelope.ok && envelope.error) lines.push(`error [${envelope.error.kind}]: ${envelope.error.message}`);
  lines.push(
    `suite ${d.status} in ${secondsOf(d.duration_seconds)}: ${t.scenarios} scenarios, ${t.passed} passed, ${t.failed} failed, ` +
      `${t.incomplete} incomplete, ${t.no_verdict} no verdict, ${t.not_run} not run`
  );
  const width = Math.max(...d.scenarios.map((s) => labelOf(s).length));
  for (const s of d.scenarios) {
    const where = s.run_id ? `${s.run_id}  ${s.result_path}` : s.file;
    lines.push(`  ${labelOf(s).padEnd(width)}  ${s.scenario_id}  ${where}`);
  }
  if (d.junit_path) lines.push(`junit: ${d.junit_path}`);
  if (d.html_path) lines.push(`html: ${d.html_path}`);
  if (envelope.hint) lines.push(`hint: ${envelope.hint}`);
  // Ids and paths can carry file-system text; never let it drive the terminal (#349).
  return neutraliseControls(lines.join('\n'));
}

module.exports = { renderSuiteHuman };
