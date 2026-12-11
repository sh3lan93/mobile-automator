'use strict';

// case-study/benchmark/aggregate.js folds the #524 run files (one per
// arm x flow x rep, written by bench.mjs) into summary.json and summary.md.
// Runs are built here in the shape bench.mjs writes.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '../../../case-study/benchmark/aggregate.js');
const { aggregate, renderMarkdown, readRuns, stats } = require(SCRIPT);

let n = 0;
function run(over = {}) {
  const { cost = 1, tokens = [100, 50, 10, 40], turns = 5, agent = 60, firstGreen = null, ...rest } = over;
  n += 1;
  return {
    schema: 1,
    arm: 'glight',
    flow: 'watchlist',
    rep: n,
    model: 'claude-sonnet-5-5',
    claude_version: '3.0.0',
    glight_version: '2.3.0',
    mobile_mcp_version: null,
    timings_s: { install: 10, init: 1, setup: 1, agent, replay: 20, first_green: firstGreen },
    agent: {
      subtype: 'success', is_error: false, total_cost_usd: cost, num_turns: turns,
      usage: { input_tokens: tokens[0], output_tokens: tokens[1], cache_creation_input_tokens: tokens[2], cache_read_input_tokens: tokens[3] },
    },
    budget_capped: false,
    outcome: { passed: true, replay_exit: 0, verdict: null },
    aborted: null,
    ...rest,
  };
}

describe('stats', () => {
  test('odd count median, min, max', () => {
    expect(stats([3, 1, 2])).toEqual({ median: 2, min: 1, max: 3 });
  });
  test('even count median is the mean of the middle two', () => {
    expect(stats([4, 1, 3, 2])).toEqual({ median: 2.5, min: 1, max: 4 });
  });
  test('nulls are ignored; no values gives nulls', () => {
    expect(stats([null, 5, undefined])).toEqual({ median: 5, min: 5, max: 5 });
    expect(stats([null])).toEqual({ median: null, min: null, max: null });
  });
});

describe('aggregate', () => {
  test('groups by arm/flow and computes per-group stats', () => {
    const runs = [
      run({ cost: 1, agent: 60, turns: 4, firstGreen: 300 }),
      run({ cost: 3, agent: 120, turns: 6, firstGreen: 500 }),
      run({ cost: 2, agent: 90, turns: 5, firstGreen: null, outcome: { passed: false, replay_exit: 1, verdict: null } }),
      run({ arm: 'raw', glight_version: null, mobile_mcp_version: '1.0.21', cost: 4, outcome: { passed: true, replay_exit: null, verdict: 'pass' } }),
    ];
    const s = aggregate(runs);
    expect(s.model).toBe('claude-sonnet-5-5');
    expect(Object.keys(s.groups).sort()).toEqual(['glight/watchlist', 'raw/watchlist']);
    const g = s.groups['glight/watchlist'];
    expect(g).toMatchObject({ arm: 'glight', flow: 'watchlist', n: 3, passed: 2, capped: 0, aborted: 0 });
    expect(g.cost_usd).toEqual({ median: 2, min: 1, max: 3 });
    expect(g.total_tokens).toEqual({ median: 200, min: 200, max: 200 });
    expect(g.output_tokens).toEqual({ median: 50, min: 50, max: 50 });
    expect(g.agent_s).toEqual({ median: 90, min: 60, max: 120 });
    expect(g.num_turns).toEqual({ median: 5, min: 4, max: 6 });
    // null first_green is ignored, even count -> mean of the two
    expect(g.first_green_s).toEqual({ median: 400, min: 300, max: 500 });
    expect(s.groups['raw/watchlist'].first_green_s).toBeUndefined();
    expect(s.glight_versions).toEqual(['2.3.0']);
    expect(s.claude_versions).toEqual(['3.0.0']);
  });

  test('capped and aborted runs are counted, not dropped', () => {
    const s = aggregate([
      run({ cost: 5, budget_capped: true, outcome: { passed: false, replay_exit: null, verdict: null } }),
      run({ cost: null, aborted: 'isolation: unexpected MCP server "github"', outcome: { passed: false, replay_exit: null, verdict: null }, agent: null }),
      run({ cost: 1 }),
    ]);
    const g = s.groups['glight/watchlist'];
    expect(g).toMatchObject({ n: 3, passed: 1, capped: 1, aborted: 1 });
    expect(g.cost_usd).toEqual({ median: 3, min: 1, max: 5 });
  });

  test('time_to_first_test comes from glight/watchlist, in seconds and minutes', () => {
    const s = aggregate([run({ firstGreen: 300 }), run({ firstGreen: 420 }), run({ firstGreen: 360 })]);
    expect(s.time_to_first_test.seconds).toEqual({ median: 360, min: 300, max: 420 });
    expect(s.time_to_first_test.minutes).toEqual({ median: 6, min: 5, max: 7 });
    expect(aggregate([run({ flow: 'notesnook', firstGreen: 99 })]).time_to_first_test.seconds)
      .toEqual({ median: null, min: null, max: null });
  });

  test('a run from another model or schema throws naming the file', () => {
    expect(() => aggregate([{ ...run(), model: 'claude-opus-5-5', file: 'glight-watchlist-1.json' }]))
      .toThrow(/glight-watchlist-1\.json.*claude-opus-5-5/);
    expect(() => aggregate([{ ...run(), schema: 2, file: 'raw-watchlist-2.json' }])).toThrow(/raw-watchlist-2\.json/);
  });
});

describe('renderMarkdown', () => {
  test('one row per group with rounded values and a time-to-first-test line', () => {
    const s = aggregate([
      run({ cost: 1.234, agent: 61.4, firstGreen: 336 }),
      run({ cost: 2.346, agent: 90.6, firstGreen: 400 }),
      run({ arm: 'raw', cost: 0.5 }),
    ]);
    const md = renderMarkdown(s);
    const rows = md.split('\n').filter((l) => /^\| (glight|raw) /.test(l));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/^\| glight \| watchlist \| 2\/2 \| \$1\.79 \(\$1\.23–\$2\.35\) \| 200 \| 76 s \| 5 \|$/);
    expect(md).toMatch(/Time to first test: median 6\.1 min \(5\.6–6\.7 min\)/);
  });
  test('no first-green value says so', () => {
    expect(renderMarkdown(aggregate([run({ arm: 'raw' })]))).toMatch(/Time to first test: no green run/);
  });
});

describe('main', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-agg-'));
    fs.mkdirSync(path.join(dir, 'runs'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('reads runs/*.json but not *.scenario.json and writes both summaries', () => {
    fs.writeFileSync(path.join(dir, 'runs', 'glight-watchlist-1.json'), JSON.stringify(run({ firstGreen: 300 })));
    fs.writeFileSync(path.join(dir, 'runs', 'glight-watchlist-1.scenario.json'), '{"not":"a run"}');
    expect(readRuns(dir)).toHaveLength(1);
    const res = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    const summary = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    expect(summary.groups['glight/watchlist'].n).toBe(1);
    expect(fs.readFileSync(path.join(dir, 'summary.md'), 'utf8')).toMatch(/\| glight \| watchlist \|/);
  });

  test('wrong model exits non-zero naming the file; no args is usage', () => {
    fs.writeFileSync(path.join(dir, 'runs', 'raw-watchlist-1.json'), JSON.stringify(run({ model: 'other' })));
    const res = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/raw-watchlist-1\.json/);
    expect(spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' }).status).toBe(64);
  });
});
