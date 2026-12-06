'use strict';

// #396 end to end: the real connection strategy, socket and daemon, and the real
// makeCall. Only the engine is fake.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { startDaemon } = require('../../../src/device/session-daemon');
const { resolveDeviceConnection } = require('../../../src/device/resolve-connection');
const { makeCall } = require('../../../src/device/mobile-mcp-client');
const sessionClient = require('../../../src/device/session-client');
const { useSocketDeps } = require('../../helpers/socket-deps');

const socketDeps = useSocketDeps();

describe('named devices over a session daemon (#396)', () => {
  let root;
  let daemon;
  let engineCalls;
  let oneShots;
  let opened;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-named-'));
    daemon = null;
    engineCalls = [];
    oneShots = [];
    opened = [];
  });

  afterEach(async () => {
    for (const c of opened) await c.close();
    if (daemon) await daemon.stop();
  });

  async function start(device) {
    const rawCall = async (tool, args) => {
      engineCalls.push([tool, args.device]);
      if (tool === 'mobile_list_available_devices') return [{ id: 'A' }];
      return `[]`;
    };
    daemon = await startDaemon({
      socketDeps: socketDeps(),
      projectRoot: root,
      device,
      idleMs: 0,
      createCall: async (opts) => ({ ...makeCall({ rawCall, device: opts.device }), close: async () => {} }),
    });
  }

  const client = () => ({
    isAlive: (r) => sessionClient.isAlive(r, socketDeps()),
    tryConnect: (r) => sessionClient.tryConnect(r, socketDeps()),
  });

  async function verb(device, deps = {}) {
    const r = await resolveDeviceConnection({
      device,
      projectRoot: root,
      client: client(),
      spawn: { spawnDaemon: async () => { throw new Error('must not spawn'); } },
      createCall: async (o) => { oneShots.push(o.device); return { call: async () => '[]', close: async () => {} }; },
      resolveEngine: () => ({ engine: 'mobilecli', source: 'default' }),
      ...deps,
    });
    opened.push(r);
    return r;
  }

  const elements = 'mobile_list_elements_on_screen';

  test('an unpinned daemon drives each verb\'s own device', async () => {
    await start(null);
    const [a, b] = [await verb('A'), await verb('B')];
    expect([a.source, b.source]).toEqual(['daemon', 'daemon']);
    await a.bridge.listElements();
    await b.bridge.listElements();
    await a.bridge.listElements();
    expect(engineCalls).toEqual([[elements, 'A'], [elements, 'B'], [elements, 'A']]);
    expect(oneShots).toEqual([]);
  });

  test('a verb that names no device still gets the auto-resolved one', async () => {
    await start(null);
    const b = await verb('B');
    await b.bridge.listElements();
    const any = await verb(null);
    await any.bridge.listElements();
    expect(engineCalls).toEqual([[elements, 'B'], ['mobile_list_available_devices', undefined], [elements, 'A']]);
  });

  test('a daemon pinned to A does not serve B', async () => {
    await start('A');
    expect((await verb('B')).source).toBe('oneshot');
    expect(oneShots).toEqual(['B']);
  });

  test('a daemon pinned to A refuses a call naming B, and the engine never sees it', async () => {
    await start('A');
    const conn = await client().tryConnect(root);
    opened.push(conn);
    await expect(conn.call(elements, { device: 'B' })).rejects.toThrow(/pinned to A, not B/);
    expect(engineCalls).toEqual([]);
  });

  test('cold start: another verb\'s daemon, pinned to A, wins the spawn -> B runs one-shot on B', async () => {
    const b = await verb('B', { spawn: { spawnDaemon: async () => { await start('A'); return true; } } });
    expect(b.source).toBe('oneshot');
    expect(oneShots).toEqual(['B']);
    expect(engineCalls).toEqual([]);
  });
});
