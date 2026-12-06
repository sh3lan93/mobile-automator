'use strict';

// Long-lived device session daemon.
//
// Builds ONE mobile-mcp connection (via the injected `createCall`) and serves
// every connecting one-shot verb over a per-workspace Unix domain socket. The
// single connection is the whole point of the feature: a 40-step scenario pays
// the spawn+handshake tax exactly once.
//
// Lifecycle:
//   - make (or tighten) the 0700 session directories (session-dir.js),
//   - clean any stale socket/pidfile before binding,
//   - listen on the socket (0600), write handle + pidfile once listening,
//     every file through safe-fs, so a planted link is never written through,
//   - route { type:'call', tool, args } frames to the single `call`,
//   - reset an idle timer on every request; reap the daemon when it expires,
//   - shut down cleanly on a { type:'shutdown' } control frame and on
//     SIGTERM/SIGINT, removing the socket/pidfile/handle.
//
// Everything that touches a real device is injected, so the full lifecycle is
// unit-testable with a fake createCall and a mkdtemp project root.

const fs = require('fs');
const net = require('net');

const paths = require('./session-paths');
const { FrameParser, answerHello } = require('./session-protocol');
const { newSessionId } = require('./session-id');
const { makeDeviceCall, isTimeoutError } = require('./device-call');
const { safeObserve: guardObserve } = require('../observe/recorder');
const { FLUSH_INTERVAL_MS } = require('../observe/flush');
const { pidIdentity, readPidFile } = require('./process-identity');
const { DEFAULT_ENGINE } = require('./engine');
const { resolveTimeoutScale, scaleMs } = require('./timeout-scale');
const { ensureSessionDirs, listenOwnerOnly } = require('./session-dir');
const { ensureSalt } = require('./session-salt');
const { createWorkspaceFile } = require('../workspace/safe-fs');
const { atomicWorkspaceWrite } = require('../util/atomic');

const DEFAULT_IDLE_MS = 5 * 60 * 1000;

// Per-call timeout for the shared mobile-mcp connection. Deliberately BELOW the
// client's DEFAULT_TIMEOUT_MS (30000) so the daemon's timeout error always wins
// the race and reaches the client as an honest {kind:'timeout'} reply instead of
// being dropped by the client's own 30s timeout (which would look like a
// false-failure and prompt a retry → double-execution on the device). The
// structural invariant CLIENT_TIMEOUT > DAEMON_CALL_TIMEOUT is pinned by
// tests/unit/device/timeout-invariant.test.js.
// Both sides scale together (#387), and the client waits by the larger of its
// own scale and this daemon's (session-handle.js sessionTimeoutScale).
const DAEMON_CALL_TIMEOUT_MS = 25000;

// The effective bound, at a GLIGHT_TIMEOUT_SCALE.
const daemonCallTimeoutMs = (scale) => scaleMs(DAEMON_CALL_TIMEOUT_MS, scale);

// Resolves after `ms` without keeping the process alive. Injectable so tests
// can drive the timeout path without waiting 25s.
function defaultScheduleTimeout(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

function defaultCreateCall(opts) {
  return require('./mobile-mcp-client').createCall(opts);
}

// Best-effort unlink — never throws.
function safeUnlink(p) {
  try {
    fs.unlinkSync(p);
  } catch (_) {
    /* not present */
  }
}

// Remove stale socket/pidfile/handle/lock left by a crashed daemon so a fresh
// daemon can bind. Identity is decided from the LOCK file first (acquired before
// the connection is built, so it covers a daemon still mid-startup) then the
// pidfile (written once listening). If either points at a LIVE process that is
// OURS (or unclassifiable — 'unknown') we leave everything alone and signal the
// caller — the lock's O_EXCL or the listen() EADDRINUSE then surfaces the
// conflict rather than hijacking a healthy daemon. A pid that is alive but NOT
// ours ('other') is a RECYCLED pid: the daemon that wrote it is long dead and an
// unrelated process inherited the number, so the stale files are cleaned instead
// of wedging every spawn for the lifetime of that unrelated process.
//
// `socketPath` is required: the path the caller will bind (ensureSessionDirs'
// answer), so the socket swept is the one about to be bound, never a second
// computation of it.
function cleanStale(projectRoot, { execFile, socketPath } = {}) {
  if (!socketPath) throw new TypeError('cleanStale requires socketPath');
  const pidFile = paths.pidFilePath(projectRoot);
  const lockFile = paths.lockPath(projectRoot);
  let livePid = null;
  for (const f of [lockFile, pidFile]) {
    const pid = readPidFile(f);
    if (!pid) continue;
    const id = pidIdentity(pid, { execFile });
    if (id === 'dead') continue; // keep scanning; ultimately clean
    if (id === 'ours' || id === 'unknown') {
      livePid = pid;
      break;
    }
    // id === 'other' → recycled pid → fall through to the safeUnlinks.
  }
  if (livePid) return { cleaned: false, livePid };

  safeUnlink(socketPath);
  safeUnlink(pidFile);
  safeUnlink(paths.handlePath(projectRoot));
  safeUnlink(lockFile);
  return { cleaned: true, livePid: null };
}

async function startDaemon({
  projectRoot,
  device = null,
  // The device robot this daemon's engine runs (#251) and where that choice
  // came from. Recorded in the handle beside `device`, for the same reason: a
  // verb compares it with what it resolved and restarts a stale daemon.
  // Defaulted to the default robot with an unknown source — the in-process
  // tests that omit it run no real engine at all.
  engine = DEFAULT_ENGINE,
  engineSource = null,
  // The scale this daemon's bounds run at, for its whole life (#387). Read once,
  // here, so the bound it applies and the scale its handle records are one
  // value.
  timeoutScale = resolveTimeoutScale(),
  idleMs = DEFAULT_IDLE_MS,
  createCall = defaultCreateCall,
  onUndeliverable = null,
  scheduleTimeout = defaultScheduleTimeout,
  // `ps` seam for cleanStale's identity check; undefined keeps
  // process-identity.js's real execFileSync, so this module runs no `ps` itself.
  execFile,
  // Structured observability, injected as a FACTORY rather than as a ready-made
  // recorder. See the binding below for why it has to be a factory.
  //
  // Defaulted to an inert one for the same reason the old `observe` parameter
  // was: startDaemon also runs IN-PROCESS across ~40 unit tests, where a live
  // stderr sink would write into jest's reporter output. The only process that
  // is actually a daemon — bin/glight-session-daemon.js — injects boundRecorder,
  // and tests/unit/bin/glight-session-daemon-observe.test.js proves it does. The
  // factory must be construction-total (boundRecorder is: recorder.js degrades
  // to an inert observe rather than throwing), because a recorder that cannot
  // be built must not be the reason a device session fails to start.
  recorderFor = () => () => {},
  // The spool flusher, as a FACTORY — exactly recorderFor's shape, and for
  // the same reason: it needs THIS daemon's own safeObserve (bound to the
  // sessionId minted below), which doesn't exist until this function is
  // already running. Defaulted to null: startDaemon runs IN-PROCESS across
  // ~40 unit tests, and a default that built a real flusher would put
  // network I/O in the unit suite. bin/glight-session-daemon.js — the only
  // process that is actually a daemon — injects makeFlusher.
  flushFor = null,
  flushIntervalMs = FLUSH_INTERVAL_MS,
  // Where the socket fallback lives ({ tmpdir, getuid }, session-paths.js),
  // handed to ensureSessionDirs and nowhere else: the path it answers is the
  // one this daemon uses. Production (the bin) passes none. The in-process
  // tests pass a temp dir of their own, and the same value to the client.
  socketDeps = {},
} = {}) {
  if (!projectRoot) throw new TypeError('startDaemon requires projectRoot');

  // This daemon's identity, minted HERE and nowhere else.
  //
  // startDaemon is the SOLE owner of session_id: it mints it, binds it onto
  // every event it records, and writes it into the handle below — so the handle
  // and the event stream cannot name different sessions, because there is no
  // second parameter for them to disagree through. Callers read it back off the
  // return value.
  //
  // It used to arrive as `sessionId = newSessionId()`, an optional parameter
  // sitting alongside an already-bound `observe`, with nothing forcing the two
  // to agree: a caller that wired observability but not an id got a handle
  // advertising one session and a stream stamped with none, silently. That is
  // exactly the class of failure device-call.js refuses to allow for its own
  // four inputs ("every one of these has a failure mode that is silent if it is
  // wrong"), and it is why the id cannot be a parameter at all — requiring one
  // would still leave two ways in. Pinned by the last test in
  // tests/unit/device/daemon-observability.test.js, which reads the handle and
  // the log file and demands one value.
  const sessionId = newSessionId();

  // Which is why the seam is a factory: the identity a recorder must be bound
  // to does not exist until the line above. The caller owns WHERE events go;
  // the daemon owns WHOSE they are. `pid` is bound here too, being the same
  // kind of fact, so no daemon call site can hand-stamp either one.
  const observe = recorderFor({ src: 'daemon', session_id: sessionId, pid: process.pid });

  // The injected seam, guarded once at the boundary with the canonical wrapper
  // (src/observe/recorder.js) rather than a fourth hand-rolled try/catch. Two
  // failure modes this closes, both proved by
  // tests/unit/device/daemon-observability.test.js: the daemon dying at startup
  // killed by the code whose only job is to explain why daemons die, and — on
  // the failure paths, which observe BEFORE releaseLock() — a telemetry fault
  // masking the real error and leaking the lock, wedging every later spawn.
  const safeObserve = guardObserve(observe);

  // Built here, unwrapped, on the same trust as recorderFor above: the
  // factory must be construction-total (makeFlusher just destructures
  // options and returns a closure — it cannot throw), so this is not a
  // second hand-rolled guard, it is the same contract applied twice.
  const flush = typeof flushFor === 'function' ? flushFor({ observe: safeObserve }) : null;

  // Zero point for every dur_ms this daemon reports: startup duration on
  // daemon.start, total session lifetime on daemon.stop.
  const startedAtMs = Date.now();

  // Guarded like the lock failure below, and for the same reason: this is the
  // FIRST filesystem operation the daemon performs, and it fails on exactly the
  // conditions daemon.start_failure exists to report (EACCES, EROFS, ENOSPC on
  // the workspace, or a refused path: a symlinked or foreign .session/, a
  // fallback socket directory that is not ours and private). An unguarded
  // throw here is the earliest invisible death there is — nothing else in the
  // system records it, and the spawning verb sees only a readiness timeout.
  //
  // It also decides, once, the socket path this daemon binds, sweeps, unlinks
  // and records in its handle (#346): the directory it checked is the
  // directory of that path, with nothing recomputed in between.
  //
  // The workspace salt is read (or created) here once and kept in memory: it is
  // the secret this daemon proves it holds when a client says hello (#361).
  let socketPath;
  let salt;
  try {
    socketPath = ensureSessionDirs(projectRoot, socketDeps);
    salt = ensureSalt(projectRoot);
  } catch (err) {
    safeObserve({
      level: 'error',
      event: 'daemon.start_failure',
      error_code: err && err.code,
      message: err && (err.message || String(err)),
    });
    throw err;
  }

  // Reap a crashed daemon's leftovers before we bind.
  cleanStale(projectRoot, { execFile, socketPath });

  // Acquire an EXCLUSIVE per-workspace lock BEFORE building the connection. Two
  // `glight` invocations that both saw isAlive=false would otherwise both spawn a
  // daemon and both call createCall (spawning mobile-mcp + grabbing the device)
  // before the loser hits EADDRINUSE. With the lock the loser fails here and
  // exits before it ever spawns a child. O_EXCL is the atomicity; safe-fs's
  // createWorkspaceFile adds O_NOFOLLOW, so a planted lock link is EEXIST too
  // and is never created through.
  const lockFile = paths.lockPath(projectRoot);
  let lockFd;
  try {
    lockFd = createWorkspaceFile(projectRoot, lockFile, { mode: 0o600 });
    fs.writeSync(lockFd, String(process.pid) + '\n');
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      // warn, not error: a spawn-race loser failing here is the lock DOING ITS
      // JOB. It is worth seeing (a workspace where it repeats means two agents
      // are fighting over one device) but it is not a malfunction.
      safeObserve({ level: 'warn', event: 'daemon.lock_conflict', error_code: 'ELOCKED' });
      // cleanStale has already reaped a dead holder's lock, so this one names a
      // live daemon. If no start is in progress, that daemon is stuck, and
      // `session end` is what stops it.
      const e = new Error(
        'device session daemon already starting for this workspace (lock held); if none is starting, run `glight session end`'
      );
      e.code = 'ELOCKED';
      throw e;
    }
    // Not a race — EACCES, EROFS, ENOSPC on .session/. An invisible death that
    // nothing else in the system reports.
    safeObserve({
      level: 'error',
      event: 'daemon.start_failure',
      error_code: err && err.code,
      message: err && (err.message || String(err)),
    });
    throw err;
  }

  let lockReleased = false;
  function releaseLock() {
    if (lockReleased) return;
    lockReleased = true;
    try {
      if (lockFd !== undefined) fs.closeSync(lockFd);
    } catch (_) {
      /* ignore */
    }
    safeUnlink(lockFile);
  }

  // Engine liveness (#156). `serving` flips once the daemon is listening and
  // about to write its handle. Before that an engine exit only clears
  // `engineAlive` — the check after listen() below turns it into a failed start,
  // so no handle is ever written for a dead engine. After it, an engine exit
  // reaps the daemon: recorded first and synchronously, like the crash guards,
  // because stop() can block on the in-flight drain. stop() is the existing path
  // unchanged: drain, destroy sockets, close the server, close() (a no-op on a
  // dead engine), unlink, release the lock, resolve whenStopped. The next verb
  // autostarts a fresh daemon.
  let engineAlive = true;
  let serving = false;
  function onEngineExit() {
    if (!engineAlive) return;
    engineAlive = false;
    if (!serving) return;
    safeObserve({ level: 'error', event: 'daemon.engine_exit', dur_ms: Date.now() - startedAtMs });
    stop('engine_exit').catch(() => {});
  }

  // Build the single shared connection up front. If it rejects, never leak the
  // lock (and the child it may have started is the connection's own to clean).
  let call;
  let close;
  try {
    // projectRoot lets the engine run from the root with root-relative paths in
    // its argv and MOBILECLI_PATH, so `ps` never shows the project path (#236).
    ({ call, close } = await createCall({ device, engine, projectRoot, timeoutScale, onEngineExit }));
  } catch (err) {
    // #156's core symptom: mobile-mcp never came up, and until now the only
    // trace was a 15s readiness timeout in the spawning verb.
    safeObserve({
      level: 'error',
      event: 'daemon.connect_failure',
      error_code: err && err.code,
      message: err && (err.message || String(err)),
      dur_ms: Date.now() - startedAtMs,
    });
    releaseLock();
    throw err;
  }

  // One bounded, measured call, built ONCE and shared by every connection: the
  // timeout, the sink and the connection are all per-daemon, so nothing about
  // it is per-socket. Built HERE, before server.listen() below, or the first
  // frame to arrive would hit a temporal dead zone.
  //
  // safeObserve, never the raw `observe` — device-call.js is deliberately not
  // guarded a second time (pinned in tests/unit/device/device-call.test.js).
  //
  // The per-call correlation id is minted HERE, from a counter scoped to this
  // daemon lifetime — the same scope as session_id, one level down. It is what
  // makes call.start and call.end pairable: session_id cannot do it (every call
  // in a lifetime shares one) and neither can position or timestamp, because
  // the daemon multiplexes and two sockets' calls interleave and finish out of
  // order. The counter lives at THIS scope rather than inside makeDeviceCall
  // because that module's factory scope must stay free of mutable state (see
  // its WARNING), and because "per daemon lifetime" is a fact this function
  // owns.
  //
  // Deliberately NOT the frame's `req.id`, which the router discards: that
  // value is client-chosen and the socket is reachable by any process on the
  // machine, so it could not be sends:true in the event catalog. A
  // daemon-minted integer can, on the same grounds as dur_ms.
  let callSeq = 0;
  const invoke = makeDeviceCall(call, {
    scheduleTimeout,
    observe: safeObserve,
    timeoutMs: daemonCallTimeoutMs(timeoutScale),
    nextCallId: () => (callSeq += 1),
  });

  let idleTimer = null;
  let stopping = false;
  let inFlight = 0; // device calls whose reply has not yet been sent
  const sockets = new Set();
  const undeliverable = []; // replies we could not deliver (peer gone / unflushable)
  let onStop = null; // resolves stop()'s promise

  const notifyUndeliverable =
    typeof onUndeliverable === 'function'
      ? onUndeliverable
      : (info) =>
          // Was a bespoke process.stderr.write with its own try/catch. It is
          // the same destination — the stderr sink writes to fd 2, which since
          // #176 IS .mobile-automator/.session/daemon.log — but now structured,
          // and safeObserve (plus record()'s own never-throw guarantee)
          // subsumes the hand-rolled guard. That guard mattered: this runs
          // inside reply(), on the socket's async data handler, so a throw here
          // would surface as an unhandled rejection. The frame id and the
          // transport reason go in `message`, which is sends:false: a socket
          // errno is free text and free text never reaches the telemetry path.
          safeObserve({
            level: 'warn',
            event: 'daemon.undeliverable',
            message: `id=${info.id}: ${info.reason}`,
          });

  function recordUndeliverable(info) {
    undeliverable.push(info);
    notifyUndeliverable(info);
  }

  const server = net.createServer();

  function clearIdle() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function armIdle() {
    clearIdle();
    if (stopping) return; // never re-arm once we have begun tearing down
    if (idleMs > 0 && Number.isFinite(idleMs)) {
      idleTimer = setTimeout(() => {
        stop('idle').catch(() => {});
      }, idleMs);
      if (typeof idleTimer.unref === 'function') idleTimer.unref();
    }
  }

  let flushTimer = null;

  function clearFlush() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  }

  // Why the daemon does this at all: a one-shot verb cannot. process.exit()
  // tears down a pending socket, so a verb's POST is dropped a large fraction
  // of the time. The daemon is the only process here with an event loop, and
  // between device calls it is doing nothing at all.
  //
  // A self-rescheduling setTimeout rather than setInterval: the flusher returns
  // the delay it wants (exponential backoff on a retryable failure, reset on
  // success), and setInterval cannot express that. unref'd, so a pending flush
  // can never hold the process open past its idle reap or delay a stop().
  //
  // In-flight device calls are skipped rather than competed with — the flush is
  // strictly lower priority than the device work the user is waiting on, and
  // the very next tick picks it up.
  function armFlush(delayMs) {
    clearFlush();
    if (!flush || stopping) return;
    if (!(delayMs > 0) || !Number.isFinite(delayMs)) return;
    // tick() never rejects (its flush() is wrapped), so `void` is honest here.
    flushTimer = setTimeout(() => {
      void tick();
    }, delayMs);
    if (typeof flushTimer.unref === 'function') flushTimer.unref();

    async function tick() {
      if (stopping) return;
      if (inFlight > 0) {
        armFlush(delayMs);
        return;
      }
      let next = delayMs;
      try {
        const r = await flush();
        if (r && Number.isFinite(r.nextDelayMs) && r.nextDelayMs > 0) next = r.nextDelayMs;
      } catch (_) {
        // flush() is already total (src/observe/flush.js); this is that
        // guarantee restated as a property of the daemon rather than of its
        // current caller.
      }
      armFlush(next);
    }
  }

  async function stop(reason = 'explicit') {
    if (stopping) return;
    stopping = true;
    clearIdle();
    clearFlush();

    // Recorded HERE, before the drain, not after teardown. stop() can block on
    // an in-flight device call and on close()ing a mobile-mcp child that will
    // not die — the two hangs most worth seeing — and an event written after
    // them would never be written at all. The `if (stopping) return` above is
    // what keeps this to one event per daemon.
    safeObserve({
      level: 'info',
      event: 'daemon.stop',
      stop_reason: reason,
      dur_ms: Date.now() - startedAtMs,
    });

    // Drain-before-teardown: never destroy a socket or tear down the shared
    // connection while a device call is still in flight. The action already hit
    // the device — its reply must be allowed to go out first.
    while (inFlight > 0) {
      await new Promise((r) => setTimeout(r, 10));
    }

    for (const s of sockets) {
      try {
        s.destroy();
      } catch (_) {
        /* ignore */
      }
    }
    sockets.clear();

    await new Promise((resolve) => server.close(() => resolve()));

    try {
      await close();
    } catch (_) {
      /* best-effort */
    }

    safeUnlink(socketPath);
    safeUnlink(paths.pidFilePath(projectRoot));
    safeUnlink(paths.handlePath(projectRoot));
    releaseLock();

    process.removeListener('SIGTERM', onSignal);
    process.removeListener('SIGINT', onSignal);

    if (onStop) onStop();
  }

  function onSignal() {
    stop('signal').catch(() => {});
  }

  server.on('connection', (socket) => {
    sockets.add(socket);
    const parser = new FrameParser();

    socket.setEncoding('utf8');

    // Honest reply: by the time this runs the device action has ALREADY
    // happened, so a write that fails must never be silently swallowed.
    //   - a non-serializable result is converted to an explicit ok:false frame
    //     rather than dropped (a dropped reply hangs the client to a 30s
    //     false-failure → retry → double tap / re-granted permission);
    //   - socket backpressure (write() === false) is awaited via 'drain' so
    //     large payloads (screenshots, element trees) actually reach the client;
    //   - a destroyed peer / write error is RECORDED as undeliverable, not
    //     swallowed.
    // Returns true when the frame was flushed, false when undeliverable.
    const reply = async (obj) => {
      const id = obj && obj.id != null ? obj.id : null;
      let frame;
      try {
        frame = FrameParser.encode(obj);
      } catch (encErr) {
        // Result could not be serialized — surface it as an explicit failure
        // frame instead of dropping the reply entirely.
        frame = FrameParser.encode({
          id,
          ok: false,
          error: { message: `result not serializable: ${encErr.message || encErr}` },
        });
      }

      if (socket.destroyed || !socket.writable) {
        recordUndeliverable({ id, reason: 'socket destroyed before reply' });
        return false;
      }

      let flushed;
      try {
        flushed = socket.write(frame);
      } catch (writeErr) {
        recordUndeliverable({ id, reason: writeErr.message || String(writeErr) });
        return false;
      }

      if (flushed === false) {
        // Backpressure: wait for the kernel buffer to drain before treating the
        // reply as delivered. Bail honestly if the peer dies first.
        try {
          await new Promise((resolve, reject) => {
            const cleanup = () => {
              socket.removeListener('drain', onDrain);
              socket.removeListener('error', onErr);
              socket.removeListener('close', onClose);
            };
            const onDrain = () => {
              cleanup();
              resolve();
            };
            const onErr = (e) => {
              cleanup();
              reject(e);
            };
            const onClose = () => {
              cleanup();
              reject(new Error('socket closed before drain'));
            };
            socket.once('drain', onDrain);
            socket.once('error', onErr);
            socket.once('close', onClose);
          });
        } catch (drainErr) {
          recordUndeliverable({ id, reason: drainErr.message || String(drainErr) });
          return false;
        }
      }
      return true;
    };

    // A plain listener around an async body, never `socket.on('data', async …)`:
    // the emitter ignores the returned promise, so a throw in the body would be
    // an unhandled rejection, and bin/glight-session-daemon.js exits on those.
    // Found by @typescript-eslint/no-misused-promises (#164).
    socket.on('data', (chunk) => {
      handleData(chunk).catch(onHandlerError);
    });

    // Recorded, then the idle clock re-armed: handleData paused it for the
    // frame that threw, and nothing else would restart it. The remaining frames
    // of that chunk are lost; the socket and the daemon both keep serving.
    function onHandlerError(err) {
      safeObserve({
        level: 'error',
        event: 'daemon.handler_error',
        message: err && (err.message || String(err)),
      });
      armIdle();
    }

    async function handleData(chunk) {
      const frames = parser.push(chunk);
      for (const f of frames) {
        // Pause the idle clock while we handle a frame so it can never fire
        // mid-call; it is re-armed only AFTER the reply has gone out.
        clearIdle();

        if (f.error) {
          await reply({ id: null, ok: false, error: { message: `malformed frame: ${f.error.message}` } });
          armIdle();
          continue;
        }
        const req = f.value;
        // Valid JSON is not yet a request: `null` would throw on `req.type`
        // below, and a primitive or array is no frame the protocol defines.
        if (req === null || typeof req !== 'object' || Array.isArray(req)) {
          await reply({ id: null, ok: false, error: { message: 'malformed frame: not a JSON object' } });
          armIdle();
          continue;
        }

        if (req.type === 'shutdown') {
          await reply({ id: req.id, ok: true, result: { stopping: true } });
          // Reply already flushed (awaited) — now tear down.
          setImmediate(() => {
            stop('shutdown').catch(() => {});
          });
          continue;
        }
        if (req.type === 'ping') {
          await reply({
            id: req.id,
            ok: true,
            result: { pong: true, device, in_flight: inFlight, engine_alive: engineAlive },
          });
          armIdle();
          continue;
        }
        if (req.type === 'hello') {
          // The handshake (#361, session-protocol.js): prove we hold this
          // workspace's salt.
          await reply({ id: req.id, ...answerHello(salt, projectRoot, req) });
          armIdle();
          continue;
        }
        if (req.type === 'call') {
          // A call that arrives after stop() began must be rejected up front:
          // it never started, so it must not block stop()'s drain (inFlight is
          // only decremented for calls that actually incremented it).
          if (stopping) {
            await reply({
              id: req.id,
              ok: false,
              error: { message: 'session daemon is shutting down', kind: 'device' },
            });
            armIdle();
            continue;
          }
          // inFlight/armIdle stay HERE, not in the decorator: they gate stop()'s
          // drain and are reported by ping/getSessionStatus, which are facts
          // about the daemon's sockets rather than about one device call.
          inFlight += 1;
          try {
            const result = await invoke(req.tool, req.args || {});
            await reply({ id: req.id, ok: true, result });
          } catch (err) {
            // Only a timeout carries kind/hint outward; a non-timeout failure
            // drops both so client/deviceFail defaults to 'device'. Do NOT
            // "simplify" this to `kind: err && err.kind`: that would forward an
            // engine-invented kind that exitCodeFor does not enumerate (turning
            // a device failure's exit 2 into exit 1) and would emit "kind":null
            // for a falsy rejection. daemon-timeout.test.js pins both.
            const timedOut = isTimeoutError(err);
            await reply({
              id: req.id,
              ok: false,
              error: {
                message: err && (err.message || String(err)),
                kind: timedOut ? 'timeout' : undefined,
                hint: timedOut ? err.hint : undefined,
              },
            });
          } finally {
            inFlight -= 1;
            armIdle(); // arm idle only after the reply has completed
          }
          continue;
        }
        await reply({ id: req.id, ok: false, error: { message: `unknown request type: ${req.type}` } });
        armIdle();
      }
    }

    socket.on('error', () => {
      sockets.delete(socket);
    });
    socket.on('close', () => {
      sockets.delete(socket);
    });
  });

  // A start that fails once the connection exists: record why, undo what was
  // built (the socket, if the server is listening, then the engine), release
  // the lock, and
  // rethrow — so a failed start never leaks the mobile-mcp child or wedges the
  // next spawn behind a held lock. The connect failure above has no `close` yet
  // and so does its own, smaller teardown.
  async function abortStart({ event, err }) {
    safeObserve({
      level: 'error',
      event,
      error_code: err && err.code,
      message: err && (err.message || String(err)),
      dur_ms: Date.now() - startedAtMs,
    });
    if (server.listening) {
      await new Promise((resolve) => server.close(() => resolve()));
      safeUnlink(socketPath);
    }
    try {
      await close();
    } catch (_) {
      /* best-effort */
    }
    releaseLock();
    throw err;
  }

  // The socket is 0600 from the bind on (session-dir.js listenOwnerOnly).
  try {
    await listenOwnerOnly(server, socketPath);
  } catch (err) {
    // listen failed (e.g. EADDRINUSE from a double-spawn that beat us to the
    // bind, or a recycled-pid wedge): only the engine and the lock are undone.
    // A failed chmod comes after the bind, so the listening socket goes too.
    await abortStart({ event: 'daemon.listen_failure', err });
  }

  // The engine died between connect and listen. Fail the start exactly like a
  // listen failure — before the handle exists, so nothing reading it is told a
  // dead session is ready. The bin's main().catch exits 1; the spawner sees a
  // start that never became ready.
  if (!engineAlive) {
    const err = new Error('mobile-mcp exited before the device session daemon was ready');
    err.code = 'ENGINE_EXITED';
    await abortStart({ event: 'daemon.connect_failure', err });
  }

  // Serving from here on: an engine exit reaps the daemon (see onEngineExit).
  // Set synchronously after the check above, so no exit can fall between them.
  serving = true;

  // Persist handle + pidfile now that we are actually listening.
  const handle = {
    pid: process.pid,
    // Correlates every event from this daemon lifetime, which run_id cannot:
    // it lives in the handle so a verb reads it from a file that is already
    // there instead of paying a socket round trip (src/device/session-handle.js).
    session_id: sessionId,
    device: device || null,
    // A call that names a device is driven on that device, or refused when it is
    // not our pin (mobile-mcp-client.js makeCall). Daemons before #396 did
    // neither (session-handle.js handleServesNamedDevice).
    per_call_device: true,
    engine,
    engine_source: engineSource,
    // What a client waits by (session-handle.js sessionTimeoutScale). Nothing
    // may be awaited between listen() and this write: a client that connected
    // in that gap would find no scale and give up before this daemon does.
    timeout_scale: timeoutScale,
    socket: socketPath,
    started_at: new Date().toISOString(),
    idle_ms: idleMs,
  };
  // Atomic and confined: a planted handle or pid link is replaced by the
  // rename, never written through, and a reader never sees half a handle.
  atomicWorkspaceWrite(projectRoot, paths.handlePath(projectRoot), JSON.stringify(handle, null, 2) + '\n');
  atomicWorkspaceWrite(projectRoot, paths.pidFilePath(projectRoot), String(process.pid) + '\n');

  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);

  armIdle();
  armFlush(flushIntervalMs);

  // Recorded after the handle exists, so anything reading the log can also read
  // the handle it names. device_id is sends:false — a device serial never
  // leaves the machine.
  safeObserve({
    level: 'info',
    event: 'daemon.start',
    device_id: device || undefined,
    dur_ms: Date.now() - startedAtMs,
  });

  return {
    socketPath,
    device: device || null,
    sessionId,
    // This daemon's recorder, already bound to the identity above and already
    // guarded. Handed back so a caller whose own instrumentation outlives
    // startDaemon — the bin's crash guards — can adopt it instead of building a
    // second one and binding the id by hand, which is how the two owners this
    // replaced came about.
    observe: safeObserve,
    stop,
    // Replies that could not be delivered (peer gone / unflushable). Surfaced so
    // callers/tests can observe transport failures instead of them being eaten.
    undeliverable,
    // Resolves when the daemon has fully stopped (idle reap / signal / shutdown).
    whenStopped: new Promise((resolve) => {
      onStop = resolve;
    }),
  };
}

module.exports = {
  startDaemon,
  cleanStale,
  DAEMON_CALL_TIMEOUT_MS,
  daemonCallTimeoutMs,
  DEFAULT_IDLE_MS,
};
