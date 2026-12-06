'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');

const { HOSTS } = require('../../../src/init/host-plan');
const { doctorReport } = require('../../../src/init/doctor');
const { ok } = require('../../../src/output/envelope');

const entry = (agent, { installed = true, stale = false } = {}) => ({
  agent,
  installed,
  stale,
  files: [{ path: `/p/${agent}/f`, status: stale ? 'outdated' : installed ? 'current' : 'missing' }],
  mcp: null,
});
const report = (overrides) => HOSTS.map((a) => entry(a, overrides[a] || { installed: false }));

// The host-integration half of the report (#144), with a clean environment
// injected so a developer's own shell cannot change it. The leftover checks
// (`data.checks`, #489) have their own describe below.
const realDoctorReport = doctorReport;
const hostReport = (args) => {
  const { data, hint } = realDoctorReport({ env: {}, ...args });
  const { checks, ...rest } = data;
  expect(checks.map((c) => c.status)).toEqual(checks.map(() => 'pass'));
  return { data: rest, hint };
};

describe('doctorReport (#144)', () => {
  test('nothing installed → not initialised, hint names init', () => {
    const { data, hint } = hostReport({ projectRoot: '/p', inspect: () => report({}) });
    expect(data).toEqual({ initialised: false, hosts: [], stale: [] });
    expect(hint).toBe(
      `no host integration found — run \`glight init --agent <host>\` (${HOSTS.join(' | ')} | all)`
    );
  });

  test('all installed hosts current → no hint', () => {
    const { data, hint } = hostReport({
      projectRoot: '/p',
      inspect: () => report({ claude: {}, cursor: {} }),
    });
    expect(data.initialised).toBe(true);
    expect(data.hosts.map((h) => h.agent)).toEqual(['claude', 'cursor']);
    expect(data.stale).toEqual([]);
    expect(hint).toBeNull();
    // Only {agent, stale, files, mcp} per host.
    expect(Object.keys(data.hosts[0]).sort()).toEqual(['agent', 'files', 'mcp', 'stale']);
  });

  test('one stale host → hint names its init command', () => {
    const { data, hint } = hostReport({
      projectRoot: '/p',
      inspect: () => report({ claude: { stale: true }, gemini: {} }),
    });
    expect(data.stale).toEqual(['claude']);
    expect(hint).toBe('run `glight init --agent claude`');
  });

  test('two stale hosts → one command per host, joined with "; "', () => {
    const { data, hint } = hostReport({
      projectRoot: '/p',
      inspect: () => report({ copilot: { stale: true }, claude: { stale: true } }),
    });
    expect(data.stale).toEqual(['claude', 'copilot']);
    expect(hint).toBe('run `glight init --agent claude`; run `glight init --agent copilot`');
  });

  test('every host stale → --agent all', () => {
    const all = Object.fromEntries(HOSTS.map((a) => [a, { stale: true }]));
    const { data, hint } = hostReport({ projectRoot: '/p', inspect: () => report(all) });
    expect(data.stale).toEqual(HOSTS);
    expect(hint).toBe('run `glight init --agent all`');
  });

  test('inspects the given projectRoot', () => {
    const inspect = jest.fn(() => report({}));
    hostReport({ projectRoot: '/some/root', inspect });
    expect(inspect).toHaveBeenCalledWith('/some/root');
  });

  test('inspect failure propagates (classified by the envelope boundary)', () => {
    const err = Object.assign(new Error('EACCES'), { code: 'EACCES' });
    expect(() =>
      hostReport({
        projectRoot: '/p',
        inspect: () => {
          throw err;
        },
      })
    ).toThrow(err);
  });

  test('a real empty dir reports nothing installed', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-doctor-'));
    const { data } = hostReport({ projectRoot, inspect: require('../../../src/init/host-plan').inspectHosts });
    expect(data).toEqual({ initialised: false, hosts: [], stale: [] });
  });

  test('the CLI wraps {data, hint} into the ok envelope', () => {
    const { data, hint } = hostReport({
      projectRoot: '/p',
      inspect: () => report({ claude: { stale: true } }),
    });
    const env = ok(data, hint);
    expect(env.ok).toBe(true);
    expect(Object.keys(env.data).sort()).toEqual(['hosts', 'initialised', 'stale']);
    expect(env.hint).toContain('glight init --agent claude');
  });
});

describe('doctor --human rendering (via the shared envelope renderer)', () => {
  const { render } = require('../../../src/output/envelope');

  test('renders the data keys and the hint', () => {
    const { data, hint } = hostReport({
      projectRoot: '/p',
      inspect: () => report({ claude: { stale: true } }),
    });
    const out = render(ok(data, hint), { human: true });
    expect(out).toContain('ok: initialised, hosts, stale');
    expect(out).toContain('hint: run `glight init --agent claude`');
  });
});

// #489: what a 1.x install left behind. Real temp projects, an injected env,
// and the names 1.x shipped spelled out on purpose: they must not move with
// the current brand.
describe('doctorReport: 1.x leftovers (#489)', () => {
  const { inspectHosts } = require('../../../src/init/host-plan');
  const { ADAPTERS } = require('../../../src/init/adapters');
  const { findWorkspaceRoot } = require('../../../src/workspace/discover');
  const { snapshot } = require('../../helpers/safe-fs-fixture');

  const CHECKS = ['previous_workspace', 'previous_host_files', 'previous_gitignore', 'previous_env_vars'];
  const MAUTO_ENTRY = { command: 'mauto', args: ['mcp'] };

  function write(root, rel, content) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  }

  // A project with a `.git` boundary; `workspace` is the folder name its
  // config.json sits under, or null for none.
  function project(workspace = '.glight') {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-doctor-')));
    const root = path.join(base, 'project');
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    if (workspace) write(root, `${workspace}/config.json`, '{"mode":"platform-aware"}\n');
    return root;
  }

  // As the CLI calls it: the discovery result for where the user stands.
  function doctor(root, env = {}, start = root) {
    return doctorReport({ projectRoot: root, inspect: inspectHosts, env, workspace: findWorkspaceRoot(start) });
  }
  const check = (data, name) => data.checks.find((c) => c.name === name);

  test('a clean project in a clean environment passes every check, with nothing found and no fix', () => {
    const root = project();
    ADAPTERS.claude.apply({ projectRoot: root });
    ADAPTERS.cursor.apply({ projectRoot: root });
    write(root, '.gitignore', 'node_modules/\n.glight/.logs/\n');

    const { data, hint } = doctor(root, { PATH: '/usr/bin', GLIGHT_TIMEOUT_SCALE: '2' });

    expect(Object.keys(data)).toEqual(['initialised', 'hosts', 'stale', 'checks']);
    expect(data.checks.map((c) => c.name)).toEqual(CHECKS);
    for (const c of data.checks) {
      expect(c).toEqual({ name: c.name, status: 'pass', message: expect.any(String), found: [], fix: null });
    }
    expect(hint).toBeNull();
  });

  test('an old-prefix variable is listed with its new name; the value is never printed', () => {
    const root = project();
    const { data, hint } = doctor(root, { MAUTO_TIMEOUT_SCALE: '2', MAUTO_TELEMETRY_TOKEN: 'sekret-value' });

    const c = check(data, 'previous_env_vars');
    expect(c.status).toBe('warn');
    expect(c.found).toEqual([
      { name: 'MAUTO_TELEMETRY_TOKEN', replacement: 'GLIGHT_TELEMETRY_TOKEN', still_read: false },
      { name: 'MAUTO_TIMEOUT_SCALE', replacement: 'GLIGHT_TIMEOUT_SCALE', still_read: false },
    ]);
    expect(c.message).toContain('MAUTO_TIMEOUT_SCALE');
    expect(c.message).toContain('GLIGHT_TIMEOUT_SCALE');
    expect(c.message).toMatch(/no longer read/);
    expect(c.fix).toMatch(/rename/i);
    expect(hint).toContain('MAUTO_TIMEOUT_SCALE');
    expect(hint).toContain('GLIGHT_TIMEOUT_SCALE');
    expect(JSON.stringify({ data, hint })).not.toContain('sekret-value');
    // The other checks are untouched by it.
    expect(data.checks.filter((x) => x.status === 'warn').map((x) => x.name)).toEqual(['previous_env_vars']);
  });

  test('the old telemetry opt-out set to 0 is reported as still honoured', () => {
    const { data } = doctor(project(), { MAUTO_TELEMETRY: '0' });
    const c = check(data, 'previous_env_vars');
    expect(c.status).toBe('warn');
    expect(c.found).toEqual([{ name: 'MAUTO_TELEMETRY', replacement: 'GLIGHT_TELEMETRY', still_read: true }]);
    expect(c.message).toContain('MAUTO_TELEMETRY=0 still disables telemetry');
    expect(c.message).toContain('GLIGHT_TELEMETRY');
    expect(c.message).not.toMatch(/no longer read/);
  });

  test('any other value of the old telemetry variable is ignored like the rest', () => {
    const { data } = doctor(project(), { MAUTO_TELEMETRY: '1' });
    const c = check(data, 'previous_env_vars');
    expect(c.found).toEqual([{ name: 'MAUTO_TELEMETRY', replacement: 'GLIGHT_TELEMETRY', still_read: false }]);
    expect(c.message).toMatch(/no longer read/);
    expect(c.message).not.toContain('still disables');
  });

  test('a leftover skill, command and cursor rule are listed as project-relative paths; fix is migrate', () => {
    const root = project();
    ADAPTERS.claude.apply({ projectRoot: root });
    const skill = path.join('.claude', 'skills', 'mobile-automator-setup', 'SKILL.md');
    const command = path.join('.claude', 'commands', 'mobile-automator-execute.md');
    const rule = path.join('.cursor', 'rules', 'mobile-automator.mdc');
    for (const rel of [skill, command, rule]) write(root, rel, 'from 1.x\n');
    const before = snapshot(root);

    const { data, hint } = doctor(root);

    const c = check(data, 'previous_host_files');
    expect(c.status).toBe('warn');
    expect(c.found).toEqual([
      { path: command, what: 'file' },
      { path: skill, what: 'file' },
      { path: rule, what: 'file' },
    ]);
    expect(c.fix).toBe('run `glight migrate`');
    expect(hint).toContain('glight migrate');
    expect(hint).toContain(skill);
    // Reports only: nothing on disk changed.
    expect(snapshot(root)).toEqual(before);
  });

  test('1.x host files and no current ones: migrate writes them, so the hint does not also name init', () => {
    const root = project();
    write(root, path.join('.claude', 'skills', 'mobile-automator-setup', 'SKILL.md'), 'from 1.x\n');

    const { data, hint } = doctor(root);

    expect(data.initialised).toBe(false);
    expect(hint).toContain('run `glight migrate`');
    expect(hint).not.toContain('glight init');
  });

  test('a dangling link under a 1.x name is still a leftover', () => {
    const root = project();
    const rel = path.join('.gemini', 'skills', 'mobile-automator-generate', 'SKILL.md');
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.symlinkSync(path.join(root, 'gone'), path.join(root, rel));
    expect(check(doctor(root).data, 'previous_host_files').found).toEqual([{ path: rel, what: 'file' }]);
  });

  test('the untouched 1.x MCP entry is reported as one migrate removes', () => {
    const root = project();
    write(root, '.mcp.json', JSON.stringify({ mcpServers: { other: { command: 'x' }, mauto: MAUTO_ENTRY } }));

    const c = check(doctor(root).data, 'previous_host_files');

    expect(c.status).toBe('warn');
    expect(c.found).toEqual([{ path: '.mcp.json', what: 'mcp_entry', edited: false }]);
    expect(c.message).toContain('`mauto` MCP server entry in .mcp.json (as 1.x wrote it)');
    expect(c.fix).toBe('run `glight migrate`');
  });

  test('a user-edited 1.x MCP entry is reported as one to remove by hand', () => {
    const root = project();
    const rel = path.join('.cursor', 'mcp.json');
    write(root, rel, JSON.stringify({ mcpServers: { mauto: { command: 'mauto', args: ['mcp', '--verbose'] } } }));

    const c = check(doctor(root).data, 'previous_host_files');

    expect(c.found).toEqual([{ path: rel, what: 'mcp_entry', edited: true }]);
    expect(c.message).toContain(`\`mauto\` MCP server entry in ${rel} (edited since 1.x wrote it)`);
    expect(c.fix).toBe(`remove the \`mauto\` entry from ${rel} by hand (\`glight migrate\` leaves an edited entry in place)`);
  });

  test('files and an edited entry together: migrate, then the entry by hand', () => {
    const root = project();
    write(root, path.join('.claude', 'commands', 'mobile-automator-setup.md'), 'x');
    write(root, '.mcp.json', JSON.stringify({ mcpServers: { mauto: { command: 'node' } } }));
    expect(check(doctor(root).data, 'previous_host_files').fix).toBe(
      'run `glight migrate`; then remove the `mauto` entry from .mcp.json by hand (`glight migrate` leaves an edited entry in place)'
    );
  });

  test('host files with no workspace to migrate: the fix is by hand, never a verb that would refuse', () => {
    const root = project(null);
    const rel = path.join('.claude', 'commands', 'mobile-automator-setup.md');
    write(root, rel, 'x');

    const { data, hint } = doctor(root);

    const c = check(data, 'previous_host_files');
    expect(c.found).toEqual([{ path: rel, what: 'file' }]);
    expect(c.fix).toBe('delete them, then run `glight init --agent claude`');
    expect(c.fix).not.toContain('migrate');
    // The init hint of an uninitialised project is still there.
    expect(hint).toContain('no host integration found');
  });

  test('.gitignore lines that name the old folder are listed as written, and the file is not edited', () => {
    const root = project();
    const body = 'node_modules/\n.mobile-automator/.logs/\n/.mobile-automator/.session/\r\n.glight/.logs/\n';
    write(root, '.gitignore', body);

    const { data, hint } = doctor(root);

    const c = check(data, 'previous_gitignore');
    expect(c.status).toBe('warn');
    expect(c.found).toEqual(['.mobile-automator/.logs/', '/.mobile-automator/.session/']);
    expect(c.fix).toBe('change .mobile-automator to .glight in those lines');
    expect(hint).toContain('.gitignore');
    expect(fs.readFileSync(path.join(root, '.gitignore'), 'utf8')).toBe(body);
  });

  test('a 1.x workspace: no crash, ok data, and the report points at migrate', () => {
    const root = project('.mobile-automator');
    write(root, path.join('.claude', 'skills', 'mobile-automator-setup', 'SKILL.md'), 'x');

    const { data, hint } = doctor(root);

    const c = check(data, 'previous_workspace');
    expect(c.status).toBe('warn');
    expect(c.found).toEqual(['.mobile-automator']);
    expect(c.message).toContain(path.join(root, '.mobile-automator'));
    expect(c.fix).toContain('glight migrate');
    expect(check(data, 'previous_host_files').fix).toBe('run `glight migrate`');
    expect(hint).toContain('glight migrate');
    // migrate writes the host files itself, so the report does not also send
    // the user to init.
    expect(hint).not.toContain('glight init');
    expect(data.initialised).toBe(false);
  });

  test('without a discovery result (a bare call) the workspace check passes', () => {
    const { data } = doctorReport({ projectRoot: project('.mobile-automator'), inspect: inspectHosts, env: {} });
    expect(check(data, 'previous_workspace').status).toBe('pass');
  });

  test('a stale current host and a leftover: both fixes are in the hint', () => {
    const { data, hint } = doctorReport({
      projectRoot: project(),
      inspect: () => report({ claude: { stale: true } }),
      env: { MAUTO_LOG_LEVEL: 'debug' },
    });
    expect(data.stale).toEqual(['claude']);
    expect(hint.startsWith('run `glight init --agent claude`')).toBe(true);
    expect(hint).toContain('MAUTO_LOG_LEVEL (now GLIGHT_LOG_LEVEL)');
  });
});

describe('handleDoctor (#489)', () => {
  const { handleDoctor } = require('../../../src/cli');
  const { findWorkspaceRoot } = require('../../../src/workspace/discover');

  test('from a subdirectory of a 1.x project it inspects the project, and stays an ok envelope', () => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-doctor-')));
    const root = path.join(base, 'project');
    const sub = path.join(root, 'app', 'src');
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
    fs.writeFileSync(path.join(root, '.mobile-automator', 'config.json'), '{}\n');
    fs.mkdirSync(sub, { recursive: true });
    fs.mkdirSync(path.join(root, '.claude', 'commands'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'commands', 'mobile-automator-setup.md'), 'x');

    // As run() derives it: no found root, so projectRoot is where the user stands.
    const { envelope, exitKind } = handleDoctor({ projectRoot: sub, workspace: findWorkspaceRoot(sub), env: {} });

    expect(exitKind).toBe('ok');
    expect(envelope.ok).toBe(true);
    const byName = Object.fromEntries(envelope.data.checks.map((c) => [c.name, c]));
    expect(byName.previous_workspace.status).toBe('warn');
    expect(byName.previous_host_files.found).toEqual([
      { path: path.join('.claude', 'commands', 'mobile-automator-setup.md'), what: 'file' },
    ]);
    expect(envelope.hint).toContain('glight migrate');
  });

  test('a clean environment and no discovery result: every check passes', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-doctor-'));
    const { envelope } = handleDoctor({ projectRoot, env: {} });
    expect(envelope.data.checks.every((c) => c.status === 'pass')).toBe(true);
  });
});
