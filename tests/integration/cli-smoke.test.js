'use strict';

// Integration smoke suite: spawns the REAL CLI (`node bin/glight.js`) as a child
// process and asserts stable, no-device behaviors against the JSON envelope
// contract. Each test runs in a fresh temp workspace so no state leaks between
// cases. These deliberately avoid anything that needs a connected device or
// that depends on parse-error handling (a separate lane owns that).

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Repo root = two levels up from tests/integration/. The CLI path is resolved
// to an absolute path (relative to the repo root) so the child can be spawned
// with cwd set to a temp workspace while the script itself resolves from the
// checkout — a bare relative script path would be looked up against cwd.
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'glight.js');

const VALID_SCENARIO = path.join(__dirname, 'fixtures', 'scenario-valid.json');
const CONFIG_FIXTURE = path.join(REPO_ROOT, 'tests', 'fixtures', 'config.platform-aware.json');
const FAILED_RESULT = require('../unit/result/fixtures/failed.json');
const { parseXml, findAll } = require('../helpers/parse-xml');

// Run the CLI as a child process. Returns { status, stdout, stderr }.
function runCli(args, opts = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: opts.cwd || REPO_ROOT,
    encoding: 'utf8',
    env: opts.env || process.env,
  });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

// Create a fresh temp workspace (a directory that will hold .glight/).
function makeWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-smoke-'));
}

describe('cli smoke (integration)', () => {
  let workspace;

  beforeEach(() => {
    workspace = makeWorkspace();
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  test('--version exits 0 and prints a semver', () => {
    const r = runCli(['--version']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  test('-V exits 0 and prints a semver', () => {
    const r = runCli(['-V']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  // Regression: version handling used to be a hand-rolled argv pre-scan
  // (`argv.some((a) => a === '--version')`) running ahead of commander. That
  // scan is positionally blind — it cannot honor the POSIX `--` separator,
  // which is a parser state transition rather than a matchable token — so it
  // hijacked `--version` even when supplied as an operand. `glight type --
  // --version` printed the version and exited 0 instead of typing the text,
  // and NO invocation could pass the literal value. Commander's own
  // `.version()` tracks that state, so the escape works again.
  //
  // Asserted via `config set` rather than `type` so the test needs no device.
  test('the POSIX `--` separator protects a leading-dash value from the version flag', () => {
    const configDir = path.join(workspace, '.glight');
    fs.mkdirSync(configDir, { recursive: true });
    fs.copyFileSync(CONFIG_FIXTURE, path.join(configDir, 'config.json'));

    const set = runCli(['config', 'set', 'build_command', '--', '--version'], { cwd: workspace });
    expect(set.status).toBe(0);
    // The giveaway for the old behavior: bare semver on stdout, exit 0.
    expect(set.stdout.trim()).not.toMatch(/^\d+\.\d+\.\d+$/);

    const get = runCli(['config', 'get', 'build_command'], { cwd: workspace });
    expect(get.status).toBe(0);
    const parsed = JSON.parse(get.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.data.value).toBe('--version');
  });

  test('validate on a valid scenario returns an ok:true envelope', () => {
    const r = runCli(['validate', VALID_SCENARIO]);
    expect(r.status).toBe(0);
    const parsed = JSON.parse(r.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.data.valid).toBe(true);
  });

  test('validate warns on an unsupported action; --strict turns it into a failure (#166)', () => {
    const file = path.join(workspace, 'clear-data.json');
    fs.writeFileSync(file, JSON.stringify({
      $schema_version: '2.1',
      scenario_id: 'clear_data_probe',
      name: 'Clear data probe',
      description: 'probe',
      platform: 'android',
      app_package: 'com.example.app',
      metadata: { app_version: '1.0.0', environment: 'staging' },
      steps: [{ id: 's1', action: 'clear_app_data', target_package: 'com.example.app', description: 'Clear app data' }],
      assertions: [],
    }));

    const warn = runCli(['validate', file]);
    expect(warn.status).toBe(0);
    const w = JSON.parse(warn.stdout);
    expect(w.ok).toBe(true);
    expect(w.data.warnings[0]).toMatchObject({ code: 'unsupported_action', path: 'steps[0]', step_id: 's1' });
    expect(w.hint).toBe('1 action(s) cannot replay unattended — see data.warnings');

    const strict = runCli(['validate', file, '--strict']);
    expect(strict.status).toBe(3); // EXIT.INVALID_INPUT
    const s = JSON.parse(strict.stdout);
    expect(s.ok).toBe(false);
    expect(s.data.warnings).toHaveLength(1);
  });

  test('validate warns on a dangling after_step; --strict exits 3 (#272)', () => {
    const file = path.join(__dirname, 'fixtures', 'scenario-dangling-after-step.json');

    const warn = runCli(['validate', file]);
    expect(warn.status).toBe(0);
    const w = JSON.parse(warn.stdout);
    expect(w.ok).toBe(true);
    expect(w.data.warnings).toEqual([
      expect.objectContaining({ code: 'dangling_after_step', path: 'assertions[0]', assertion_id: 'home_shown' }),
    ]);

    const strict = runCli(['validate', file, '--strict']);
    expect(strict.status).toBe(3); // EXIT.INVALID_INPUT
    const s = JSON.parse(strict.stdout);
    expect(s.ok).toBe(false);
    expect(s.data.valid).toBe(false);
    expect(s.error.message).toBe('scenario cannot replay unattended; see data.warnings');
    expect(s.hint).toBe('1 assertion(s) run after a step that does not exist — see data.warnings');
  });

  test('schema scenario prints parseable JSON', () => {
    const r = runCli(['schema', 'scenario']);
    expect(r.status).toBe(0);
    const parsed = JSON.parse(r.stdout);
    expect(parsed.type).toBe('object');
  });

  test('guide generate output contains no surviving {{ placeholder }}', () => {
    const r = runCli(['guide', 'generate']);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain('{{');
  });

  // #144: a workspace initialised by a pre-0.21 `glight init --agent claude`
  // (one-line command files, no skills) is flagged by guide and doctor, and a
  // re-run of init clears both.
  test('stale pre-0.21 claude integration: guide notice + doctor, cleared by init', () => {
    for (const topic of ['generate', 'execute', 'setup']) {
      const f = path.join(workspace, '.claude', 'commands', `glight-${topic}.md`);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(
        f,
        `Run \`glight guide ${topic}\` and follow it. Drive the device only through \`glight\` verbs (never assume resource-ids).\n`
      );
    }
    fs.writeFileSync(
      path.join(workspace, '.mcp.json'),
      JSON.stringify({ mcpServers: { glight: { command: 'glight', args: ['mcp'] } } }, null, 2) + '\n'
    );

    const staleGuide = runCli(['guide', 'execute'], { cwd: workspace });
    expect(staleGuide.status).toBe(0);
    expect(staleGuide.stdout.startsWith('> **Notice')).toBe(true);
    expect(staleGuide.stdout).toContain('`glight init --agent claude`');

    const staleDoctor = runCli(['doctor'], { cwd: workspace });
    expect(staleDoctor.status).toBe(0);
    const before = JSON.parse(staleDoctor.stdout);
    expect(before.ok).toBe(true);
    expect(before.data.initialised).toBe(true);
    expect(before.data.stale).toEqual(['claude']);
    expect(before.hint).toBe('run `glight init --agent claude`');

    const init = runCli(['init', '--agent', 'claude'], { cwd: workspace });
    expect(init.status).toBe(0);
    expect(JSON.parse(init.stdout).ok).toBe(true);

    const freshGuide = runCli(['guide', 'execute'], { cwd: workspace });
    expect(freshGuide.status).toBe(0);
    expect(freshGuide.stdout).not.toContain('**Notice');

    const after = JSON.parse(runCli(['doctor'], { cwd: workspace }).stdout);
    expect(after.ok).toBe(true);
    expect(after.data.stale).toEqual([]);
    expect(after.hint).toBeUndefined();
  });

  test('doctor in an empty dir is ok and points at init', () => {
    const r = runCli(['doctor'], { cwd: workspace });
    expect(r.status).toBe(0);
    const env = JSON.parse(r.stdout);
    const { checks, ...hostData } = env.data;
    expect(hostData).toEqual({ initialised: false, hosts: [], stale: [] });
    expect(checks.map((c) => c.name)).toEqual([
      'previous_workspace',
      'previous_host_files',
      'previous_gitignore',
      'previous_env_vars',
    ]);
    expect(env.hint).toMatch(/glight init --agent <host>/);
  });

  // #489: what a 1.x install left behind is reported, and never fails the verb.
  describe('doctor reports 1.x leftovers', () => {
    // The parent environment minus anything under the old prefix, so a
    // developer's own shell cannot change the report.
    const cleanEnv = (extra = {}) => ({
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('MAUTO_'))),
      GLIGHT_TELEMETRY: '0',
      ...extra,
    });
    const statuses = (env) => Object.fromEntries(env.data.checks.map((c) => [c.name, c.status]));

    test('an old-prefix variable and a leftover skill: ok, exit 0, both named with their fix', () => {
      fs.mkdirSync(path.join(workspace, '.git'));
      const skill = path.join('.claude', 'skills', 'mobile-automator-setup', 'SKILL.md');
      fs.mkdirSync(path.dirname(path.join(workspace, skill)), { recursive: true });
      fs.writeFileSync(path.join(workspace, skill), 'from 1.x\n');

      const r = runCli(['doctor'], { cwd: workspace, env: cleanEnv({ MAUTO_TIMEOUT_SCALE: '2' }) });

      expect(r.status).toBe(0);
      const env = JSON.parse(r.stdout);
      expect(env.ok).toBe(true);
      expect(statuses(env)).toEqual({
        previous_workspace: 'pass',
        previous_host_files: 'warn',
        previous_gitignore: 'pass',
        previous_env_vars: 'warn',
      });
      expect(env.hint).toContain(skill);
      expect(env.hint).toContain('MAUTO_TIMEOUT_SCALE (now GLIGHT_TIMEOUT_SCALE)');
    });

    test('in a 1.x workspace: ok, exit 0, and the hint names migrate', () => {
      fs.mkdirSync(path.join(workspace, '.git'));
      fs.mkdirSync(path.join(workspace, '.mobile-automator'));
      fs.writeFileSync(path.join(workspace, '.mobile-automator', 'config.json'), '{}\n');

      const r = runCli(['doctor'], { cwd: workspace, env: cleanEnv() });

      expect(r.status).toBe(0);
      const env = JSON.parse(r.stdout);
      expect(env.ok).toBe(true);
      expect(statuses(env).previous_workspace).toBe('warn');
      expect(env.hint).toContain('glight migrate');
    });

    test('a clean project in a clean environment: every check passes', () => {
      fs.mkdirSync(path.join(workspace, '.git'));
      const r = runCli(['doctor'], { cwd: workspace, env: cleanEnv() });
      expect(new Set(Object.values(statuses(JSON.parse(r.stdout))))).toEqual(new Set(['pass']));
    });
  });

  test('config get mode reads the workspace config value', () => {
    // Hand-write a workspace config (mirrors what `glight setup` produces).
    const configDir = path.join(workspace, '.glight');
    fs.mkdirSync(configDir, { recursive: true });
    fs.copyFileSync(CONFIG_FIXTURE, path.join(configDir, 'config.json'));

    const r = runCli(['config', 'get', 'mode'], { cwd: workspace });
    expect(r.status).toBe(0);
    const parsed = JSON.parse(r.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.data.key).toBe('mode');
    expect(parsed.data.value).toBe('platform-aware');
  });

  // #251: an engine switch clears the persisted device selection (ids differ
  // between engines) and says so in the envelope. Device-free.
  test('config set engine legacy clears the device selection and explains why', () => {
    const configDir = path.join(workspace, '.glight');
    fs.mkdirSync(path.join(configDir, '.session'), { recursive: true });
    fs.copyFileSync(CONFIG_FIXTURE, path.join(configDir, 'config.json'));
    const selection = path.join(configDir, '.session', 'selection.json');
    fs.writeFileSync(selection, JSON.stringify({ device: 'Pixel_9_Pro' }));
    const env = { ...process.env };
    delete env.MOBILEMCP_LEGACY_ROBOT;

    const r = runCli(['config', 'set', 'engine', 'legacy'], { cwd: workspace, env });
    expect(r.status).toBe(0);
    const parsed = JSON.parse(r.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.data).toEqual({
      key: 'engine',
      value: 'legacy',
      previous: 'mobilecli',
      device_selection_cleared: true,
    });
    expect(parsed.hint).toContain('`glight devices use <id>`');
    expect(fs.existsSync(selection)).toBe(false);

    const again = JSON.parse(runCli(['config', 'set', 'engine', 'legacy'], { cwd: workspace, env }).stdout);
    expect(again).toEqual({ ok: true, data: { key: 'engine', value: 'legacy' }, schema_version: parsed.schema_version });
  });

  // #274: JUnit export of a pre-written result file, through the real binary.
  // #295: the ResultStore constructor refuses the id and withEnvelope's
  // toEnvelope reports it — this proves that wiring through the real binary.
  describe('result write verbs refuse a --run-id with a path separator', () => {
    test.each([
      ['add-step', ['--step-id', 's1', '--status', 'pass']],
      ['add-assertion', ['--step-id', 's1', '--type', 'element_visible', '--pass', 'true']],
      ['add-crash', ['--crash-id', 'c1']],
      ['finalize', ['--status', 'passed']],
    ])('result %s --run-id ../escape is invalid_input, exit 3, and writes nothing', (verb, rest) => {
      const configDir = path.join(workspace, '.glight');
      fs.mkdirSync(configDir, { recursive: true });
      fs.copyFileSync(CONFIG_FIXTURE, path.join(configDir, 'config.json'));
      const before = fs.readdirSync(workspace).sort();

      const r = runCli(['result', verb, '--run-id', '../escape', ...rest], { cwd: workspace });

      expect(r.status).toBe(3); // EXIT.INVALID_INPUT
      expect(r.stderr).toBe('');
      const env = JSON.parse(r.stdout);
      expect(env.ok).toBe(false);
      expect(env.error).toEqual({ kind: 'invalid_input', message: 'invalid run id "../escape"' });
      expect(env.hint).toMatch(/cannot contain a path separator/);
      expect(fs.readdirSync(workspace).sort()).toEqual(before);
      expect(fs.existsSync(path.join(configDir, 'results'))).toBe(false);
    });
  });

  describe('result export --format junit', () => {
    function writeWorkspaceResult() {
      const configDir = path.join(workspace, '.glight');
      fs.mkdirSync(path.join(configDir, 'results'), { recursive: true });
      fs.copyFileSync(CONFIG_FIXTURE, path.join(configDir, 'config.json'));
      fs.writeFileSync(
        path.join(configDir, 'results', `${FAILED_RESULT.run_id}.json`),
        JSON.stringify(FAILED_RESULT, null, 2)
      );
    }

    test('returns well-formed XML in data.xml and exits 0 even though the run failed', () => {
      writeWorkspaceResult();
      const r = runCli(['result', 'export', '--run-id', FAILED_RESULT.run_id, '--format', 'junit'], { cwd: workspace });
      expect(r.status).toBe(0);
      expect(r.stderr).toBe('');
      const env = JSON.parse(r.stdout);
      expect(env.ok).toBe(true);
      expect(env.data).toMatchObject({ format: 'junit', path: null, suites: 1, tests: 6, failures: 3 });
      const [suite] = findAll(parseXml(env.data.xml), 'testsuite');
      expect(suite.attrs.name).toBe(FAILED_RESULT.scenario_id);
    });

    test('--out writes a parseable report file', () => {
      writeWorkspaceResult();
      const r = runCli(
        ['result', 'export', '--run-id', FAILED_RESULT.run_id, '--format', 'junit', '--out', 'reports/junit.xml'],
        { cwd: workspace }
      );
      expect(r.status).toBe(0);
      const env = JSON.parse(r.stdout);
      expect(env.data.xml).toBeUndefined();
      expect(fs.realpathSync(env.data.path)).toBe(fs.realpathSync(path.join(workspace, 'reports', 'junit.xml')));
      expect(parseXml(fs.readFileSync(env.data.path, 'utf8')).name).toBe('testsuites');
    });

    // #437: the same results as a self-contained HTML document.
    test('--format html returns the document in data.html, same counts, exit 0', () => {
      writeWorkspaceResult();
      const r = runCli(['result', 'export', '--run-id', FAILED_RESULT.run_id, '--format', 'html'], { cwd: workspace });
      expect(r.status).toBe(0);
      expect(r.stderr).toBe('');
      const env = JSON.parse(r.stdout);
      expect(env.data).toMatchObject({ format: 'html', path: null, suites: 1, tests: 6, failures: 3 });
      expect(env.data.xml).toBeUndefined();
      expect(env.data.html).toMatch(/^<!doctype html>\n/);
      expect(env.data.html).toContain('Content-Security-Policy');
      expect(env.data.html).toContain(FAILED_RESULT.scenario_id);
    });

    test('--format html --out writes the document', () => {
      writeWorkspaceResult();
      const r = runCli(
        ['result', 'export', '--run-id', FAILED_RESULT.run_id, '--format', 'html', '--out', 'reports/report.html'],
        { cwd: workspace }
      );
      expect(r.status).toBe(0);
      const env = JSON.parse(r.stdout);
      expect(env.data.html).toBeUndefined();
      expect(fs.realpathSync(env.data.path)).toBe(fs.realpathSync(path.join(workspace, 'reports', 'report.html')));
      expect(fs.readFileSync(env.data.path, 'utf8')).toMatch(/^<!doctype html>[\s\S]*<\/html>\n$/);
    });

    // A file that is not an object finalize wrote for this run id is refused
    // with an envelope, never a stack trace (#274 review, rounds 2 and 3).
    test.each([
      ['null', null],
      ['an array', []],
      ['a scalar', 'passed'],
      ['an empty object', {}],
      ['a mismatched run_id', () => ({ ...FAILED_RESULT, run_id: 'run_20990101_000000' })],
    ])('a result file holding %s is invalid_input, exit 3', (_label, value) => {
      writeWorkspaceResult();
      fs.writeFileSync(
        path.join(workspace, '.glight', 'results', `${FAILED_RESULT.run_id}.json`),
        JSON.stringify(typeof value === 'function' ? value() : value)
      );
      const r = runCli(['result', 'export', '--run-id', FAILED_RESULT.run_id, '--format', 'junit'], { cwd: workspace });
      expect(r.status).toBe(3); // EXIT.INVALID_INPUT
      expect(r.stderr).toBe('');
      const env = JSON.parse(r.stdout);
      expect(env.ok).toBe(false);
      expect(env.error.kind).toBe('invalid_input');
      expect(env.error.message).toMatch(/is not a finalized result/);
      expect(env.hint).toBeTruthy();
    });

    // A run-id-matching object off the current schema still exports, and a
    // run that is not green never renders as a green suite.
    test.each([
      ['a null metadata', () => ({ ...FAILED_RESULT, metadata: null })],
      ['a result missing its containers', () => {
        const { assertion_results, steps_executed, ...rest } = FAILED_RESULT; // eslint-disable-line no-unused-vars
        return rest;
      }],
      ['an off-enum status', () => ({ ...FAILED_RESULT, status: 'garbage', steps_executed: [], assertion_results: [] })],
      ['a null assertion', () => ({ ...FAILED_RESULT, assertion_results: [null] })],
      ['a null step', () => ({ ...FAILED_RESULT, steps_executed: [null] })],
      ['an assertion without assertion_id', () => ({ ...FAILED_RESULT, assertion_results: [{ status: 'failed', message: 'x' }] })],
      ['a step without step_id', () => ({ ...FAILED_RESULT, steps_executed: [{ status: 'failed' }] })],
    ])('a result file holding %s exports red, exit 0', (_label, value) => {
      writeWorkspaceResult();
      fs.writeFileSync(
        path.join(workspace, '.glight', 'results', `${FAILED_RESULT.run_id}.json`),
        JSON.stringify(value())
      );
      const r = runCli(['result', 'export', '--run-id', FAILED_RESULT.run_id, '--format', 'junit'], { cwd: workspace });
      expect(r.status).toBe(0);
      expect(r.stderr).toBe('');
      const env = JSON.parse(r.stdout);
      expect(env.ok).toBe(true);
      expect(env.data.failures).toBeGreaterThanOrEqual(1);
      expect(parseXml(env.data.xml).name).toBe('testsuites');
    });

    // The writer owns "finalized": whatever add-step + finalize write, export
    // reads — including a run recorded without --scenario-id and a run id
    // outside the run_YYYYMMDD_HHMMSS form (#274 review).
    test.each(['run_20261109_120000', 'ci-build-42'])(
      'a run recorded by add-step + finalize without --scenario-id exports (%s)',
      (runId) => {
        fs.mkdirSync(path.join(workspace, '.glight'), { recursive: true });
        fs.copyFileSync(CONFIG_FIXTURE, path.join(workspace, '.glight', 'config.json'));

        const add = runCli(['result', 'add-step', '--run-id', runId, '--step-id', 's1', '--status', 'fail'], { cwd: workspace });
        expect(JSON.parse(add.stdout).ok).toBe(true);

        // The step failed, so finalize derives `failed` and exits 6 (#296);
        // it still wrote a finalized file for this run id with no scenario id.
        const fin = runCli(['result', 'finalize', '--run-id', runId], { cwd: workspace });
        expect(fin.status).toBe(6);
        expect(JSON.parse(fin.stdout).data).toMatchObject({ run_id: runId, scenario_id: null, status: 'failed' });

        const r = runCli(['result', 'export', '--run-id', runId, '--format', 'junit'], { cwd: workspace });
        expect(r.stderr).toBe('');
        const env = JSON.parse(r.stdout);
        expect(env).toMatchObject({ ok: true });
        expect(r.status).toBe(0);
        expect(env.data.failures).toBeGreaterThanOrEqual(1); // the failed step s1
        const [suite] = findAll(parseXml(env.data.xml), 'testsuite');
        expect(suite.attrs.name).toBe(runId);
      }
    );

    test('an unknown format is an invalid_input envelope', () => {
      writeWorkspaceResult();
      const r = runCli(['result', 'export', '--run-id', FAILED_RESULT.run_id, '--format', 'sarif'], { cwd: workspace });
      expect(r.status).toBe(3); // EXIT.INVALID_INPUT
      const env = JSON.parse(r.stdout);
      expect(env.ok).toBe(false);
      expect(env.error.kind).toBe('invalid_input');
      expect(env.hint).toMatch(/junit/);
    });
  });

  // `glight run` (replay R1, #278; graduated in #284). Neither refusal needs a
  // device: both happen before anything connects.
  describe('run', () => {
    test('refuses a schema-invalid scenario with invalid_input (exit 3) in a workspace, no device needed', () => {
      const configDir = path.join(workspace, '.glight');
      fs.mkdirSync(configDir, { recursive: true });
      fs.copyFileSync(CONFIG_FIXTURE, path.join(configDir, 'config.json'));
      const invalid = path.join(workspace, 'invalid.json');
      fs.writeFileSync(invalid, JSON.stringify({ $schema_version: '2.1', scenario_id: 'smoke_invalid' }));

      const r = runCli(['run', invalid], { cwd: workspace });
      expect(r.status).toBe(3);
      const env = JSON.parse(r.stdout);
      expect(env.ok).toBe(false);
      expect(env.error.kind).toBe('invalid_input');
      expect(env.error.message).toBe('scenario failed schema validation');
    });

    test('refuses with the workspace failure (exit 5) outside a workspace', () => {
      // A .git boundary stops discovery here, so no ancestor workspace is found.
      fs.mkdirSync(path.join(workspace, '.git'));
      const r = runCli(['run', VALID_SCENARIO], { cwd: workspace });
      expect(r.status).toBe(5);
      const env = JSON.parse(r.stdout);
      expect(env.error.kind).toBe('environment');
      expect(env.hint).toMatch(/glight setup/);
      expect(fs.existsSync(path.join(workspace, '.glight'))).toBe(false);
    });

    test('is listed in --help', () => {
      const r = runCli(['--help']);
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/^\s+run\b/m);
      expect(r.stdout).toMatch(/^\s+validate\b/m);
    });
  });
  // `glight suite` (#438): its refusals happen before anything connects too.
  // A whole suite on a fake bridge is tests/unit/cli/suite-verb.test.js.
  describe('suite', () => {
    test('refuses a directory holding a schema-invalid scenario with invalid_input (exit 3), running nothing', () => {
      const configDir = path.join(workspace, '.glight');
      fs.mkdirSync(configDir, { recursive: true });
      fs.copyFileSync(CONFIG_FIXTURE, path.join(configDir, 'config.json'));
      const flows = path.join(workspace, 'flows');
      fs.mkdirSync(flows);
      fs.copyFileSync(VALID_SCENARIO, path.join(flows, 'a.json'));
      fs.writeFileSync(path.join(flows, 'b.json'), JSON.stringify({ $schema_version: '2.1', scenario_id: 'smoke_invalid' }));

      const r = runCli(['suite', flows], { cwd: workspace });
      expect(r.status).toBe(3);
      const env = JSON.parse(r.stdout);
      expect(env.error.kind).toBe('invalid_input');
      expect(env.error.message).toBe('scenario failed schema validation');
      expect(fs.existsSync(path.join(configDir, 'results'))).toBe(false);
    });

    test('is listed in --help', () => {
      const r = runCli(['--help']);
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/^\s+suite\b/m);
    });
  });

  // #487: the package also installs a command named after itself, so that
  // `npx glight-cli <verb>` works. It is the same file under another name, as
  // npm links it, and the help text names `glight` whichever name ran it.
  describe('invoked as glight-cli', () => {
    let binDir;
    let alias;

    beforeAll(() => {
      binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-alias-'));
      alias = path.join(binDir, 'glight-cli');
      fs.symlinkSync(CLI, alias);
    });

    afterAll(() => {
      fs.rmSync(binDir, { recursive: true, force: true });
    });

    const runAlias = (args) => {
      const res = spawnSync(process.execPath, [alias, ...args], { cwd: binDir, encoding: 'utf8' });
      return { status: res.status, stdout: res.stdout || '' };
    };

    test('--version prints the package version', () => {
      const r = runAlias(['--version']);
      expect(r.status).toBe(0);
      expect(r.stdout.trim()).toBe(require('../../package.json').version);
    });

    test('--help prints the usage as glight', () => {
      const r = runAlias(['--help']);
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/^Usage: glight /m);
      expect(r.stdout).not.toMatch(/glight-cli/);
    });
  });
});
