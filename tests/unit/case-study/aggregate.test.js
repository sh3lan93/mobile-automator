'use strict';

// case-study/notesnook/ci/aggregate.js turns the case-study workflow's replay
// job directories (one per engine x run) into the pass, flake and timing
// tables of #374. Each test builds its job directories in a tmpdir: a
// summary.tsv as showcase-app/ci/replay.sh writes it, a meta.json per the
// aggregator's header contract, and JUnit rendered by the real
// src/result/junit.js, so the timing reader is checked against the shape
// `glight run --junit` actually writes.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { toJUnit } = require('../../../src/result/junit');

const SCRIPT = path.join(__dirname, '../../../case-study/notesnook/ci/aggregate.js');
const { aggregate, renderMarkdown, main } = require(SCRIPT);

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'case-study-agg-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const { EXIT: GLIGHT_EXIT } = require('../../../src/output/envelope');

// The exit column replay.sh writes next to each class; the aggregator ignores it.
const EXIT = { passed: GLIGHT_EXIT.OK, flaky: GLIGHT_EXIT.OK, failed: GLIGHT_EXIT.TEST_FAILED, outage: GLIGHT_EXIT.TEST_FAILED, needs_agent: GLIGHT_EXIT.INCOMPLETE, glight_error: 2, bogus: 1 };

// job(dir, { engine, run, suite, scenarios: { name: [class, seconds?] } })
// writes one replay job's out-dir. A scenario with no seconds writes no JUnit;
// meta: false / tsv: false leave that file out.
function job(dir, { engine, run, suite = 100, scenarios = {}, meta = true, tsv = true }) {
  const out = path.join(root, dir);
  fs.mkdirSync(path.join(out, 'junit'), { recursive: true });
  if (meta) {
    fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify({ engine, run, suite_seconds: suite }));
  }
  const lines = [];
  for (const [name, [cls, seconds]] of Object.entries(scenarios)) {
    lines.push([name, cls, EXIT[cls], cls === 'flaky' ? 2 : 1].join('\t'));
    if (seconds !== undefined) {
      const { xml } = toJUnit([
        { run_id: `${name}-${run}`, scenario_id: name, status: cls === 'passed' ? 'passed' : 'failed', duration_seconds: seconds },
      ]);
      fs.writeFileSync(path.join(out, 'junit', `${name}.xml`), xml);
    }
  }
  if (tsv) fs.writeFileSync(path.join(out, 'summary.tsv'), lines.map((l) => `${l}\n`).join(''));
  return out;
}

const engineOf = (summary, name) => summary.engines.find((e) => e.engine === name);
const scenarioOf = (summary, engine, name) => engineOf(summary, engine).scenarios.find((s) => s.name === name);

describe('aggregate', () => {
  test('all runs pass: 100% rate, nothing flaky, no errors', () => {
    for (let run = 1; run <= 3; run += 1) {
      job(`mobilecli-${run}`, { engine: 'mobilecli', run, scenarios: { create_note: ['passed', 10], search: ['passed', 5] } });
    }
    const { summary, errors } = aggregate(root);
    expect(errors).toEqual([]);
    const s = scenarioOf(summary, 'mobilecli', 'create_note');
    expect(s).toMatchObject({ runs: 3, passed: 3, pass_rate: 1, flaky: false, missing: 0 });
    expect(s.outcomes).toEqual({ passed: 3 });
    const e = engineOf(summary, 'mobilecli');
    expect(e).toMatchObject({ jobs: 3, scenario_count: 2, pass_rate: 1, flaky_scenarios: 0 });
  });

  test('a scenario that both passed and did not pass on one engine is flaky', () => {
    job('a', { engine: 'mobilecli', run: 1, scenarios: { s: ['passed'] } });
    job('b', { engine: 'mobilecli', run: 2, scenarios: { s: ['failed'] } });
    job('c', { engine: 'mobilecli', run: 3, scenarios: { s: ['glight_error'] } });
    job('d', { engine: 'mobilecli', run: 4, scenarios: { s: ['passed'] } });
    const { summary } = aggregate(root);
    const s = scenarioOf(summary, 'mobilecli', 's');
    expect(s).toMatchObject({ runs: 4, passed: 2, pass_rate: 0.5, flaky: true });
    expect(s.outcomes).toEqual({ passed: 2, failed: 1, glight_error: 1 });
    expect(engineOf(summary, 'mobilecli').flaky_scenarios).toBe(1);
  });

  test('a scenario that never passes is not flaky and has a 0% rate', () => {
    for (let run = 1; run <= 3; run += 1) {
      job(`j${run}`, { engine: 'legacy', run, scenarios: { s: ['needs_agent'] } });
    }
    const s = scenarioOf(aggregate(root).summary, 'legacy', 's');
    expect(s).toMatchObject({ runs: 3, passed: 0, pass_rate: 0, flaky: false });
    expect(s.outcomes).toEqual({ needs_agent: 3 });
  });

  test('a pass on retry is a harness error: this harness replays with retries off', () => {
    job('a', { engine: 'mobilecli', run: 1, scenarios: { s: ['flaky'] } });
    job('b', { engine: 'mobilecli', run: 2, scenarios: { s: ['passed'] } });
    const { summary, errors } = aggregate(root);
    expect(errors).toEqual([{ job: 'a', message: expect.stringMatching(/retries off/) }]);
    expect(scenarioOf(summary, 'mobilecli', 's')).toMatchObject({ runs: 1, passed: 1 });
  });

  test('a class replay.sh does not write is a harness error, never counted as a failure', () => {
    job('a', { engine: 'mobilecli', run: 1, scenarios: { s: ['bogus'] } });
    job('b', { engine: 'mobilecli', run: 2, scenarios: { s: ['passed'] } });
    const { summary, errors } = aggregate(root);
    expect(errors).toEqual([{ job: 'a', message: expect.stringMatching(/unknown class bogus/) }]);
    expect(scenarioOf(summary, 'mobilecli', 's')).toMatchObject({ runs: 1, passed: 1 });
  });

  test('every result class is accepted, and only passed counts as a pass', () => {
    const { RESULT_CLASSES } = require(SCRIPT);
    RESULT_CLASSES.forEach((cls, i) => job(`j${i}`, { engine: 'mobilecli', run: i + 1, scenarios: { s: [cls] } }));
    const { summary, errors } = aggregate(root);
    expect(errors).toEqual([]);
    expect(scenarioOf(summary, 'mobilecli', 's')).toMatchObject({ runs: RESULT_CLASSES.length, passed: 1 });
  });

  test('a scenario absent from a run is reported missing, not dropped', () => {
    job('a', { engine: 'mobilecli', run: 1, scenarios: { s: ['passed'], t: ['passed'] } });
    job('b', { engine: 'mobilecli', run: 2, scenarios: { s: ['passed'] } });
    const { summary, errors } = aggregate(root);
    expect(errors).toEqual([]);
    expect(scenarioOf(summary, 'mobilecli', 't')).toMatchObject({ runs: 1, passed: 1, missing: 1 });
    expect(scenarioOf(summary, 'mobilecli', 's')).toMatchObject({ runs: 2, missing: 0 });
    expect(engineOf(summary, 'mobilecli').missing).toBe(1);
  });

  test('median and p90 seconds come from JUnit time, over runs that wrote one', () => {
    const times = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    times.forEach((t, i) => job(`j${i}`, { engine: 'mobilecli', run: i + 1, scenarios: { s: ['passed', t] } }));
    job('nojunit', { engine: 'mobilecli', run: 11, scenarios: { s: ['glight_error'] } });
    const s = scenarioOf(aggregate(root).summary, 'mobilecli', 's');
    expect(s.timed_runs).toBe(10);
    expect(s.median_seconds).toBe(55);
    expect(s.p90_seconds).toBe(90);
  });

  test('odd count median, and no JUnit at all gives null timings', () => {
    [3, 1, 2].forEach((t, i) => job(`j${i}`, { engine: 'legacy', run: i + 1, scenarios: { s: ['passed', t], u: ['failed'] } }));
    const { summary } = aggregate(root);
    expect(scenarioOf(summary, 'legacy', 's')).toMatchObject({ median_seconds: 2, p90_seconds: 3 });
    expect(scenarioOf(summary, 'legacy', 'u')).toMatchObject({ timed_runs: 0, median_seconds: null, p90_seconds: null });
  });

  test('suite wall-clock median, min and max per engine come from meta.json', () => {
    [300, 100, 200].forEach((suite, i) => job(`j${i}`, { engine: 'mobilecli', run: i + 1, suite, scenarios: { s: ['passed'] } }));
    expect(engineOf(aggregate(root).summary, 'mobilecli').suite_seconds).toEqual({ median: 200, min: 100, max: 300 });
  });

  test('engines are kept apart and ordered, scenarios ordered by name', () => {
    job('z', { engine: 'mobilecli', run: 1, scenarios: { b: ['passed'], a: ['failed'] } });
    job('y', { engine: 'legacy', run: 1, scenarios: { b: ['failed'], a: ['passed'] } });
    job('x', { engine: 'mobilecli', run: 2, scenarios: { b: ['passed'], a: ['failed'] } });
    const { summary } = aggregate(root);
    expect(summary.engines.map((e) => e.engine)).toEqual(['legacy', 'mobilecli']);
    expect(engineOf(summary, 'mobilecli').scenarios.map((s) => s.name)).toEqual(['a', 'b']);
    expect(scenarioOf(summary, 'mobilecli', 'b')).toMatchObject({ runs: 2, passed: 2, flaky: false });
    expect(scenarioOf(summary, 'legacy', 'b')).toMatchObject({ runs: 1, passed: 0 });
    expect(engineOf(summary, 'mobilecli').pass_rate).toBe(0.5);
  });

  test('a job dir without meta.json or summary.tsv is an error and contributes nothing', () => {
    job('ok', { engine: 'mobilecli', run: 1, scenarios: { s: ['passed'] } });
    job('nometa', { engine: 'mobilecli', run: 2, scenarios: { s: ['failed'] }, meta: false });
    job('notsv', { engine: 'mobilecli', run: 3, scenarios: { s: ['failed'] }, tsv: false });
    const { summary, errors } = aggregate(root);
    expect(errors.map((e) => e.job)).toEqual(['nometa', 'notsv']);
    expect(errors[0].message).toMatch(/meta\.json/);
    expect(errors[1].message).toMatch(/summary\.tsv/);
    expect(engineOf(summary, 'mobilecli')).toMatchObject({ jobs: 1, pass_rate: 1 });
  });
});

describe('renderMarkdown', () => {
  test('has a row per scenario per engine and lists errors', () => {
    job('a', { engine: 'mobilecli', run: 1, scenarios: { create_note: ['passed', 12.5], search: ['failed'] } });
    job('b', { engine: 'legacy', run: 1, scenarios: { create_note: ['passed', 8] } });
    job('broken', { engine: 'legacy', run: 2, meta: false });
    const md = renderMarkdown(aggregate(root));
    expect(md).toMatch(/^\| create_note \| 1 \| 1 \| 100% \|/m);
    expect(md).toMatch(/^\| search \| 1 \| 0 \| 0% \|/m);
    expect(md.match(/^\| create_note \|/gm)).toHaveLength(2);
    expect(md.indexOf('legacy')).toBeLessThan(md.indexOf('mobilecli'));
    expect(md).toMatch(/broken/);
  });
});

describe('main', () => {
  test('writes summary.json and summary.md, appends to GITHUB_STEP_SUMMARY, exits 0 on failing scenarios', () => {
    job('a', { engine: 'mobilecli', run: 1, scenarios: { s: ['failed'] } });
    const out = path.join(root, '..', `${path.basename(root)}-out`);
    const stepSummary = path.join(os.tmpdir(), `${path.basename(root)}-step.md`);
    fs.writeFileSync(stepSummary, 'before\n');
    try {
      const code = main([root, out], { GITHUB_STEP_SUMMARY: stepSummary });
      expect(code).toBe(0);
      const json = JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8'));
      expect(json.errors).toEqual([]);
      const md = fs.readFileSync(path.join(out, 'summary.md'), 'utf8');
      expect(md).toMatch(/\| s \|/);
      expect(fs.readFileSync(stepSummary, 'utf8')).toBe(`before\n${md}`);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
      fs.rmSync(stepSummary, { force: true });
    }
  });

  test('the CLI exits 1 on a broken job dir after still writing output, and 64 on bad usage', () => {
    job('a', { engine: 'mobilecli', run: 1, scenarios: { s: ['passed'] } });
    job('b', { engine: 'mobilecli', run: 2, meta: false });
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'case-study-agg-out-'));
    try {
      const env = { ...process.env };
      delete env.GITHUB_STEP_SUMMARY;
      const r = spawnSync(process.execPath, [SCRIPT, root, out], { env, encoding: 'utf8' });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/b: .*meta\.json/);
      const json = JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8'));
      expect(json.errors).toHaveLength(1);
      expect(fs.existsSync(path.join(out, 'summary.md'))).toBe(true);

      expect(spawnSync(process.execPath, [SCRIPT, root], { env, encoding: 'utf8' }).status).toBe(64);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
