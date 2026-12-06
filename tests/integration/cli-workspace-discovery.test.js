'use strict';

// Upward workspace discovery through the REAL bin (#188).
//
// Spawned rather than in-process because the defect lived in run() — the only
// production caller of buildProgram() — which passed no root at all. An
// in-process test that injects a root can never see that.
//
// Every fixture has a `.git` at its project root so discovery stops there and
// cannot wander into whatever sits above os.tmpdir() on the test machine.
// Roots go through realpathSync: macOS's /tmp is a symlink to /private/tmp and
// the child's process.cwd() reports the physical path, which is what the
// no-workspace hint names.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { hasLocalConsent } = require('../../src/observe/consent');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'glight.js');

// Log settings are pinned so the file-sink assertion does not depend on the
// ambient environment: GLIGHT_LOG_DIR would relocate the log out of the
// workspace, which is the very thing under test.
function childEnv() {
  const env = { ...process.env, GLIGHT_LOG_LEVEL: 'info' };
  delete env.GLIGHT_LOG_DIR;
  delete env.GLIGHT_RUN_ID;
  return env;
}

function runCli(args, cwd) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: childEnv() });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

const envelopeOf = (r) => JSON.parse(r.stdout.trim().split('\n').pop());

function tmpProject() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-discovery-')));
  fs.mkdirSync(path.join(root, '.git'));
  return root;
}

describe('workspace discovery (integration, #188)', () => {
  let root;

  beforeEach(() => {
    root = tmpProject();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('with a workspace at the project root', () => {
    let nested;

    beforeEach(() => {
      const setup = runCli(['setup', '--mode', 'platform-aware'], root);
      expect(setup.status).toBe(0);
      nested = path.join(root, 'src', 'deep', 'nested');
      fs.mkdirSync(nested, { recursive: true });
    });

    test('config unset from a subdirectory removes the key from the root config', () => {
      runCli(['config', 'set', 'app_id', 'com.acme.app'], nested);
      const r = runCli(['config', 'unset', 'app_id'], nested);
      expect(r.status).toBe(0);
      expect(envelopeOf(r)).toMatchObject({ ok: true, data: { key: 'app_id', removed: true, declared: false } });
      const cfg = JSON.parse(fs.readFileSync(path.join(root, '.glight', 'config.json'), 'utf8'));
      expect(cfg.app_id).toBeUndefined();
      expect(fs.existsSync(path.join(nested, '.glight'))).toBe(false);
    });

    test('config get from a subdirectory returns the root workspace value', () => {
      const r = runCli(['config', 'get', 'mode'], nested);
      expect(r.status).toBe(0);
      expect(envelopeOf(r)).toMatchObject({ ok: true, data: { key: 'mode', value: 'platform-aware' } });
    });

    test('config set from a subdirectory writes the root config, not a new one in cwd', () => {
      const r = runCli(['config', 'set', 'app_id', 'com.acme.app'], nested);
      expect(r.status).toBe(0);
      const cfg = JSON.parse(fs.readFileSync(path.join(root, '.glight', 'config.json'), 'utf8'));
      expect(cfg.app_id).toBe('com.acme.app');
      expect(fs.existsSync(path.join(nested, '.glight'))).toBe(false);
    });

    test('memory add from a subdirectory lands in the root store, and memory show there sees it', () => {
      const add = runCli(['memory', 'add', 'login needs a 2s settle', '--kind', 'app-knowledge'], nested);
      expect(add.status).toBe(0);
      expect(envelopeOf(add).ok).toBe(true);
      expect(fs.existsSync(path.join(nested, '.glight'))).toBe(false);

      const show = runCli(['memory', 'show', '--kind', 'app-knowledge'], nested);
      expect(show.status).toBe(0);
      expect(show.stdout).toContain('login needs a 2s settle');
    });

    test('works from inside .glight/scenarios/', () => {
      const scenarios = path.join(root, '.glight', 'scenarios');
      fs.mkdirSync(scenarios, { recursive: true });
      const r = runCli(['config', 'get', 'mode'], scenarios);
      expect(envelopeOf(r).data.value).toBe('platform-aware');
      expect(fs.existsSync(path.join(scenarios, '.glight'))).toBe(false);
    });

    test('result add-step from a subdirectory writes into the root workspace', () => {
      const r = runCli(
        ['result', 'add-step', '--run-id', 'run_20260928_120000', '--step-id', 's1', '--status', 'pass'],
        nested
      );
      expect(r.status).toBe(0);
      expect(fs.existsSync(path.join(root, '.glight', 'results'))).toBe(true);
      expect(fs.readdirSync(path.join(root, '.glight', 'results')).length).toBeGreaterThan(0);
      expect(fs.existsSync(path.join(nested, '.glight'))).toBe(false);
    });

    test('the verb.end record lands in the discovered workspace .logs/', () => {
      runCli(['config', 'get', 'mode'], nested);
      const logFile = path.join(root, '.glight', '.logs', 'glight.ndjson');
      expect(fs.existsSync(logFile)).toBe(true);
      const events = fs
        .readFileSync(logFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      expect(events).toContainEqual(expect.objectContaining({ event: 'verb.end', verb: 'config', ok: true }));
    });

    test('setup from a subdirectory creates a nested workspace in cwd and names the ancestor', () => {
      const r = runCli(['setup'], nested);
      expect(r.status).toBe(0);
      const env = envelopeOf(r);
      expect(env.ok).toBe(true);
      expect(env.hint).toContain(root);
      expect(fs.existsSync(path.join(nested, '.glight', 'config.json'))).toBe(true);
    });

    // telemetry status/enable/disable/flush are requireWorkspace-gated on the
    // same grounds as config get/set: they read or write the root workspace's
    // config.json (status/enable/disable) or its .logs/telemetry.spool
    // (flush), and none of that belongs in a phantom cwd-relative workspace.
    test('telemetry status from a subdirectory reports the root workspace', () => {
      const r = runCli(['telemetry', 'status'], nested);
      expect(r.status).toBe(0);
      expect(envelopeOf(r)).toMatchObject({ ok: true, data: { enabled: false, reason: 'not_configured' } });
    });

    test('telemetry enable from a subdirectory writes the root config, not a new one in cwd', () => {
      const r = runCli(['telemetry', 'enable'], nested);
      expect(r.status).toBe(0);
      const cfg = JSON.parse(fs.readFileSync(path.join(root, '.glight', 'config.json'), 'utf8'));
      expect(cfg.telemetry.enabled).toBe(true);
      expect(fs.existsSync(path.join(nested, '.glight'))).toBe(false);
      // The per-user consent (#348) is recorded for the discovered root, in
      // the isolated XDG_CONFIG_HOME childEnv() passes down, not for cwd.
      expect(hasLocalConsent(root)).toBe(true);
      expect(hasLocalConsent(nested)).toBe(false);
    });
  });

  describe('with no workspace anywhere up to the .git boundary', () => {
    let sub;

    beforeEach(() => {
      sub = path.join(root, 'app');
      fs.mkdirSync(sub);
    });

    const expectNoWorkspace = (r) => {
      expect(r.status).toBe(5);
      const env = envelopeOf(r);
      expect(env.ok).toBe(false);
      expect(env.error.kind).toBe('environment');
      expect(env.hint).toContain(sub);
      expect(env.hint).toContain(root);
      expect(env.hint).toMatch(/glight setup/);
    };

    test('config get fails honestly instead of ok:true with a missing value', () => {
      expectNoWorkspace(runCli(['config', 'get', 'mode'], sub));
    });

    test('config set fails and creates no .glight/', () => {
      expectNoWorkspace(runCli(['config', 'set', 'app_id', 'com.acme.app'], sub));
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    test('config unset fails and creates no .glight/', () => {
      expectNoWorkspace(runCli(['config', 'unset', 'mode'], sub));
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    test('memory show fails instead of reporting an empty store', () => {
      expectNoWorkspace(runCli(['memory', 'show'], sub));
    });

    test('memory add fails and writes nothing', () => {
      expectNoWorkspace(runCli(['memory', 'add', 'x', '--kind', 'preferences'], sub));
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    test('result add-step fails and writes nothing', () => {
      expectNoWorkspace(
        runCli(['result', 'add-step', '--run-id', 'run_20260928_120000', '--step-id', 's1', '--status', 'pass'], sub)
      );
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    test('result finalize fails', () => {
      expectNoWorkspace(runCli(['result', 'finalize', '--run-id', 'run_20260928_120000'], sub));
    });

    test('telemetry status fails instead of reporting not_configured for the wrong reason', () => {
      expectNoWorkspace(runCli(['telemetry', 'status'], sub));
    });

    test('telemetry enable fails and creates no .glight/', () => {
      expectNoWorkspace(runCli(['telemetry', 'enable'], sub));
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    // The two device verbs whose whole job is persisting workspace state
    // (the daemon handle, the device selection — both under
    // .glight/.session/) join the gated set: ok:true plus a phantom
    // workspace tree is the exact #188 pathology.
    test('session start fails and creates no .glight/', () => {
      expectNoWorkspace(runCli(['session', 'start'], sub));
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    test('devices use fails and creates no .glight/', () => {
      expectNoWorkspace(runCli(['devices', 'use', 'emulator-5554'], sub));
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    // Read-only device use stays zero-config, but the daemon must not
    // autostart into a workspace-less cwd: the verb connects one-shot and
    // leaves nothing behind.
    test('devices stays tolerant but spawns no daemon and creates no .glight/', () => {
      const r = runCli(['devices'], sub);
      expect(r.status).toBe(0);
      expect(envelopeOf(r).ok).toBe(true);
      expect(Array.isArray(envelopeOf(r).data)).toBe(true);
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    test('guide stays tolerant: raw content, exit 0', () => {
      const r = runCli(['guide', 'execute'], sub);
      expect(r.status).toBe(0);
      expect(r.stdout.length).toBeGreaterThan(0);
    });

    test('setup still scaffolds in cwd', () => {
      const r = runCli(['setup'], sub);
      expect(r.status).toBe(0);
      expect(envelopeOf(r).hint).toBeUndefined();
      expect(fs.existsSync(path.join(sub, '.glight', 'config.json'))).toBe(true);
    });
  });

  describe('with only a legacy mobile-automator/ workspace', () => {
    test('a requireWorkspace verb fails environment and names the legacy folder', () => {
      fs.mkdirSync(path.join(root, 'mobile-automator'));
      fs.writeFileSync(path.join(root, 'mobile-automator', 'config.json'), '{"mode":"platform-aware"}\n');
      const r = runCli(['config', 'get', 'mode'], root);
      expect(r.status).toBe(5);
      expect(envelopeOf(r).error.message).toContain('legacy');
    });

    test('setup from a subdirectory refuses instead of nesting a second workspace', () => {
      fs.mkdirSync(path.join(root, 'mobile-automator'));
      fs.writeFileSync(path.join(root, 'mobile-automator', 'config.json'), '{"mode":"platform-aware"}\n');
      const app = path.join(root, 'app');
      fs.mkdirSync(app);
      const r = runCli(['setup'], app);
      expect(r.status).toBe(5);
      expect(envelopeOf(r).error.message).toContain('legacy');
      expect(fs.existsSync(path.join(app, '.glight'))).toBe(false);
    });

    test('a legacy workspace nearer than a new one shadows it: setup refuses', () => {
      fs.mkdirSync(path.join(root, '.glight'));
      fs.writeFileSync(path.join(root, '.glight', 'config.json'), '{"mode":"platform-aware"}\n');
      const app = path.join(root, 'app');
      fs.mkdirSync(path.join(app, 'mobile-automator'), { recursive: true });
      fs.writeFileSync(path.join(app, 'mobile-automator', 'config.json'), '{"mode":"platform-aware"}\n');
      const r = runCli(['setup'], app);
      expect(r.status).toBe(5);
      expect(envelopeOf(r).error.message).toContain('legacy');
      expect(fs.existsSync(path.join(app, '.glight'))).toBe(false);
      const g = runCli(['config', 'get', 'mode'], app);
      expect(g.status).toBe(5);
    });

    test('setup at the project root refuses too', () => {
      fs.mkdirSync(path.join(root, 'mobile-automator'));
      fs.writeFileSync(path.join(root, 'mobile-automator', 'config.json'), '{"mode":"platform-aware"}\n');
      const r = runCli(['setup'], root);
      expect(r.status).toBe(5);
      expect(fs.existsSync(path.join(root, '.glight'))).toBe(false);
    });
  });

  // The 1.x hidden folder. Nothing adopts it or reads it: every workspace verb
  // and `setup` fail environment (exit 5) and point at `glight migrate`.
  describe('with a 1.x .mobile-automator/ workspace', () => {
    function makePrevious(dir) {
      fs.mkdirSync(path.join(dir, '.mobile-automator'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.mobile-automator', 'config.json'), '{"mode":"platform-agnostic"}\n');
    }

    test('a requireWorkspace verb fails environment and names migrate and the old daemon', () => {
      makePrevious(root);
      const r = runCli(['config', 'get', 'mode'], root);
      expect(r.status).toBe(5);
      const env = envelopeOf(r);
      expect(env.ok).toBe(false);
      expect(env.error.kind).toBe('environment');
      expect(env.error.message).toContain(path.join(root, '.mobile-automator'));
      expect(env.hint).toContain('glight migrate');
      expect(env.hint).toContain('pkill -f mauto-session-daemon');
    });

    test('the same failure from a subdirectory, and nothing is written into the old folder', () => {
      makePrevious(root);
      const sub = path.join(root, 'app', 'src');
      fs.mkdirSync(sub, { recursive: true });
      const r = runCli(['config', 'set', 'app_id', 'x'], sub);
      expect(r.status).toBe(5);
      expect(envelopeOf(r).hint).toContain('glight migrate');
      expect(fs.readdirSync(path.join(root, '.mobile-automator'))).toEqual(['config.json']);
      expect(fs.readFileSync(path.join(root, '.mobile-automator', 'config.json'), 'utf8')).toBe('{"mode":"platform-agnostic"}\n');
      expect(fs.existsSync(path.join(sub, '.glight'))).toBe(false);
    });

    test('setup refuses instead of creating an empty .glight/ beside it', () => {
      makePrevious(root);
      const r = runCli(['setup', '--mode', 'agnostic'], root);
      expect(r.status).toBe(5);
      expect(envelopeOf(r).hint).toContain('glight migrate');
      expect(fs.existsSync(path.join(root, '.glight'))).toBe(false);
    });

    test('setup from a subdirectory refuses too', () => {
      makePrevious(root);
      const app = path.join(root, 'app');
      fs.mkdirSync(app);
      const r = runCli(['setup'], app);
      expect(r.status).toBe(5);
      expect(fs.existsSync(path.join(app, '.glight'))).toBe(false);
    });

    test('with both folders in one directory the verbs use .glight/', () => {
      makePrevious(root);
      fs.mkdirSync(path.join(root, '.glight'));
      fs.writeFileSync(path.join(root, '.glight', 'config.json'), '{"mode":"platform-aware"}\n');
      const r = runCli(['config', 'get', 'mode'], root);
      expect(r.status).toBe(0);
      expect(envelopeOf(r).data.value).toBe('platform-aware');
      const w = runCli(['config', 'set', 'app_id', 'x'], root);
      expect(w.status).toBe(0);
      expect(fs.readFileSync(path.join(root, '.mobile-automator', 'config.json'), 'utf8')).toBe('{"mode":"platform-agnostic"}\n');
    });
  });
});
