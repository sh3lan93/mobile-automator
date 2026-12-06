'use strict';

// prepareRun: everything `glight run` decides before any device work — the
// flags, the scenario, the run id — driven directly, without the program.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createValidators } = require('../../../src/scenario/validator');
const { prepareRun } = require('../../../src/run/prepare');

const RUN_ID = 'run_20261111_093000';
const validators = createValidators();

function scenario(steps) {
  return {
    $schema_version: '2.1',
    scenario_id: 'demo',
    name: 'Demo',
    description: 'd',
    platform: 'android',
    app_package: 'com.example.app',
    mode: 'platform-agnostic',
    metadata: { app_version: 'debug', environment: 'ci' },
    steps: steps || [
      { id: 'launch', action: 'launch_app', description: 'Launch' },
      { id: 'tap_more', action: 'tap', description: 'Tap More', target: 'More' },
    ],
    assertions: [],
  };
}

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-prepare-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function write(sc) {
  const file = path.join(root, 'demo.json');
  fs.writeFileSync(file, typeof sc === 'string' ? sc : JSON.stringify(sc));
  return file;
}

// An empty env by default, so a GLIGHT_RUN_ID in the developer's shell cannot
// leak into a case that does not set one.
const prepare = (args) => prepareRun({ validators, projectRoot: root, env: {}, ...args });

describe('the scenario', () => {
  test('an unreadable file is invalid_input', () => {
    const p = prepare({ file: path.join(root, 'missing.json'), runId: RUN_ID });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toMatch(/^cannot read file/);
  });

  test('a schema-invalid scenario is invalid_input', () => {
    const bad = scenario();
    delete bad.app_package;
    const p = prepare({ file: write(bad), runId: RUN_ID });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe('scenario failed schema validation');
  });

  test('a strict-blocking replayability finding is invalid_input', () => {
    const dup = scenario([
      { id: 'launch', action: 'launch_app', description: 'Launch' },
      { id: 'launch', action: 'tap', description: 'Tap', target: 'More' },
    ]);
    const p = prepare({ file: write(dup), runId: RUN_ID });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toMatch(/cannot replay unattended/);
  });

  test('a valid scenario comes back parsed', () => {
    const p = prepare({ file: write(scenario()), runId: RUN_ID });
    expect(p.failure).toBeUndefined();
    expect(p.scenario).toEqual(scenario());
  });

  test('carries the file and the sha256 loadScenario hashed (#275)', () => {
    const file = write(scenario());
    const p = prepare({ file, runId: RUN_ID });
    expect(p.file).toBe(file);
    expect(p.sha256).toBe(require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  });
});

// A scenario that calls a subscenario (#447): accepted, and handed over
// expanded, the call step carrying the subscenario's steps as sub_steps.
describe('a scenario with a subscenario call', () => {
  test('is accepted and comes back expanded', () => {
    const subs = path.join(root, '.mobile-automator', 'subscenarios');
    fs.mkdirSync(subs, { recursive: true });
    fs.writeFileSync(path.join(subs, 'login.json'), JSON.stringify({
      $schema_version: '2.2',
      subscenario_id: 'login',
      steps: [{ id: 'tap_submit', action: 'tap', description: 'Submit', target: 'Submit' }],
    }));
    const sc = { ...scenario(), $schema_version: '2.2' };
    sc.steps = [...sc.steps, { id: 'sign_in', action: 'run_scenario', description: 'Sign in', subscenario: 'login' }];
    const p = prepare({ file: write(sc), runId: RUN_ID });
    expect(p.failure).toBeUndefined();
    expect(p.scenario.steps[2]).toMatchObject({
      id: 'sign_in',
      sub_steps: [expect.objectContaining({ id: 'sign_in.tap_submit' })],
      expansion: expect.objectContaining({ subscenario_id: 'login' }),
    });
  });
});

describe('--timeout-ms', () => {
  test('absent: timeoutMs is null', () => {
    expect(prepare({ file: write(scenario()), runId: RUN_ID }).timeoutMs).toBeNull();
  });

  test.each([['3000', 3000], [3000, 3000], ['1', 1]])('%j is a positive integer', (raw, expected) => {
    expect(prepare({ file: write(scenario()), runId: RUN_ID, timeoutMs: raw }).timeoutMs).toBe(expected);
  });

  test.each(['0', '-5', '1.5', 'abc', '', ' ', '1e3', 0, -1, 1.5, NaN])('%j is invalid_input', (raw) => {
    const p = prepare({ file: write(scenario()), runId: RUN_ID, timeoutMs: raw });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe(`invalid --timeout-ms "${raw}"`);
  });

  test('is checked before the scenario is read', () => {
    const bad = prepare({ file: path.join(root, 'missing.json'), runId: RUN_ID, timeoutMs: '0' });
    expect(bad.failure.envelope.error.message).toBe('invalid --timeout-ms "0"');
  });
});

describe('the run id', () => {
  const OTHER = 'run_20261111_120000';

  test('the flag wins over GLIGHT_RUN_ID', () => {
    const p = prepare({ file: write(scenario()), runId: RUN_ID, env: { GLIGHT_RUN_ID: OTHER } });
    expect(p.runId).toBe(RUN_ID);
  });

  test('GLIGHT_RUN_ID wins over a minted id', () => {
    const p = prepare({ file: write(scenario()), env: { GLIGHT_RUN_ID: OTHER }, now: () => new Date(0) });
    expect(p.runId).toBe(OTHER);
  });

  test('with neither, one is minted from now()', () => {
    const p = prepare({ file: write(scenario()), now: () => new Date(Date.UTC(2026, 10, 11, 9, 30, 0)) });
    expect(p.runId).toBe(RUN_ID);
    expect(p.runId).toMatch(/^run_\d{8}_\d{6}$/);
  });

  test('a minted id defaults to the real time', () => {
    const p = prepare({ file: write(scenario()) });
    expect(p.runId).toMatch(/^run_\d{8}_\d{6}$/);
  });

  test('an id that cannot name a result file is invalid_input', () => {
    const p = prepare({ file: write(scenario()), runId: '../escape' });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe('invalid run id "../escape"');
    expect(p.failure.envelope.hint).toMatch(/run_YYYYMMDD_HHMMSS/);
  });
});

describe('--judge (#282)', () => {
  test('absent or none: accepted, and not part of what prepareRun returns', () => {
    for (const judge of [undefined, 'none']) {
      const p = prepare({ file: write(scenario()), runId: RUN_ID, judge });
      expect(p.failure).toBeUndefined();
      expect(p).not.toHaveProperty('judge');
    }
  });

  test.each(['agent', 'llm', 'NONE', ''])('%j is invalid_input naming the accepted values', (value) => {
    const p = prepare({ file: write(scenario()), runId: RUN_ID, judge: value });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe(`unknown --judge "${value}"`);
    expect(p.failure.envelope.hint).toMatch(/Accepted: none\b/);
  });

  test('is checked before the scenario is read', () => {
    const bad = prepare({ file: path.join(root, 'missing.json'), runId: RUN_ID, judge: 'agent' });
    expect(bad.failure.envelope.error.message).toBe('unknown --judge "agent"');
  });
});

describe('--junit (#282)', () => {
  test('absent: junitPath is null', () => {
    expect(prepare({ file: write(scenario()), runId: RUN_ID }).junitPath).toBeNull();
  });

  test('resolved against cwd to an absolute path', () => {
    fs.mkdirSync(path.join(root, 'reports'));
    const p = prepare({ file: write(scenario()), runId: RUN_ID, reports: { junit: path.join('reports', 'r.xml') }, cwd: root });
    expect(p.failure).toBeUndefined();
    expect(p.junitPath).toBe(path.join(root, 'reports', 'r.xml'));
  });

  test('a missing parent directory is invalid_input, before the scenario is read', () => {
    const p = prepare({ file: path.join(root, 'missing.json'), runId: RUN_ID, reports: { junit: 'nope/r.xml' }, cwd: root });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe(`--junit directory does not exist: ${path.join(root, 'nope')}`);
  });

  test('a parent that is a file is invalid_input', () => {
    fs.writeFileSync(path.join(root, 'afile'), 'x');
    const p = prepare({ file: write(scenario()), runId: RUN_ID, reports: { junit: 'afile/r.xml' }, cwd: root });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe(`--junit directory is not a directory: ${path.join(root, 'afile')}`);
  });

  // #347: the stat checks above follow links, so a report directory planted
  // as a link in the workspace would pass them; the workspace walk refuses it
  // here, before any device work, with the refusal's own kind and hint.
  test('a symlinked workspace directory is refused environment, before the scenario is read', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-prepare-outside-'));
    try {
      fs.mkdirSync(path.join(root, '.mobile-automator'));
      fs.symlinkSync(outside, path.join(root, '.mobile-automator', 'reports'));
      const p = prepare({
        file: path.join(root, 'missing.json'), runId: RUN_ID, reports: { junit: '.mobile-automator/reports/r.xml' }, cwd: root,
      });
      expect(p.failure.exitKind).toBe('environment');
      expect(p.failure.envelope.error.message).toMatch(/^Refusing to use workspace path /);
      expect(p.failure.envelope.error.message).not.toContain(outside);
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  // #362: inside the project, outside the workspace, the same refusal, in
  // the path scope.
  test('a symlinked project directory outside the workspace is refused environment, before the scenario is read', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-prepare-outside-'));
    try {
      fs.symlinkSync(outside, path.join(root, 'reports'));
      const p = prepare({ file: path.join(root, 'missing.json'), runId: RUN_ID, reports: { junit: 'reports/r.xml' }, cwd: root });
      expect(p.failure.exitKind).toBe('environment');
      expect(p.failure.envelope.error.message).toMatch(/^Refusing to use path /);
      expect(p.failure.envelope.error.message).toContain(path.join(root, 'reports'));
      expect(p.failure.envelope.error.message).not.toContain(outside);
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('a symlinked directory outside the project is the user\'s call', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-prepare-outside-'));
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-prepare-elsewhere-'));
    try {
      const link = path.join(elsewhere, 'reports');
      fs.symlinkSync(outside, link);
      const p = prepare({ file: write(scenario()), runId: RUN_ID, reports: { junit: path.join(link, 'r.xml') }, cwd: root });
      expect(p.failure).toBeUndefined();
      expect(p.junitPath).toBe(path.join(link, 'r.xml'));
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  test('a path that is itself a directory is invalid_input', () => {
    fs.mkdirSync(path.join(root, 'reports'));
    const p = prepare({ file: write(scenario()), runId: RUN_ID, reports: { junit: 'reports' }, cwd: root });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe(`--junit names a directory: ${path.join(root, 'reports')}`);
  });
});

// #437: --html takes the same report-path checks as --junit, worded for its
// own flag.
describe('--html (#437)', () => {
  test('absent: htmlPath is null', () => {
    expect(prepare({ file: write(scenario()), runId: RUN_ID }).htmlPath).toBeNull();
  });

  test('resolved against cwd to an absolute path, beside --junit', () => {
    fs.mkdirSync(path.join(root, 'reports'));
    const p = prepare({
      file: write(scenario()), runId: RUN_ID, reports: { junit: 'reports/r.xml', html: path.join('reports', 'r.html') }, cwd: root,
    });
    expect(p.failure).toBeUndefined();
    expect(p.htmlPath).toBe(path.join(root, 'reports', 'r.html'));
    expect(p.junitPath).toBe(path.join(root, 'reports', 'r.xml'));
  });

  test('a path that is itself a directory is invalid_input', () => {
    fs.mkdirSync(path.join(root, 'reports'));
    const p = prepare({ file: write(scenario()), runId: RUN_ID, reports: { html: 'reports' }, cwd: root });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe(`--html names a directory: ${path.join(root, 'reports')}`);
    expect(p.failure.envelope.hint).toMatch(/^Pass --html a file path/);
  });

  test('a missing parent directory is invalid_input, before the scenario is read', () => {
    const p = prepare({ file: path.join(root, 'missing.json'), runId: RUN_ID, reports: { html: 'nope/r.html' }, cwd: root });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe(`--html directory does not exist: ${path.join(root, 'nope')}`);
  });

  test('a parent that is a file is invalid_input', () => {
    fs.writeFileSync(path.join(root, 'afile'), 'x');
    const p = prepare({ file: write(scenario()), runId: RUN_ID, reports: { html: 'afile/r.html' }, cwd: root });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.error.message).toBe(`--html directory is not a directory: ${path.join(root, 'afile')}`);
  });

  test('a symlinked workspace directory is refused environment, before the scenario is read', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-prepare-outside-'));
    try {
      fs.mkdirSync(path.join(root, '.mobile-automator'));
      fs.symlinkSync(outside, path.join(root, '.mobile-automator', 'reports'));
      const p = prepare({
        file: path.join(root, 'missing.json'), runId: RUN_ID, reports: { html: '.mobile-automator/reports/r.html' }, cwd: root,
      });
      expect(p.failure.exitKind).toBe('environment');
      expect(p.failure.envelope.error.message).toMatch(/^Refusing to use workspace path /);
      expect(p.failure.envelope.error.message).not.toContain(outside);
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('a symlinked project directory outside the workspace is refused environment', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-prepare-outside-'));
    try {
      fs.symlinkSync(outside, path.join(root, 'reports'));
      const p = prepare({ file: path.join(root, 'missing.json'), runId: RUN_ID, reports: { html: 'reports/r.html' }, cwd: root });
      expect(p.failure.exitKind).toBe('environment');
      expect(p.failure.envelope.error.message).toMatch(/^Refusing to use path /);
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});

// #438: `glight suite` decides the options once and loads each scenario on its
// own, through the same two halves prepareRun is made of.
describe('prepareRunOptions and prepareScenario (#438)', () => {
  const { prepareRunOptions, prepareScenario } = require('../../../src/run/prepare');

  test('the options alone: timeout and every report path, no scenario read', () => {
    fs.mkdirSync(path.join(root, 'out'));
    const p = prepareRunOptions({
      projectRoot: root, timeoutMs: '3000', reports: { junit: 'out/r.xml', html: 'out/r.html' }, cwd: root,
    });
    expect(p).toEqual({ timeoutMs: 3000, junitPath: path.join(root, 'out', 'r.xml'), htmlPath: path.join(root, 'out', 'r.html') });
  });

  test('a report refusal names the verb that writes it', () => {
    const p = prepareRunOptions({ projectRoot: root, reports: { junit: 'nope/r.xml' }, cwd: root, verb: 'suite' });
    expect(p.failure.exitKind).toBe('invalid_input');
    expect(p.failure.envelope.hint).toMatch(/glight suite writes the report there/);
  });

  test('a scenario loads strict, with its file and hash', () => {
    const file = write(scenario());
    const p = prepareScenario({ validators, projectRoot: root, file });
    expect(p).toEqual({ scenario: scenario(), file, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  test('a scenario a strict load refuses is the load\'s failure', () => {
    const file = write(scenario([
      { id: 'a', action: 'launch_app', description: 'd' },
      { id: 'a', action: 'tap', description: 'd', target: 'More' },
    ]));
    expect(prepareScenario({ validators, projectRoot: root, file }).failure.exitKind).toBe('invalid_input');
  });
});
