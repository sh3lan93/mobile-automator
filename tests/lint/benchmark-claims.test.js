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
const { requireSection } = require('./markdown');
const yaml = require('js-yaml');
const { aggregate, readRuns, readReplays, readRepeatReplays, totalTokens } = require('../../case-study/benchmark/aggregate.js');
const {
  flowFileName, maestroFlowPath, REPEAT_REPLAYS_DIR, REPEAT_TIMEOUT_S, REPEAT_PLAN, REPEAT_HANG_SUFFIX, parsePlan, repeatReplayFileName,
} = require('../../case-study/benchmark/lib.js');
const { keepAwake } = require('../../case-study/benchmark/harness.js');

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
// aggregate.js's own reader; each run carries its file name in `file`.
const RUNS = readRuns(path.join(REPO_ROOT, RESULTS_REL));

const TTFT_MIN = SUMMARY.time_to_first_test.minutes;
const minutes = (v) => `${v.toFixed(1)} minutes`;
const thousands = (n) => n.toLocaleString('en-US');
const dollars = (v) => `$${v.toFixed(2)}`;
const WORD = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 20: 'twenty' };
// Prose as one line: a phrase that wraps at a line break still matches.
const flat = (text) => text.replace(/\s+/g, ' ');

// The head-to-head's groups, shared by every block that quotes them.
const GLIGHT = SUMMARY.groups['glight/watchlist'];
const RAW = SUMMARY.groups['raw/watchlist'];
const REPLAY = SUMMARY.replays['glight/watchlist'];
const BREAK_EVEN = SUMMARY.break_even['glight/watchlist'];
// #528: the Maestro MCP arm, on the same flow.
const MAESTRO = SUMMARY.groups['maestro/watchlist'];
const MAESTRO_REPLAY = SUMMARY.replays['maestro/watchlist'];
const MAESTRO_BREAK_EVEN = SUMMARY.break_even['maestro/watchlist'];
const MAESTRO_RUNS = RUNS.filter((r) => r.arm === 'maestro');
const GLIGHT_WATCHLIST_RUNS = RUNS.filter((r) => r.arm === 'glight' && r.flow === 'watchlist');
const seconds = (v) => Math.round(v);
// "8 to 9", or "9 or 10" when the two are one apart, as the page words a range.
const span = (values, word = 'to') => {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return lo === hi ? `${lo}` : `${lo} ${hi - lo === 1 && word === 'or' ? 'or' : 'to'} ${hi}`;
};
// The one Maestro version the arm ran, read from its run files.
function maestroVersion() {
  const versions = [...new Set(MAESTRO_RUNS.map((r) => r.maestro_version))];
  if (versions.length !== 1) throw new Error(`maestro runs must share one maestro_version, found: ${versions.join(', ')}`);
  return versions[0];
}
// Each Maestro run's saved flow: its top-level commands, by name.
const VISIBILITY = new Set(['assertVisible', 'assertNotVisible', 'extendedWaitUntil']);
function maestroFlows() {
  return MAESTRO_RUNS.map((run) => {
    const text = fs.readFileSync(path.join(REPO_ROOT, RESULTS_REL, 'runs', flowFileName(run)), 'utf8');
    const docs = yaml.loadAll(text);
    const commands = docs[docs.length - 1];
    if (!Array.isArray(commands)) throw new Error(`${flowFileName(run)}: no command list`);
    const names = commands.map((c) => (typeof c === 'string' ? c : Object.keys(c)[0]));
    return { file: flowFileName(run), commands, names };
  });
}
// Every key anywhere in a parsed YAML value.
function keysOf(value, out = []) {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { out.push(k); keysOf(v, out); }
  }
  return out;
}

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
    const replays = readReplays(path.join(REPO_ROOT, RESULTS_REL));
    const repeats = readRepeatReplays(path.join(REPO_ROOT, RESULTS_REL));
    const fresh = JSON.parse(JSON.stringify(aggregate(RUNS.map(({ file: _file, ...run }) => run), replays, repeats)));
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
      && line.includes(thousands(totalTokens(run))));
    expect(row).toBeDefined();
    expect(row).toContain(`| ${run.agent.num_turns} |`);
    expect(row).toContain(`${run.timings_s.agent.toFixed(1)} s`);
  });

  test.each(Object.values(SUMMARY.groups).map((g) => [`${g.arm}/${g.flow}`, g]))('the results table carries the %s medians', (_k, g) => {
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

  describe('the head-to-head quotes the summary', () => {
    const section = requireSection(PAGE, '## Head-to-head: Greenlight vs raw mobile-mcp', PAGE_REL);
    const intro = PAGE.slice(0, PAGE.indexOf('## Method'));

    test('the single-run medians, plainly', () => {
      expect(section).toContain(`**${Math.round(RAW.agent_s.median)} seconds for ${dollars(RAW.cost_usd.median)}**`);
      expect(section).toContain(`**${Math.round(GLIGHT.agent_s.median)} seconds and ${dollars(GLIGHT.cost_usd.median)}**`);
      expect(section).toContain(`| Cost (median) | ${dollars(GLIGHT.cost_usd.median)} | ${dollars(RAW.cost_usd.median)} |`);
      expect(section).toContain(`| Agent time (median) | ${Math.round(GLIGHT.agent_s.median)} s | ${Math.round(RAW.agent_s.median)} s |`);
      expect(section).toContain(`| Passed | ${GLIGHT.passed}/${GLIGHT.n} | ${RAW.passed}/${RAW.n} |`);
      // "about three times faster" holds only while the ratio rounds to 3.
      expect(Math.round(GLIGHT.agent_s.median / RAW.agent_s.median)).toBe(3);
    });

    test('the cumulative cost table and the cost break-even', () => {
      for (const { runs, authoring: g, raw: r } of BREAK_EVEN.cumulative_cost_usd) {
        expect(section).toContain(`| ${runs} | ${dollars(g)} | ${dollars(r)} |`);
      }
      expect(section).toContain(`break-even is at **run ${WORD[BREAK_EVEN.cost_runs]}**`);
    });

    test('the agent-free replay time and the time break-even', () => {
      const s = REPLAY.replay_s;
      expect(REPLAY.passed).toBe(REPLAY.n);
      expect(section).toContain(`**median of ${Math.round(s.median)} seconds** (${Math.round(s.min)} to ${Math.round(s.max)})`);
      expect(section).toContain(`(${Math.round(BREAK_EVEN.authoring_agent_s)} seconds once, then ${Math.round(BREAK_EVEN.replay_s)} seconds per\nreplay, against ${Math.round(BREAK_EVEN.raw_agent_s)} seconds per raw run)`);
      expect(section).toContain(`**run ${WORD[BREAK_EVEN.time_runs]}**`);
    });

    test('the intro repeats the single-run result and the replay', () => {
      expect(intro).toContain(`cheaper (${dollars(RAW.cost_usd.median)}) and about three times faster (${Math.round(RAW.agent_s.median)} seconds)`);
      expect(intro).toContain(`replays green in ${Math.round(REPLAY.replay_s.median)} seconds`);
      expect(intro).toContain('from the second run of the\nflow on');
      expect(BREAK_EVEN.cost_runs).toBe(2);
    });
  });
  // #528: the Maestro MCP arm on the benchmark page, from the same summary,
  // run files and replay files.
  describe('the Maestro MCP arm quotes the summary', () => {
    const intro = () => flat(PAGE.slice(0, PAGE.indexOf('## Method')));
    const minutesOf = (s) => minutes(s / 60);

    test('the intro counts every run, names the Maestro version and restates the comparison', () => {
      const text = intro();
      expect(RUNS.every((r) => r.outcome.passed)).toBe(true);
      expect(text).toContain(`Every one of the ${RUNS.length} measured runs, on all three arms, ended green`);
      expect(text).toContain(`Maestro ${maestroVersion()}`);
      expect(text).toContain(`cheaper to author (${dollars(MAESTRO.cost_usd.median)} against ${dollars(GLIGHT.cost_usd.median)})`);
      expect(minutesOf(MAESTRO.first_green_s.median)).toBe(minutes(TTFT_MIN.median));
      expect(text).toContain(`Time to first test was the same, ${minutes(TTFT_MIN.median)} each`);
      expect(text).toContain(`about twice as fast (${seconds(REPLAY.replay_s.median)} seconds against ${seconds(MAESTRO_REPLAY.replay_s.median)})`);
    });

    test('the method names the pinned version and the saved flow path', () => {
      const method = flat(requireSection(PAGE, '## Method', PAGE_REL));
      expect(method).toContain(`Maestro ${maestroVersion()}'s own MCP server (\`maestro mcp\`)`);
      expect(method).toContain(`\`${maestroFlowPath('watchlist')}\``);
    });

    test('the results describe the saved flows as they are', () => {
      const flows = maestroFlows();
      const results = flat(requireSection(PAGE, '## Results', PAGE_REL));
      const counts = flows.map((f) => f.names.length);
      const checks = flows.map((f) => f.names.filter((n) => VISIBILITY.has(n)).length);
      expect(results).toContain(`${span(counts, 'or')} commands, ${span(checks, 'or')} of them visibility checks or waits`);
      // "on-screen text, with no ids and no coordinates"
      for (const f of flows) {
        expect([f.file, keysOf(f.commands).filter((k) => k === 'id' || k === 'point')]).toEqual([f.file, []]);
      }
      expect(results).toContain('Every selector is on-screen text, with no ids and no coordinates');
    });

    describe('Greenlight vs Maestro MCP', () => {
      const section = () => requireSection(PAGE, '## Greenlight vs Maestro MCP', PAGE_REL);

      test('the table of medians', () => {
        const s = section();
        const row = (label, g, m) => expect(s).toContain(`| ${label} | ${g} | ${m} |`);
        row('Cost', dollars(GLIGHT.cost_usd.median), dollars(MAESTRO.cost_usd.median));
        row('Tokens', thousands(GLIGHT.total_tokens.median), thousands(MAESTRO.total_tokens.median));
        row('Output tokens', thousands(GLIGHT.output_tokens.median), thousands(MAESTRO.output_tokens.median));
        row('Turns', GLIGHT.num_turns.median, MAESTRO.num_turns.median);
        row('Agent time', `${seconds(GLIGHT.agent_s.median)} s`, `${seconds(MAESTRO.agent_s.median)} s`);
        row('Time to first test', minutes(TTFT_MIN.median), minutesOf(MAESTRO.first_green_s.median));
        row('Agent-free replay', `${seconds(REPLAY.replay_s.median)} s`, `${seconds(MAESTRO_REPLAY.replay_s.median)} s`);
        row('Passed', `${GLIGHT.passed}/${GLIGHT.n}`, `${MAESTRO.passed}/${MAESTRO.n}`);
      });

      test('the prose states each figure plainly', () => {
        const s = flat(section());
        const gap = GLIGHT.cost_usd.median - MAESTRO.cost_usd.median;
        expect(gap).toBeGreaterThan(0);
        expect(s).toContain(`Maestro MCP was cheaper to author: a median of ${dollars(MAESTRO.cost_usd.median)} against ${dollars(GLIGHT.cost_usd.median)}, under ${Math.ceil(gap * 100)} cents less per test`);
        expect(MAESTRO.total_tokens.median).toBeLessThan(GLIGHT.total_tokens.median);
        expect(MAESTRO.output_tokens.median).toBeLessThan(GLIGHT.output_tokens.median);
        expect(s).toContain(`fewer turns (${MAESTRO.num_turns.median} against ${GLIGHT.num_turns.median})`);
        expect(s).toContain(`Agent time (${seconds(MAESTRO.agent_s.median)} seconds against ${seconds(GLIGHT.agent_s.median)}) and time to first test (${minutes(TTFT_MIN.median)} each) were a tie`);
        // "about twice as fast" holds only while the ratio rounds to 2.
        expect(Math.round(MAESTRO_REPLAY.replay_s.median / REPLAY.replay_s.median)).toBe(2);
        expect(s).toContain(`about twice as fast: a median of ${seconds(REPLAY.replay_s.median)} seconds against ${seconds(MAESTRO_REPLAY.replay_s.median)}`);
        expect(s).toContain(`Both arms passed ${MAESTRO.passed}/${MAESTRO.n}`);
        expect(GLIGHT.passed).toBe(GLIGHT.n);
      });

      test('the comparison with raw mobile-mcp follows break_even', () => {
        const s = flat(section());
        expect(MAESTRO_BREAK_EVEN.cost_runs).toBe(BREAK_EVEN.cost_runs);
        expect(s).toContain(`both arms have cost less from run ${WORD[MAESTRO_BREAK_EVEN.cost_runs]} on`);
        const at = (be) => be.cumulative_cost_usd.find((c) => c.runs === be.cost_runs);
        expect(s).toContain(`${WORD[MAESTRO_BREAK_EVEN.cost_runs]} raw runs cost ${dollars(at(MAESTRO_BREAK_EVEN).raw)}, against ${dollars(at(MAESTRO_BREAK_EVEN).authoring)} for Maestro MCP and ${dollars(at(BREAK_EVEN).authoring)} for Greenlight`);
        expect(s).toContain(`Greenlight takes no longer than raw mobile-mcp from run ${WORD[BREAK_EVEN.time_runs]}`);
        expect(MAESTRO_BREAK_EVEN.time_runs).toBeNull();
        expect(MAESTRO_BREAK_EVEN.replay_s).toBeGreaterThanOrEqual(MAESTRO_BREAK_EVEN.raw_agent_s);
        expect(s).toContain(`Maestro MCP never does, because a replay of its flow (${seconds(MAESTRO_BREAK_EVEN.replay_s)} seconds) is no faster than a raw agent run (${seconds(MAESTRO_BREAK_EVEN.raw_agent_s)} seconds)`);
      });

      test('it concludes that cost and time do not decide, and points to the comparison page', () => {
        const s = flat(section());
        expect(s).toContain('With three runs per arm, cost and time do not decide between Greenlight and Maestro MCP');
        expect(s).toContain('(../vs/maestro.md)');
        expect(MAESTRO.n).toBe(3);
      });
    });

    test('the regression section states the Maestro replays', () => {
      const s = flat(requireSection(PAGE, '## As a regression check', PAGE_REL));
      const r = MAESTRO_REPLAY.replay_s;
      expect(s).toContain(`they replayed ${MAESTRO_REPLAY.passed}/${MAESTRO_REPLAY.n}, in a median of ${seconds(r.median)} seconds (${seconds(r.min)} to ${seconds(r.max)})`);
      expect(s).toContain('| Model spend | $0 per run | $0 per run |');
      expect(s).toContain("`maestro test`'s exit code");
    });

    test('time to first test lists each Maestro run and its median', () => {
      const raw = requireSection(PAGE, '## Time to first test', PAGE_REL);
      for (const r of MAESTRO_RUNS) {
        expect(raw).toContain(`| ${r.rep} | ${r.timings_s.install.toFixed(1)} s | ${r.timings_s.first_green.toFixed(1)} s |`);
      }
      const g = MAESTRO.first_green_s;
      const s = flat(raw);
      expect(s).toContain(`Median ${minutesOf(g.median)} (${(g.min / 60).toFixed(1)} to ${(g.max / 60).toFixed(1)}), the same as Greenlight's`);
      expect(s).toContain(`took ${span(MAESTRO_RUNS.map((r) => seconds(r.timings_s.install)))} seconds`);
    });

    test('Greenlight\'s setup steps take about the seconds the page says', () => {
      const setup = GLIGHT_WATCHLIST_RUNS.map((r) => seconds(r.timings_s.init + r.timings_s.setup + r.timings_s.devices_use));
      expect(new Set(setup).size).toBe(1);
      expect(flat(requireSection(PAGE, '## Time to first test', PAGE_REL))).toContain(`\`devices use\` took about ${setup[0]} seconds`);
      expect(flat(requireSection(PAGE, '## Limits', PAGE_REL))).toContain(`\`devices use\`, about ${setup[0]} seconds per run`);
    });

    test('the limits name Java, the missing setup step and the JLine workaround', () => {
      const s = flat(requireSection(PAGE, '## Limits', PAGE_REL));
      expect(s).toContain('Java was preinstalled');
      expect(s).toContain('Maestro has no setup step');
      expect(s).toContain(`every Maestro ${maestroVersion()} command hangs`);
      expect(s).toContain('-Dlibrary.jline.path');
    });
  });

  // #528: the repeat replays, run after the measured set, from summary.json's
  // repeat_replays and the records and README in repeat-replays/.
  describe('the repeat replays quote the summary', () => {
    const REPEAT = SUMMARY.repeat_replays;
    const G = REPEAT['glight/watchlist'];
    const M = REPEAT['maestro/watchlist'];
    const REPEAT_REL = path.join(RESULTS_REL, REPEAT_REPLAYS_DIR);
    const records = () => readRepeatReplays(path.join(REPO_ROOT, RESULTS_REL));
    const readme = () => flat(fs.readFileSync(path.join(REPO_ROOT, REPEAT_REL, 'README.md'), 'utf8'));
    const sub = () => requireSection(PAGE, '### Repeat replays', PAGE_REL);
    const cell = (b) => `${b.passed}/${b.n}, median ${seconds(b.replay_s.median)} s (${seconds(b.replay_s.min)} to ${seconds(b.replay_s.max)})`;

    test('the committed records are REPEAT_PLAN in order, one file per replay', () => {
      // repeat-replay.mjs names each record by its place in the plan, so the
      // directory listing is the order the set ran in; it must be the default
      // plan, step for step (a hung replay's record carries the hang suffix).
      const dir = path.join(REPO_ROOT, REPEAT_REL);
      const listed = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
      const plan = parsePlan(REPEAT_PLAN);
      const expected = plan.map(({ arm, rep }, i) => {
        const base = { n: i + 1, total: plan.length, arm, flow: 'watchlist', rep };
        const hang = repeatReplayFileName({ ...base, hang: true });
        return listed.includes(hang) ? hang : repeatReplayFileName(base);
      });
      expect(listed).toEqual(expected);
      expect(listed.filter((f) => f.endsWith(REPEAT_HANG_SUFFIX))).toHaveLength(G.hangs + M.hangs);
    });

    test('it sits in the regression section and links the records', () => {
      expect(requireSection(PAGE, '## As a regression check', PAGE_REL)).toContain('### Repeat replays');
      expect(sub()).toContain(`(https://github.com/sh3lan93/glight/tree/main/${REPEAT_REL})`);
      expect(Object.keys(REPEAT).sort()).toEqual(['glight/watchlist', 'maestro/watchlist']);
    });

    test('the table has each saved test\'s count and median with range, and the totals', () => {
      const s = sub();
      const reps = [...new Set([...Object.keys(G.by_rep), ...Object.keys(M.by_rep)])].sort();
      for (const rep of reps) expect(s).toContain(`| ${rep} | ${cell(G.by_rep[rep])} | ${cell(M.by_rep[rep])} |`);
      expect(s).toContain(`| All | ${G.passed}/${G.n} | ${M.passed}/${M.n} |`);
    });

    test('the prose states the totals, the hangs, the plan and the timeout', () => {
      const s = flat(sub());
      const total = G.n + G.hangs + M.n + M.hangs;
      expect(s).toContain(`replayed ${total} more times`);
      expect(s).toContain(`Greenlight replayed ${G.passed} of ${G.n} and the Maestro flows ${M.passed} of ${M.n}`);
      expect(G.hangs + M.hangs).toBe(0);
      expect(s).toContain('No replay hung.');
      // "10 rounds on the second saved test of each, then 5 rounds on the first and third"
      for (const g of [G, M]) expect(g.by_rep[3].n).toBe(g.by_rep[1].n);
      expect(s).toContain(`${G.by_rep[2].n} rounds on the second saved test of each, then ${G.by_rep[1].n} rounds on the first and third`);
      expect(M.by_rep[2].n).toBe(G.by_rep[2].n);
      expect(M.by_rep[1].n).toBe(G.by_rep[1].n);
      // The timeout is repeat-replay.mjs's default, lib.REPEAT_TIMEOUT_S, in
      // whole minutes on the page and in the README; no replay came near it.
      const minutesWord = REPEAT_TIMEOUT_S / 60;
      expect(Number.isInteger(minutesWord)).toBe(true);
      expect(s).toContain(`still running after ${minutesWord} minutes`);
      expect(readme()).toContain(`hard timeout of ${minutesWord} minutes`);
      // The harness README states the same default in seconds.
      const harnessReadme = fs.readFileSync(path.join(REPO_ROOT, 'case-study/benchmark/README.md'), 'utf8');
      expect(harnessReadme).toContain(`hard timeout (default ${REPEAT_TIMEOUT_S} s)`);
      for (const r of records().filter((x) => x.kind === 'replay')) expect(r.replay_s).toBeLessThan(REPEAT_TIMEOUT_S);
    });

    test('the one failure is named by its time and saved test, with the storage caveat', () => {
      const failed = records().filter((r) => r.kind === 'replay' && r.passed !== true);
      expect(failed.map((r) => [r.arm, r.rep])).toEqual([['maestro', 3]]);
      const [f] = failed;
      expect(seconds(f.replay_s)).toBe(seconds(M.by_rep[f.rep].replay_s.min));
      const s = flat(sub());
      expect(s).toContain(`The Maestro failure, the ${seconds(f.replay_s)} s in flow ${f.rep}'s range, ran no command of the flow`);
      expect(s).toContain("Maestro's on-device driver failed to start");
      expect(M.n - M.passed).toBe(1);
      expect(s).toContain(`One failure in ${WORD[M.n]} supports no reliability claim either way`);
      // The storage figure is the README's, which records the evidence.
      const storage = /(\d+)% full/.exec(s);
      expect(storage).not.toBeNull();
      expect(readme()).toContain(`/data\` was ${storage[1]}% full`);
      expect(s).toContain('unproven');
      expect(readme()).toContain(`\`${path.basename(f.file)}\``);
    });

    test('the README states the same counts', () => {
      const r = readme();
      const flows = (g) => Object.entries(g.by_rep).map(([rep, b]) => `flow ${rep}: ${b.passed}/${b.n}`).join(', ');
      expect(r).toContain(`Maestro ${M.passed} of ${M.n} (${flows(M)}); Greenlight ${G.passed} of ${G.n}`);
      expect(r).toContain('No hangs');
    });

    test('the limits name the keep-awake guard by the commands it runs', () => {
      const s = flat(requireSection(PAGE, '## Limits', PAGE_REL));
      expect(s).toContain('The host is kept awake');
      const commandOn = (platform) => {
        let cmd = null;
        const spawn = (c) => { cmd = c; return { on() {}, unref() {}, kill() {} }; };
        keepAwake({ platform, pid: 1, spawn, run: () => ({ status: 0 }), warn: () => {} })();
        return cmd;
      };
      expect(s).toContain(`(\`${commandOn('darwin')}\` on macOS, \`${commandOn('linux')}\` on Linux)`);
    });
  });

  // #525: the benchmark page's regression section, from the same summary.
  describe('the regression section quotes the replays', () => {
    // Read in each test, so a missing section fails these tests by name.
    const section = () => flat(requireSection(PAGE, '## As a regression check', PAGE_REL));

    test('it states the agent-free replays and the raw arm\'s spend per run', () => {
      const s = section();
      expect(s).toContain(`replayed ${REPLAY.passed}/${REPLAY.n}`);
      expect(s).toContain(`median of ${Math.round(REPLAY.replay_s.median)} seconds`);
      expect(s).toContain(`${dollars(RAW.cost_usd.median)} per run`);
    });

    test('it names the reports and says plainly what raw mobile-mcp leaves', () => {
      const s = section();
      expect(s).toContain('JUnit');
      expect(s).toContain('HTML');
      expect(s).toContain('Raw mobile-mcp leaves nothing that can run in CI or locally');
    });
  });

  // #525: the raw mobile-mcp comparison page leads with regression checking
  // and quotes the head-to-head from the same summary.
  describe('docs/vs/mobile-mcp.md quotes the summary', () => {
    const VS_REL = 'docs/vs/mobile-mcp.md';
    const vs = () => fs.readFileSync(path.join(REPO_ROOT, VS_REL), 'utf8');
    const REGRESSION = '## A regression check needs something to rerun';
    const MEASURED = '## As measured';

    test('it links the benchmark page', () => {
      expect(vs()).toContain('(../case-studies/benchmark.md');
    });

    test('the regression argument comes before the cost', () => {
      const text = vs();
      requireSection(text, REGRESSION, VS_REL);
      requireSection(text, MEASURED, VS_REL);
      expect(text.indexOf(REGRESSION)).toBeLessThan(text.indexOf(MEASURED));
    });

    test('the single-run medians, the break-even runs and the replay median', () => {
      const measured = flat(requireSection(vs(), MEASURED, VS_REL));
      expect(measured).toContain(`${dollars(RAW.cost_usd.median)} and ${Math.round(RAW.agent_s.median)} s`);
      expect(measured).toContain(`${dollars(GLIGHT.cost_usd.median)} and ${Math.round(GLIGHT.agent_s.median)} s`);
      expect(measured).toContain(`cheaper from run ${WORD[BREAK_EVEN.cost_runs]}`);
      expect(measured).toContain(`no longer in total from run ${WORD[BREAK_EVEN.time_runs]}`);
      expect(measured).toContain(`median of ${Math.round(REPLAY.replay_s.median)} seconds`);
    });
  });

  // #528: the Maestro comparison page's MCP section lists what the server
  // served in the measured runs and quotes the same figures as the benchmark.
  describe('docs/vs/maestro.md quotes the summary', () => {
    const VS_REL = 'docs/vs/maestro.md';
    const mcp = () => flat(requireSection(fs.readFileSync(path.join(REPO_ROOT, VS_REL), 'utf8'), '## Maestro MCP', VS_REL));

    test('it lists exactly the tools the measured server served', () => {
      const tools = [...new Set(MAESTRO_RUNS.flatMap((r) => r.isolation.tools)
        .filter((t) => t.startsWith('mcp__maestro__'))
        .map((t) => t.slice('mcp__maestro__'.length)))];
      const s = mcp();
      expect(s).toContain(`Maestro ${maestroVersion()} serves ${WORD[tools.length]} tools:`);
      const listed = /serves \w+ tools: ([^.]*)\./.exec(s)[1].match(/`([a-z_]+)`/g).map((t) => t.slice(1, -1));
      expect(listed.sort()).toEqual(tools.sort());
    });

    test('it states the measured figures and links the benchmark section', () => {
      const s = mcp();
      expect(s).toContain('(../case-studies/benchmark.md#greenlight-vs-maestro-mcp)');
      expect(s).not.toContain('No Maestro MCP benchmark');
      expect(s).toContain(`on Maestro ${maestroVersion()}`);
      expect(s).toContain(`a median of ${dollars(MAESTRO.cost_usd.median)} against ${dollars(GLIGHT.cost_usd.median)}`);
      expect(s).toContain(`fewer turns (${MAESTRO.num_turns.median} against ${GLIGHT.num_turns.median})`);
      expect(s).toContain(`Agent time (${seconds(MAESTRO.agent_s.median)} seconds against ${seconds(GLIGHT.agent_s.median)}) and time to first test (${minutes(TTFT_MIN.median)} each) were a tie`);
      expect(s).toContain(`about twice as fast, a median of ${seconds(REPLAY.replay_s.median)} seconds against ${seconds(MAESTRO_REPLAY.replay_s.median)}`);
      expect(s).toContain(`Both passed ${MAESTRO.passed}/${MAESTRO.n}`);
      expect(s).toContain('With three runs per arm, cost and time do not decide between the two');
    });
  });

  // #525: the README's "Why not just..." block links both comparison pages
  // and cites no figure of its own; the figures live on the pages above.
  describe('the README "Why not just..." block', () => {
    const README = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const block = () => requireSection(README, '## Why not just...', 'README.md');

    test('it links the raw mobile-mcp page, the regression section and the Maestro MCP section', () => {
      const b = block();
      expect(b).toContain('(https://sh3lan93.github.io/glight/vs/mobile-mcp/)');
      expect(b).toContain('(https://sh3lan93.github.io/glight/case-studies/benchmark/#as-a-regression-check)');
      expect(b).toContain('(https://sh3lan93.github.io/glight/vs/maestro/#maestro-mcp)');
    });

    test('it states no figure outside its links', () => {
      const prose = block().replace(/\]\([^)]*\)/g, ']');
      expect(prose).not.toMatch(/\$/);
      expect(prose).not.toMatch(/\d/);
    });
  });
});
