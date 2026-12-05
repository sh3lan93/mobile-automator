'use strict';

// `mauto suite --human` (#438): the suite's envelope as a short table a person
// reads in a CI log, as src/output/run-human.js is for `mauto run`. src/cli.js
// attaches it only to what handleSuite returns, and every such envelope carries
// the suite's frozen data (src/run/suite/summary.js); a refusal, a connect or
// device-lookup failure or a thrown error takes the generic render. JSON output
// never comes through here.

const { neutraliseControls } = require('./neutralise');
const { scenarioOutcome, outcomeWords, totalsSentence } = require('../run/suite/summary');

const secondsOf = (value) => `${Math.round((Number(value) || 0) * 10) / 10}s`;

// A scenario's row label: what it came to (scenarioOutcome), in words.
const labelOf = (scenario) => outcomeWords(scenarioOutcome(scenario));

function renderSuiteHuman(envelope) {
  const d = envelope.data;
  const lines = [];
  if (!envelope.ok && envelope.error) lines.push(`error [${envelope.error.kind}]: ${envelope.error.message}`);
  lines.push(`suite ${d.status} in ${secondsOf(d.duration_seconds)}: ${totalsSentence(d.totals)}`);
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
