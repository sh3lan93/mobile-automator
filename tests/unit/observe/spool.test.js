'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const spool = require('../../../src/observe/spool');
const { spoolPath } = require('../../../src/observe/paths');

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-spool-'));
  fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
  return root;
}

const readLines = (p) =>
  fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

describe('telemetry spool', () => {
  it('writes the NETWORK payload, not the event — a serial is never in the file that gets uploaded', () => {
    const root = workspace();
    spool.write(
      {
        ts: '2026-09-05T10:00:00.000Z',
        v: 1,
        level: 'info',
        src: 'cli',
        event: 'verb.end',
        verb: 'launch',
        ok: true,
        dur_ms: 41,
        // every one of these is sends:false
        app_id: 'com.acme.unreleased-thing',
        device_id: 'emulator-5554',
        run_id: 'project-phoenix-0031',
        path: '/Users/someone/secret/app.apk',
      },
      { projectRoot: root, env: {} }
    );

    const [line] = readLines(spoolPath(root, {}));
    expect(line.verb).toBe('launch');
    expect(line.dur_ms).toBe(41);
    for (const f of ['app_id', 'device_id', 'run_id', 'path']) {
      expect(line).not.toHaveProperty(f);
    }
  });

  it('stamps a fresh CSPRNG message id on every line', () => {
    const root = workspace();
    for (let i = 0; i < 5; i++) {
      spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: true }, { projectRoot: root, env: {} });
    }
    const ids = readLines(spoolPath(root, {})).map((l) => l.msg_id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(ids.every((id) => /^[0-9a-f]{32}$/.test(id))).toBe(true);
  });

  it('never spools its own telemetry events', () => {
    // Without this an offline machine appends one flush-failure event per
    // flush attempt, forever: the queue that exists to be drained fills itself.
    const root = workspace();
    spool.write({ level: 'debug', src: 'daemon', event: 'telemetry.flush', ok: false }, { projectRoot: root, env: {} });
    spool.write({ level: 'info', src: 'daemon', event: 'telemetry.spool_full' }, { projectRoot: root, env: {} });
    expect(fs.existsSync(spoolPath(root, {}))).toBe(false);
  });

  it('refuses to spool in a directory that never ran `glight setup`', () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-bare-'));
    spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: true }, { projectRoot: bare, env: {} });
    expect(fs.existsSync(spoolPath(bare, {}))).toBe(false);
  });

  it('drops at the cap instead of rotating — a rotated generation would never be delivered', () => {
    const root = workspace();
    const target = spoolPath(root, {});
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'x'.repeat(spool.SPOOL_MAX_BYTES + 1));

    spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: true }, { projectRoot: root, env: {} });

    expect(fs.statSync(target).size).toBe(spool.SPOOL_MAX_BYTES + 1);
    expect(fs.existsSync(`${target}.1`)).toBe(false);
  });

  it('never throws, whatever the filesystem does', () => {
    const root = workspace();
    const boom = () => {
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    };
    // Each call the writer can make, failing alone and all together, in the
    // workspace and under GLIGHT_LOG_DIR.
    const failures = [
      { appendFileSync: boom, statSync: boom, mkdirSync: boom, existsSync: () => true },
      { openSync: boom },
      { writeSync: boom },
      { fstatSync: boom },
      { lstatSync: boom },
      { mkdirSync: boom },
      {
        appendFileSync: boom,
        statSync: boom,
        mkdirSync: boom,
        openSync: boom,
        writeSync: boom,
        fstatSync: boom,
        lstatSync: boom,
        existsSync: () => true,
      },
    ];
    for (const failing of failures) {
      for (const env of [{}, { GLIGHT_LOG_DIR: path.join(outsideDir(), 'logs') }]) {
        expect(() =>
          spool.write(
            { level: 'info', src: 'cli', event: 'verb.end', ok: true },
            { projectRoot: root, env, fs: { ...fs, ...failing } }
          )
        ).not.toThrow();
      }
    }
  });

  it('closes the spool when the append itself fails', () => {
    const root = workspace();
    const opened = [];
    const closed = [];
    const failingWrite = {
      ...fs,
      openSync: (...args) => {
        const fd = fs.openSync(...args);
        opened.push(fd);
        return fd;
      },
      closeSync: (fd) => {
        closed.push(fd);
        return fs.closeSync(fd);
      },
      writeSync: () => {
        throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      },
    };
    expect(() =>
      spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: true }, { projectRoot: root, env: {}, fs: failingWrite })
    ).not.toThrow();
    expect(opened).toHaveLength(1);
    expect(closed).toEqual(opened);
  });

  it('measures the cap on the file it opened, not by a second lookup of the path', () => {
    const root = workspace();
    const target = spoolPath(root, {});
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'x'.repeat(spool.SPOOL_MAX_BYTES));
    const statSaysEmpty = { ...fs, statSync: () => ({ size: 0 }) };

    spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: true }, { projectRoot: root, env: {}, fs: statSaysEmpty });

    expect(fs.statSync(target).size).toBe(spool.SPOOL_MAX_BYTES);
  });

  it('claims the spool by rename, so a concurrent writer loses nothing', () => {
    const root = workspace();
    spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: true }, { projectRoot: root, env: {} });

    const claimed = spool.claim({ projectRoot: root, env: {} });
    expect(claimed).toMatch(/telemetry\.spool\.sending\.\d+\.\d+$/);
    expect(fs.existsSync(spoolPath(root, {}))).toBe(false);
    expect(spool.readBatch(claimed, { projectRoot: root, env: {} })).toHaveLength(1);

    // A verb that runs during the flush starts a fresh spool.
    spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: false }, { projectRoot: root, env: {} });
    expect(spool.readBatch(spoolPath(root, {}), { projectRoot: root, env: {} })).toHaveLength(1);
  });

  it('claims nothing when there is nothing to claim', () => {
    const root = workspace();
    expect(spool.claim({ projectRoot: root, env: {} })).toBeNull();
  });

  it('assigns a distinct claim name to two claims made back-to-back in the same process', () => {
    // Date.now() alone is not unique enough for the claim suffix: two claims
    // in one process (a flush that retries a leftover batch and then claims
    // a fresh one) can land in the same millisecond, and renameSync onto an
    // already-existing target silently REPLACES it on POSIX rather than
    // erroring — destroying whichever claim got there first.
    const root = workspace();
    spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: true }, { projectRoot: root, env: {} });
    const first = spool.claim({ projectRoot: root, env: {} });

    spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: false }, { projectRoot: root, env: {} });
    const second = spool.claim({ projectRoot: root, env: {} });

    expect(first).not.toBe(second);
    expect(spool.readBatch(first, { projectRoot: root, env: {} })).toHaveLength(1);
    expect(spool.readBatch(second, { projectRoot: root, env: {} })).toHaveLength(1);
  });

  it('lists leftover claimed batches oldest-first so retries stay in order', () => {
    const root = workspace();
    const dir = path.dirname(spoolPath(root, {}));
    fs.mkdirSync(dir, { recursive: true });
    for (const name of ['telemetry.spool.sending.9.300', 'telemetry.spool.sending.9.100', 'telemetry.spool.sending.9.200']) {
      fs.writeFileSync(path.join(dir, name), '{}\n');
    }
    expect(spool.listClaimed({ projectRoot: root, env: {} }).map((f) => path.basename(f))).toEqual([
      'telemetry.spool.sending.9.100',
      'telemetry.spool.sending.9.200',
      'telemetry.spool.sending.9.300',
    ]);
  });

  it('skips an unparseable line rather than discarding the batch around it', () => {
    const root = workspace();
    const dir = path.dirname(spoolPath(root, {}));
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, 'telemetry.spool.sending.1.1');
    // Two catalog-valid events around the bad line: the reader re-applies the
    // field catalog (#348), so an invented event name would be dropped too.
    fs.writeFileSync(f, '{"event":"verb.end"}\nnot json\n\n{"event":"call.end"}\n');
    expect(spool.readBatch(f, { projectRoot: root, env: {} }).map((e) => e.event)).toEqual(['verb.end', 'call.end']);
  });

  it('reports what a user would want to see before deciding to opt in', () => {
    const root = workspace();
    spool.write({ level: 'info', src: 'cli', event: 'verb.end', ok: true }, { projectRoot: root, env: {} });
    const s = spool.stats({ projectRoot: root, env: {} });
    expect(s.path).toBe(spoolPath(root, {}));
    expect(s.events).toBe(1);
    expect(s.bytes).toBeGreaterThan(0);
    expect(s.pending_batches).toBe(0);
  });

  it('reports zeroes rather than throwing when nothing has been spooled', () => {
    const root = workspace();
    expect(spool.stats({ projectRoot: root, env: {} }))
      .toEqual({ path: spoolPath(root, {}), bytes: 0, events: 0, pending_batches: 0 });
  });
});

// `.mobile-automator/` is committed to repos, so a cloned repo can ship a
// spool, a claimed batch or the whole `.logs/` directory, with any content or
// as a link to a file elsewhere (#348). Everything here reads the spool the way
// flush does and proves nothing outside the workspace is read, renamed or
// changed.
const VALID = { event: 'verb.end', verb: 'tap', ok: true };
const VALID_LINES = `${JSON.stringify(VALID)}\n${JSON.stringify({ ...VALID, ok: false })}\n`;

const outsideDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'glight-outside-'));
const logsDirOf = (root) => path.dirname(spoolPath(root, {}));
const batchPath = (root) => {
  fs.mkdirSync(logsDirOf(root), { recursive: true });
  return path.join(logsDirOf(root), 'telemetry.spool.sending.1.1');
};
// A file outside the workspace holding lines that would pass the catalog, so
// an empty result can only mean it was refused, not that it was filtered.
const secretFile = (dir = outsideDir()) => {
  const f = path.join(dir, 'SECRET');
  fs.writeFileSync(f, VALID_LINES);
  return f;
};
const snapshot = (dir) =>
  Object.fromEntries(
    fs.readdirSync(dir).sort().map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')])
  );

// A real fs whose fstat reports another uid for one file, as a batch planted
// by another user (or extracted from an archive) would.
function foreignOwnerFs(target) {
  const fds = new Set();
  return {
    ...fs,
    openSync(p, ...rest) {
      const fd = fs.openSync(p, ...rest);
      if (path.resolve(String(p)) === path.resolve(target)) fds.add(fd);
      return fd;
    },
    fstatSync(fd, ...rest) {
      const st = fs.fstatSync(fd, ...rest);
      if (!fds.has(fd)) return st;
      return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { uid: st.uid + 1 });
    },
    closeSync(fd) {
      fds.delete(fd);
      return fs.closeSync(fd);
    },
  };
}

describe('the spool is read as untrusted input (#348)', () => {
  it('reads a regular batch, so every refusal below is a refusal and not a broken reader', () => {
    const root = workspace();
    const batch = batchPath(root);
    fs.writeFileSync(batch, VALID_LINES);
    expect(spool.readBatch(batch, { projectRoot: root, env: {} })).toEqual([VALID, { ...VALID, ok: false }]);
  });

  it('returns nothing for a claimed batch that is a symlink to a file outside the workspace', () => {
    const root = workspace();
    const secret = secretFile();
    const batch = batchPath(root);
    fs.symlinkSync(secret, batch);
    expect(spool.readBatch(batch, { projectRoot: root, env: {} })).toEqual([]);
  });

  it('returns nothing for a batch hard-linked to a file outside the workspace', () => {
    const root = workspace();
    const secret = secretFile();
    const batch = batchPath(root);
    fs.linkSync(secret, batch);
    expect(spool.readBatch(batch, { projectRoot: root, env: {} })).toEqual([]);
  });

  it('returns nothing for a batch owned by another uid', () => {
    const root = workspace();
    const batch = batchPath(root);
    fs.writeFileSync(batch, VALID_LINES);
    expect(spool.readBatch(batch, { projectRoot: root, env: {}, fs: foreignOwnerFs(batch) })).toEqual([]);
  });

  it('returns nothing for a batch larger than SPOOL_READ_MAX_BYTES, which no writer could have produced', () => {
    expect(spool.SPOOL_READ_MAX_BYTES).toBe(1024 * 1024);
    const root = workspace();
    const batch = batchPath(root);
    const line = `${JSON.stringify(VALID)}\n`;
    fs.writeFileSync(batch, line.repeat(Math.ceil((spool.SPOOL_READ_MAX_BYTES + 1) / line.length)));
    expect(fs.statSync(batch).size).toBeGreaterThan(spool.SPOOL_READ_MAX_BYTES);
    expect(spool.readBatch(batch, { projectRoot: root, env: {} })).toEqual([]);
  });

  it('under GLIGHT_LOG_DIR, still returns nothing for a symlink leaf', () => {
    const root = workspace();
    const env = { GLIGHT_LOG_DIR: outsideDir() };
    const secret = secretFile();
    fs.symlinkSync(secret, spoolPath(root, env));
    expect(spool.readBatch(spoolPath(root, env), { projectRoot: root, env })).toEqual([]);
  });

  it('under GLIGHT_LOG_DIR, returns nothing for a batch owned by another uid (the leaf rules of every user-chosen path)', () => {
    const root = workspace();
    const env = { GLIGHT_LOG_DIR: outsideDir() };
    const batch = path.join(env.GLIGHT_LOG_DIR, 'telemetry.spool.sending.1.1');
    fs.writeFileSync(batch, VALID_LINES);
    expect(spool.readBatch(batch, { projectRoot: root, env })).toHaveLength(2);
    expect(spool.readBatch(batch, { projectRoot: root, env, fs: foreignOwnerFs(batch) })).toEqual([]);
  });

  it('a GLIGHT_LOG_DIR inside the workspace gets the workspace rules: nothing is read through a symlinked .logs/', () => {
    const root = workspace();
    const outside = outsideDir();
    fs.writeFileSync(path.join(outside, 'telemetry.spool'), VALID_LINES);
    const logs = path.join(root, '.mobile-automator', 'mylogs');
    fs.symlinkSync(outside, logs);
    const env = { GLIGHT_LOG_DIR: logs };
    expect(spool.stats({ projectRoot: root, env })).toMatchObject({ bytes: 0, events: 0 });
    expect(spool.claim({ projectRoot: root, env })).toBeNull();
    expect(fs.existsSync(path.join(outside, 'telemetry.spool'))).toBe(true);
  });

  it('under GLIGHT_LOG_DIR, the spool is the user\'s own path: written, claimed, listed and read with no workspace at all', () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-bare-'));
    const env = { GLIGHT_LOG_DIR: path.join(outsideDir(), 'nested', 'logs') };
    spool.write(VALID, { projectRoot: bare, env });
    const claimed = spool.claim({ projectRoot: bare, env });
    expect(claimed).not.toBeNull();
    expect(spool.listClaimed({ projectRoot: bare, env })).toEqual([claimed]);
    expect(spool.readBatch(claimed, { projectRoot: bare, env })).toEqual([expect.objectContaining(VALID)]);
  });

  it('drops a field outside the catalog, even though the line came out of the spool', () => {
    const root = workspace();
    const batch = batchPath(root);
    fs.writeFileSync(
      batch,
      '{"event":"verb.end","verb":"tap","ok":true,"cwd":"/home/x","app_id":"com.secret"}\n'
    );
    const [payload, ...rest] = spool.readBatch(batch, { projectRoot: root, env: {} });
    expect(rest).toEqual([]);
    expect(payload).toEqual({ event: 'verb.end', verb: 'tap', ok: true });
    expect(payload).not.toHaveProperty('cwd');
    expect(payload).not.toHaveProperty('app_id');
  });

  it('drops a line with an unknown event and every non-object line, keeping the valid lines around them', () => {
    const root = workspace();
    const batch = batchPath(root);
    fs.writeFileSync(
      batch,
      [
        JSON.stringify(VALID),
        '{"event":"evil","verb":"tap","ok":true}',
        '{"verb":"tap","ok":true}',
        'null',
        '[{"event":"verb.end"}]',
        '42',
        '"verb.end"',
        JSON.stringify({ ...VALID, ok: false }),
      ].join('\n') + '\n'
    );
    let out;
    expect(() => {
      out = spool.readBatch(batch, { projectRoot: root, env: {} });
    }).not.toThrow();
    expect(out).toEqual([VALID, { ...VALID, ok: false }]);
  });

  it('claims and lists nothing through a symlinked .logs/, so flush cannot rename or delete outside the workspace', () => {
    const root = workspace();
    const outside = outsideDir();
    fs.writeFileSync(path.join(outside, 'telemetry.spool'), VALID_LINES);
    fs.writeFileSync(path.join(outside, 'telemetry.spool.sending.1.1'), VALID_LINES);
    secretFile(outside);
    const before = snapshot(outside);
    fs.symlinkSync(outside, logsDirOf(root));

    expect(spool.claim({ projectRoot: root, env: {} })).toBeNull();
    expect(fs.existsSync(path.join(outside, 'telemetry.spool'))).toBe(true);
    expect(spool.listClaimed({ projectRoot: root, env: {} })).toEqual([]);
    expect(snapshot(outside)).toEqual(before);
  });

  it('claims and lists nothing through a .logs/ owned by another uid', () => {
    const root = workspace();
    spool.write(VALID, { projectRoot: root, env: {} });
    fs.writeFileSync(path.join(logsDirOf(root), 'telemetry.spool.sending.1.1'), VALID_LINES);
    const before = snapshot(logsDirOf(root));
    const getuid = () => process.getuid() + 1;

    expect(spool.claim({ projectRoot: root, env: {}, getuid })).toBeNull();
    expect(spool.listClaimed({ projectRoot: root, env: {}, getuid })).toEqual([]);
    expect(snapshot(logsDirOf(root))).toEqual(before);
  });

  it('reports zeros for a spool that is a symlink, rather than the size of whatever it points at', () => {
    const root = workspace();
    const secret = secretFile();
    fs.mkdirSync(logsDirOf(root), { recursive: true });
    fs.symlinkSync(secret, spoolPath(root, {}));
    expect(spool.stats({ projectRoot: root, env: {} }))
      .toEqual({ path: spoolPath(root, {}), bytes: 0, events: 0, pending_batches: 0 });
  });
});

describe('remove: claimed batches are deleted through safe-fs (#348)', () => {
  it('removes a claimed batch, so the refusal below is a refusal and not a broken remove', () => {
    const root = workspace();
    spool.write(VALID, { projectRoot: root, env: {} });
    const batch = spool.claim({ projectRoot: root, env: {} });
    expect(fs.existsSync(batch)).toBe(true);
    spool.remove(batch, { projectRoot: root, env: {} });
    expect(fs.existsSync(batch)).toBe(false);
  });

  it('unlinks nothing outside when .logs/ became a symlink between claim and remove', () => {
    const root = workspace();
    spool.write(VALID, { projectRoot: root, env: {} });
    const batch = spool.claim({ projectRoot: root, env: {} });
    expect(batch).not.toBeNull();

    // Swap the real .logs/ for a link to a directory outside that holds a
    // file of the same name as the claimed batch.
    const outside = outsideDir();
    fs.writeFileSync(path.join(outside, path.basename(batch)), VALID_LINES);
    secretFile(outside);
    const before = snapshot(outside);
    fs.renameSync(logsDirOf(root), path.join(root, '.mobile-automator', 'logs-moved'));
    fs.symlinkSync(outside, logsDirOf(root));

    expect(() => spool.remove(batch, { projectRoot: root, env: {} })).not.toThrow();
    expect(snapshot(outside)).toEqual(before);
  });

  it('under GLIGHT_LOG_DIR, removes a batch with a plain unlink', () => {
    const root = workspace();
    const env = { GLIGHT_LOG_DIR: outsideDir() };
    spool.write(VALID, { projectRoot: root, env });
    const batch = spool.claim({ projectRoot: root, env });
    spool.remove(batch, { projectRoot: root, env });
    expect(fs.existsSync(batch)).toBe(false);
  });

  it('never throws for a batch that is already gone', () => {
    const root = workspace();
    expect(() => spool.remove(batchPath(root), { projectRoot: root, env: {} })).not.toThrow();
  });
});

// Once telemetry is on, every verb appends to the spool. A cloned repo that
// ships `.logs/telemetry.spool -> ~/.bashrc`, or `.logs/` itself as a link,
// would otherwise have JSON appended to a file of the attacker's choosing
// (#348). Each case proves the file outside is byte-identical afterwards.
describe('the spool is never appended to through a link (#348)', () => {
  const EVENT = { level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true };

  it('still creates .logs/ and the spool on a fresh workspace', () => {
    const root = workspace();
    expect(fs.existsSync(logsDirOf(root))).toBe(false);
    spool.write(EVENT, { projectRoot: root, env: {} });
    expect(fs.lstatSync(logsDirOf(root)).isDirectory()).toBe(true);
    expect(fs.lstatSync(spoolPath(root, {})).isFile()).toBe(true);
    expect(readLines(spoolPath(root, {}))).toEqual([expect.objectContaining({ event: 'verb.end', verb: 'tap', ok: true })]);
  });

  it('never writes through a spool that is a symlink to a file outside the workspace', () => {
    const root = workspace();
    const secret = secretFile();
    const before = fs.readFileSync(secret, 'utf8');
    fs.mkdirSync(logsDirOf(root), { recursive: true });
    fs.symlinkSync(secret, spoolPath(root, {}));

    expect(() => spool.write(EVENT, { projectRoot: root, env: {} })).not.toThrow();
    expect(fs.readFileSync(secret, 'utf8')).toBe(before);
  });

  it('never writes through a symlinked .logs/, whether or not a spool is already there', () => {
    for (const withSpool of [false, true]) {
      const root = workspace();
      const outside = outsideDir();
      secretFile(outside);
      if (withSpool) fs.writeFileSync(path.join(outside, 'telemetry.spool'), VALID_LINES);
      const before = snapshot(outside);
      fs.symlinkSync(outside, logsDirOf(root));

      expect(() => spool.write(EVENT, { projectRoot: root, env: {} })).not.toThrow();
      expect(snapshot(outside)).toEqual(before);
    }
  });

  it('never writes to a spool hard-linked to a file outside the workspace', () => {
    const root = workspace();
    const secret = secretFile();
    const before = fs.readFileSync(secret, 'utf8');
    fs.mkdirSync(logsDirOf(root), { recursive: true });
    fs.linkSync(secret, spoolPath(root, {}));

    expect(() => spool.write(EVENT, { projectRoot: root, env: {} })).not.toThrow();
    expect(fs.readFileSync(secret, 'utf8')).toBe(before);
  });

  it('never writes to a spool in a .logs/ owned by another uid', () => {
    const root = workspace();
    spool.write(EVENT, { projectRoot: root, env: {} });
    const before = snapshot(logsDirOf(root));

    spool.write(EVENT, { projectRoot: root, env: {}, getuid: () => process.getuid() + 1 });

    expect(snapshot(logsDirOf(root))).toEqual(before);
  });

  it('under GLIGHT_LOG_DIR, never writes through a symlink leaf', () => {
    const root = workspace();
    const env = { GLIGHT_LOG_DIR: outsideDir() };
    const secret = secretFile();
    const before = fs.readFileSync(secret, 'utf8');
    fs.symlinkSync(secret, spoolPath(root, env));

    expect(() => spool.write(EVENT, { projectRoot: root, env })).not.toThrow();
    expect(fs.readFileSync(secret, 'utf8')).toBe(before);
  });

  it('under GLIGHT_LOG_DIR, never writes to a hard-linked spool', () => {
    const root = workspace();
    const env = { GLIGHT_LOG_DIR: outsideDir() };
    const secret = secretFile();
    const before = fs.readFileSync(secret, 'utf8');
    fs.linkSync(secret, spoolPath(root, env));

    expect(() => spool.write(EVENT, { projectRoot: root, env })).not.toThrow();
    expect(fs.readFileSync(secret, 'utf8')).toBe(before);
  });
});
