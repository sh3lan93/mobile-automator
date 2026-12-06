'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { openDaemonLog, logBanner, IGNORED, MAX_LOG_BYTES } = require('../../../src/device/session-log');
const {
  sessionDir,
  logFilePath,
  socketLocation,
} = require('../../../src/device/session-paths');
const { useSocketDeps } = require('../../helpers/socket-deps');

// A deep temp root's socket goes to the fallback directory: keep it in a
// temp dir of this file's, never the real per-user one (#346).
const socketDeps = useSocketDeps();

// One fake-fs shape for the whole file. Defaults are the happy path (the
// session directory exists, private and ours; an empty existing log, fd 7);
// each test overrides only the call it is about, so the override IS the test's
// subject rather than noise around it. The directory and leaf stubs are what
// safe-fs asks of an fs: lstat each directory, realpath for containment, chmod
// .session/ to 0700, fstat the opened leaf. lstat of the log itself is
// rotation's (#347: lstat, only a regular file rotates), so it is its own
// stub, `logLstat`, and a rotation test overrides that alone, leaving the
// directory walk on the happy path.
const UID = process.getuid();
const LOG = logFilePath('/proj');
function makeFakeFs(overrides = {}) {
  const calls = { renamed: [], closed: [], written: [], opened: [] };
  const fake = Object.assign(
    {
      calls,
      lstatSync(p) {
        if (p === LOG) return fake.logLstat(p);
        return { isSymbolicLink: () => false, isDirectory: () => true, uid: UID, mode: 0o40700 };
      },
      logLstat() { return { size: 0, isFile: () => true }; },
      realpathSync(p) { return p; },
      mkdirSync() {},
      chmodSync() {},
      renameSync(from, to) { calls.renamed.push([from, to]); },
      openSync(file, flags, mode) { calls.opened.push([file, flags, mode]); return 7; },
      fstatSync() { return { isFile: () => true, uid: UID, nlink: 1 }; },
      writeSync(fd, text) { calls.written.push([fd, text]); },
      closeSync(fd) { calls.closed.push(fd); },
    },
    overrides
  );
  return fake;
}

const enoent = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });

describe('session-log', () => {
  const roots = [];

  function newRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-log-'));
    roots.push(root);
    return root;
  }

  afterAll(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  // --- the stdio contract: the load-bearing guard for #163 ------------------
  //
  // This is the assertion that keeps the fix alive. stdout AND stderr must be
  // the log's fd: point fd 2 anywhere else and the daemon's stack traces —
  // plus mobile-mcp's stderr, which the MCP stdio transport 'inherit's — go
  // back to /dev/null. session-spawn only passes this value through, so the
  // guard belongs here, where the decision is made.
  test('stdout AND stderr are wired to the log fd', () => {
    const handle = openDaemonLog('/proj', { fs: makeFakeFs() });
    expect(handle.stdio).toEqual(['ignore', 7, 7]);
  });

  // #385: what a one-shot hands its engine as fd 2.
  test('stderr is the log fd', () => {
    expect(openDaemonLog('/proj', { fs: makeFakeFs() }).stderr).toBe(7);
  });

  test('the degraded handle is today’s stdio: ignore, not null', () => {
    const fakeFs = makeFakeFs({ openSync() { throw Object.assign(new Error('EROFS'), { code: 'EROFS' }); } });
    const handle = openDaemonLog('/proj', { fs: fakeFs });
    expect(handle).toBe(IGNORED);
    expect(handle.stdio).toBe('ignore');
    expect(handle.stderr).toBe('ignore');
    // Callers must never have to null-check, so the no-op members have to exist.
    expect(() => { handle.write('x'); handle.close(); }).not.toThrow();
  });

  test('an unwritable workspace degrades rather than throwing', () => {
    const fakeFs = makeFakeFs({
      lstatSync() { throw enoent(); },
      mkdirSync() { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); },
    });
    expect(openDaemonLog('/proj', { fs: fakeFs })).toBe(IGNORED);
  });

  // Append, never truncate (see the real-fs test below), and created 0600
  // without following a planted link.
  test('opens the log write-only, append, create, no-follow, mode 0600, never truncating', () => {
    const fakeFs = makeFakeFs();
    openDaemonLog('/proj', { fs: fakeFs });
    const [[file, flags, mode]] = fakeFs.calls.opened;
    const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW, O_TRUNC } = fs.constants;
    expect(file).toBe(logFilePath('/proj'));
    expect(flags & O_WRONLY).toBe(O_WRONLY);
    expect(flags & O_APPEND).toBe(O_APPEND);
    expect(flags & O_CREAT).toBe(O_CREAT);
    expect(flags & O_NOFOLLOW).toBe(O_NOFOLLOW);
    expect(flags & O_TRUNC).toBe(0);
    expect(mode).toBe(0o600);
  });

  // --- rotation is best-effort; the log is not ------------------------------

  test('rotates to daemon.log.1 when the existing log is at/over maxBytes', () => {
    const root = newRoot();
    fs.mkdirSync(sessionDir(root), { recursive: true });
    const logPath = logFilePath(root);
    fs.writeFileSync(logPath, 'x'.repeat(64));

    openDaemonLog(root, { maxBytes: 64 }).close();

    expect(fs.readFileSync(`${logPath}.1`, 'utf8')).toBe('x'.repeat(64));
    expect(fs.statSync(logPath).size).toBe(0);
  });

  test('does not rotate when the existing log is under the threshold', () => {
    const root = newRoot();
    fs.mkdirSync(sessionDir(root), { recursive: true });
    const logPath = logFilePath(root);
    fs.writeFileSync(logPath, 'x'.repeat(63));

    openDaemonLog(root, { maxBytes: 64 }).close();

    expect(fs.existsSync(`${logPath}.1`)).toBe(false);
    expect(fs.readFileSync(logPath, 'utf8')).toBe('x'.repeat(63));
  });

  test('rotation overwrites an existing daemon.log.1 — a single generation is deliberate', () => {
    const root = newRoot();
    fs.mkdirSync(sessionDir(root), { recursive: true });
    const logPath = logFilePath(root);
    fs.writeFileSync(`${logPath}.1`, 'ancient history');
    fs.writeFileSync(logPath, 'y'.repeat(64));

    openDaemonLog(root, { maxBytes: 64 }).close();

    expect(fs.readFileSync(`${logPath}.1`, 'utf8')).toBe('y'.repeat(64));
  });

  // #385: a one-shot passes Infinity. Rotating under a live daemon would leave
  // its output in daemon.log.1, because it still holds the old file open.
  test('maxBytes Infinity never rotates, however large the log', () => {
    const root = newRoot();
    fs.mkdirSync(sessionDir(root), { recursive: true });
    const logPath = logFilePath(root);
    fs.writeFileSync(logPath, 'x'.repeat(MAX_LOG_BYTES + 1));

    openDaemonLog(root, { maxBytes: Infinity }).close();

    expect(fs.existsSync(`${logPath}.1`)).toBe(false);
    expect(fs.statSync(logPath).size).toBe(MAX_LOG_BYTES + 1);
  });

  test('a missing log file is not an error — no rotation, still opens', () => {
    const fakeFs = makeFakeFs({
      logLstat() { throw enoent(); },
      renameSync() { throw new Error('must not rotate a missing file'); },
    });
    const handle = openDaemonLog('/proj', { fs: fakeFs });
    expect(handle.stdio).toEqual(['ignore', 7, 7]);
    expect(fakeFs.calls.renamed).toEqual([]);
  });

  // The inverse of the obvious policy, and the one worth stating out loud:
  // rotation is a disk guard, the diagnostics are the point. Two verbs racing
  // to spawn at the 1 MiB boundary both see an oversized log; one wins the
  // rename and the other gets ENOENT. Giving up on logging there would blind
  // us at exactly the moment something is wrong enough to spawn twice.
  test('a rotation failure still yields a usable log — an oversized log beats no log', () => {
    const fakeFs = makeFakeFs({
      logLstat() { return { size: 1e9, isFile: () => true }; },
      renameSync() { throw enoent(); }, // a concurrent spawn already rotated
    });
    const handle = openDaemonLog('/proj', { fs: fakeFs });
    expect(handle).not.toBe(IGNORED);
    expect(handle.stdio).toEqual(['ignore', 7, 7]);
  });

  test('an unreadable log directory does not block the open either', () => {
    const fakeFs = makeFakeFs({
      logLstat() { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); },
    });
    expect(openDaemonLog('/proj', { fs: fakeFs }).stdio).toEqual(['ignore', 7, 7]);
  });

  // --- append semantics, write, close ---------------------------------------

  test('opens in append mode — pre-existing content survives and new writes land after it', () => {
    const root = newRoot();
    fs.mkdirSync(sessionDir(root), { recursive: true });
    const logPath = logFilePath(root);
    fs.writeFileSync(logPath, 'winner crash trace\n');

    const handle = openDaemonLog(root);
    handle.write('loser ELOCKED\n');
    handle.close();

    expect(fs.readFileSync(logPath, 'utf8')).toBe('winner crash trace\nloser ELOCKED\n');
  });

  test('creates the .session directory when absent', () => {
    const root = newRoot();
    expect(fs.existsSync(sessionDir(root))).toBe(false);

    openDaemonLog(root).close();

    expect(fs.existsSync(logFilePath(root))).toBe(true);
  });

  test('write() never throws when writeSync does — a full disk must not abort a spawn', () => {
    const fakeFs = makeFakeFs({
      writeSync() { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); },
    });
    const handle = openDaemonLog('/proj', { fs: fakeFs });
    expect(() => handle.write('anything')).not.toThrow();
  });

  test('close() releases the fd once and is safe to call twice', () => {
    const fakeFs = makeFakeFs();
    const handle = openDaemonLog('/proj', { fs: fakeFs });
    handle.close();
    handle.close();
    expect(fakeFs.calls.closed).toEqual([7]);
  });

  test('close() never throws even when closeSync does', () => {
    const fakeFs = makeFakeFs({
      closeSync() { throw Object.assign(new Error('EBADF'), { code: 'EBADF' }); },
    });
    const handle = openDaemonLog('/proj', { fs: fakeFs });
    expect(() => handle.close()).not.toThrow();
  });

  test('MAX_LOG_BYTES bounds the log at a size a crash loop cannot outrun quietly', () => {
    const root = newRoot();
    fs.mkdirSync(sessionDir(root), { recursive: true });
    fs.writeFileSync(logFilePath(root), 'z'.repeat(MAX_LOG_BYTES));

    openDaemonLog(root).close(); // default maxBytes

    expect(fs.existsSync(`${logFilePath(root)}.1`)).toBe(true);
  });

  // --- #346: the log is written only through safe-fs ------------------------

  test('a symlinked .session degrades to IGNORED and creates nothing where it points', () => {
    const root = newRoot();
    const outside = newRoot();
    fs.mkdirSync(path.join(root, '.mobile-automator'));
    fs.symlinkSync(outside, sessionDir(root));

    expect(openDaemonLog(root)).toBe(IGNORED);
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  test('a symlinked daemon.log degrades to IGNORED and leaves its target unchanged', () => {
    const root = newRoot();
    const outside = newRoot();
    const target = path.join(outside, 'target.txt');
    fs.writeFileSync(target, 'precious');
    fs.mkdirSync(sessionDir(root), { recursive: true });
    fs.symlinkSync(target, logFilePath(root));

    const handle = openDaemonLog(root, { maxBytes: Infinity });
    expect(handle).toBe(IGNORED);
    expect(handle.stderr).toBe('ignore');
    expect(fs.readFileSync(target, 'utf8')).toBe('precious');
    expect(fs.readdirSync(outside)).toEqual(['target.txt']);
  });

  const isRoot = UID === 0;
  (isRoot ? test.skip : test)('a new log file is 0600 and .session 0700, even under umask 022', () => {
    const root = newRoot();
    const prev = process.umask(0o022);
    try {
      openDaemonLog(root).close();
    } finally {
      process.umask(prev);
    }
    expect(fs.lstatSync(logFilePath(root)).mode & 0o777).toBe(0o600);
    expect(fs.lstatSync(sessionDir(root)).mode & 0o777).toBe(0o700);
  });

  // The log lives in .session/, never in the socket's fallback directory, so a
  // refused fallback directory must not cost it: that refusal fails the
  // daemon's start, and daemon.log is where the spawning verb's hint points.
  test('a deep root whose fallback socket directory is refused still gets its log', () => {
    const root = path.join(newRoot(), 'd'.repeat(80));
    fs.mkdirSync(root);
    const { dir: fallbackDir, inWorkspace } = socketLocation(root, socketDeps());
    expect(inWorkspace).toBe(false);
    // The fallback directory reads as another user's. Only lstat is wrapped, and
    // only for that path, so nothing is created or changed there.
    const fsx = {
      ...fs,
      lstatSync: (p, ...rest) => {
        const st = fs.lstatSync(p, ...rest);
        if (path.resolve(p) === fallbackDir) st.uid = process.getuid() + 1;
        return st;
      },
    };

    const handle = openDaemonLog(root, { fs: fsx });
    expect(handle).not.toBe(IGNORED);
    expect(typeof handle.stdio[1]).toBe('number');
    handle.write('still logged\n');
    handle.close();
    expect(fs.lstatSync(logFilePath(root)).isFile()).toBe(true);
    expect(fs.readFileSync(logFilePath(root), 'utf8')).toBe('still logged\n');
  });

  // --- the banner both writers of this log use (#385) -----------------------

  test('logBanner names the writer, the time and this process', () => {
    const now = new Date('2026-11-30T10:00:00.000Z');
    expect(logBanner('one-shot', now)).toBe(`\n=== glight one-shot 2026-11-30T10:00:00.000Z pid=${process.pid} ===\n`);
    expect(logBanner('daemon', now)).toBe(`\n=== glight daemon 2026-11-30T10:00:00.000Z pid=${process.pid} ===\n`);
  });
});
