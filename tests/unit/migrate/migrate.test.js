'use strict';

// `glight migrate` (#488): move a 1.x workspace to the 2.0 name, carry this
// project's telemetry consent over, replace the host files 1.x `init`
// generated, and report (never edit) what else still carries an old name.
//
// Real temp directories throughout: the verb is a rename and a handful of file
// writes, and what it must NOT touch is the point of half these tests. Every
// project has a `.git` at its root so discovery stops there, and every `env`
// starts from userConfigEnv, so no consent code ever sees the real home.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { migrateWorkspace, MIGRATE_DESCRIPTION, previousGitignoreLines } = require('../../../src/migrate/migrate');
const consent = require('../../../src/observe/consent');
const { HOSTS, planHost } = require('../../../src/init/host-plan');
const { ADAPTERS } = require('../../../src/init/adapters');
const { snapshot } = require('../../helpers/safe-fs-fixture');
const { userConfigEnv } = require('../../helpers/user-config');

const OLD = '.mobile-automator';
const NEW = '.glight';
const CONFIG = `${JSON.stringify({ mode: 'platform-aware', app: { id: 'com.example' } }, null, 2)}\n`;
const MAUTO_ENTRY = { command: 'mauto', args: ['mcp'] };

const bases = [];

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

// A project with a `.git` boundary and nothing else.
function emptyProject() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-migrate-')));
  bases.push(base);
  const root = path.join(base, 'project');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  return root;
}

// The same, holding a 1.x-shaped workspace.
function project() {
  const root = emptyProject();
  write(root, `${OLD}/config.json`, CONFIG);
  write(root, `${OLD}/scenarios/login.json`, '{"id":"login"}\n');
  write(root, `${OLD}/results/login/run-1.json`, '{"status":"passed"}\n');
  write(root, `${OLD}/memory/run-history.md`, '# history\n');
  write(root, `${OLD}/.gitignore`, '.session/\n.logs/\n');
  return root;
}

const exists = (root, rel) => fs.existsSync(path.join(root, rel));
const lexists = (root, rel) => {
  try {
    fs.lstatSync(path.join(root, rel));
    return true;
  } catch (_) {
    return false;
  }
};

function run(start, env = userConfigEnv(), extra = {}) {
  return migrateWorkspace(start, { env, ...extra });
}

afterAll(() => {
  for (const base of bases) fs.rmSync(base, { recursive: true, force: true });
});

describe('the rename', () => {
  test('moves the folder and reports it', () => {
    const root = project();
    const { envelope, exitKind } = run(root);

    expect(exitKind).toBe('ok');
    expect(envelope.ok).toBe(true);
    expect(exists(root, `${NEW}/config.json`)).toBe(true);
    expect(lexists(root, OLD)).toBe(false);
    expect(envelope.data).toEqual({
      status: 'migrated',
      root,
      renamed: { from: OLD, to: NEW },
      consent: 'absent',
      host_files: { written: [], removed: [] },
      leftovers: { gitignore: [], env: [] },
    });
  });

  test('rewrites nothing inside: every file is where it was, byte for byte', () => {
    const root = project();
    const before = snapshot(path.join(root, OLD));
    run(root);
    expect(snapshot(path.join(root, NEW))).toEqual(before);
  });

  test('a second run succeeds with nothing to do', () => {
    const root = project();
    const env = userConfigEnv();
    run(root, env);
    const after = snapshot(root);

    const { envelope, exitKind } = run(root, env);

    expect(exitKind).toBe('ok');
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toEqual({
      status: 'nothing_to_do',
      root,
      renamed: null,
      consent: 'absent',
      host_files: { written: [], removed: [] },
      leftovers: { gitignore: [], env: [] },
    });
    expect(snapshot(root)).toEqual(after);
  });

  test('from a subdirectory, migrates the project root\'s folder', () => {
    const root = project();
    const sub = path.join(root, 'a', 'b');
    fs.mkdirSync(sub, { recursive: true });

    const { envelope } = run(sub);

    expect(envelope.ok).toBe(true);
    expect(envelope.data.root).toBe(root);
    expect(envelope.data.status).toBe('migrated');
    expect(exists(root, `${NEW}/config.json`)).toBe(true);
    expect(lexists(root, OLD)).toBe(false);
    expect(lexists(sub, NEW)).toBe(false);
  });

  test('stops at .git: an old workspace above the boundary is not migrated', () => {
    const outer = project();
    const inner = path.join(outer, 'vendor', 'lib');
    fs.mkdirSync(path.join(inner, '.git'), { recursive: true });
    const start = path.join(inner, 'src');
    fs.mkdirSync(start);
    const before = snapshot(outer);

    const { envelope, exitKind } = run(start);

    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('environment');
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toMatch(/no \.mobile-automator\/ workspace/);
    expect(envelope.hint).toContain(start);
    expect(envelope.hint).not.toContain(`${outer},`);
    expect(snapshot(outer)).toEqual(before);
  });
});

describe('refusals: nothing is touched', () => {
  test('both folders present, the new one a workspace: names both paths', () => {
    const root = project();
    write(root, `${NEW}/config.json`, '{"mode":"platform-agnostic"}\n');
    write(root, '.claude/commands/mobile-automator-execute.md', 'old');
    const env = userConfigEnv({ MAUTO_LOG_DIR: '/x' });
    const before = snapshot(root);

    const { envelope, exitKind } = run(root, env);

    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('environment');
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain(path.join(root, OLD));
    expect(envelope.error.message).toContain(path.join(root, NEW));
    expect(snapshot(root)).toEqual(before);
    expect(fs.existsSync(consent.consentPath({ env }))).toBe(false);
  });

  test('both folders present, the new one not yet a workspace', () => {
    const root = project();
    write(root, `${NEW}/.logs/glight.ndjson`, '');
    const before = snapshot(root);

    const { envelope } = run(root);

    expect(envelope.ok).toBe(false);
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain(path.join(root, OLD));
    expect(envelope.error.message).toContain(path.join(root, NEW));
    expect(snapshot(root)).toEqual(before);
  });

  test('both present from a subdirectory too', () => {
    const root = project();
    write(root, `${NEW}/config.json`, '{}\n');
    const sub = path.join(root, 'app');
    fs.mkdirSync(sub);
    const { envelope } = run(sub);
    expect(envelope.ok).toBe(false);
    expect(envelope.error.message).toContain(path.join(root, OLD));
    expect(exists(root, `${OLD}/config.json`)).toBe(true);
  });

  test('a link named like the new folder counts as present, dangling or not', () => {
    const root = project();
    fs.symlinkSync(path.join(root, 'nowhere'), path.join(root, NEW));

    const { envelope } = run(root);

    expect(envelope.ok).toBe(false);
    expect(envelope.error.kind).toBe('environment');
    expect(exists(root, `${OLD}/config.json`)).toBe(true);
    expect(fs.lstatSync(path.join(root, NEW)).isSymbolicLink()).toBe(true);
  });

  test('nothing present', () => {
    const root = emptyProject();
    const { envelope, exitKind } = run(root);
    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('environment');
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.hint).toContain(root);
    expect(fs.readdirSync(root)).toEqual(['.git']);
  });

  test('the old folder is a symlink: the link and its target are untouched', () => {
    const root = emptyProject();
    const target = path.join(path.dirname(root), 'elsewhere');
    write(target, 'config.json', CONFIG);
    write(target, 'scenarios/login.json', '{}\n');
    fs.symlinkSync(target, path.join(root, OLD));
    write(root, '.claude/commands/mobile-automator-execute.md', 'old');
    const targetBefore = snapshot(target);

    const { envelope, exitKind } = run(root);

    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('environment');
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain(path.join(root, OLD));
    expect(envelope.error.message).toContain('symlink');
    expect(envelope.error.message).not.toContain(target);
    expect(fs.lstatSync(path.join(root, OLD)).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(path.join(root, OLD))).toBe(target);
    expect(lexists(root, NEW)).toBe(false);
    expect(snapshot(target)).toEqual(targetBefore);
    expect(exists(root, '.claude/commands/mobile-automator-execute.md')).toBe(true);
    expect(exists(root, '.claude/commands/glight-execute.md')).toBe(false);
  });

  test('the old folder is a dangling symlink', () => {
    const root = emptyProject();
    fs.symlinkSync(path.join(root, 'nowhere'), path.join(root, OLD));
    const { envelope } = run(root);
    expect(envelope.ok).toBe(false);
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain('symlink');
    expect(fs.lstatSync(path.join(root, OLD)).isSymbolicLink()).toBe(true);
    expect(lexists(root, NEW)).toBe(false);
  });

  test('the old folder is a regular file', () => {
    const root = emptyProject();
    write(root, OLD, 'not a folder');

    const { envelope, exitKind } = run(root);

    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('environment');
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain(path.join(root, OLD));
    expect(envelope.error.message).toContain('not_directory');
    expect(fs.readFileSync(path.join(root, OLD), 'utf8')).toBe('not a folder');
    expect(lexists(root, NEW)).toBe(false);
  });

  test('the old folder has no config.json: not a workspace, so not moved', () => {
    const root = emptyProject();
    write(root, `${OLD}/scenarios/login.json`, '{}\n');

    const { envelope } = run(root);

    expect(envelope.ok).toBe(false);
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain('config.json');
    expect(exists(root, `${OLD}/scenarios/login.json`)).toBe(true);
    expect(lexists(root, NEW)).toBe(false);
  });

  test('the old folder is world-writable', () => {
    const root = project();
    fs.chmodSync(path.join(root, OLD), 0o777);
    const { envelope } = run(root);
    expect(envelope.ok).toBe(false);
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain('world_writable');
    expect(exists(root, `${OLD}/config.json`)).toBe(true);
    expect(lexists(root, NEW)).toBe(false);
  });

  test('the old folder belongs to another user', () => {
    const root = project();
    const { envelope } = run(root, userConfigEnv(), { getuid: () => process.getuid() + 1 });
    expect(envelope.ok).toBe(false);
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.error.message).toContain('foreign_owner');
    expect(exists(root, `${OLD}/config.json`)).toBe(true);
    expect(lexists(root, NEW)).toBe(false);
  });

  test('the older visible folder is not migrated: the manual-move failure', () => {
    const root = emptyProject();
    write(root, 'mobile-automator/config.json', CONFIG);
    const { envelope } = run(root);
    expect(envelope.ok).toBe(false);
    expect(envelope.error.kind).toBe('environment');
    expect(envelope.hint).toContain('mv mobile-automator .glight');
    expect(exists(root, 'mobile-automator/config.json')).toBe(true);
  });
});

describe('telemetry consent', () => {
  const plantPrevious = (env, projects) => {
    const file = consent.previousConsentPath({ env });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ projects }));
    return file;
  };

  test("copies this project's entry, and no other project's", () => {
    const root = project();
    const other = project();
    const env = userConfigEnv();
    const previousFile = plantPrevious(env, { [root]: true, [other]: true });
    const previousBytes = fs.readFileSync(previousFile, 'utf8');

    const { envelope } = run(root, env);

    expect(envelope.data.consent).toBe('copied');
    expect(JSON.parse(fs.readFileSync(consent.consentPath({ env }), 'utf8'))).toEqual({ projects: { [root]: true } });
    expect(consent.hasLocalConsent(root, { env })).toBe(true);
    expect(consent.hasLocalConsent(other, { env })).toBe(false);
    expect(fs.readFileSync(previousFile, 'utf8')).toBe(previousBytes);
  });

  test('a second run reports already_present, and still nothing to do', () => {
    const root = project();
    const env = userConfigEnv();
    plantPrevious(env, { [root]: true });
    run(root, env);
    const { envelope } = run(root, env);
    expect(envelope.data.consent).toBe('already_present');
    expect(envelope.data.status).toBe('nothing_to_do');
  });

  test('never overwrites an entry already in the new file', () => {
    const root = project();
    const env = userConfigEnv();
    plantPrevious(env, { [root]: true });
    const edited = JSON.stringify({ projects: { [root]: false } });
    const file = consent.consentPath({ env });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, edited);

    const { envelope } = run(root, env);

    expect(envelope.data.consent).toBe('already_present');
    expect(fs.readFileSync(file, 'utf8')).toBe(edited);
  });

  test('absent when 1.x recorded none: no file is created', () => {
    const root = project();
    const env = userConfigEnv();
    plantPrevious(env, { '/some/other/project': true });
    const { envelope } = run(root, env);
    expect(envelope.data.consent).toBe('absent');
    expect(fs.existsSync(consent.consentPath({ env }))).toBe(false);
  });

  test('a consent copy on an already moved workspace is a migration, not nothing', () => {
    const root = project();
    const env = userConfigEnv();
    run(root, env);
    plantPrevious(env, { [root]: true });
    const { envelope } = run(root, env);
    expect(envelope.data).toMatchObject({ status: 'migrated', renamed: null, consent: 'copied' });
  });
});

describe('host files', () => {
  const claudeNew = planHost('claude').files.map(({ rel }) => rel);

  test('claude: the old command is removed and the new ones written through init', () => {
    const root = project();
    write(root, '.claude/commands/mobile-automator-execute.md', 'old body');

    const { envelope } = run(root);

    expect(envelope.ok).toBe(true);
    expect(envelope.data.host_files.removed).toEqual([path.join('.claude', 'commands', 'mobile-automator-execute.md')]);
    expect(exists(root, '.claude/commands/mobile-automator-execute.md')).toBe(false);
    expect(envelope.data.host_files.written).toEqual([...claudeNew, '.mcp.json']);
    expect(envelope.data.host_files.written).toContain(path.join('.claude', 'commands', 'glight-execute.md'));
    // What init itself writes, byte for byte: a second apply changes nothing.
    const again = ADAPTERS.claude.apply({ projectRoot: root });
    expect(again.changes.map((c) => c.status)).toEqual(again.changes.map(() => 'unchanged'));
    for (const { rel, content } of planHost('claude').files) {
      expect(fs.readFileSync(path.join(root, rel), 'utf8')).toBe(content);
    }
  });

  test('only that host is touched: no other host gets files', () => {
    const root = project();
    write(root, '.claude/skills/mobile-automator-setup/SKILL.md', 'old');
    run(root);
    for (const dir of ['.cursor', '.gemini', '.github', '.agents']) expect(lexists(root, dir)).toBe(false);
  });

  test('a full 1.x claude install: every old file goes, with its emptied skill folders', () => {
    const root = project();
    const old = [
      '.claude/commands/mobile-automator-generate.md',
      '.claude/commands/mobile-automator-execute.md',
      '.claude/commands/mobile-automator-setup.md',
      '.claude/skills/mobile-automator-generate/SKILL.md',
      '.claude/skills/mobile-automator-execute/SKILL.md',
      '.claude/skills/mobile-automator-setup/SKILL.md',
    ];
    for (const rel of old) write(root, rel, 'old');
    write(root, '.mcp.json', `${JSON.stringify({ mcpServers: { mauto: MAUTO_ENTRY, other: { command: 'x' } } }, null, 2)}\n`);

    const { envelope } = run(root);

    expect(envelope.data.host_files.removed).toEqual(old.map((rel) => path.normalize(rel)));
    for (const rel of old) expect(lexists(root, rel)).toBe(false);
    for (const topic of ['generate', 'execute', 'setup']) {
      expect(lexists(root, `.claude/skills/mobile-automator-${topic}`)).toBe(false);
    }
    expect(JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'))).toEqual({
      mcpServers: { other: { command: 'x' }, glight: { command: 'glight', args: ['mcp'] } },
    });
    expect(envelope.data.host_files.written).toContain('.mcp.json');
    expect(envelope.hint).not.toContain('.mcp.json');
  });

  test('two hosts with old files: both are regenerated and cleaned, the rest untouched', () => {
    const root = project();
    write(root, '.claude/commands/mobile-automator-setup.md', 'old');
    write(root, '.cursor/rules/mobile-automator.mdc', 'old');
    write(root, '.cursor/mcp.json', `${JSON.stringify({ mcpServers: { mauto: MAUTO_ENTRY } })}\n`);

    const { envelope } = run(root);

    expect(envelope.ok).toBe(true);
    expect(envelope.data.host_files.removed).toEqual([
      path.join('.claude', 'commands', 'mobile-automator-setup.md'),
      path.join('.cursor', 'rules', 'mobile-automator.mdc'),
    ]);
    expect(envelope.data.host_files.written).toEqual([
      ...claudeNew,
      '.mcp.json',
      ...planHost('cursor').files.map(({ rel }) => rel),
      path.join('.cursor', 'mcp.json'),
    ]);
    expect(JSON.parse(fs.readFileSync(path.join(root, '.cursor', 'mcp.json'), 'utf8'))).toEqual({
      mcpServers: { glight: { command: 'glight', args: ['mcp'] } },
    });
    for (const dir of ['.gemini', '.github', '.agents']) expect(lexists(root, dir)).toBe(false);
  });

  test.each(HOSTS)('%s: an old skill is replaced', (agent) => {
    const root = project();
    const dest = path.dirname(path.dirname(planHost(agent).files.at(-1).rel));
    const old = path.join(dest, 'mobile-automator-generate', 'SKILL.md');
    write(root, old, 'old');
    const { envelope } = run(root);
    expect(envelope.data.host_files.removed).toEqual([old]);
    expect(lexists(root, path.dirname(old))).toBe(false);
    expect(exists(root, path.join(dest, 'glight-generate', 'SKILL.md'))).toBe(true);
  });

  test('a host with no old files is not touched, even when its new files are stale', () => {
    const root = project();
    write(root, '.claude/commands/glight-execute.md', 'stale 2.0 body');
    write(root, '.mcp.json', '{"mcpServers":{"glight":{"command":"glight","args":["mcp"]}}}');
    const before = snapshot(path.join(root, '.claude'));
    const mcpBefore = fs.readFileSync(path.join(root, '.mcp.json'), 'utf8');

    const { envelope } = run(root);

    expect(envelope.data.host_files).toEqual({ written: [], removed: [] });
    expect(snapshot(path.join(root, '.claude'))).toEqual(before);
    expect(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8')).toBe(mcpBefore);
  });

  test('removes only the files 1.x init generated: everything else there is kept', () => {
    const root = project();
    write(root, '.claude/commands/mobile-automator-execute.md', 'old');
    write(root, '.claude/commands/my-own.md', 'mine');
    write(root, '.claude/commands/mobile-automator-custom.md', 'mine too');
    write(root, '.claude/skills/mobile-automator-execute/SKILL.md', 'old');
    write(root, '.claude/skills/mobile-automator-execute/notes.md', 'my notes');
    write(root, '.claude/skills/other-skill/SKILL.md', 'someone else');
    write(root, '.claude/settings.json', '{}');

    const { envelope } = run(root);

    expect(envelope.data.host_files.removed).toEqual([
      path.join('.claude', 'commands', 'mobile-automator-execute.md'),
      path.join('.claude', 'skills', 'mobile-automator-execute', 'SKILL.md'),
    ]);
    expect(fs.readFileSync(path.join(root, '.claude/commands/my-own.md'), 'utf8')).toBe('mine');
    expect(fs.readFileSync(path.join(root, '.claude/commands/mobile-automator-custom.md'), 'utf8')).toBe('mine too');
    // The folder still holds the user's file, so it stays.
    expect(fs.readFileSync(path.join(root, '.claude/skills/mobile-automator-execute/notes.md'), 'utf8')).toBe('my notes');
    expect(fs.readFileSync(path.join(root, '.claude/skills/other-skill/SKILL.md'), 'utf8')).toBe('someone else');
    expect(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).toBe('{}');
  });

  test('an MCP entry the user edited is kept, and the hint says so', () => {
    const root = project();
    const edited = { command: 'mauto', args: ['mcp'], env: { MAUTO_LOG_LEVEL: 'debug' } };
    write(root, '.mcp.json', `${JSON.stringify({ mcpServers: { mauto: edited } }, null, 2)}\n`);

    const { envelope } = run(root);

    expect(envelope.ok).toBe(true);
    const doc = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
    expect(doc.mcpServers.mauto).toEqual(edited);
    expect(doc.mcpServers.glight).toEqual({ command: 'glight', args: ['mcp'] });
    expect(envelope.data.host_files.removed).toEqual([]);
    expect(envelope.hint).toMatch(/\.mcp\.json.*`mauto`.*left/);

    // Still there, still reported, and nothing more to do.
    const second = run(root);
    expect(second.envelope.data.status).toBe('nothing_to_do');
    expect(second.envelope.hint).toMatch(/\.mcp\.json.*`mauto`.*left/);
  });

  test('a second run writes and removes nothing', () => {
    const root = project();
    const env = userConfigEnv();
    write(root, '.claude/commands/mobile-automator-execute.md', 'old');
    write(root, '.mcp.json', `${JSON.stringify({ mcpServers: { mauto: MAUTO_ENTRY } })}\n`);
    run(root, env);
    const after = snapshot(root);
    const { envelope } = run(root, env);
    expect(envelope.data).toMatchObject({ status: 'nothing_to_do', host_files: { written: [], removed: [] } });
    expect(snapshot(root)).toEqual(after);
  });

  test('old host files beside an already moved workspace are still replaced', () => {
    const root = project();
    const env = userConfigEnv();
    run(root, env);
    write(root, '.gemini/skills/mobile-automator-setup/SKILL.md', 'old');
    const { envelope } = run(root, env);
    expect(envelope.data).toMatchObject({ status: 'migrated', renamed: null });
    expect(envelope.data.host_files.removed).toEqual([path.join('.gemini', 'skills', 'mobile-automator-setup', 'SKILL.md')]);
  });
});

describe('leftovers are reported, never edited', () => {
  test('.gitignore lines naming the old folder, the file byte-identical afterwards', () => {
    const root = project();
    const body = 'node_modules/\n.mobile-automator/\n# qa\n/.mobile-automator/.session/\r\n.glight/.logs/\nbuild/\n';
    write(root, '.gitignore', body);

    const { envelope } = run(root);

    expect(envelope.data.leftovers.gitignore).toEqual(['.mobile-automator/', '/.mobile-automator/.session/']);
    expect(fs.readFileSync(path.join(root, '.gitignore'), 'utf8')).toBe(body);
    expect(envelope.hint).toContain('.gitignore');
  });

  test('the older visible folder name alone is not a match', () => {
    const root = project();
    write(root, '.gitignore', 'mobile-automator/\nmobile-automator.pen\n');
    expect(run(root).envelope.data.leftovers.gitignore).toEqual([]);
    expect(previousGitignoreLines(root)).toEqual([]);
  });

  test('no .gitignore, or one that is a link, reports none and stops nothing', () => {
    const root = project();
    expect(previousGitignoreLines(root)).toEqual([]);
    const elsewhere = write(path.dirname(root), 'ignore', '.mobile-automator/\n');
    fs.symlinkSync(elsewhere, path.join(root, '.gitignore'));
    const { envelope } = run(root);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.leftovers.gitignore).toEqual([]);
  });

  test('old-prefix variables that are set, by name only', () => {
    const root = project();
    const env = userConfigEnv({ MAUTO_LOG_DIR: '/x', GLIGHT_LOG_LEVEL: 'info', MAUTO_TIMEOUT_SCALE: '2' });

    const { envelope } = run(root, env);

    expect(envelope.data.leftovers.env).toEqual(['MAUTO_LOG_DIR', 'MAUTO_TIMEOUT_SCALE']);
    expect(envelope.hint).toContain('MAUTO_LOG_DIR');
    expect(envelope.hint).toContain('GLIGHT_LOG_DIR');
    expect(envelope.hint).not.toContain('/x');
    expect(envelope.hint).toContain('Set but no longer read: MAUTO_LOG_DIR');
  });

  test('the 1.x telemetry off-switch is reported as still read, not as ignored', () => {
    const root = project();
    const env = userConfigEnv({ MAUTO_TELEMETRY: '0', MAUTO_LOG_DIR: '/x' });

    const { envelope } = run(root, env);

    expect(envelope.data.leftovers.env).toEqual(['MAUTO_LOG_DIR', 'MAUTO_TELEMETRY']);
    expect(envelope.hint).toContain('MAUTO_TELEMETRY=0 still disables telemetry');
    expect(envelope.hint).toContain('GLIGHT_TELEMETRY');
    expect(envelope.hint).not.toMatch(/no longer read:[^.]*MAUTO_TELEMETRY/);
  });

  test('they are reported on a second run too', () => {
    const root = project();
    const env = userConfigEnv({ MAUTO_LOG_DIR: '/x' });
    write(root, '.gitignore', '.mobile-automator/\n');
    run(root, env);
    const { envelope } = run(root, env);
    expect(envelope.data).toMatchObject({
      status: 'nothing_to_do',
      leftovers: { gitignore: ['.mobile-automator/'], env: ['MAUTO_LOG_DIR'] },
    });
  });
});

describe('the hint', () => {
  test('on success names the 1.x daemon to stop', () => {
    const { envelope } = run(project());
    expect(envelope.hint).toContain('pkill -f mauto-session-daemon');
  });

  test('with no leftovers says nothing about them', () => {
    const { envelope } = run(project());
    expect(envelope.hint).not.toContain('.gitignore');
    expect(envelope.hint).not.toContain('MAUTO_');
  });
});

// The rename is the one step other verbs depend on, so it goes first, and a
// later step that fails does not undo it: the verb fails, says the folder is
// already moved, and a re-run finishes the rest.
describe('a step after the rename fails', () => {
  test('a malformed host config: the workspace is moved, the failure says so, a re-run finishes', () => {
    const root = project();
    const env = userConfigEnv();
    const file = consent.previousConsentPath({ env });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ projects: { [root]: true } }));
    write(root, '.claude/commands/mobile-automator-execute.md', 'old');
    write(root, '.gemini/skills/mobile-automator-setup/SKILL.md', 'old');
    write(root, '.mcp.json', '{ not json');

    const { envelope, exitKind } = run(root, env);

    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('invalid_input');
    expect(envelope.error.kind).toBe('invalid_input');
    expect(envelope.error.message).toMatch(/moved \.mobile-automator\/ to \.glight\//);
    expect(envelope.error.message).toContain('claude');
    expect(envelope.error.message).toContain('not valid JSON');
    expect(envelope.hint).toMatch(/safe to run .*glight migrate.* again/);
    expect(envelope.hint).toContain('pkill -f mauto-session-daemon');
    // The rename and every step that could run did.
    expect(exists(root, `${NEW}/config.json`)).toBe(true);
    expect(lexists(root, OLD)).toBe(false);
    expect(envelope.data).toMatchObject({
      status: 'migrated',
      root,
      renamed: { from: OLD, to: NEW },
      consent: 'copied',
      failed: [{ step: 'host_files:claude', message: expect.stringContaining('not valid JSON') }],
    });
    expect(envelope.data.host_files.removed).toEqual([path.join('.gemini', 'skills', 'mobile-automator-setup', 'SKILL.md')]);
    // The failed host keeps its old file: nothing is removed before its
    // replacement is in place.
    expect(exists(root, '.claude/commands/mobile-automator-execute.md')).toBe(true);
    expect(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8')).toBe('{ not json');

    fs.writeFileSync(path.join(root, '.mcp.json'), '{}');
    const second = run(root, env);
    expect(second.envelope.ok).toBe(true);
    expect(second.envelope.data).toMatchObject({ status: 'migrated', renamed: null, consent: 'already_present' });
    expect(second.envelope.data.host_files.removed).toEqual([path.join('.claude', 'commands', 'mobile-automator-execute.md')]);
  });

  test('a refused host path is an environment failure carrying the refusal', () => {
    const root = project();
    const outside = path.join(path.dirname(root), 'outside');
    write(outside, 'mobile-automator-execute.md', 'not ours');
    fs.mkdirSync(path.join(root, '.claude'));
    fs.symlinkSync(outside, path.join(root, '.claude', 'commands'));
    const before = snapshot(outside);

    const { envelope, exitKind } = run(root);

    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('environment');
    expect(envelope.error.message).toMatch(/moved \.mobile-automator\/ to \.glight\//);
    expect(envelope.error.message).toContain('symlink');
    expect(snapshot(outside)).toEqual(before);
    expect(exists(root, `${NEW}/config.json`)).toBe(true);
  });

  test('the consent copy fails: the host files are still done, and the failure names the step', () => {
    const root = project();
    const env = userConfigEnv();
    const file = consent.previousConsentPath({ env });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ projects: { [root]: true } }));
    // The new record's directory cannot be made: a file sits where it goes.
    fs.writeFileSync(path.dirname(consent.consentPath({ env })), 'in the way');
    write(root, '.claude/commands/mobile-automator-execute.md', 'old');

    const { envelope, exitKind } = run(root, env);

    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('environment');
    expect(envelope.data.failed.map((f) => f.step)).toEqual(['consent']);
    expect(envelope.data.consent).toBeNull();
    expect(envelope.data.renamed).toEqual({ from: OLD, to: NEW });
    expect(envelope.data.host_files.removed).toEqual([path.join('.claude', 'commands', 'mobile-automator-execute.md')]);
  });

  test('an unexpected error in a step is internal, and still says the folder is moved', () => {
    const root = project();
    write(root, '.claude/commands/mobile-automator-execute.md', 'old');
    const adapters = { ...ADAPTERS, claude: { apply: () => { throw new TypeError('boom'); } } };

    const { envelope, exitKind } = run(root, userConfigEnv(), { adapters });

    expect(envelope.ok).toBe(false);
    expect(exitKind).toBe('internal');
    expect(envelope.error.message).toMatch(/moved \.mobile-automator\/ to \.glight\//);
    expect(envelope.error.message).toContain('boom');
    expect(exists(root, '.claude/commands/mobile-automator-execute.md')).toBe(true);
  });
});

describe('the verb description', () => {
  test('names both folders', () => {
    expect(MIGRATE_DESCRIPTION).toBe('Move a .mobile-automator/ workspace to .glight/');
  });
});
