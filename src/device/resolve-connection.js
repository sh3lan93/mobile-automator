'use strict';

// Decides HOW a one-shot verb gets its device connection, transparently
// reusing a persistent daemon when one fits.
//
// Returns { bridge, close, source } where source is 'daemon' | 'oneshot'.
//
// Branches (in order):
//   (a) daemon live AND its device pin matches the requested device
//         -> daemon-backed bridge; close() is a NO-OP (must NOT tear the
//            shared daemon down — other verbs depend on it).
//   (b) device-pin MISMATCH (daemon bound to A, verb asks for B)
//         -> one-shot connection for this call (do not silently reuse A).
//   (b') device pin fits but the daemon runs a different ENGINE than the one
//         this workspace resolves (#251) -> the daemon is stale: end it, then
//         spawn on the requested engine (keeping its device pin) and connect
//         daemon-backed. If it cannot be ended, one-shot instead.
//   (c) autostart && no reachable daemon
//         -> spawn a daemon, then connect daemon-backed (no-op close).
//   (d) spawn failed, or autostart:false
//         -> one-shot fallback via the real createCall (real close).
//
// Every one-shot's engine is a direct child of the verb, so its stderr is sent
// to the workspace's daemon.log rather than the verb's own (#385). When it went
// there, a connect failure without its own hint gets one naming that log (also
// #163: after a failed spawn, the log is the only record of why), and a connect
// timeout gets it after its own. With
// autostart:false there is no workspace (#188), so the output is discarded and
// nothing is created.
//
// Everything device-touching is injected so the whole matrix is unit-testable
// with a fake daemon + fake createCall + fake spawn.

const { DeviceBridge } = require('./bridge');
const { readHandle } = require('./session-handle');
const sessionClient = require('./session-client');
const { IGNORED, daemonLogHint, logBanner, openDaemonLog } = require('./session-log');
const sessionSpawn = require('./session-spawn');
const { readEngine, DEFAULT_ENGINE, handleEngine } = require('./engine');
const { endSession, ENDED_OUTCOMES } = require('./session-end');

function defaultCreateCall(opts) {
  return require('./mobile-mcp-client').createCall(opts);
}

// Read the live daemon's pinned device from its handle, or null. A null pin
// means the daemon serves whatever device mobile-mcp selected (matches any
// request that doesn't pin a specific device).
//
// Reading and parsing the handle belongs to session-handle.js, which owns that
// file and is already total (absent/unreadable/malformed all mean "no
// session"). This is the projection onto the one field this module cares about,
// not a second reader of the same JSON.
function readHandleDevice(projectRoot) {
  const handle = readHandle(projectRoot);
  return (handle && handle.device) || null;
}

// Does a daemon pinned to `handleDevice` satisfy a request for `requested`?
// - request without --device  -> reuse any live daemon.
// - request with --device     -> only reuse when the pins are equal.
function deviceMatches(requested, handleDevice) {
  if (!requested) return true;
  return requested === handleDevice;
}

// Does a daemon running `runningEngine` satisfy a request for `requested`?
// The production caller passes engine.js's handleEngine() — the ONE decoder of
// a handle's engine (a missing or invalid value is the default robot), so
// `session status` and the restart decision can never disagree about the same
// handle. A falsy `runningEngine` here (a direct caller's pre-#251 handle)
// still counts as the default robot. A caller that resolved no engine does not
// compare at all.
function engineMatches(requested, runningEngine) {
  if (!requested) return true;
  return requested === (runningEngine || DEFAULT_ENGINE);
}

// PURE decision: given the observed facts, which strategy should we run?
//   'daemon'              — a live daemon fits; connect daemon-backed (no-op close)
//   'oneshot'             — connect once for this call (real close)
//   'spawn-then-daemon'   — no daemon fits but autostart is on; spawn then connect
//   'restart-then-daemon' — a live daemon on the requested device runs a stale
//                           engine (#251); end it, spawn on the requested
//                           engine, then connect
//
// Device before engine, deliberately. A device-pin mismatch stays 'oneshot'
// even when the engines differ too: a restart would respawn the session pinned
// to the REQUESTED device, which is exactly the silent repin (b) refuses. The
// one-shot already runs on the requested engine, so this call is correct; the
// stale daemon is restarted by the next verb whose device fits it. Only when
// the device fits is a different engine reason enough to replace the daemon —
// reusing it would answer with the robot the user configured away from.
//
// Zero collaborators, no I/O — value-in/value-out so the branching can be tested
// without faking a client/spawn/createCall or writing a handle to disk. The
// effectful resolver (below) gathers the facts, calls this, and runs exactly one
// of the thin effect paths.
function chooseConnectionStrategy({
  alive,
  handleDevice,
  requestedDevice,
  autostart,
  runningEngine = null,
  requestedEngine = null,
}) {
  if (alive && !deviceMatches(requestedDevice, handleDevice)) return 'oneshot';
  if (alive && engineMatches(requestedEngine, runningEngine)) return 'daemon';
  if (alive) return autostart ? 'restart-then-daemon' : 'oneshot';
  if (autostart) return 'spawn-then-daemon';
  return 'oneshot';
}

async function resolveDeviceConnection({
  device = null,
  projectRoot = process.cwd(),
  autostart = true,
  // Injectable seams (tests override these).
  client = sessionClient,
  spawn = sessionSpawn,
  createCall = defaultCreateCall,
  idleMs = undefined,
  // (projectRoot) => { engine, source } — the workspace's engine (#251).
  resolveEngine = readEngine,
  // Ends a stale-engine daemon through the same honest path `mauto session end`
  // uses — session-end.js's endSession, verbatim: its signature is already
  // (projectRoot, { client }), so the seam defaults to it directly, no wrapper.
  // The restart inherits its refusal to lie about pids that will not die.
  end = endSession,
  // Opens the workspace log a one-shot's engine writes to (#385).
  openLog = openDaemonLog,
} = {}) {
  // Resolved once per verb, and used by every path below: the one-shot, the
  // spawned daemon, and the staleness check against a live one.
  const { engine, source: engineSource } = resolveEngine(projectRoot);

  // The hint rides err.hint because deviceFail() (src/output/device-fail.js)
  // already surfaces it on every device verb, so acquireConnection's
  // deliberately narrow contract is untouched (#163).
  const oneShot = async () => {
    // Never rotated here: after a pin mismatch a live daemon holds the file.
    const log = autostart ? openLog(projectRoot, { maxBytes: Infinity }) : IGNORED;
    try {
      log.write(logBanner('one-shot'));
      const { call, close } = await createCall({ device, engine, stderr: log.stderr });
      return { bridge: new DeviceBridge({ call, device }), close, source: 'oneshot' };
    } catch (err) {
      // Never clobber a more specific hint, nor name a log nothing reached. A
      // connect timeout's hint only says how to wait longer (#387), so it gets
      // the log as well: what the engine did meanwhile is written there.
      if (log.stderr !== 'ignore') {
        if (!err.hint) err.hint = daemonLogHint(projectRoot);
        else if (err.code === 'ENGINE_CONNECT_TIMEOUT') err.hint = `${err.hint} ${daemonLogHint(projectRoot)}`;
      }
      throw err;
    } finally {
      // The engine holds its own dup.
      log.close();
    }
  };

  const daemonBacked = async () => {
    const conn = await client.tryConnect(projectRoot);
    if (!conn) return null;
    // The verb's `device` may be null while the daemon is pinned to a device;
    // fall back to the live handle's pin so getPlatform() resolves correctly.
    const pinned = device || readHandleDevice(projectRoot);
    // close() is a no-op AND we must release our socket so the daemon's idle
    // timer can fire — wrap close to end the underlying socket but never stop
    // the shared daemon.
    return {
      bridge: new DeviceBridge({ call: conn.call, device: pinned }),
      close: async () => {
        try {
          await conn.close();
        } catch (_) {
          /* ignore */
        }
      },
      source: 'daemon',
    };
  };

  // Spawn a daemon on the resolved engine, then connect to it. Resolves the
  // connection, or null when the spawn failed or the daemon was unreachable.
  const spawnThenConnect = async (spawnDevice) => {
    const started = await spawn.spawnDaemon({ projectRoot, device: spawnDevice, idleMs, engine, engineSource });
    return started ? daemonBacked() : null;
  };

  const alive = await client.isAlive(projectRoot);

  if (alive) {
    const handle = readHandle(projectRoot);
    const handleDevice = (handle && handle.device) || null;
    const strategy = chooseConnectionStrategy({
      alive: true,
      handleDevice,
      requestedDevice: device,
      autostart,
      // engine.js's canonical projection — the same decoder `session status`
      // reads the handle through — never the raw field, which a hand-edited or
      // half-written handle can corrupt into a "stale" verdict status denies.
      runningEngine: handleEngine(handle),
      requestedEngine: engine,
    });
    if (strategy === 'daemon') {
      // (a) reuse the live daemon.
      const conn = await daemonBacked();
      if (conn) return conn;
      // Race: daemon vanished between isAlive and connect — fall through and
      // re-decide as if no daemon were alive.
    } else if (strategy === 'restart-then-daemon') {
      // (b') stale engine. The respawn keeps the daemon's device pin when the
      // verb named none: the user pinned it (`session start --device`), and an
      // engine switch is no reason to forget that.
      const { outcome } = await end(projectRoot, { client });
      if (!ENDED_OUTCOMES.has(outcome)) return oneShot();
      const conn = await spawnThenConnect(device || handleDevice);
      if (conn) return conn;
      return oneShot();
    } else {
      // (b) device-pin mismatch: never silently reuse the wrong device. Also a
      // stale engine with autostart off: never reuse the wrong robot either.
      return oneShot();
    }
  }

  // No live daemon (or it vanished mid-flight): spawn-then-daemon vs one-shot.
  const strategy = chooseConnectionStrategy({
    alive: false,
    handleDevice: null,
    requestedDevice: device,
    autostart,
  });
  if (strategy === 'spawn-then-daemon') {
    // (c) spawn a daemon, then connect daemon-backed.
    const conn = await spawnThenConnect(device);
    if (conn) return conn;
  }

  // (d) explicit one-shot, or the spawn failed / the daemon was unreachable.
  return oneShot();
}

module.exports = {
  resolveDeviceConnection,
  chooseConnectionStrategy,
  deviceMatches,
  engineMatches,
  readHandleDevice,
};
