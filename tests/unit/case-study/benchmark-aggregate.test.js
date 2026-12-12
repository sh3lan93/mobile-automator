'use strict';

// case-study/benchmark/aggregate.js folds the #524 run files (one per
// arm x flow x rep, written by bench.mjs) into summary.json and summary.md.
// Runs are built here in the shape bench.mjs writes.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '../../../case-study/benchmark/aggregate.js');
const { aggregate, renderMarkdown, readJsonDir, readRuns, readReplays, stats } = require(SCRIPT);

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

let m = 0;
function replay(over = {}) {
  m += 1;
  return {
    schema: 1, kind: 'replay', flow: 'watchlist', rep: m, source_run: `glight-watchlist-${m}.json`,
    started_at: '2026-12-12T10:00:00.000Z', glight_version: '2.0.1', mobile_mcp_version: '1.0.21',
    device: { serial: 'emulator-5554', glight_id: 'Pixel_9_Pro', api_level: 36, model: 'm' },
    replay_s: 20, exit_code: 0, envelope_ok: true, run_status: 'passed', passed: true,
    ...over,
  };
}

describe('replays', () => {
  test('no replays gives an empty object', () => {
    expect(aggregate([run()]).replays).toEqual({});
    expect(aggregate([run()], []).replays).toEqual({});
  });

  test('grouped by flow with n, passed and replay_s stats', () => {
    const s = aggregate([run()], [
      replay({ replay_s: 22 }),
      replay({ replay_s: 18, exit_code: 6, passed: false, run_status: 'failed' }),
      replay({ replay_s: 20 }),
      replay({ flow: 'notesnook', replay_s: 30 }),
    ]);
    expect(Object.keys(s.replays)).toEqual(['notesnook', 'watchlist']);
    expect(s.replays.watchlist).toEqual({ n: 3, passed: 2, replay_s: { median: 20, min: 18, max: 22 } });
    expect(s.replays.notesnook).toEqual({ n: 1, passed: 1, replay_s: { median: 30, min: 30, max: 30 } });
  });

  test('a replay without schema 1 or kind replay throws naming the file', () => {
    expect(() => aggregate([run()], [{ ...replay(), schema: 2, file: 'watchlist-1.json' }])).toThrow(/watchlist-1\.json.*schema/);
    expect(() => aggregate([run()], [{ ...replay(), kind: 'run', file: 'watchlist-2.json' }])).toThrow(/watchlist-2\.json.*kind/);
  });
});

describe('break_even', () => {
  const groups = (glightCost, rawCost, glightAgent = 96, rawAgent = 33) => [
    run({ cost: glightCost, agent: glightAgent }),
    run({ arm: 'raw', cost: rawCost, agent: rawAgent }),
  ];

  test('only for a flow with both a glight and a raw group', () => {
    expect(aggregate([run(), run({ flow: 'notesnook' })]).break_even).toEqual({});
    expect(Object.keys(aggregate([...groups(1, 1), run({ flow: 'notesnook' })]).break_even)).toEqual(['watchlist']);
  });

  test('cost: authoring once, replays free, against raw every run', () => {
    const b = aggregate(groups(0.143, 0.088), [replay({ replay_s: 20 })]).break_even.watchlist;
    expect(b).toMatchObject({ authoring_cost_usd: 0.143, raw_cost_usd_per_run: 0.088, replay_cost_usd: 0, cost_runs: 2 });
    expect(b.cumulative_cost_usd).toEqual([
      { runs: 1, glight: 0.143, raw: 0.088 },
      { runs: 2, glight: 0.143, raw: 0.176 },
      { runs: 3, glight: 0.143, raw: 0.264 },
      { runs: 10, glight: 0.143, raw: 0.88 },
    ].map((r) => ({ ...r, raw: expect.closeTo(r.raw, 10) })));
  });

  test('cost_runs is the ceiling of authoring over raw, at least 1', () => {
    expect(aggregate(groups(0.1, 0.1)).break_even.watchlist.cost_runs).toBe(1);
    expect(aggregate(groups(0.3, 0.1)).break_even.watchlist.cost_runs).toBe(3);
    expect(aggregate(groups(0.05, 0.1)).break_even.watchlist.cost_runs).toBe(1);
    expect(aggregate(groups(0.31, 0.1)).break_even.watchlist.cost_runs).toBe(4);
    // 0.07 / 0.01 is 7.000000000000001 in floats, and 7 * 0.01 >= 0.07: 7, not 8
    expect(aggregate(groups(0.07, 0.01)).break_even.watchlist.cost_runs).toBe(7);
    // free authoring still breaks even at run 1, never run 0
    expect(aggregate(groups(0, 0.1)).break_even.watchlist.cost_runs).toBe(1);
  });

  test('cost_runs is null when a cost is missing or raw is free', () => {
    expect(aggregate(groups(0.1, 0)).break_even.watchlist.cost_runs).toBeNull();
    expect(aggregate(groups(null, 0.1)).break_even.watchlist.cost_runs).toBeNull();
  });

  test('time_runs: glight agent + (k-1) replays <= k raw agent passes', () => {
    // 96 + (k-1)*20 <= 33k  ->  k >= 76/13 = 5.85 -> 6
    const b = aggregate(groups(1, 1, 96, 33), [replay({ replay_s: 20 })]).break_even.watchlist;
    expect(b).toMatchObject({ glight_agent_s: 96, raw_agent_s: 33, replay_s: 20, time_runs: 6 });
    // exact boundary: 60 + (k-1)*10 <= 30k -> k >= 2.5 -> 3; 70 + 2*10 = 90 = 3*30
    expect(aggregate(groups(1, 1, 70, 30), [replay({ replay_s: 10 })]).break_even.watchlist.time_runs).toBe(3);
    // glight faster from the first run
    expect(aggregate(groups(1, 1, 20, 30), [replay({ replay_s: 10 })]).break_even.watchlist.time_runs).toBe(1);
    // authoring no slower than a replay: run 1, never run 0
    expect(aggregate(groups(1, 1, 10, 30), [replay({ replay_s: 10 })]).break_even.watchlist.time_runs).toBe(1);
  });

  test('time_runs is null with no replays, or a replay no faster than a raw pass', () => {
    expect(aggregate(groups(1, 1, 96, 33)).break_even.watchlist).toMatchObject({ replay_s: null, time_runs: null });
    expect(aggregate(groups(1, 1, 96, 33), [replay({ replay_s: 33 })]).break_even.watchlist.time_runs).toBeNull();
    expect(aggregate(groups(1, 1, 96, 33), [replay({ replay_s: 40 })]).break_even.watchlist.time_runs).toBeNull();
    expect(aggregate(groups(1, 1, 96, 33), [replay({ flow: 'notesnook', replay_s: 5 })]).break_even.watchlist.time_runs).toBeNull();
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
  test('a replay line and a break-even line per flow', () => {
    const md = renderMarkdown(aggregate([
      run({ cost: 0.143, agent: 96 }),
      run({ arm: 'raw', cost: 0.088, agent: 33 }),
    ], [replay({ replay_s: 19.6 }), replay({ replay_s: 20.4, exit_code: 6, passed: false })]));
    expect(md).toMatch(/^Replay \(watchlist\): 1\/2 passed, median 20 s \(20–20 s\), no model call\.$/m);
    expect(md).toMatch(/^Break-even \(watchlist\): authoring \$0\.14 once, then \$0 per replay, vs \$0\.09 per raw run: glight costs no more from run 2; .*from run 6\.$/m);
  });

  test('break-even line says when no replay was measured or the time never breaks even', () => {
    const noReplay = renderMarkdown(aggregate([run({ cost: 0.2 }), run({ arm: 'raw', cost: 0.1 })]));
    expect(noReplay).toMatch(/^Break-even \(watchlist\): .*from run 2; time: no replay measured\.$/m);
    expect(noReplay).not.toMatch(/^Replay /m);
    const slow = renderMarkdown(aggregate([run({ agent: 96 }), run({ arm: 'raw', agent: 33 })], [replay({ replay_s: 40 })]));
    expect(slow).toMatch(/time: never, a replay is no faster than a raw run\.$/m);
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

  test('reads replays/*.json into the summary; a missing replays dir is no replays', () => {
    expect(readReplays(dir)).toEqual([]);
    fs.writeFileSync(path.join(dir, 'runs', 'glight-watchlist-1.json'), JSON.stringify(run()));
    fs.mkdirSync(path.join(dir, 'replays'));
    fs.writeFileSync(path.join(dir, 'replays', 'watchlist-1.json'), JSON.stringify(replay({ replay_s: 12 })));
    expect(readReplays(dir).map((r) => r.file)).toEqual(['watchlist-1.json']);
    const res = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    const summary = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    expect(summary.replays.watchlist.replay_s.median).toBe(12);
  });

  test('readJsonDir: *.json sorted by name with file attached; exclude by suffix or predicate; optional dir', () => {
    const d = path.join(dir, 'j');
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'b.json'), '{"v":2}');
    fs.writeFileSync(path.join(d, 'a.json'), '{"v":1}');
    fs.writeFileSync(path.join(d, 'a.scenario.json'), '{"v":3}');
    fs.writeFileSync(path.join(d, 'notes.txt'), 'x');
    expect(readJsonDir(d)).toEqual([
      { v: 1, file: 'a.json' },
      { v: 3, file: 'a.scenario.json' },
      { v: 2, file: 'b.json' },
    ]);
    expect(readJsonDir(d, { exclude: '.scenario.json' }).map((r) => r.file)).toEqual(['a.json', 'b.json']);
    expect(readJsonDir(d, { exclude: (f) => f.startsWith('b') }).map((r) => r.file)).toEqual(['a.json', 'a.scenario.json']);
    const missing = path.join(dir, 'missing');
    expect(readJsonDir(missing, { optional: true })).toEqual([]);
    expect(() => readJsonDir(missing)).toThrow(/ENOENT/);
  });

  test('a bad replay file exits 1 naming it', () => {
    fs.writeFileSync(path.join(dir, 'runs', 'glight-watchlist-1.json'), JSON.stringify(run()));
    fs.mkdirSync(path.join(dir, 'replays'));
    fs.writeFileSync(path.join(dir, 'replays', 'watchlist-1.json'), JSON.stringify(replay({ kind: 'nope' })));
    const res = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    expect(res.status).toBe(1);
    expect(res.stderr).toMatch(/watchlist-1\.json/);
  });

  test('wrong model exits non-zero naming the file; no args is usage', () => {
    fs.writeFileSync(path.join(dir, 'runs', 'raw-watchlist-1.json'), JSON.stringify(run({ model: 'other' })));
    const res = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/raw-watchlist-1\.json/);
    expect(spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' }).status).toBe(64);
  });
});
