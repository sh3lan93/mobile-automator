'use strict';

// The generate guide's subscenario examples must be files `glight` accepts
// (#453). Each mode variant shows one subscenario file and one scenario that
// calls it; an agent copies their shape, so a scenario written by following
// the guide has to pass `glight validate --strict`. This guard takes both JSON
// blocks from the emitted guide, writes them into a throwaway workspace and
// runs the real CLI on them. It fails when a block is missing, so it cannot
// pass by finding nothing to check.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { emitGuide } = require('../../src/guide/emitter');
const { SCHEMA_VERSION } = require('../../src/output/envelope');
const { fencedBlocks } = require('./markdown');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'glight.js');
const MODES = ['platform-aware', 'platform-agnostic'];

function runCli(args, cwd) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: process.env });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

// The guide's JSON examples, sorted into the subscenario file and the
// scenario that calls it. Exactly one of each.
function examples(mode) {
  const docs = fencedBlocks(emitGuide('generate', { mode }))
    .filter((b) => b.lang === 'json')
    .map((b) => JSON.parse(b.lines.join('\n')));
  const subs = docs.filter((d) => 'subscenario_id' in d);
  const scenarios = docs.filter((d) => 'scenario_id' in d);
  expect(subs).toHaveLength(1);
  expect(scenarios).toHaveLength(1);
  return { sub: subs[0], scenario: scenarios[0] };
}

// A scenario assertion names its element with `element_description`
// (src/assertion/fields.js); `target` is the CLI flag's name, which the
// schema accepts and `glight run` never reads, so validate cannot catch it
// (#455: the guide example once read `"target": "Cart header"`, and the docs
// pages copied it). The ids of every assertion in `docs` that carries one.
const assertionsWithTarget = (docs) =>
  docs.flatMap((d) => (Array.isArray(d.assertions) ? d.assertions : [])).filter((a) => 'target' in a).map((a) => a.id);

// The docs pages that teach the subscenario format, held to the same rule.
const SUBSCENARIO_DOCS = ['docs/reference/subscenarios.md', 'docs/examples/subscenarios.md'];

describe.each(SUBSCENARIO_DOCS)('%s: example assertions', (rel) => {
  const docs = fencedBlocks(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'))
    .filter((b) => b.lang === 'json')
    .map((b) => JSON.parse(b.lines.join('\n')));

  test('the page has example assertions to check', () => {
    expect(docs.flatMap((d) => (Array.isArray(d.assertions) ? d.assertions : [])).length).toBeGreaterThan(0);
  });

  test('no example assertion names its element with `target`', () => {
    expect(assertionsWithTarget(docs)).toEqual([]);
  });
});

describe.each(MODES)('generate guide (%s): the subscenario examples validate', (mode) => {
  let dir;
  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-guide-sub-')));
    const ws = path.join(dir, '.mobile-automator');
    fs.mkdirSync(path.join(ws, 'subscenarios'), { recursive: true });
    fs.mkdirSync(path.join(ws, 'scenarios'), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `config.${mode}.json`), path.join(ws, 'config.json'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the scenario calls the subscenario the guide shows', () => {
    const { sub, scenario } = examples(mode);
    const calls = scenario.steps.filter((s) => s.action === 'run_scenario');
    expect(calls.map((s) => s.subscenario)).toEqual([sub.subscenario_id]);
  });

  test('no assertion in the examples names its element with `target`', () => {
    const { sub, scenario } = examples(mode);
    expect(assertionsWithTarget([sub, scenario])).toEqual([]);
  });

  test('the subscenario passes validate and the scenario passes validate --strict, with no findings', () => {
    const { sub, scenario } = examples(mode);
    const subFile = path.join(dir, '.mobile-automator', 'subscenarios', `${sub.subscenario_id}.json`);
    const scenarioFile = path.join(dir, '.mobile-automator', 'scenarios', `${scenario.scenario_id}.json`);
    fs.writeFileSync(subFile, JSON.stringify(sub, null, 2));
    fs.writeFileSync(scenarioFile, JSON.stringify(scenario, null, 2));

    const subRun = runCli(['validate', subFile], dir);
    expect(JSON.parse(subRun.stdout)).toEqual({ ok: true, data: { valid: true, kind: 'subscenario' }, schema_version: SCHEMA_VERSION });
    expect(subRun.status).toBe(0);

    const scenarioRun = runCli(['validate', scenarioFile, '--strict'], dir);
    expect(JSON.parse(scenarioRun.stdout)).toEqual({ ok: true, data: { valid: true }, schema_version: SCHEMA_VERSION });
    expect(scenarioRun.status).toBe(0);
  });
});
