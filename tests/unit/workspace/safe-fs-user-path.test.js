'use strict';

// safe-fs for paths the user chose (#347): the userPath scopes, the userDir /
// userDirLeaves / userDest / userFile entry points, readUserFile (#363),
// safeWorkspaceDest and isInside. Inside the workspace they get the workspace
// rules; elsewhere they are the user's call. Fixture:
// tests/helpers/safe-fs-fixture.js.

const os = require('os');
const fs = require('fs');
const path = require('path');

const {
  inProject,
  readUserFile,
  safeWorkspaceDest,
  isInside,
  userDir,
  userDirLeaves,
  userDest,
  userFile,
} = require('../../../src/workspace/safe-fs');
const {
  makeSafeFsFixture,
  removeSafeFsFixture,
  CANARY,
  snapshot,
  expectUnsafe,
  foreignAt,
  makeFifo,
  aliasedRoot,
} = require('../../helpers/safe-fs-fixture');

const { O_WRONLY, O_CREAT } = fs.constants;

let base;
let root;
let ws;
let outside;
let canaryFile;

beforeEach(() => {
  ({ base, root, ws, outside, canaryFile } = makeSafeFsFixture());
});

afterEach(() => {
  removeSafeFsFixture(base);
});

// userPath is private: its classification is read off the userFile target,
// which every writer gets. workspacePath is that target's path when it lands
// in the workspace scope, else null (what the deleted inWorkspace returned).
const userPath = (root_, file, deps) => {
  const { path: p, scope } = userFile(root_, file, deps);
  return { path: p, scope };
};
const workspacePath = (root_, file, deps) => {
  const t = userPath(root_, file, deps);
  return t.scope === 'workspace' ? t.path : null;
};

describe('userPath: the workspace scope', () => {
  it('returns a path inside the workspace as is', () => {
    const p = path.join(ws, 'screenshots', 'a.png');
    expect(workspacePath(root, p)).toBe(p);
    expect(workspacePath(root, ws)).toBe(ws);
  });

  it('is null for a project file outside the workspace', () => {
    expect(workspacePath(root, path.join(root, 'shots', 'a.png'))).toBeNull();
    expect(workspacePath(root, path.join(root, '.mobile-automator-old', 'a.png'))).toBeNull();
    expect(workspacePath(root, root)).toBeNull();
  });

  it('is null for a path outside the project (an explicit /tmp/x.png)', () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-elsewhere-'));
    try {
      expect(workspacePath(root, path.join(elsewhere, 'x.png'))).toBeNull();
      expect(workspacePath(root, path.join(outside, 'x.png'))).toBeNull();
      expect(workspacePath(root, path.join(base, 'nope', 'deeper', 'x.png'))).toBeNull();
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('maps a workspace path reached through a symlinked parent onto the real root', () => {
    const { realRoot, alias, realWs } = aliasedRoot(base, root);
    expect(workspacePath(realRoot, path.join(alias, '.mobile-automator', 'screenshots', 'a.png'))).toBe(
      path.join(realWs, 'screenshots', 'a.png')
    );
    expect(workspacePath(realRoot, path.join(alias, '.mobile-automator'))).toBe(realWs);
  });

  it('is null for a project file outside the workspace reached through the alias', () => {
    const { realRoot, alias } = aliasedRoot(base, root);
    expect(workspacePath(realRoot, path.join(alias, 'shots', 'a.png'))).toBeNull();
  });

  it('still maps a symlinked .mobile-automator/screenshots reached through the alias, so a walk refuses it', () => {
    const { realRoot, alias, realWs } = aliasedRoot(base, root);
    fs.symlinkSync(outside, path.join(realWs, 'screenshots'));
    const got = workspacePath(realRoot, path.join(alias, '.mobile-automator', 'screenshots', 'a.png'));
    expect(got).toBe(path.join(realWs, 'screenshots', 'a.png'));
    expectUnsafe(() => safeWorkspaceDest(realRoot, got), 'symlink');
  });

  // A workspace dir linked back at the project root resolves to the root
  // itself: the alias is the root, not that link, so the path stays a
  // workspace path (and a walk refuses the link).
  it('maps through the shallowest ancestor that is the root, not a workspace link back to it', () => {
    const { realRoot, alias, realWs } = aliasedRoot(base, root);
    fs.symlinkSync('..', path.join(realWs, 'screenshots'));
    const got = workspacePath(realRoot, path.join(alias, '.mobile-automator', 'screenshots', 'a.png'));
    expect(got).toBe(path.join(realWs, 'screenshots', 'a.png'));
    expectUnsafe(() => safeWorkspaceDest(realRoot, got), 'symlink');
  });

  it('only looks: no fs call but realpath', () => {
    const { realRoot, alias } = aliasedRoot(base, root);
    const lookOnly = { realpathSync: fs.realpathSync };
    const p = path.join(alias, '.mobile-automator', 'screenshots', 'a.png');
    expect(workspacePath(realRoot, p, { fs: lookOnly })).toBe(path.join(realRoot, '.mobile-automator', 'screenshots', 'a.png'));
    expect(workspacePath(realRoot, path.join(outside, 'x.png'), { fs: lookOnly })).toBeNull();
  });
});

// The one classifier every membership decision goes through (#363).
describe('userPath', () => {
  it('names the workspace, the rest of the project, and outside', () => {
    const inWs = path.join(ws, 'scenarios', 'a.json');
    expect(userPath(root, inWs)).toEqual({ path: inWs, scope: 'workspace' });
    const inProj = path.join(root, 'flows', 'a.json');
    expect(userPath(root, inProj)).toEqual({ path: inProj, scope: 'path' });
    const out = path.join(base, 'elsewhere', 'a.json');
    expect(userPath(root, out)).toEqual({ path: out, scope: 'outside' });
  });

  it('re-roots a path through an aliased root, agreeing with inProject', () => {
    const { realRoot, alias, realWs } = aliasedRoot(base, root);
    const p = path.join(alias, '.mobile-automator', 'a.json');
    expect(userPath(realRoot, p)).toEqual({ path: path.join(realWs, 'a.json'), scope: 'workspace' });
    expect(inProject(realRoot, p)).toBe(userPath(realRoot, p).path);
    expect(userPath(realRoot, path.join(alias, 'flows', 'a.json'))).toEqual({
      path: path.join(realRoot, 'flows', 'a.json'),
      scope: 'path',
    });
  });

  it('a null projectRoot (no checkout) is outside, the path as named', () => {
    const p = path.join(ws, 'scenarios', 'a.json');
    expect(userPath(null, p)).toEqual({ path: p, scope: 'outside' });
  });

  // The one projectRoot guard: every entry point that classifies a path
  // refuses anything but a non-empty path or null, the same way.
  it.each([undefined, '', 0, {}])('refuses a projectRoot of %p in every entry point (TypeError)', (bad) => {
    const p = path.join(outside, 'a.json');
    for (const call of [
      () => readUserFile(bad, p),
      () => userDirLeaves(bad, outside),
      () => userDir(bad, outside),
      () => userDest(bad, p),
      () => userFile(bad, p),
    ]) {
      expect(call).toThrow(new TypeError('safe-fs: projectRoot must be a non-empty path, or null for no checkout'));
    }
  });

  it('names a sibling of the workspace the path scope, and outside the project outside', () => {
    expect(userPath(root, path.join(root, '.mobile-automator-old', 'a.png')).scope).toBe('path');
    const p = path.join(base, 'nope', 'deeper', 'x.png');
    expect(userPath(root, p)).toEqual({ path: p, scope: 'outside' });
    expect(inProject(root, p)).toBeNull();
  });
});

// The entry points for a path the user chose: each makes the workspace-scope
// choice itself and hands back the path to use.
// userDir's one caller is GLIGHT_LOG_DIR, chosen by the environment, not the
// checkout, so #362 leaves it out: in the project, outside the workspace, it
// stays the user's call, made by a plain mkdir and used as given.
describe('userDir in the project, outside the workspace (#362: unchanged)', () => {
  it('follows a linked directory as the user chose it, never refusing it', () => {
    const linked = path.join(root, 'logs');
    fs.symlinkSync(outside, linked);
    expect(userDir(root, linked)).toBe(linked);
    expect(userDir(root, path.join(linked, 'deeper'), { create: true })).toBe(path.join(linked, 'deeper'));
    expect(fs.existsSync(path.join(outside, 'deeper'))).toBe(true);
  });

  it('returns the path as given through an aliased root, not re-rooted', () => {
    const { realRoot, alias } = aliasedRoot(base, root);
    const given = path.join(alias, 'logs');
    expect(userDir(realRoot, given, { create: true })).toBe(given);
    expect(fs.existsSync(path.join(realRoot, 'logs'))).toBe(true);
  });
});

describe('userDir / userDest / userFile (#347)', () => {
  it('userDir walks a workspace directory, refusing a link; elsewhere it only mkdirs', () => {
    fs.symlinkSync(outside, path.join(ws, '.logs'));
    expectUnsafe(() => userDir(root, path.join(ws, '.logs'), { create: true }), 'symlink');
    const plain = path.join(outside, 'logs', 'deep');
    expect(userDir(root, plain, { create: true })).toBe(plain);
    expect(fs.lstatSync(plain).isDirectory()).toBe(true);
    expect(userDir(root, path.join(outside, 'absent'))).toBe(path.join(outside, 'absent'));
    expect(fs.existsSync(path.join(outside, 'absent'))).toBe(false);
  });

  it('userDir and userDest return the re-rooted path through an aliased root', () => {
    const { realRoot, alias, realWs } = aliasedRoot(base, root);
    expect(userDir(realRoot, path.join(alias, '.mobile-automator', 'a'), { create: true })).toBe(path.join(realWs, 'a'));
    expect(userDirLeaves(realRoot, path.join(alias, '.mobile-automator', 'a')).leaf('x/f.txt').path).toBe(
      path.join(realWs, 'a', 'f.txt')
    );
    expect(userDest(realRoot, path.join(alias, '.mobile-automator', 'b', 'x.png'))).toBe(path.join(realWs, 'b', 'x.png'));
  });

  it('userDest refuses a workspace leaf link and passes any other path through unchanged', () => {
    fs.symlinkSync(canaryFile, path.join(ws, 'shot.png'));
    expectUnsafe(() => userDest(root, path.join(ws, 'shot.png')), 'symlink');
    const given = path.join(outside, 'link-or-not.png');
    fs.symlinkSync(canaryFile, given);
    expect(userDest(root, given)).toBe(given);
    expect(fs.readFileSync(canaryFile, 'utf8')).toBe(CANARY);
  });

  it('userFile confines a workspace file and words an outside refusal in the path scope', () => {
    fs.symlinkSync(outside, path.join(ws, 'results'));
    const inside = userFile(root, path.join(ws, 'results', 'r.txt'));
    expect(inside.scope).toBe('workspace');
    expect(expectUnsafe(() => inside.open(inside.path, O_WRONLY | O_CREAT), 'symlink').scope).toBe('workspace');

    const leaf = path.join(outside, 'r.txt');
    fs.symlinkSync(canaryFile, leaf);
    const out = userFile(root, leaf);
    expect(out).toMatchObject({ path: leaf, scope: 'outside' });
    expect(expectUnsafe(() => out.open(out.path, O_WRONLY | O_CREAT), 'symlink').scope).toBe('path');
    expect(snapshot(outside)).toEqual({ 'r.txt': CANARY, 'secret.txt': CANARY });
  });
});

// #362: a path inside the project but outside the workspace (`reports/r.xml`,
// with `reports` a committed link to anywhere) gets the project walk, worded
// in the 'path' scope. Only a path outside the project is the user's own call.
describe('inProject / userPath scopes (#362)', () => {
  it('classifies a workspace, a project and an outside path', () => {
    const elsewhere = path.join(outside, 'r.xml');
    expect(userPath(root, path.join(ws, 'reports', 'r.xml'))).toEqual({
      path: path.join(ws, 'reports', 'r.xml'),
      scope: 'workspace',
    });
    expect(userPath(root, path.join(root, 'reports', 'r.xml'))).toEqual({
      path: path.join(root, 'reports', 'r.xml'),
      scope: 'path',
    });
    expect(userPath(root, root)).toMatchObject({ path: root, scope: 'path' });
    expect(userPath(root, elsewhere)).toEqual({ path: elsewhere, scope: 'outside' });
  });

  it('inProject keeps a lexical project path and is null outside the project', () => {
    expect(inProject(root, path.join(root, 'reports', 'r.xml'))).toBe(path.join(root, 'reports', 'r.xml'));
    expect(inProject(root, path.join(ws, 'a'))).toBe(path.join(ws, 'a'));
    expect(inProject(root, path.join(outside, 'r.xml'))).toBeNull();
    expect(inProject(root, path.join(base, 'r.xml'))).toBeNull();
  });

  it('re-roots a project path reached through a symlinked parent onto the real root', () => {
    const { realRoot, alias } = aliasedRoot(base, root);
    expect(inProject(realRoot, path.join(alias, 'reports', 'r.xml'))).toBe(path.join(realRoot, 'reports', 'r.xml'));
    expect(userPath(realRoot, path.join(alias, 'reports', 'r.xml'))).toEqual({
      path: path.join(realRoot, 'reports', 'r.xml'),
      scope: 'path',
    });
  });
});

describe('userFile in the project, outside the workspace (#362)', () => {
  const reports = () => path.join(root, 'reports');
  const openIn = (t) => t.open(t.path, O_WRONLY | O_CREAT);

  it('refuses a linked reports/ (symlink, path scope), the outside untouched', () => {
    fs.symlinkSync(outside, reports());
    const before = snapshot(outside);
    const t = userFile(root, path.join(reports(), 'r.xml'));
    expect(t.scope).toBe('path');
    const err = expectUnsafe(() => openIn(t), 'symlink');
    expect(err.kind).toBe('environment');
    expect(err.scope).toBe('path');
    expect(err.message).toMatch(/^Refusing to use path /);
    expect(err.message).not.toContain(outside);
    expect(snapshot(outside)).toEqual(before);
  });

  it('refuses a nested link (reports/sub -> outside)', () => {
    fs.mkdirSync(reports());
    fs.symlinkSync(outside, path.join(reports(), 'sub'));
    const before = snapshot(outside);
    const t = userFile(root, path.join(reports(), 'sub', 'r.xml'));
    expect(expectUnsafe(() => openIn(t), 'symlink').scope).toBe('path');
    expect(snapshot(outside)).toEqual(before);
  });

  it('refuses a world-writable directory', () => {
    fs.mkdirSync(reports());
    fs.chmodSync(reports(), 0o777);
    const t = userFile(root, path.join(reports(), 'r.xml'));
    expect(expectUnsafe(() => openIn(t), 'world_writable').scope).toBe('path');
    expect(fs.readdirSync(reports())).toEqual([]);
  });

  it('refuses a foreign-owned directory; GLIGHT_TRUST_WORKSPACE_OWNER=1 skips the owner check only', () => {
    fs.mkdirSync(reports());
    const file = path.join(reports(), 'r.xml');
    expect(expectUnsafe(() => openIn(userFile(root, file, { fs: foreignAt(reports()) })), 'foreign_owner').scope).toBe(
      'path'
    );
    const trusted = userFile(root, file, { fs: foreignAt(reports()), env: { GLIGHT_TRUST_WORKSPACE_OWNER: '1' } });
    fs.closeSync(openIn(trusted));
    expect(fs.existsSync(file)).toBe(true);

    const linked = path.join(root, 'linked');
    fs.symlinkSync(outside, linked);
    const t = userFile(root, path.join(linked, 'r.xml'), { env: { GLIGHT_TRUST_WORKSPACE_OWNER: '1' } });
    expectUnsafe(() => openIn(t), 'symlink');
  });

  it('a plain reports/ works, its missing directories created by an O_CREAT open', () => {
    const file = path.join(reports(), 'deep', 'r.xml');
    const t = userFile(root, file);
    const fd = openIn(t);
    fs.writeSync(fd, '<x/>');
    fs.closeSync(fd);
    expect(fs.lstatSync(path.join(reports(), 'deep')).isDirectory()).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('<x/>');
  });

  it('preflight creates nothing and refuses a link, in every scope', () => {
    userFile(root, path.join(reports(), 'deep', 'r.xml')).preflight();
    expect(fs.existsSync(reports())).toBe(false);

    fs.symlinkSync(outside, reports());
    expect(expectUnsafe(() => userFile(root, path.join(reports(), 'r.xml')).preflight(), 'symlink').scope).toBe('path');

    fs.symlinkSync(outside, path.join(ws, 'results'));
    expect(
      expectUnsafe(() => userFile(root, path.join(ws, 'results', 'r.xml')).preflight(), 'symlink').scope
    ).toBe('workspace');
    userFile(root, path.join(ws, 'absent', 'r.xml')).preflight();
    expect(fs.existsSync(path.join(ws, 'absent'))).toBe(false);

    const out = path.join(outside, 'none', 'r.xml');
    userFile(root, out).preflight();
    expect(fs.existsSync(path.dirname(out))).toBe(false);
  });

  it('an outside path is unchanged: a linked directory there is the user\'s call', () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-elsewhere-'));
    try {
      const link = path.join(elsewhere, 'link');
      fs.symlinkSync(outside, link);
      const t = userFile(root, path.join(link, 'r.xml'));
      expect(t.scope).toBe('outside');
      t.preflight();
      fs.closeSync(openIn(t));
      expect(fs.existsSync(path.join(outside, 'r.xml'))).toBe(true);
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});

describe('userDest in the project, outside the workspace (#362)', () => {
  const reports = () => path.join(root, 'reports');

  it('refuses a linked reports/ (symlink, path scope), the outside untouched', () => {
    fs.symlinkSync(outside, reports());
    const before = snapshot(outside);
    const err = expectUnsafe(() => userDest(root, path.join(reports(), 'a.png')), 'symlink');
    expect(err.scope).toBe('path');
    expect(err.kind).toBe('environment');
    expect(snapshot(outside)).toEqual(before);
  });

  it('refuses a symlink leaf, a non-regular leaf and a foreign-owned directory', () => {
    fs.mkdirSync(reports());
    fs.symlinkSync(canaryFile, path.join(reports(), 'a.png'));
    expect(expectUnsafe(() => userDest(root, path.join(reports(), 'a.png')), 'symlink').scope).toBe('path');
    fs.mkdirSync(path.join(reports(), 'b.png'));
    expectUnsafe(() => userDest(root, path.join(reports(), 'b.png')), 'not_regular');
    expectUnsafe(() => userDest(root, path.join(reports(), 'c.png'), { fs: foreignAt(reports()) }), 'foreign_owner');
    expect(fs.readFileSync(canaryFile, 'utf8')).toBe(CANARY);
  });

  it('a plain directory works; a missing one is not created', () => {
    fs.mkdirSync(reports());
    expect(userDest(root, path.join(reports(), 'a.png'))).toBe(path.join(reports(), 'a.png'));
    const missing = path.join(root, 'shots', 'deep', 'a.png');
    expect(userDest(root, missing)).toBe(missing);
    expect(fs.existsSync(path.join(root, 'shots'))).toBe(false);
  });

  it('an explicit path outside the project is returned byte-for-byte, nothing checked or made', () => {
    const given = path.join(outside, 'deeper', 'a.png');
    expect(userDest(root, given)).toBe(given);
    expect(fs.existsSync(path.dirname(given))).toBe(false);
  });
});

describe('safeWorkspaceDest', () => {
  it('creates the missing directories, not the leaf, and returns the resolved path', () => {
    const p = path.join(ws, 'screenshots', 'run-1', 'a.png');
    expect(safeWorkspaceDest(root, p)).toBe(p);
    expect(fs.lstatSync(path.join(ws, 'screenshots')).isDirectory()).toBe(true);
    expect(fs.lstatSync(path.join(ws, 'screenshots', 'run-1')).isDirectory()).toBe(true);
    expect(fs.existsSync(p)).toBe(false);
  });

  it('accepts an existing regular leaf', () => {
    const p = path.join(ws, 'a.png');
    fs.writeFileSync(p, 'png');
    expect(safeWorkspaceDest(root, p)).toBe(p);
    expect(fs.readFileSync(p, 'utf8')).toBe('png');
  });

  it('refuses a symlinked parent dir (symlink), creating nothing outside', () => {
    fs.symlinkSync(outside, path.join(ws, 'screenshots'));
    const before = snapshot(outside);
    const err = expectUnsafe(() => safeWorkspaceDest(root, path.join(ws, 'screenshots', 'run-1', 'a.png')), 'symlink');
    expect(err.scope).toBe('workspace');
    expect(snapshot(outside)).toEqual(before);
  });

  it('refuses a symlink leaf (symlink), leaving its target untouched', () => {
    const p = path.join(ws, 'a.png');
    fs.symlinkSync(canaryFile, p);
    expectUnsafe(() => safeWorkspaceDest(root, p), 'symlink');
    expect(fs.readFileSync(canaryFile, 'utf8')).toBe(CANARY);
  });

  it('refuses a dangling symlink leaf (symlink), creating no target', () => {
    const target = path.join(outside, 'planted.png');
    const p = path.join(ws, 'a.png');
    fs.symlinkSync(target, p);
    expectUnsafe(() => safeWorkspaceDest(root, p), 'symlink');
    expect(fs.existsSync(target)).toBe(false);
  });

  it('refuses a directory or a FIFO leaf (not_regular)', () => {
    fs.mkdirSync(path.join(ws, 'a.png'));
    expectUnsafe(() => safeWorkspaceDest(root, path.join(ws, 'a.png')), 'not_regular');
    const fifo = path.join(ws, 'b.png');
    if (makeFifo(fifo)) expectUnsafe(() => safeWorkspaceDest(root, fifo), 'not_regular');
  });

  it('refuses a hard-linked leaf (hardlink), leaving it intact', () => {
    const p = path.join(ws, 'a.png');
    fs.linkSync(canaryFile, p);
    expectUnsafe(() => safeWorkspaceDest(root, p), 'hardlink');
    expect(fs.readFileSync(canaryFile, 'utf8')).toBe(CANARY);
  });

  it('refuses a foreign-owned leaf (foreign_owner), unless GLIGHT_TRUST_WORKSPACE_OWNER=1', () => {
    const p = path.join(ws, 'a.png');
    fs.writeFileSync(p, 'png');
    expectUnsafe(() => safeWorkspaceDest(root, p, { fs: foreignAt(p) }), 'foreign_owner');
    expect(safeWorkspaceDest(root, p, { fs: foreignAt(p), env: { GLIGHT_TRUST_WORKSPACE_OWNER: '1' } })).toBe(p);
  });

  it('refuses a destination outside the workspace (escape)', () => {
    expectUnsafe(() => safeWorkspaceDest(root, path.join(root, 'shots', 'a.png')), 'escape');
    expect(fs.existsSync(path.join(root, 'shots'))).toBe(false);
  });
});


// Containment is lexical on resolved paths. The filesystem root is the one
// parent that already ends in a separator, so `parent + sep` would be `//` and
// nothing would be inside it (#347: the crash --out home rule asks whether a
// project root of `/` contains the home directory).
describe('isInside', () => {
  test.each([
    ['/a/b', '/a', true],
    ['/a', '/a', true],
    ['/ab', '/a', false],
    ['/a', '/a/b', false],
    ['/home/u', '/', true],
    ['/', '/', true],
  ])('isInside(%s, %s) is %s', (child, parent, expected) => {
    expect(isInside(child, parent)).toBe(expected);
  });
});

describe('inProject (#363)', () => {
  it('returns a path lexically inside the project as is, the workspace included', () => {
    expect(inProject(root, path.join(root, 'flows', 'x.json'))).toBe(path.join(root, 'flows', 'x.json'));
    expect(inProject(root, path.join(ws, 'scenarios', 'x.json'))).toBe(path.join(ws, 'scenarios', 'x.json'));
    expect(inProject(root, root)).toBe(path.resolve(root));
  });

  it('is null for a path outside the project', () => {
    expect(inProject(root, path.join(outside, 'x.json'))).toBeNull();
    expect(inProject(root, path.join(base, 'nope', 'x.json'))).toBeNull();
    expect(inProject(root, `${root}-sibling/x.json`)).toBeNull();
  });

  it('re-roots a project path reached through a symlinked ancestor', () => {
    const { realRoot, alias } = aliasedRoot(base, root);
    expect(inProject(realRoot, path.join(alias, 'flows', 'x.json'))).toBe(path.join(realRoot, 'flows', 'x.json'));
    expect(inProject(realRoot, path.join(alias, '.mobile-automator', 'a'))).toBe(path.join(realRoot, '.mobile-automator', 'a'));
  });
});

// The read for a path the user named (#363): a scenario, a baseline, a trace.
// Inside the checkout it is a checked walk and a checked leaf; outside the
// project it is the user's own file, read as they named it.
describe('readUserFile (#363)', () => {
  const BYTES = Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x0d, 0x0a, 0xff, 0xfe, 0xc3, 0xa9, 0x7d]);

  it('returns the exact bytes with encoding null, and utf8 text by default', () => {
    fs.mkdirSync(path.join(ws, 'scenarios'));
    const p = path.join(ws, 'scenarios', 'x.json');
    fs.writeFileSync(p, BYTES);
    const got = readUserFile(root, p, { encoding: null });
    expect(Buffer.isBuffer(got)).toBe(true);
    expect(got.equals(BYTES)).toBe(true);
    fs.writeFileSync(p, '{"a":1}');
    expect(readUserFile(root, p)).toBe('{"a":1}');
  });

  it('reads a project file and a file outside the project byte-exact', () => {
    fs.mkdirSync(path.join(root, 'flows'));
    fs.writeFileSync(path.join(root, 'flows', 'x.json'), BYTES);
    expect(readUserFile(root, path.join(root, 'flows', 'x.json'), { encoding: null }).equals(BYTES)).toBe(true);
    fs.writeFileSync(path.join(outside, 'y.json'), BYTES);
    expect(readUserFile(root, path.join(outside, 'y.json'), { encoding: null }).equals(BYTES)).toBe(true);
  });

  it('refuses a symlink leaf in the workspace, in the workspace scope', () => {
    fs.mkdirSync(path.join(ws, 'scenarios'));
    fs.symlinkSync(canaryFile, path.join(ws, 'scenarios', 'x.json'));
    const err = expectUnsafe(() => readUserFile(root, path.join(ws, 'scenarios', 'x.json')), 'symlink');
    expect(err.scope).toBe('workspace');
    expect(err.message).not.toContain(CANARY);
    expect(err.message).not.toContain(canaryFile);
  });

  it('refuses a directory link inside the project, in the path scope', () => {
    fs.writeFileSync(path.join(outside, 'x.json'), CANARY);
    fs.symlinkSync(outside, path.join(root, 'flows'));
    const err = expectUnsafe(() => readUserFile(root, path.join(root, 'flows', 'x.json')), 'symlink');
    expect(err.scope).toBe('path');
    expect(err.message).toMatch(/^Refusing to use path /);
    expect(err.message).not.toContain(CANARY);
    expect(err.message).not.toContain(outside);
  });

  it('refuses a symlink leaf inside the project, dangling or not', () => {
    fs.symlinkSync(canaryFile, path.join(root, 'x.json'));
    expectUnsafe(() => readUserFile(root, path.join(root, 'x.json')), 'symlink');
    fs.symlinkSync(path.join(outside, 'gone.json'), path.join(root, 'y.json'));
    expectUnsafe(() => readUserFile(root, path.join(root, 'y.json')), 'symlink');
  });

  it("follows the user's own link outside the project", () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-elsewhere-'));
    try {
      const link = path.join(elsewhere, 'mine.json');
      fs.symlinkSync(canaryFile, link);
      expect(readUserFile(root, link)).toBe(CANARY);
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('is null for an absent file or parent, in every scope', () => {
    expect(readUserFile(root, path.join(ws, 'scenarios', 'none.json'))).toBeNull();
    expect(readUserFile(root, path.join(root, 'flows', 'none.json'))).toBeNull();
    expect(readUserFile(root, path.join(outside, 'none', 'none.json'))).toBeNull();
  });

  it("with throwIfAbsent, lets the fs's own ENOENT through, in every scope", () => {
    fs.mkdirSync(path.join(ws, 'scenarios'));
    fs.mkdirSync(path.join(root, 'flows'));
    for (const p of [
      path.join(ws, 'scenarios', 'none.json'),
      path.join(root, 'flows', 'none.json'),
      path.join(outside, 'none.json'),
    ]) {
      let err;
      try {
        readUserFile(root, p, { throwIfAbsent: true });
      } catch (e) {
        err = e;
      }
      expect(err).toBeDefined();
      expect(err.code).toBe('ENOENT');
      expect(err.syscall).toBe('open');
      expect(err.message).toBe(`ENOENT: no such file or directory, open '${p}'`);
    }
  });

  it('refuses a file past the cap (too_large), in every scope', () => {
    fs.writeFileSync(path.join(ws, 'big'), 'x'.repeat(11));
    fs.writeFileSync(path.join(root, 'big'), 'x'.repeat(11));
    fs.writeFileSync(path.join(outside, 'big'), 'x'.repeat(11));
    expectUnsafe(() => readUserFile(root, path.join(ws, 'big'), { maxBytes: 10 }), 'too_large');
    expectUnsafe(() => readUserFile(root, path.join(root, 'big'), { maxBytes: 10 }), 'too_large');
    const err = expectUnsafe(() => readUserFile(root, path.join(outside, 'big'), { maxBytes: 10 }), 'too_large');
    expect(err.message).toMatch(/^Refusing to use path /);
    expect(readUserFile(root, path.join(outside, 'big'), { maxBytes: 11 })).toBe('x'.repeat(11));
  });

  it('re-roots a workspace path reached through an aliased root before the walk', () => {
    const { realRoot, alias, realWs } = aliasedRoot(base, root);
    fs.symlinkSync(outside, path.join(realWs, 'scenarios'));
    expectUnsafe(() => readUserFile(realRoot, path.join(alias, '.mobile-automator', 'scenarios', 'secret.txt')), 'symlink');
  });
});
