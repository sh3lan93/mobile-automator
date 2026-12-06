'use strict';

// Integration-style coverage for the session daemon's transport honesty and
// lifecycle guarantees (issue #122). These exercise the REAL socket / idle /
// stop / lock paths against a STUB mobile-mcp `createCall` injected through the
// existing seam — the stub has knobs (per-call delay, forced error, circular
// result, hang-on-init) so we can drive the failure modes the old fake never
// could. No real mobile-mcp is ever spawned.

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const { startDaemon } = require('../../../src/device/session-daemon');
const sessionClient = require('../../../src/device/session-client');
const paths = require('../../../src/device/session-paths');
const { ensureSessionDirs } = require('../../../src/device/session-dir');
const { FrameParser } = require('../../../src/device/session-protocol');
const { useSocketDeps } = require('../../helpers/socket-deps');

// A deep temp root's socket goes to the fallback directory: keep it in a
// temp dir of this file's, never the real per-user one (#346).
const socketDeps = useSocketDeps();

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-honesty-'));
}

// Stub mobile-mcp connection with failure/timing knobs.
function makeStubCreateCall({ delayMs = 0, fail = false, circular = false, hangInit = false } = {}) {
  const state = { builds: 0, calls: [], closed: 0 };
  const createCall = async ({ device } = {}) => {
    state.builds += 1;
    state.device = device || null;
    if (hangInit) {
      // Never resolves: simulates a mobile-mcp that hangs during init.
      await new Promise(() => {});
    }
    return {
      call: async (tool, args) => {
        state.calls.push({ tool, args });
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        if (fail) throw new Error('forced device error');
        if (circular) {
          const obj = { tool };
          obj.self = obj; // JSON.stringify will throw on this
          return obj;
        }
        return { echoed: tool, args };
      },
      close: async () => {
        state.closed += 1;
      },
    };
  };
  return { createCall, state };
}

describe('session-daemon honesty + lifecycle (#122)', () => {
  // A2: a device call slower than the idle window must still get its reply.
  test('slow call + short idle: reply still arrives (idle does not fire mid-call)', async () => {
    const root = tmpRoot();
    const { createCall, state } = makeStubCreateCall({ delayMs: 120 });
    const daemon = await startDaemon({ socketDeps: socketDeps(), projectRoot: root, idleMs: 40, createCall });

    const conn = await sessionClient.tryConnect(root, socketDeps());
    const res = await conn.call('mobile_press_button', { button: 'BACK' });
    expect(res).toEqual({ echoed: 'mobile_press_button', args: { button: 'BACK' } });
    expect(state.calls).toHaveLength(1);

    await conn.close();
    await daemon.stop();
  });

  // A1: a successful call whose result cannot be serialized must NOT drop the
  // reply (which would hang the client to a 30s false-failure). It must send an
  // explicit ok:false frame instead.
  test('non-serializable result becomes an explicit ok:false frame, never a dropped reply', async () => {
    const root = tmpRoot();
    const { createCall } = makeStubCreateCall({ circular: true });
    const daemon = await startDaemon({ socketDeps: socketDeps(), projectRoot: root, idleMs: 0, createCall });

    const conn = await sessionClient.tryConnect(root, socketDeps());
    await expect(conn.call('mobile_take_screenshot', {})).rejects.toThrow(/serializ/i);

    await conn.close();
    await daemon.stop();
  });

  // A1: client destroys its socket mid-call. The side effect already hit the
  // device, so the daemon must (a) not crash and (b) surface the undeliverable
  // reply rather than swallowing it.
  test('client socket destroyed mid-call: daemon survives and surfaces undeliverable', async () => {
    const root = tmpRoot();
    const { createCall, state } = makeStubCreateCall({ delayMs: 100 });
    const daemon = await startDaemon({ socketDeps: socketDeps(), projectRoot: root, idleMs: 0, createCall });

    const socket = net.createConnection(paths.socketPath(root, socketDeps()));
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
    });
    socket.write(FrameParser.encode({ id: 1, type: 'call', tool: 'mobile_press_button', args: { button: 'BACK' } }));
    // Destroy the socket while the (delayed) call is still in flight.
    await new Promise((r) => setTimeout(r, 20));
    socket.destroy();

    // Wait past the call delay so the daemon attempts (and fails) the reply.
    await new Promise((r) => setTimeout(r, 200));

    expect(state.calls).toHaveLength(1); // the call really executed
    expect(daemon.undeliverable.length).toBeGreaterThanOrEqual(1);
    // Daemon is still healthy and serving.
    expect(await sessionClient.isAlive(root, socketDeps())).toBe(true);

    await daemon.stop();
  });

  // C2/B2: two spawns for one workspace — exactly one binds; the loser fails the
  // lock and exits BEFORE it ever builds a mobile-mcp connection (no orphan child).
  test('double spawn / one root: exactly one binds; the loser spawns no child', async () => {
    const root = tmpRoot();
    const { createCall, state } = makeStubCreateCall();
    const daemon = await startDaemon({ socketDeps: socketDeps(), projectRoot: root, idleMs: 0, createCall });
    expect(state.builds).toBe(1);

    // The loser re-uses the SAME stub createCall so we can assert it is never
    // invoked a second time (i.e. no child is spawned).
    await expect(
      startDaemon({ socketDeps: socketDeps(), projectRoot: root, idleMs: 0, createCall })
    ).rejects.toThrow();
    expect(state.builds).toBe(1); // loser never built a second connection

    await daemon.stop();
    // Lock is released on stop, so a fresh daemon can start afterwards.
    const again = await startDaemon({ socketDeps: socketDeps(), projectRoot: root, idleMs: 0, createCall });
    expect(state.builds).toBe(2);
    await again.stop();
  });

  // B2: listen failure (port already bound) must not leak the mobile-mcp child —
  // close() runs via try/finally and the lock is released.
  test('listen failure releases the lock and closes the connection (no orphan)', async () => {
    const root = tmpRoot();
    // Pre-bind the socket path so the daemon's listen() fails with EADDRINUSE.
    // Write a LIVE pidfile (this test process) so cleanStale treats the session
    // as live and does NOT unlink the blocker's socket — the daemon then gets
    // past the (absent) lock to the failing listen, exercising the close() path.
    ensureSessionDirs(root, socketDeps());
    fs.writeFileSync(paths.pidFilePath(root), String(process.pid) + '\n');
    const blocker = net.createServer();
    const socketPath = paths.socketPath(root, socketDeps());
    await new Promise((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen(socketPath, resolve);
    });

    const { createCall, state } = makeStubCreateCall();
    await expect(
      startDaemon({ socketDeps: socketDeps(), projectRoot: root, idleMs: 0, createCall })
    ).rejects.toThrow();
    // createCall ran (built the connection) but must have been closed on failure.
    expect(state.builds).toBe(1);
    expect(state.closed).toBe(1);
    // Lock released so a retry is possible.
    expect(fs.existsSync(paths.lockPath(root))).toBe(false);

    await new Promise((resolve) => blocker.close(resolve));
  });

  // A frame that is valid JSON but not an object (`null`, a primitive, an
  // array) used to reach `req.type`. For `null` that threw inside the async
  // data handler, the rejection reached bin/'s unhandledRejection hook, and
  // the daemon exited. Found by @typescript-eslint/no-misused-promises (#164).
  describe('non-object frames get a malformed-frame reply, and the daemon keeps serving', () => {
    // Raw socket so the test can send lines no client would ever encode.
    async function rawExchange(root, lines, expected) {
      const socket = net.createConnection(paths.socketPath(root, socketDeps()));
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('error', reject);
      });
      const parser = new FrameParser();
      const replies = [];
      const done = new Promise((resolve) => {
        socket.on('data', (chunk) => {
          for (const f of parser.push(chunk)) replies.push(f.value);
          if (replies.length >= expected) resolve();
        });
      });
      for (const line of lines) socket.write(line);
      // Bounded wait: a dropped reply must fail the assertion, not hang jest.
      await Promise.race([done, new Promise((r) => setTimeout(r, 500))]);
      socket.destroy();
      return replies;
    }

    test.each([
      ['null', 'null\n'],
      ['a number', '5\n'],
      ['a string', '"x"\n'],
      ['an array', '[{"id":1,"type":"ping"}]\n'],
    ])('%s', async (_label, line) => {
      const root = tmpRoot();
      const { createCall } = makeStubCreateCall();
      const daemon = await startDaemon({ socketDeps: socketDeps(), projectRoot: root, idleMs: 0, createCall });
      try {
        const replies = await rawExchange(root, [line, FrameParser.encode({ id: 2, type: 'ping' })], 2);
        expect(replies[0]).toEqual({
          id: null,
          ok: false,
          error: { message: expect.stringMatching(/malformed frame/) },
        });
        expect(replies[1]).toMatchObject({ id: 2, ok: true, result: { pong: true } });
        expect(await sessionClient.isAlive(root, socketDeps())).toBe(true);
      } finally {
        await daemon.stop();
      }
    });
  });

  // Anything else that throws inside the data handler must be recorded, not
  // left as an unhandled rejection (which bin/ turns into a process exit). The
  // seam: an onUndeliverable that throws, reached by a peer that hangs up
  // mid-call.
  test('a throw inside the data handler is recorded and the daemon keeps serving', async () => {
    const root = tmpRoot();
    const events = [];
    const { createCall } = makeStubCreateCall({ delayMs: 100 });
    const daemon = await startDaemon({ socketDeps: socketDeps(),
      projectRoot: root,
      idleMs: 0,
      createCall,
      recorderFor: () => (e) => events.push(e),
      onUndeliverable: () => {
        throw new Error('undeliverable sink exploded');
      },
    });
    try {
      const socket = net.createConnection(paths.socketPath(root, socketDeps()));
      await new Promise((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('error', reject);
      });
      socket.write(FrameParser.encode({ id: 1, type: 'call', tool: 'mobile_press_button', args: { button: 'BACK' } }));
      await new Promise((r) => setTimeout(r, 20));
      socket.destroy();
      await new Promise((r) => setTimeout(r, 200));

      expect(events).toContainEqual(
        expect.objectContaining({
          level: 'error',
          event: 'daemon.handler_error',
          message: expect.stringMatching(/undeliverable sink exploded/),
        })
      );
      expect(await sessionClient.isAlive(root, socketDeps())).toBe(true);
    } finally {
      await daemon.stop();
    }
  });
});
