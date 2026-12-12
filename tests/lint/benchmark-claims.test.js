'use strict';

// The benchmark's figures in prose (#524). The time-to-first-test figure is
// quoted on the README, the Quick Start, the installation page and the docs
// home, and the benchmark page tabulates every run. Each is typed by hand, so
// each can drift from the measurement. This guard reads the measurement
// itself: the results directory the benchmark page links to, its
// summary.json (aggregate.js's output), its run files and its replay files.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');

const PAGE_REL = 'docs/case-studies/benchmark.md';
const PAGE = fs.readFileSync(path.join(REPO_ROOT, PAGE_REL), 'utf8');

// The one results directory the page cites, e.g. results/2026-12-12.
function citedResultsDir(page) {
  const dirs = new Set();
  const re = /case-study\/benchmark\/(results\/\d{4}-\d{2}-\d{2})\//g;
  let m;
  while ((m = re.exec(page)) !== null) dirs.add(m[1]);
  if (dirs.size !== 1) throw new Error(`${PAGE_REL} must cite exactly one results directory, found: ${[...dirs].join(', ') || 'none'}`);
  return path.join('case-study/benchmark', [...dirs][0]);
}

const RESULTS_REL = citedResultsDir(PAGE);
const SUMMARY = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, RESULTS_REL, 'summary.json'), 'utf8'));
const RUNS_DIR = path.join(REPO_ROOT, RESULTS_REL, 'runs');
const RUNS = fs.readdirSync(RUNS_DIR)
  .filter((f) => f.endsWith('.json') && !f.endsWith('.scenario.json'))
  .map((f) => ({ file: f, ...JSON.parse(fs.readFileSync(path.join(RUNS_DIR, f), 'utf8')) }));

const TTFT_MIN = SUMMARY.time_to_first_test.minutes;
const minutes = (v) => `${v.toFixed(1)} minutes`;
const thousands = (n) => n.toLocaleString('en-US');
const totalTokens = (u) => u.input_tokens + u.output_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens;

// Pages that quote the time-to-first-test figure, and the link each must
// carry to the page that explains it.
const QUOTERS = [
  { file: 'README.md', link: 'https://sh3lan93.github.io/glight/case-studies/benchmark/' },
  { file: 'docs/getting-started/quick-start.md', link: '../case-studies/benchmark.md' },
  { file: 'docs/getting-started/installation.md', link: '../case-studies/benchmark.md' },
  { file: 'docs/index.md', link: 'case-studies/benchmark.md' },
];

describe('benchmark figures match the measurement', () => {
  test('summary.json is the aggregate of the run files beside it', () => {
    const { aggregate, readReplays } = require('../../case-study/benchmark/aggregate.js');
    const replays = readReplays(path.join(REPO_ROOT, RESULTS_REL));
    const fresh = JSON.parse(JSON.stringify(aggregate(RUNS.map(({ file: _file, ...run }) => run), replays)));
    expect(fresh).toEqual(SUMMARY);
  });

  test.each(QUOTERS)('$file quotes the measured median and links the benchmark', ({ file, link }) => {
    const text = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    expect(text).toContain(minutes(TTFT_MIN.median));
    expect(text).toContain(`(${link})`);
    expect(text).not.toMatch(/\b5 minutes\b/);
  });

  test('the page states the median and range of time to first test', () => {
    const range = `(${TTFT_MIN.min.toFixed(1)} to ${TTFT_MIN.max.toFixed(1)})`;
    expect(PAGE).toContain(`median of\n${minutes(TTFT_MIN.median)}** ${range}`);
    expect(PAGE).toContain(`**Median ${minutes(TTFT_MIN.median)}** ${range}`);
  });

  test.each(RUNS.map((r) => [r.file, r]))('the page lists %s with its cost, tokens and turns', (_file, run) => {
    const row = PAGE.split('\n').find((line) =>
      line.startsWith('| ')
      && line.includes(`$${run.agent.total_cost_usd.toFixed(3)}`)
      && line.includes(thousands(totalTokens(run.agent.usage))));
    expect(row).toBeDefined();
    expect(row).toContain(`| ${run.agent.num_turns} |`);
    expect(row).toContain(`${run.timings_s.agent.toFixed(1)} s`);
  });

  test.each(Object.values(SUMMARY.groups).map((g) => [`${g.arm}/${g.flow}`, g]))('the results table carries the %s medians', (_k, g) => {
    const dollars = (v) => `$${v.toFixed(2)}`;
    const row = PAGE.split('\n').find((line) =>
      line.startsWith('| ')
      && line.includes(`${g.passed}/${g.n}`)
      && line.includes(`${dollars(g.cost_usd.median)} (${dollars(g.cost_usd.min)}–${dollars(g.cost_usd.max)})`)
      && line.includes(`${thousands(g.total_tokens.median)} (${thousands(g.total_tokens.min)}–${thousands(g.total_tokens.max)})`));
    expect(row).toBeDefined();
    expect(row).toContain(`| ${thousands(g.output_tokens.median)} |`);
    expect(row).toContain(`${Math.round(g.agent_s.median)} s (${Math.round(g.agent_s.min)}–${Math.round(g.agent_s.max)})`);
    expect(row).toContain(`| ${g.num_turns.median} |`);
  });
});
