'use strict';

// handleSuite (#438): the scenarios run one after another on one bridge, each
// through replayAndFinalize under its own minted run id, the failure policy,
// one merged report per format, and the suite envelope. The replay is faked
// here; tests/unit/cli/suite-verb.test.js drives the real one.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleSuite } = require('../../../../src/run/suite/handle');
const { SUITE_DATA_KEYS } = require('../../../../src/run/suite/summary');
const { exitCodeFor, ok, fail } = require('../../../../src/output/envelope');
const { REPORTS } = require('../../../../src/result/reports');

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-suite-handle-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const NOW = new Date(Date.UTC(2026, 11, 5, 10, 0, 0));

const selected = (...ids) => ids.map((id) => ({
  scenario: { scenario_id: id }, file: path.join(root, 'flows', `${id}.json`), sha256: 'x',
}));

// What replayAndFinalize returns for a run that ended `kind`.
function outcome(kind, input, { hint = null, hints = [], timeoutHint = null, duration = 1.5 } = {}) {
  const status = { ok: 'passed', test_failed: 'failed', incomplete: 'incomplete', timeout: 'error' }[kind];
  const data = {
    run_id: input.runId, scenario_id: input.scenario.scenario_id, status,
    result_path: path.join('.mobile-automator', 'results', `${input.runId}.json`), duration_seconds: duration,
  };
  const result = { run_id: input.runId, scenario_id: input.scenario.scenario_id, status, steps_executed: [], assertion_results: [] };
  return {
    envelope: kind === 'ok' ? ok(data, hint) : fail(kind, `run ${input.runId} ${status}`, hint, data), exitKind: kind, result, hints,
    timeoutHint: kind === 'timeout' ? timeoutHint : null,
  };
}

// A replay that ends each scenario as `kinds` says, by scenario id.
function fakeReplay(kinds, opts) {
  return jest.fn(async (_deps, input) => outcome(kinds[input.scenario.scenario_id] || 'ok', input, opts));
}

function deps(over = {}) {
  return {
    bridge: {}, projectRoot: root, now: () => NOW, replay: fakeReplay({}),
    ...over,
  };
}

const kinds = (r) => r.envelope.data.scenarios.map((s) => [s.scenario_id, s.status, s.error_kind]);

test('every scenario runs in order under its own run id; all passing is ok with the frozen data', async () => {
  const d = deps();
  const r = await handleSuite(d, { selected: selected('a', 'b', 'c'), deviceId: 'emu', device: { platform: 'android' } });
  expect(r).toMatchObject({ exitKind: 'ok', runOutcome: true });
  expect(Object.keys(r.envelope.data)).toEqual([...SUITE_DATA_KEYS]);
  // Same clock second for all three: each advances past the ids already used.
  expect(r.envelope.data.scenarios.map((s) => s.run_id)).toEqual(['run_20261205_100000', 'run_20261205_100001', 'run_20261205_100002']);
  expect(r.envelope.data.scenarios[0]).toEqual({
    scenario_id: 'a', file: path.join('flows', 'a.json'), run_id: 'run_20261205_100000', status: 'passed',
    result_path: path.join('.mobile-automator', 'results', 'run_20261205_100000.json'), error_kind: null,
  });
  expect(r.envelope.data.status).toBe('passed');
  expect(r.envelope.data.duration_seconds).toBe(4.5);
  expect(d.replay.mock.calls.map(([, input]) => input.scenario.scenario_id)).toEqual(['a', 'b', 'c']);
  // Each scenario is a plain run: the device, and no report paths.
  for (const [, input] of d.replay.mock.calls) {
    expect(input).toMatchObject({ deviceId: 'emu', device: { platform: 'android' } });
    for (const { option } of REPORTS) expect(input[option]).toBeUndefined();
  }
});

test('a run id a result file already holds is skipped', async () => {
  fs.mkdirSync(path.join(root, '.mobile-automator', 'results'), { recursive: true });
  fs.writeFileSync(path.join(root, '.mobile-automator', 'results', 'run_20261205_100000.json'), '{}');
  const r = await handleSuite(deps(), { selected: selected('a') });
  expect(r.envelope.data.scenarios[0].run_id).toBe('run_20261205_100001');
});

test('each scenario gets its own trace, under its run id', async () => {
  const makeTrace = jest.fn(() => 'trace');
  const d = deps({ makeTrace });
  await handleSuite(d, { selected: selected('a', 'b') });
  expect(makeTrace.mock.calls).toEqual([['run_20261205_100000'], ['run_20261205_100001']]);
  expect(d.replay.mock.calls.every(([dd]) => dd.trace === 'trace')).toBe(true);
});

test('by default the suite goes on after a failed and an incomplete scenario; failed outranks incomplete', async () => {
  const r = await handleSuite(deps({ replay: fakeReplay({ a: 'test_failed', b: 'incomplete' }) }), { selected: selected('a', 'b', 'c') });
  expect(kinds(r)).toEqual([['a', 'failed', 'test_failed'], ['b', 'incomplete', 'incomplete'], ['c', 'passed', null]]);
  expect(r.exitKind).toBe('test_failed');
  expect(exitCodeFor(r.exitKind)).toBe(6);
  expect(r.envelope.error.kind).toBe('test_failed');
  expect(r.envelope.data.totals).toEqual({ scenarios: 3, passed: 1, failed: 1, incomplete: 1, no_verdict: 0, not_run: 0 });
  expect(r.envelope.error.message).toBe('suite failed: 3 scenarios, 1 passed, 1 failed, 1 incomplete, 0 no verdict, 0 not run');
});

test('an incomplete scenario alone ends the suite incomplete (exit 7)', async () => {
  const r = await handleSuite(deps({ replay: fakeReplay({ b: 'incomplete' }) }), { selected: selected('a', 'b') });
  expect(r.exitKind).toBe('incomplete');
  expect(exitCodeFor(r.exitKind)).toBe(7);
  expect(r.envelope.data.status).toBe('incomplete');
});

// A run's own hint says where to look in its data (data.failures, data.pending)
// or lists the commands that complete it; the suite envelope has neither, and
// N scenarios would repeat it N times. Only the hints about the run as a whole
// reach the suite, each once.
test('the suite hint carries the runs\' finalize-level hints, deduped, never a run\'s own hint', async () => {
  const replay = fakeReplay({ a: 'test_failed', b: 'incomplete' }, {
    hint: 'See data.failures; the result is saved to x. mauto result add-assertion --run-id r',
    hints: ['memory not updated: disk full'],
  });
  const r = await handleSuite(deps({ replay }), { selected: selected('a', 'b', 'c') });
  expect(r.envelope.hint).toBe('memory not updated: disk full See data.scenarios; each result_path is that scenario\'s result file.');
});

test('a passing suite carries the finalize-level hints alone, and none when there are none', async () => {
  const withHints = await handleSuite(
    deps({ replay: fakeReplay({}, { hint: 'run hint', hints: ['platform unknown: the bridge could not report it'] }) }),
    { selected: selected('a', 'b') }
  );
  expect(withHints.envelope.hint).toBe('platform unknown: the bridge could not report it');
  const without = await handleSuite(deps({ replay: fakeReplay({}, { hint: 'run hint' }) }), { selected: selected('a') });
  expect(without.envelope).not.toHaveProperty('hint');
});

test('--fail-fast stops after the first failed scenario: the rest are not_run', async () => {
  const d = deps({ replay: fakeReplay({ a: 'incomplete', b: 'test_failed' }) });
  const r = await handleSuite(d, { selected: selected('a', 'b', 'c', 'd'), failFast: true });
  expect(kinds(r)).toEqual([
    ['a', 'incomplete', 'incomplete'], ['b', 'failed', 'test_failed'], ['c', 'not_run', null], ['d', 'not_run', null],
  ]);
  expect(r.envelope.data.scenarios[2]).toMatchObject({ run_id: null, result_path: null, file: path.join('flows', 'c.json') });
  expect(d.replay).toHaveBeenCalledTimes(2);
  expect(r.exitKind).toBe('test_failed');
  expect(r.envelope.data.totals.not_run).toBe(2);
});

test('a scenario with no verdict stops the suite: the rest are not_run, never app failures (#387)', async () => {
  const d = deps({ replay: fakeReplay({ b: 'timeout' }) });
  const r = await handleSuite(d, { selected: selected('a', 'b', 'c') });
  expect(kinds(r)).toEqual([['a', 'passed', null], ['b', 'error', 'timeout'], ['c', 'not_run', null]]);
  expect(d.replay).toHaveBeenCalledTimes(2);
  expect(r.exitKind).toBe('timeout');
  expect(exitCodeFor(r.exitKind)).toBe(2);
  expect(r.envelope.data.status).toBe('no_verdict');
  expect(r.envelope.data.totals).toMatchObject({ passed: 1, failed: 0, no_verdict: 1, not_run: 1 });
});

// The engine-timeout advice (verify the device, the timeout scale, end the
// session) applies to a suite stopped for no verdict, so it is carried, once.
test('a no-verdict suite carries the timed-out run\'s engine hint, once; no other suite does', async () => {
  const opts = { hint: 'run hint', hints: ['memory not updated: disk full'], timeoutHint: 'ENGINE HINT' };
  const stopped = await handleSuite(deps({ replay: fakeReplay({ b: 'timeout' }, opts) }), { selected: selected('a', 'b', 'c') });
  expect(stopped.envelope.hint).toBe(
    'memory not updated: disk full ENGINE HINT See data.scenarios; each result_path is that scenario\'s result file.'
  );
  const failed = await handleSuite(deps({ replay: fakeReplay({ a: 'test_failed' }, opts) }), { selected: selected('a') });
  expect(failed.envelope.hint).not.toContain('ENGINE HINT');
});

test('an earlier failed scenario still outranks a later no-verdict one', async () => {
  const r = await handleSuite(deps({ replay: fakeReplay({ a: 'test_failed', b: 'timeout' }) }), { selected: selected('a', 'b', 'c') });
  expect(r.exitKind).toBe('test_failed');
  expect(kinds(r).map((k) => k[1])).toEqual(['failed', 'error', 'not_run']);
});

test('a thrown error propagates, as it does from mauto run', async () => {
  const boom = new Error('bug');
  const replay = jest.fn(async (_d, input) => {
    if (input.scenario.scenario_id === 'b') throw boom;
    return outcome('ok', input);
  });
  await expect(handleSuite(deps({ replay }), { selected: selected('a', 'b', 'c') })).rejects.toBe(boom);
  expect(replay).toHaveBeenCalledTimes(2);
});

describe('reports', () => {
  test('one merged report per format, written once after the last scenario, from the results the runs handed back', async () => {
    const order = [];
    const replay = jest.fn(async (_d, input) => {
      order.push(`run ${input.scenario.scenario_id}`);
      return outcome(input.scenario.scenario_id === 'b' ? 'test_failed' : 'ok', input);
    });
    const writeFile = jest.fn((_root, file) => order.push(`write ${path.basename(file)}`));
    const junitPath = path.join(root, 'r.xml');
    const htmlPath = path.join(root, 'r.html');
    const d = deps({ replay, writeFile });
    const r = await handleSuite(d, { selected: selected('a', 'b', 'c'), junitPath, htmlPath, failFast: true });
    expect(order).toEqual(['run a', 'run b', 'write r.xml', 'write r.html']);
    const results = await Promise.all(d.replay.mock.results.map((m) => m.value)).then((rs) => rs.map((x) => x.result));
    expect(results.map((x) => x.run_id)).toEqual(['run_20261205_100000', 'run_20261205_100001']);
    expect(writeFile.mock.calls).toEqual([
      [root, junitPath, REPORTS[0].render(root, results).document],
      [root, htmlPath, REPORTS[1].render(root, results).document],
    ]);
    expect(r.envelope.data).toMatchObject({ junit_path: junitPath, html_path: htmlPath });
    expect(r.exitKind).toBe('test_failed');
  });

  test('no report asked for: nothing written', async () => {
    const writeFile = jest.fn();
    const r = await handleSuite(deps({ writeFile }), { selected: selected('a') });
    expect(writeFile).not.toHaveBeenCalled();
    expect(r.envelope.data).toMatchObject({ junit_path: null, html_path: null });
  });

  test('a report write that fails is environment, with the suite data and the reports written before it', async () => {
    const junitPath = path.join(root, 'r.xml');
    const htmlPath = path.join(root, 'r.html');
    const writeFile = (_root, file) => { if (file === htmlPath) throw new Error('EACCES'); };
    const r = await handleSuite(deps({ writeFile }), { selected: selected('a'), junitPath, htmlPath });
    expect(r.exitKind).toBe('environment');
    expect(r.runOutcome).toBe(true);
    expect(r.envelope.error.message).toBe(`could not write the HTML report to ${htmlPath}: EACCES`);
    expect(r.envelope.hint).toMatch(/the suite is passed and its results are named in data\.scenarios\.$/);
    expect(Object.keys(r.envelope.data)).toEqual([...SUITE_DATA_KEYS]);
    expect(r.envelope.data).toMatchObject({ status: 'passed', junit_path: junitPath, html_path: null });
  });
});
