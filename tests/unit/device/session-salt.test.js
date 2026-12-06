'use strict';

// #236: the daemon's argv marker is HMAC(salt, root), so a user reading `ps`
// cannot confirm a guessed project path by hashing it. The salt is per
// workspace, created once, never rotated, readable only by its owner, and two
// verbs spawning at once must agree on it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const { ensureSalt, readSalt } = require('../../../src/device/session-salt');
const paths = require('../../../src/device/session-paths');

const execFileP = promisify(execFile);

const SALT_RE = /^[0-9a-f]{64}$/;

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-salt-'));
}

describe('session-salt (#236)', () => {
  test('ensureSalt creates the session dir and a 0600, 32-byte hex salt', () => {
    const root = tmpRoot();
    const salt = ensureSalt(root);
    expect(salt).toMatch(SALT_RE);
    expect(fs.readFileSync(paths.saltPath(root), 'utf8').trim()).toBe(salt);
    expect(fs.statSync(paths.saltPath(root)).mode & 0o777).toBe(0o600);
  });

  test('ensureSalt is stable across calls: created once, never rotated', () => {
    const root = tmpRoot();
    const first = ensureSalt(root);
    expect(ensureSalt(root)).toBe(first);
    expect(readSalt(root)).toBe(first);
  });

  test('two workspaces get different salts', () => {
    expect(ensureSalt(tmpRoot())).not.toBe(ensureSalt(tmpRoot()));
  });

  test('ensureSalt leaves no temp files behind', () => {
    const root = tmpRoot();
    ensureSalt(root);
    expect(fs.readdirSync(paths.sessionDir(root))).toEqual([paths.SALT_NAME]);
  });

  test('readSalt is null when the salt is missing', () => {
    expect(readSalt(tmpRoot())).toBeNull();
  });

  test('any non-empty content is the salt: there is no "malformed" salt to repair', () => {
    const root = tmpRoot();
    fs.mkdirSync(paths.sessionDir(root), { recursive: true });
    fs.writeFileSync(paths.saltPath(root), 'xyz\n');
    expect(readSalt(root)).toBe('xyz');
    expect(ensureSalt(root)).toBe('xyz');
  });

  test('an empty salt file reads as null and is never silently replaced', () => {
    const root = tmpRoot();
    fs.mkdirSync(paths.sessionDir(root), { recursive: true });
    fs.writeFileSync(paths.saltPath(root), '  \n');
    expect(readSalt(root)).toBeNull();
    expect(() => ensureSalt(root)).toThrow(/is empty; delete it/);
    expect(fs.readFileSync(paths.saltPath(root), 'utf8')).toBe('  \n');
    expect(fs.readdirSync(paths.sessionDir(root))).toEqual([paths.SALT_NAME]);
  });

  test('losing the link race (EEXIST) returns the winner\'s salt and cleans up', () => {
    const root = tmpRoot();
    const winner = 'c'.repeat(64);
    // Another process links its salt in between our temp write and our link.
    const racingFs = {
      ...fs,
      linkSync(src, dst) {
        fs.writeFileSync(dst, `${winner}\n`, { mode: 0o600 });
        return fs.linkSync(src, dst);
      },
    };
    expect(ensureSalt(root, { fs: racingFs })).toBe(winner);
    expect(readSalt(root)).toBe(winner);
    expect(fs.readdirSync(paths.sessionDir(root))).toEqual([paths.SALT_NAME]);
  });

  test('concurrent ensureSalt calls in separate processes all return the same salt', async () => {
    const root = tmpRoot();
    const mod = path.join(__dirname, '..', '..', '..', 'src', 'device', 'session-salt.js');
    const script = `process.stdout.write(require(${JSON.stringify(mod)}).ensureSalt(${JSON.stringify(root)}))`;
    // execFile resolves only after the child's stdio has closed (#297).
    const salts = await Promise.all(
      Array.from({ length: 8 }, () => execFileP(process.execPath, ['-e', script]).then((r) => r.stdout)),
    );
    expect(salts).toEqual(Array(8).fill(salts[0]));
    expect(salts[0]).toMatch(SALT_RE);
    expect(readSalt(root)).toBe(salts[0]);
    expect(fs.readdirSync(paths.sessionDir(root))).toEqual([paths.SALT_NAME]);
    // Eight node processes boot under the full suite's parallel load.
  }, 20000);
});

describe('session-salt refuses symlinked workspace paths (#345)', () => {
  const { UnsafePathError } = require('../../../src/workspace/safe-fs');

  test('readSalt and ensureSalt throw UnsafePathError on a salt that links outside', () => {
    const root = fs.realpathSync(tmpRoot());
    const outside = path.join(root, 'outside.salt');
    fs.writeFileSync(outside, 'SECRET-CANARY\n');
    fs.mkdirSync(paths.sessionDir(root), { recursive: true });
    fs.symlinkSync(outside, paths.saltPath(root));
    expect(() => readSalt(root)).toThrow(UnsafePathError);
    expect(() => ensureSalt(root)).toThrow(UnsafePathError);
    expect(fs.readFileSync(outside, 'utf8')).toBe('SECRET-CANARY\n');
  });

  test('ensureSalt never creates a salt through a symlinked .session/', () => {
    const root = fs.realpathSync(tmpRoot());
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    fs.mkdirSync(path.join(root, '.mobile-automator'));
    fs.symlinkSync(outside, paths.sessionDir(root));
    expect(() => ensureSalt(root)).toThrow(UnsafePathError);
    expect(fs.readdirSync(outside)).toEqual([]);
  });
});
