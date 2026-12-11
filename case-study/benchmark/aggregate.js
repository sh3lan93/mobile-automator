#!/usr/bin/env node
'use strict';

// Aggregate the #524 benchmark's run files into its results table.
//
// Usage:
//   node case-study/benchmark/aggregate.js <out-dir>
//
// Reads <out-dir>/runs/*.json (one per arm x flow x rep, written by
// bench.mjs; the *.scenario.json copies beside them are skipped). Each run
// must carry schema 1 and model MODEL (lib.js); any other run throws, naming
// the file, so one summary never mixes models.
//
// Writes <out-dir>/summary.json and <out-dir>/summary.md. Runs are grouped by
// `<arm>/<flow>`; per group:
//   n, passed, capped, aborted   counts. Capped and aborted runs are counted
//                                in n (as not passed), never dropped
//   cost_usd, total_tokens (input + output + cache creation + cache read),
//   output_tokens, agent_s, num_turns, and on the glight arm first_green_s:
//                                { median, min, max } over the runs that have
//                                the value; the median of an even count is
//                                the mean of the middle two; all null when no
//                                run has it
// Top level: model, glight_versions and claude_versions (distinct, sorted),
// and time_to_first_test = the glight/watchlist group's first_green_s, in
// seconds and in minutes.
//
// The markdown has one table row per group (arm, flow, passed/n, median cost
// with range, median tokens, median agent time, median turns) and one
// time-to-first-test line. Dollars round to 2 dp, seconds to whole, minutes
// to 1 dp. Exit 0 on success, 1 on a bad run file, 64 on bad usage.

const fs = require('fs');
const path = require('path');

const { MODEL } = require('./lib');

const SCHEMA = 1;
const TTFT_GROUP = 'glight/watchlist';

function stats(values) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return { median: null, min: null, max: null };
  const mid = Math.floor(v.length / 2);
  const median = v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  return { median, min: v[0], max: v[v.length - 1] };
}

const mapStats = (s, fn) => ({ median: fn(s.median), min: fn(s.min), max: fn(s.max) });
const orNull = (fn) => (x) => (x === null ? null : fn(x));

function totalTokens(run) {
  const u = run.agent && run.agent.usage;
  if (!u) return null;
  const parts = [u.input_tokens, u.output_tokens, u.cache_creation_input_tokens, u.cache_read_input_tokens];
  if (parts.every((p) => p == null)) return null;
  return parts.reduce((sum, p) => sum + (p || 0), 0);
}

const agentField = (run, key) => (run.agent ? run.agent[key] : null);
const distinct = (values) => [...new Set(values.filter((x) => x != null))].sort();

function check(run) {
  const name = run.file || `${run.arm}-${run.flow}-${run.rep}`;
  if (run.schema !== SCHEMA) throw new Error(`${name}: schema ${run.schema}, expected ${SCHEMA}`);
  if (run.model !== MODEL) throw new Error(`${name}: model ${run.model}, expected ${MODEL}`);
}

function aggregate(runs) {
  runs.forEach(check);
  const byGroup = new Map();
  for (const r of runs) {
    const key = `${r.arm}/${r.flow}`;
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(r);
  }
  const groups = {};
  for (const key of [...byGroup.keys()].sort()) {
    const rs = byGroup.get(key);
    const g = {
      arm: rs[0].arm,
      flow: rs[0].flow,
      n: rs.length,
      passed: rs.filter((r) => r.outcome && r.outcome.passed === true).length,
      capped: rs.filter((r) => r.budget_capped).length,
      aborted: rs.filter((r) => r.aborted).length,
      cost_usd: stats(rs.map((r) => agentField(r, 'total_cost_usd'))),
      total_tokens: stats(rs.map(totalTokens)),
      output_tokens: stats(rs.map((r) => (r.agent && r.agent.usage ? r.agent.usage.output_tokens : null))),
      agent_s: stats(rs.map((r) => r.timings_s && r.timings_s.agent)),
      num_turns: stats(rs.map((r) => agentField(r, 'num_turns'))),
    };
    if (g.arm === 'glight') g.first_green_s = stats(rs.map((r) => r.timings_s && r.timings_s.first_green));
    groups[key] = g;
  }
  const ttft = (groups[TTFT_GROUP] && groups[TTFT_GROUP].first_green_s) || stats([]);
  return {
    model: MODEL,
    glight_versions: distinct(runs.map((r) => r.glight_version)),
    claude_versions: distinct(runs.map((r) => r.claude_version)),
    time_to_first_test: { seconds: ttft, minutes: mapStats(ttft, orNull((s) => s / 60)) },
    groups,
  };
}

const dollars = (x) => (x === null ? '–' : `$${x.toFixed(2)}`);
const whole = (x) => (x === null ? '–' : String(Math.round(x)));
const min1 = (x) => (x === null ? '–' : (Math.round(x * 10) / 10).toFixed(1));

function renderMarkdown(summary) {
  const lines = [
    `# Benchmark summary (${summary.model})`,
    '',
    '| Arm | Flow | Passed | Median cost (range) | Median tokens | Median agent time | Median turns |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const g of Object.values(summary.groups)) {
    const c = g.cost_usd;
    lines.push(
      `| ${g.arm} | ${g.flow} | ${g.passed}/${g.n} | ${dollars(c.median)} (${dollars(c.min)}–${dollars(c.max)}) | ` +
        `${whole(g.total_tokens.median)} | ${whole(g.agent_s.median)} s | ${whole(g.num_turns.median)} |`,
    );
  }
  const m = summary.time_to_first_test.minutes;
  lines.push('');
  lines.push(
    m.median === null
      ? 'Time to first test: no green run.'
      : `Time to first test: median ${min1(m.median)} min (${min1(m.min)}–${min1(m.max)} min), from \`npm i -g glight-cli\` to the first green \`glight run\`.`,
  );
  return lines.join('\n') + '\n';
}

function readRuns(outDir) {
  const dir = path.join(outDir, 'runs');
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.endsWith('.scenario.json'))
    .sort()
    .map((f) => ({ ...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), file: f }));
}

function main(argv) {
  const outDir = argv[0];
  if (!outDir) {
    process.stderr.write('usage: node aggregate.js <out-dir>\n');
    return 64;
  }
  let summary;
  try {
    summary = aggregate(readRuns(outDir));
  } catch (err) {
    process.stderr.write(`aggregate: ${err.message}\n`);
    return 1;
  }
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'summary.md'), renderMarkdown(summary));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { aggregate, renderMarkdown, readRuns, stats, main };
