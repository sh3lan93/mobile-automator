'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  resolveDeviceConnection,
  chooseConnectionStrategy,
  deviceMatches,
} = require('../../../src/device/resolve-connection');
const paths = require('../../../src/device/session-paths');
const { IGNORED, daemonLogHint } = require('../../../src/device/session-log');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-resolve-'));
}

// Write a handle so handleDeviceFacts() reflects the daemon's device pin.
function writeHandle(root, device) {
  fs.mkdirSync(paths.sessionDir(root), { recursive: true });
  fs.writeFileSync(paths.handlePath(root), JSON.stringify({ device: device || null }));
}

function fakeClient({ alive = false, conn = null } = {}) {
  const calls = { tryConnect: 0, isAlive: 0 };
  return {
    calls,
    async isAlive() {
      calls.isAlive += 1;
      return alive;
    },
    async tryConnect() {
      calls.tryConnect += 1;
      return conn;
    },
    async requestShutdown() {
      return false;
    },
  };
}

function fakeDaemonConn() {
  const state = { closed: 0 };
  return {
    state,
    call: async (tool, args) => ({ tool, args }),
    close: async () => {
      state.closed += 1;
    },
  };
}

describe('resolve-connection', () => {
  describe('deviceMatches', () => {
    test('no requested device reuses any daemon', () => {
      expect(deviceMatches(null, 'A')).toBe(true);
      expect(deviceMatches(null, null)).toBe(true);
    });
    test('requested device must equal the daemon pin', () => {
      expect(deviceMatches('A', 'A')).toBe(true);
      expect(deviceMatches('B', 'A')).toBe(false);
    });
    // #396
    test('an unpinned daemon fits a named device only if it honours one per call', () => {
      expect(deviceMatches('A', null, true)).toBe(true);
      expect(deviceMatches('A', null, false)).toBe(false);
      expect(deviceMatches('A', null)).toBe(false);
    });
    test('a pinned daemon never serves another device, whatever it honours', () => {
      expect(deviceMatches('B', 'A', true)).toBe(false);
    });
  });

  // The pure chooser needs NO tmpRoot, NO writeHandle, NO fakes — just values.
  describe('chooseConnectionStrategy (pure)', () => {
    test('live daemon + matching pin -> daemon', () => {
      expect(chooseConnectionStrategy({ alive: true, handleDevice: 'A', requestedDevice: 'A', autostart: true })).toBe('daemon');
      expect(chooseConnectionStrategy({ alive: true, handleDevice: 'A', requestedDevice: null, autostart: true })).toBe('daemon');
      expect(chooseConnectionStrategy({ alive: true, handleDevice: null, requestedDevice: null, autostart: false })).toBe('daemon');
    });
    test('live daemon + pin mismatch -> oneshot (regardless of autostart)', () => {
      expect(chooseConnectionStrategy({ alive: true, handleDevice: 'A', requestedDevice: 'B', autostart: true })).toBe('oneshot');
      expect(chooseConnectionStrategy({ alive: true, handleDevice: null, requestedDevice: 'B', autostart: false })).toBe('oneshot');
    });
    // #396: an unpinned daemon that honours a per-call device.
    test('live unpinned daemon + named device -> daemon when it honours one, else oneshot', () => {
      const named = { alive: true, handleDevice: null, requestedDevice: 'B', autostart: true };
      expect(chooseConnectionStrategy({ ...named, perCallDevice: true })).toBe('daemon');
      expect(chooseConnectionStrategy({ ...named, perCallDevice: false })).toBe('oneshot');
      expect(chooseConnectionStrategy({ ...named, handleDevice: 'A', perCallDevice: true })).toBe('oneshot');
    });
    test('live unpinned daemon + named device + stale engine -> restart-then-daemon', () => {
      const stale = { alive: true, handleDevice: null, requestedDevice: 'B', autostart: true, perCallDevice: true, runningEngine: 'mobilecli', requestedEngine: 'legacy' };
      expect(chooseConnectionStrategy(stale)).toBe('restart-then-daemon');
      expect(chooseConnectionStrategy({ ...stale, perCallDevice: false })).toBe('oneshot');
    });
    test('no daemon + autostart -> spawn-then-daemon', () => {
      expect(chooseConnectionStrategy({ alive: false, handleDevice: null, requestedDevice: 'A', autostart: true })).toBe('spawn-then-daemon');
    });
    test('no daemon + autostart off -> oneshot', () => {
      expect(chooseConnectionStrategy({ alive: false, handleDevice: null, requestedDevice: null, autostart: false })).toBe('oneshot');
    });

    // --- #251: engine staleness -------------------------------------------
    const base = { alive: true, handleDevice: 'A', requestedDevice: 'A', autostart: true };

    test('live daemon + matching engine -> daemon', () => {
      expect(chooseConnectionStrategy({ ...base, runningEngine: 'legacy', requestedEngine: 'legacy' })).toBe('daemon');
      expect(chooseConnectionStrategy({ ...base, runningEngine: 'mobilecli', requestedEngine: 'mobilecli' })).toBe('daemon');
    });

    test('a handle with no recorded engine (pre-#251 daemon) counts as mobilecli', () => {
      expect(chooseConnectionStrategy({ ...base, runningEngine: null, requestedEngine: 'mobilecli' })).toBe('daemon');
      expect(chooseConnectionStrategy({ ...base, runningEngine: undefined, requestedEngine: 'legacy' })).toBe('restart-then-daemon');
    });

    test('no requested engine -> the engine is not compared (pre-#251 callers)', () => {
      expect(chooseConnectionStrategy({ ...base, runningEngine: 'legacy' })).toBe('daemon');
    });

    test('live daemon + engine mismatch + autostart -> restart-then-daemon', () => {
      expect(chooseConnectionStrategy({ ...base, runningEngine: 'mobilecli', requestedEngine: 'legacy' })).toBe('restart-then-daemon');
      expect(chooseConnectionStrategy({ ...base, requestedDevice: null, runningEngine: 'legacy', requestedEngine: 'mobilecli' })).toBe('restart-then-daemon');
    });

    test('live daemon + engine mismatch + autostart off -> oneshot', () => {
      expect(chooseConnectionStrategy({ ...base, autostart: false, runningEngine: 'mobilecli', requestedEngine: 'legacy' })).toBe('oneshot');
    });

    // Device-pin mismatch keeps its one-shot: restarting would repin the
    // session to the requested device, which is the silent switch (b) refuses.
    test('device AND engine mismatch -> oneshot (the device rule wins)', () => {
      expect(chooseConnectionStrategy({ ...base, requestedDevice: 'B', runningEngine: 'mobilecli', requestedEngine: 'legacy' })).toBe('oneshot');
    });

    test('no daemon -> engine is irrelevant', () => {
      expect(chooseConnectionStrategy({ alive: false, handleDevice: null, requestedDevice: null, autostart: true, runningEngine: 'mobilecli', requestedEngine: 'legacy' })).toBe('spawn-then-daemon');
    });
  });

  // --- #251: the engine reaches every connection path ----------------------
  describe('engine (#251)', () => {
    function writeHandleObj(root, obj) {
      fs.mkdirSync(paths.sessionDir(root), { recursive: true });
      fs.writeFileSync(paths.handlePath(root), JSON.stringify(obj));
    }
    const legacy = () => ({ engine: 'legacy', source: 'config' });
    const mobilecli = () => ({ engine: 'mobilecli', source: 'default' });

    test('one-shot createCall receives the resolved engine', async () => {
      const root = tmpRoot();
      let seen = null;
      const createCall = async (opts) => { seen = opts; return { call: async () => {}, close: async () => {} }; };
      const client = fakeClient({ alive: false });
      await resolveDeviceConnection({ device: 'A', projectRoot: root, autostart: false, client, createCall, resolveEngine: legacy });
      expect(seen).toEqual({ device: 'A', engine: 'legacy', stderr: 'ignore' });
    });

    test('spawn-then-daemon passes the engine and its source to spawnDaemon', async () => {
      const root = tmpRoot();
      let seen = null;
      const spawn = { spawnDaemon: async (a) => { seen = a; return true; } };
      const client = fakeClient({ alive: false, conn: fakeDaemonConn() });
      const r = await resolveDeviceConnection({ device: null, projectRoot: root, client, spawn, resolveEngine: legacy, idleMs: 5 });
      expect(r.source).toBe('daemon');
      expect(seen).toEqual({ projectRoot: root, device: null, idleMs: 5, engine: 'legacy', engineSource: 'config' });
    });

    test('a live daemon on the requested engine is reused', async () => {
      const root = tmpRoot();
      writeHandleObj(root, { device: 'A', engine: 'legacy' });
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const end = async () => { throw new Error('must not end'); };
      const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, client, end, resolveEngine: legacy });
      expect(r.source).toBe('daemon');
    });

    test('a pre-#251 handle (no engine) is reused when mobilecli is requested', async () => {
      const root = tmpRoot();
      writeHandleObj(root, { device: 'A' });
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const end = async () => { throw new Error('must not end'); };
      const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, client, end, resolveEngine: mobilecli });
      expect(r.source).toBe('daemon');
    });

    // One decoder of a handle's engine (engine.js's handleEngine): a corrupt
    // value counts as the default robot HERE exactly as it does in
    // `session status`, instead of the raw-field compare that read the same
    // handle as "stale" and silently restarted a daemon status called healthy.
    test('a handle with a corrupt engine value is read as the default robot, not as stale', async () => {
      const root = tmpRoot();
      writeHandleObj(root, { device: 'A', engine: 'turbo' });
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const end = async () => { throw new Error('must not end'); };
      const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, client, end, resolveEngine: mobilecli });
      expect(r.source).toBe('daemon');
    });

    test('a stale-engine daemon is ended, then respawned on the requested engine keeping its pin', async () => {
      const root = tmpRoot();
      writeHandleObj(root, { device: 'A', engine: 'mobilecli' });
      const order = [];
      const end = async (r) => { order.push(['end', r]); return { outcome: 'stopped', pid: 1 }; };
      let seen = null;
      const spawn = { spawnDaemon: async (a) => { order.push(['spawn']); seen = a; return true; } };
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const createCall = async () => { throw new Error('must not one-shot'); };
      // No --device on the verb: the restart must keep the handle's pin (A).
      const r = await resolveDeviceConnection({ device: null, projectRoot: root, client, spawn, createCall, end, resolveEngine: legacy });
      expect(r.source).toBe('daemon');
      expect(order).toEqual([['end', root], ['spawn']]);
      expect(seen).toMatchObject({ projectRoot: root, device: 'A', engine: 'legacy', engineSource: 'config' });
    });

    test('a stale daemon that will not stop -> one-shot on the requested engine, never respawn', async () => {
      const root = tmpRoot();
      writeHandleObj(root, { device: 'A', engine: 'mobilecli' });
      const end = async () => ({ outcome: 'survived', pid: 1 });
      let spawned = 0;
      const spawn = { spawnDaemon: async () => { spawned += 1; return true; } };
      let seen = null;
      const createCall = async (opts) => { seen = opts; return { call: async () => {}, close: async () => {} }; };
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, client, spawn, createCall, end, resolveEngine: legacy });
      expect(r.source).toBe('oneshot');
      expect(spawned).toBe(0);
      expect(seen).toEqual({ device: 'A', engine: 'legacy', stderr: expect.any(Number) });
    });

    // #423: the bridge needs the engine actually serving it, so a crash tool's
    // `device not found` is read as the legacy limitation only under legacy.
    test('a one-shot bridge carries the resolved engine', async () => {
      const root = tmpRoot();
      const createCall = async () => ({ call: async () => {}, close: async () => {} });
      const client = fakeClient({ alive: false });
      const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, autostart: false, client, createCall, resolveEngine: legacy });
      expect(r.source).toBe('oneshot');
      expect(r.bridge.engine).toBe('legacy');
    });

    test('a daemon-backed bridge carries the engine the live daemon runs, from its handle', async () => {
      const root = tmpRoot();
      writeHandleObj(root, { device: 'A', engine: 'legacy' });
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const end = async () => { throw new Error('must not end'); };
      const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, client, end, resolveEngine: legacy });
      expect(r.source).toBe('daemon');
      expect(r.bridge.engine).toBe('legacy');
    });

    test('a daemon-backed bridge reads the handle, not the requested engine', async () => {
      const root = tmpRoot();
      // No engine requested: the live daemon is reused whatever it runs.
      writeHandleObj(root, { device: 'A', engine: 'legacy' });
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const end = async () => { throw new Error('must not end'); };
      const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, client, end, resolveEngine: () => ({ engine: null, source: null }) });
      expect(r.source).toBe('daemon');
      expect(r.bridge.engine).toBe('legacy');
    });

    test('a daemon-backed bridge on a pre-#251 handle is the default engine', async () => {
      const root = tmpRoot();
      writeHandleObj(root, { device: 'A' });
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const end = async () => { throw new Error('must not end'); };
      const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, client, end, resolveEngine: mobilecli });
      expect(r.bridge.engine).toBe('mobilecli');
    });

    test('device AND engine mismatch -> one-shot on the requested engine, the daemon is left alone', async () => {
      const root = tmpRoot();
      writeHandleObj(root, { device: 'A', engine: 'mobilecli' });
      const end = async () => { throw new Error('must not end'); };
      let seen = null;
      const createCall = async (opts) => { seen = opts; return { call: async () => {}, close: async () => {} }; };
      const client = fakeClient({ alive: true, conn: fakeDaemonConn() });
      const r = await resolveDeviceConnection({ device: 'B', projectRoot: root, client, createCall, end, resolveEngine: legacy });
      expect(r.source).toBe('oneshot');
      expect(seen).toEqual({ device: 'B', engine: 'legacy', stderr: expect.any(Number) });
    });
  });

  test('(a) daemon live + device match -> source daemon, close is a no-op for the daemon', async () => {
    const root = tmpRoot();
    writeHandle(root, 'A');
    const conn = fakeDaemonConn();
    const client = fakeClient({ alive: true, conn });

    let spawned = 0;
    const spawn = { spawnDaemon: async () => { spawned += 1; return true; } };
    let oneShotBuilt = 0;
    const createCall = async () => { oneShotBuilt += 1; return { call: async () => {}, close: async () => {} }; };

    const r = await resolveDeviceConnection({ device: 'A', projectRoot: root, client, spawn, createCall });
    expect(r.source).toBe('daemon');
    expect(spawned).toBe(0);
    expect(oneShotBuilt).toBe(0);

    // close() releases this socket but never stops the shared daemon: the fake
    // daemon connection is only ended, not "stopped".
    await r.close();
    expect(conn.state.closed).toBe(1); // socket released
  });

  test('(b) device-pin mismatch -> source oneshot (does not reuse the daemon)', async () => {
    const root = tmpRoot();
    writeHandle(root, 'A');
    const conn = fakeDaemonConn();
    const client = fakeClient({ alive: true, conn });
    let oneShotBuilt = 0;
    const createCall = async () => { oneShotBuilt += 1; return { call: async () => {}, close: async () => {} }; };
    const spawn = { spawnDaemon: async () => true };

    const r = await resolveDeviceConnection({ device: 'B', projectRoot: root, client, spawn, createCall });
    expect(r.source).toBe('oneshot');
    expect(oneShotBuilt).toBe(1);
    expect(client.calls.tryConnect).toBe(0); // never reused the wrong daemon
  });

  test('(c) no daemon + autostart -> spawns once then connects daemon-backed', async () => {
    const root = tmpRoot();
    const conn = fakeDaemonConn();
    // isAlive starts false; after spawn, tryConnect succeeds.
    const client = fakeClient({ alive: false, conn });
    let spawned = 0;
    const spawn = { spawnDaemon: async () => { spawned += 1; return true; } };
    const createCall = async () => ({ call: async () => {}, close: async () => {} });

    const r = await resolveDeviceConnection({ device: null, projectRoot: root, client, spawn, createCall });
    expect(spawned).toBe(1);
    expect(r.source).toBe('daemon');
  });

  test('(d) spawn fails -> one-shot fallback with the real (transport-tearing) close', async () => {
    const root = tmpRoot();
    const client = fakeClient({ alive: false, conn: null });
    const spawn = { spawnDaemon: async () => false };
    const state = { closed: 0 };
    const createCall = async () => ({ call: async () => {}, close: async () => { state.closed += 1; } });

    const r = await resolveDeviceConnection({ device: null, projectRoot: root, client, spawn, createCall });
    expect(r.source).toBe('oneshot');
    await r.close();
    expect(state.closed).toBe(1); // one-shot close tears the transport down
  });

  test('autostart:false -> straight one-shot, never spawns', async () => {
    const root = tmpRoot();
    const client = fakeClient({ alive: false, conn: null });
    let spawned = 0;
    const spawn = { spawnDaemon: async () => { spawned += 1; return true; } };
    const createCall = async () => ({ call: async () => {}, close: async () => {} });

    const r = await resolveDeviceConnection({ device: null, projectRoot: root, autostart: false, client, spawn, createCall });
    expect(r.source).toBe('oneshot');
    expect(spawned).toBe(0);
  });

  // --- #396: a verb that names a device, against an unpinned daemon --------
  describe('named device, unpinned daemon (#396)', () => {
    const unpinned = { device: null, per_call_device: true };

    function writeHandleObj(root, obj) {
      fs.mkdirSync(paths.sessionDir(root), { recursive: true });
      fs.writeFileSync(paths.handlePath(root), JSON.stringify(obj));
    }

    // Records what reaches the daemon, and which paths ran.
    function harness({ alive = true, onConnect = () => {} } = {}) {
      const sent = [];
      const conn = { ...fakeDaemonConn(), call: async (tool, args) => { sent.push({ tool, args }); return []; } };
      const state = { oneShots: [], spawns: [] };
      const client = { ...fakeClient({ alive, conn }), async tryConnect() { onConnect(); return conn; } };
      return {
        sent,
        conn,
        state,
        deps: {
          client,
          spawn: { spawnDaemon: async (a) => { state.spawns.push(a); return true; } },
          createCall: async (o) => { state.oneShots.push(o.device); return { call: async () => {}, close: async () => {} }; },
          openLog: () => IGNORED,
          resolveEngine: () => ({ engine: 'mobilecli', source: 'default' }),
        },
      };
    }

    test('the daemon serves it, and every call carries the device', async () => {
      const root = tmpRoot();
      writeHandleObj(root, unpinned);
      const h = harness();
      const r = await resolveDeviceConnection({ device: 'B', projectRoot: root, ...h.deps });
      await r.bridge.listDevices();
      await r.bridge.listElements();
      expect(r.source).toBe('daemon');
      expect(h.sent).toEqual([
        { tool: 'mobile_list_available_devices', args: {} },
        { tool: 'mobile_list_elements_on_screen', args: { format: 'json', device: 'B' } },
      ]);
    });

    test('a verb that names none sends none', async () => {
      const root = tmpRoot();
      writeHandleObj(root, unpinned);
      const h = harness();
      const r = await resolveDeviceConnection({ projectRoot: root, ...h.deps });
      await r.bridge.listElements();
      expect(h.sent).toEqual([{ tool: 'mobile_list_elements_on_screen', args: { format: 'json' } }]);
    });

    test.each([
      ["an older daemon's handle", { device: null }],
      ['a malformed marker', { device: null, per_call_device: 'yes' }],
      ['no handle', null],
    ])('%s -> one-shot', async (_label, handle) => {
      const root = tmpRoot();
      if (handle) writeHandleObj(root, handle);
      const h = harness();
      const r = await resolveDeviceConnection({ device: 'B', projectRoot: root, ...h.deps });
      expect(r.source).toBe('oneshot');
      expect(h.state.oneShots).toEqual(['B']);
    });

    // The daemon the verb chose was replaced before it connected.
    test('a daemon pinned to another device by the time it connects -> one-shot, socket released', async () => {
      const root = tmpRoot();
      writeHandleObj(root, unpinned);
      const h = harness({ onConnect: () => writeHandleObj(root, { device: 'A', per_call_device: true }) });
      const r = await resolveDeviceConnection({ device: 'B', projectRoot: root, ...h.deps });
      expect(r.source).toBe('oneshot');
      expect(h.state.oneShots).toEqual(['B']);
      expect(h.sent).toEqual([]);
      expect(h.conn.state.closed).toBeGreaterThan(0);
    });

    // Two verbs start cold and the other one's daemon wins the spawn.
    test('a concurrent verb\'s daemon answering after the spawn -> one-shot', async () => {
      const root = tmpRoot();
      const h = harness({ alive: false, onConnect: () => writeHandleObj(root, { device: 'A', per_call_device: true }) });
      const r = await resolveDeviceConnection({ device: 'B', projectRoot: root, ...h.deps });
      expect(h.state.spawns).toHaveLength(1);
      expect(r.source).toBe('oneshot');
      expect(h.state.oneShots).toEqual(['B']);
    });

    test('a stale-engine restart keeps the session unpinned', async () => {
      const root = tmpRoot();
      writeHandleObj(root, unpinned);
      const h = harness();
      const r = await resolveDeviceConnection({
        device: 'B', projectRoot: root, ...h.deps,
        resolveEngine: () => ({ engine: 'legacy', source: 'config' }),
        end: async () => ({ outcome: 'stopped', pid: 1 }),
      });
      expect(h.state.spawns.map((a) => a.device)).toEqual([null]);
      expect(r.source).toBe('daemon');
    });
  });

  // --- #385: a one-shot's engine writes to the workspace log, not the verb ---
  describe('one-shot engine output (#385)', () => {
    const FD = 41;

    // A fake log that records its lifecycle in `events`.
    function fakeLog({ stderr = FD } = {}) {
      const events = [];
      const opened = [];
      return {
        events,
        opened,
        openLog: (root, opts) => {
          opened.push([root, opts]);
          return {
            stderr,
            write: (text) => events.push(['write', text]),
            close: () => events.push(['close']),
          };
        },
      };
    }

    const okCall = (log, seen) => async (opts) => {
      seen.push(opts);
      log.events.push(['createCall']);
      return { call: async () => {}, close: async () => {} };
    };
    const failCall = (err) => async () => { throw err; };

    // Every way a verb with a workspace ends up one-shot.
    const BRANCHES = {
      'device-pin mismatch': (root) => {
        writeHandle(root, 'A');
        return { device: 'B', client: fakeClient({ alive: true }) };
      },
      'unpinned daemon, verb names a device': (root) => {
        writeHandle(root, null);
        return { device: 'B', client: fakeClient({ alive: true }) };
      },
      'stale engine that will not end': (root) => {
        writeHandle(root, 'A');
        return {
          device: 'A',
          client: fakeClient({ alive: true }),
          resolveEngine: () => ({ engine: 'legacy', source: 'config' }),
          end: async () => ({ outcome: 'survived', pid: 1 }),
        };
      },
      'stale engine ended, respawn failed': (root) => {
        writeHandle(root, 'A');
        return {
          device: 'A',
          client: fakeClient({ alive: true }),
          resolveEngine: () => ({ engine: 'legacy', source: 'config' }),
          end: async () => ({ outcome: 'stopped', pid: 1 }),
          spawn: { spawnDaemon: async () => false },
        };
      },
      'spawn failed': () => ({
        client: fakeClient({ alive: false }),
        spawn: { spawnDaemon: async () => false },
      }),
      'spawned daemon unreachable': () => ({
        client: fakeClient({ alive: false }),
        spawn: { spawnDaemon: async () => true },
      }),
    };

    describe.each(Object.keys(BRANCHES))('%s', (name) => {
      let root;
      let opts;
      beforeEach(() => {
        root = tmpRoot();
        opts = { projectRoot: root, ...BRANCHES[name](root) };
      });

      test('hands the log fd to createCall under a banner, then closes the log', async () => {
        const log = fakeLog();
        const seen = [];
        const r = await resolveDeviceConnection({ ...opts, openLog: log.openLog, createCall: okCall(log, seen) });
        expect(r.source).toBe('oneshot');
        expect(seen).toHaveLength(1);
        expect(seen[0].stderr).toBe(FD);
        expect(log.events.map(([e]) => e)).toEqual(['write', 'createCall', 'close']);
        expect(log.events[0][1]).toMatch(
          new RegExp(`^\\n=== glight one-shot \\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z pid=${process.pid} ===\\n$`)
        );
      });

      test('opens the workspace log without rotating it', async () => {
        const log = fakeLog();
        await resolveDeviceConnection({ ...opts, openLog: log.openLog, createCall: okCall(log, []) });
        expect(log.opened).toEqual([[root, { maxBytes: Infinity }]]);
      });

      test('closes the log and adds the log hint when createCall throws', async () => {
        const log = fakeLog();
        await expect(
          resolveDeviceConnection({ ...opts, openLog: log.openLog, createCall: failCall(new Error('engine died')) })
        ).rejects.toMatchObject({ message: 'engine died', hint: daemonLogHint(root) });
        expect(log.events.map(([e]) => e)).toEqual(['write', 'close']);
      });

      test('a more specific hint is kept', async () => {
        const log = fakeLog();
        const err = Object.assign(new Error('no device'), { hint: 'Plug in a phone.' });
        await expect(
          resolveDeviceConnection({ ...opts, openLog: log.openLog, createCall: failCall(err) })
        ).rejects.toMatchObject({ hint: 'Plug in a phone.' });
      });

      // #387: a connect timeout's hint says how to wait longer; the log says what
      // the engine was doing meanwhile. The user needs both.
      test('a connect timeout keeps its own hint and gains the log', async () => {
        const log = fakeLog();
        const err = Object.assign(new Error('slow'), { code: 'ENGINE_CONNECT_TIMEOUT', hint: 'Wait longer.' });
        await expect(
          resolveDeviceConnection({ ...opts, openLog: log.openLog, createCall: failCall(err) })
        ).rejects.toMatchObject({ code: 'ENGINE_CONNECT_TIMEOUT', hint: `Wait longer. ${daemonLogHint(root)}` });
      });

      test('a connect timeout with no log keeps its own hint alone', async () => {
        const err = Object.assign(new Error('slow'), { code: 'ENGINE_CONNECT_TIMEOUT', hint: 'Wait longer.' });
        const createCall = async () => { throw err; };
        await expect(
          resolveDeviceConnection({ ...opts, openLog: () => IGNORED, createCall })
        ).rejects.toMatchObject({ hint: 'Wait longer.' });
      });

      // The log could not be opened, so nothing was captured to point at.
      test('an unopenable log discards the output and adds no hint', async () => {
        const seen = [];
        const createCall = async (o) => { seen.push(o); throw new Error('engine died'); };
        const thrown = await resolveDeviceConnection({ ...opts, openLog: () => IGNORED, createCall }).catch((e) => e);
        expect(seen[0].stderr).toBe('ignore');
        expect(thrown.message).toBe('engine died');
        expect(thrown.hint).toBeUndefined();
      });
    });

    test('by default the log is the real daemon.log of the workspace', async () => {
      const root = tmpRoot();
      const createCall = async ({ stderr }) => {
        fs.writeSync(stderr, 'engine says hi\n');
        return { call: async () => {}, close: async () => {} };
      };
      await resolveDeviceConnection({ projectRoot: root, client: fakeClient(), spawn: { spawnDaemon: async () => false }, createCall });
      expect(fs.readFileSync(paths.logFilePath(root), 'utf8')).toMatch(/=== glight one-shot .* ===\nengine says hi\n$/);
    });

    // autostart:false means no workspace was discovered (#188).
    test('autostart:false opens no log, discards the output and creates nothing', async () => {
      const root = tmpRoot();
      const openLog = jest.fn();
      const seen = [];
      const createCall = async (o) => { seen.push(o); throw new Error('engine died'); };
      const thrown = await resolveDeviceConnection({ projectRoot: root, autostart: false, client: fakeClient(), openLog, createCall }).catch((e) => e);
      expect(openLog).not.toHaveBeenCalled();
      expect(seen[0].stderr).toBe('ignore');
      expect(thrown.hint).toBeUndefined();
      expect(fs.readdirSync(root)).toEqual([]);
    });

    test('autostart:false with the default log creates nothing either', async () => {
      const root = tmpRoot();
      const createCall = async () => ({ call: async () => {}, close: async () => {} });
      await resolveDeviceConnection({ projectRoot: root, autostart: false, client: fakeClient(), createCall });
      expect(fs.readdirSync(root)).toEqual([]);
    });

    test('a daemon-backed connection opens no log', async () => {
      const openLog = jest.fn();
      const reused = tmpRoot();
      writeHandle(reused, 'A');
      const a = await resolveDeviceConnection({ device: 'A', projectRoot: reused, client: fakeClient({ alive: true, conn: fakeDaemonConn() }), openLog });
      const c = await resolveDeviceConnection({
        projectRoot: tmpRoot(),
        client: fakeClient({ alive: false, conn: fakeDaemonConn() }),
        spawn: { spawnDaemon: async () => true },
        openLog,
      });
      expect([a.source, c.source]).toEqual(['daemon', 'daemon']);
      expect(openLog).not.toHaveBeenCalled();
    });
  });
});
