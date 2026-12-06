'use strict';

// `glight migrate` through the REAL bin (#488): one envelope, and a workspace
// the next verb discovers. Spawned, because the verb's reach into run() (cwd,
// discovery before the program is built, the log sink that only writes once a
// workspace exists) is exactly what an in-process call would skip.
//
// Every project has a `.git` at its root, so discovery stops there. The child
// gets an isolated XDG_CONFIG_HOME (the consent record) and telemetry off.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const consent = require('../../src/observe/consent');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'glight.js');

const OLD = '.mobile-automator';
const NEW = '.glight';

let base;
let root;
let env;

function write(rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function runCli(args, cwd, extraEnv = {}) {
  const childEnv = { ...process.env, ...env, ...extraEnv };
  delete childEnv.GLIGHT_LOG_DIR;
  delete childEnv.GLIGHT_RUN_ID;
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: childEnv });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

// Exactly one line on stdout, and it is the envelope.
function oneEnvelope(r) {
  const lines = r.stdout.trim().split('\n');
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]);
}

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-migrate-it-')));
  root = path.join(base, 'project');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  env = { XDG_CONFIG_HOME: path.join(base, 'xdg'), GLIGHT_TELEMETRY: '0', GLIGHT_LOG_LEVEL: 'info' };
  // A 1.x-shaped workspace and what 1.x `init --agent claude` left beside it.
  write(`${OLD}/config.json`, `${JSON.stringify({ mode: 'platform-agnostic' }, null, 2)}\n`);
  write(`${OLD}/scenarios/login.json`, '{"id":"login"}\n');
  write('.claude/commands/mobile-automator-execute.md', 'old');
  write('.claude/skills/mobile-automator-execute/SKILL.md', 'old');
  write('.mcp.json', `${JSON.stringify({ mcpServers: { mauto: { command: 'mauto', args: ['mcp'] } } }, null, 2)}\n`);
  write('.gitignore', '.mobile-automator/.session/\n');
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('glight migrate (integration, #488)', () => {
  test('before it runs, a verb fails naming `glight migrate`', () => {
    const r = runCli(['config', 'get', 'mode'], root);
    expect(r.status).toBe(5);
    expect(oneEnvelope(r).hint).toContain('glight migrate');
  });

  test('moves the workspace in one envelope; then `config get mode` succeeds; then nothing to do', () => {
    const first = runCli(['migrate'], root, { MAUTO_LOG_DIR: '/x' });
    expect(first.status).toBe(0);
    const envelope = oneEnvelope(first);
    expect(envelope.ok).toBe(true);
    expect(Object.keys(envelope).sort()).toEqual(['data', 'hint', 'ok', 'schema_version']);
    expect(envelope.data).toEqual({
      status: 'migrated',
      root,
      renamed: { from: OLD, to: NEW },
      consent: 'absent',
      host_files: {
        written: [
          path.join('.claude', 'commands', 'glight-generate.md'),
          path.join('.claude', 'commands', 'glight-execute.md'),
          path.join('.claude', 'commands', 'glight-setup.md'),
          path.join('.claude', 'skills', 'glight-generate', 'SKILL.md'),
          path.join('.claude', 'skills', 'glight-execute', 'SKILL.md'),
          path.join('.claude', 'skills', 'glight-setup', 'SKILL.md'),
          '.mcp.json',
        ],
        removed: [
          path.join('.claude', 'commands', 'mobile-automator-execute.md'),
          path.join('.claude', 'skills', 'mobile-automator-execute', 'SKILL.md'),
        ],
      },
      leftovers: { gitignore: ['.mobile-automator/.session/'], env: ['MAUTO_LOG_DIR'] },
    });
    expect(envelope.hint).toContain('pkill -f mauto-session-daemon');
    expect(fs.existsSync(path.join(root, OLD))).toBe(false);
    expect(fs.readFileSync(path.join(root, NEW, 'scenarios', 'login.json'), 'utf8')).toBe('{"id":"login"}\n');
    expect(JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'))).toEqual({
      mcpServers: { glight: { command: 'glight', args: ['mcp'] } },
    });
    expect(fs.readFileSync(path.join(root, '.gitignore'), 'utf8')).toBe('.mobile-automator/.session/\n');

    const get = runCli(['config', 'get', 'mode'], root);
    expect(get.status).toBe(0);
    expect(oneEnvelope(get)).toMatchObject({ ok: true, data: { value: 'platform-agnostic' } });

    const second = runCli(['migrate'], root);
    expect(second.status).toBe(0);
    expect(oneEnvelope(second).data).toEqual({
      status: 'nothing_to_do',
      root,
      renamed: null,
      consent: 'absent',
      host_files: { written: [], removed: [] },
      leftovers: { gitignore: ['.mobile-automator/.session/'], env: [] },
    });
  });

  test('from a subdirectory: migrates the project root, and leaves nothing in the subdirectory', () => {
    const sub = path.join(root, 'app', 'src');
    fs.mkdirSync(sub, { recursive: true });

    const r = runCli(['migrate'], sub);

    expect(r.status).toBe(0);
    expect(oneEnvelope(r).data).toMatchObject({ status: 'migrated', root, renamed: { from: OLD, to: NEW } });
    expect(fs.existsSync(path.join(root, NEW, 'config.json'))).toBe(true);
    expect(fs.readdirSync(sub)).toEqual([]);
    expect(fs.readdirSync(path.join(root, 'app'))).toEqual(['src']);
    const get = runCli(['config', 'get', 'mode'], sub);
    expect(get.status).toBe(0);
  });

  test("carries this project's consent over from the 1.x record", () => {
    const previous = consent.previousConsentPath({ env });
    fs.mkdirSync(path.dirname(previous), { recursive: true });
    fs.writeFileSync(previous, JSON.stringify({ projects: { [root]: true, '/another/project': true } }));

    const r = runCli(['migrate'], root);

    expect(oneEnvelope(r).data.consent).toBe('copied');
    expect(JSON.parse(fs.readFileSync(consent.consentPath({ env }), 'utf8'))).toEqual({ projects: { [root]: true } });
  });

  test('both folders present: exit 5, one envelope naming both, nothing moved', () => {
    write(`${NEW}/config.json`, '{}\n');
    const r = runCli(['migrate'], root);
    expect(r.status).toBe(5);
    const envelope = oneEnvelope(r);
    expect(envelope.ok).toBe(false);
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain(path.join(root, OLD));
    expect(envelope.error.message).toContain(path.join(root, NEW));
    expect(fs.existsSync(path.join(root, OLD, 'config.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.claude', 'commands', 'mobile-automator-execute.md'))).toBe(true);
  });

  test('--human renders the same outcome as text', () => {
    const r = runCli(['--human', 'migrate'], root);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^ok: /);
    expect(r.stdout).toContain('pkill -f mauto-session-daemon');
  });

  test('is in --help, described by what it moves', () => {
    const r = runCli(['migrate', '--help'], root);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Move a .mobile-automator/ workspace to .glight/');
    // Help is not a run: nothing moved.
    expect(fs.existsSync(path.join(root, OLD, 'config.json'))).toBe(true);
  });
});
