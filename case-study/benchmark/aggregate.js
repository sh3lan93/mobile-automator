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
// the file, so one summary never mixes models. Also reads
// <out-dir>/replays/*.json (one per saved scenario, written by replay.mjs; no
// replays/ directory means no replays); each must carry schema 1 and kind
// 'replay', else it throws naming the file.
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
// replays, keyed by flow ({} when there are none):
//   n, passed                    counts; a replay passed when glight run exited 0
//   replay_s                     { median, min, max } wall seconds of glight run
//
// break_even, keyed by flow, for every flow with both a glight/<flow> and a
// raw/<flow> group. The model: the glight arm pays the agent once to author
// the scenario, then every further run is an agent-free replay; the raw arm
// pays the agent on every run. Medians only, and model spend only: the
// device time a run takes costs nothing here.
//   authoring_cost_usd           the glight group's median cost_usd
//   raw_cost_usd_per_run         the raw group's median cost_usd
//   replay_cost_usd              0: a replay calls no model
//   cost_runs                    smallest k >= 1 with authoring <= k * raw,
//                                i.e. the run from which glight's cumulative
//                                spend is no higher; null when a cost is
//                                missing or raw costs 0
//   cumulative_cost_usd          [{ runs: k, glight, raw }] for k in 1, 2, 3,
//                                10: glight = authoring, raw = k * raw
//   glight_agent_s, raw_agent_s  the groups' median agent_s
//   replay_s                     the flow's median replay_s, or null
//   time_runs                    smallest k >= 1 with
//                                glight_agent_s + (k - 1) * replay_s <= k * raw_agent_s;
//                                null when there is no replay or agent time,
//                                or a replay is no faster than a raw run
//
// The markdown has one table row per group (arm, flow, passed/n, median cost
// with range, median tokens, median agent time, median turns), one
// time-to-first-test line, one replay line per flow with replays and one
// break-even line per flow in break_even. Dollars round to 2 dp, seconds to
// whole, minutes to 1 dp. Exit 0 on success, 1 on a bad run or replay file,
// 64 on bad usage.

const fs = require('fs');
const path = require('path');

const { MODEL, SCENARIO_SUFFIX, round1 } = require('./lib');

const SCHEMA = 1;
const TTFT_GROUP = 'glight/watchlist';
const CUMULATIVE_RUNS = [1, 2, 3, 10];
// Float slack for the ceilings below (0.31 / 0.1 is 3.0999999999999996).
const EPS = 1e-9;

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

function stats(values) {
  const v = values.filter(isNum).sort((a, b) => a - b);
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

function checkReplay(r) {
  const name = r.file || `${r.flow}-${r.rep}`;
  if (r.schema !== SCHEMA) throw new Error(`${name}: replay schema ${r.schema}, expected ${SCHEMA}`);
  if (r.kind !== 'replay') throw new Error(`${name}: kind ${r.kind}, expected replay`);
}

function groupReplays(replays) {
  const byFlow = new Map();
  for (const r of replays) {
    if (!byFlow.has(r.flow)) byFlow.set(r.flow, []);
    byFlow.get(r.flow).push(r);
  }
  const out = {};
  for (const flow of [...byFlow.keys()].sort()) {
    const rs = byFlow.get(flow);
    out[flow] = { n: rs.length, passed: rs.filter((r) => r.passed === true).length, replay_s: stats(rs.map((r) => r.replay_s)) };
  }
  return out;
}

const ceilAtLeast1 = (x) => Math.max(1, Math.ceil(x - EPS));

// One authoring agent run then agent-free replays, against one agent run per
// run on the raw arm (see the header for every field).
function breakEven(glight, raw, replay) {
  const authoring = glight.cost_usd.median;
  const perRun = raw.cost_usd.median;
  const costKnown = isNum(authoring) && isNum(perRun);
  const g = glight.agent_s.median;
  const w = raw.agent_s.median;
  const r = replay ? replay.replay_s.median : null;
  const timeKnown = isNum(g) && isNum(w) && isNum(r) && r < w;
  return {
    authoring_cost_usd: authoring,
    raw_cost_usd_per_run: perRun,
    replay_cost_usd: 0,
    cost_runs: costKnown && perRun > 0 ? ceilAtLeast1(authoring / perRun) : null,
    cumulative_cost_usd: CUMULATIVE_RUNS.map((k) => ({
      runs: k,
      glight: costKnown ? authoring : null,
      raw: costKnown ? k * perRun : null,
    })),
    glight_agent_s: g,
    raw_agent_s: w,
    replay_s: r,
    // g + (k-1)r <= kw  <=>  k >= (g - r) / (w - r), with w > r.
    time_runs: timeKnown ? ceilAtLeast1((g - r) / (w - r)) : null,
  };
}

function aggregate(runs, replays = []) {
  runs.forEach(check);
  replays.forEach(checkReplay);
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
  const replaysByFlow = groupReplays(replays);
  const breakEvenByFlow = {};
  for (const flow of [...new Set(runs.map((r) => r.flow))].sort()) {
    const glight = groups[`glight/${flow}`];
    const raw = groups[`raw/${flow}`];
    if (glight && raw) breakEvenByFlow[flow] = breakEven(glight, raw, replaysByFlow[flow]);
  }
  return {
    model: MODEL,
    glight_versions: distinct(runs.map((r) => r.glight_version)),
    claude_versions: distinct(runs.map((r) => r.claude_version)),
    time_to_first_test: { seconds: ttft, minutes: mapStats(ttft, orNull((s) => s / 60)) },
    groups,
    replays: replaysByFlow,
    break_even: breakEvenByFlow,
  };
}

const dollars = (x) => (x === null ? '–' : `$${x.toFixed(2)}`);
const whole = (x) => (x === null ? '–' : String(Math.round(x)));
const min1 = (x) => (x === null ? '–' : round1(x).toFixed(1));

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
  for (const [flow, r] of Object.entries(summary.replays)) {
    const t = r.replay_s;
    lines.push('');
    lines.push(`Replay (${flow}): ${r.passed}/${r.n} passed, median ${whole(t.median)} s (${whole(t.min)}–${whole(t.max)} s), no model call.`);
  }
  for (const [flow, b] of Object.entries(summary.break_even)) {
    const cost = b.cost_runs === null ? 'no cost break-even (a cost is missing or raw is free)' : `glight costs no more from run ${b.cost_runs}`;
    let time;
    if (b.time_runs !== null) time = `glight takes no longer from run ${b.time_runs}`;
    else if (b.replay_s === null) time = 'no replay measured';
    else time = 'never, a replay is no faster than a raw run';
    lines.push('');
    lines.push(
      `Break-even (${flow}): authoring ${dollars(b.authoring_cost_usd)} once, then $0 per replay, ` +
        `vs ${dollars(b.raw_cost_usd_per_run)} per raw run: ${cost}; time: ${time}.`,
    );
  }
  return lines.join('\n') + '\n';
}

// Every *.json in dir, parsed, sorted by file name, each with its `file`.
// exclude drops a name: a suffix string or a predicate. optional: a missing
// dir reads as [] instead of throwing.
function readJsonDir(dir, { exclude = null, optional = false } = {}) {
  if (optional && !fs.existsSync(dir)) return [];
  const excluded = typeof exclude === 'string' ? (f) => f.endsWith(exclude) : exclude || (() => false);
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !excluded(f))
    .sort()
    .map((f) => ({ ...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), file: f }));
}

const readRuns = (outDir) => readJsonDir(path.join(outDir, 'runs'), { exclude: SCENARIO_SUFFIX });
const readReplays = (outDir) => readJsonDir(path.join(outDir, 'replays'), { optional: true });

function main(argv) {
  const outDir = argv[0];
  if (!outDir) {
    process.stderr.write('usage: node aggregate.js <out-dir>\n');
    return 64;
  }
  let summary;
  try {
    summary = aggregate(readRuns(outDir), readReplays(outDir));
  } catch (err) {
    process.stderr.write(`aggregate: ${err.message}\n`);
    return 1;
  }
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'summary.md'), renderMarkdown(summary));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { aggregate, renderMarkdown, readJsonDir, readRuns, readReplays, stats, totalTokens, main };
