'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { makeFlusher, BATCH_SIZE, FLUSH_INTERVAL_MS, MAX_FLUSH_INTERVAL_MS, MAX_CLAIMED } = require('../../../src/observe/flush');
const spool = require('../../../src/observe/spool');
const { spoolPath } = require('../../../src/observe/paths');
const telemetry = require('../../../src/observe/telemetry');
const { setLocalConsent } = require('../../../src/observe/consent');
const { userConfigEnv, grantLocalConsent } = require('../../helpers/user-config');

// Its own XDG_CONFIG_HOME, so the consent record never touches the real one.
const TOKEN = userConfigEnv({ GLIGHT_TELEMETRY_TOKEN: 'phc_real' });

// An enabled workspace is also granted this user's local consent (#348):
// "enabled" now means the config key and the per-user record.
function workspace({ enabled = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-flush-'));
  fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.mobile-automator', 'config.json'),
    JSON.stringify({ telemetry: { enabled } }, null, 2)
  );
  if (enabled) grantLocalConsent(root, TOKEN);
  return root;
}

function spoolN(root, n) {
  for (let i = 0; i < n; i++) {
    spool.write({ level: 'info', src: 'cli', event: 'verb.end', verb: 'tap', ok: true }, { projectRoot: root, env: {} });
  }
}

function stubTransport(results) {
  const calls = [];
  const queue = [...results];
  return {
    calls,
    postBatch: async (payloads) => {
      calls.push(payloads);
      return queue.length > 1 ? queue.shift() : queue[0];
    },
  };
}

const OK = { ok: true, retry: false, status: 200 };
const RETRY = { ok: false, retry: true, status: 503 };
const PERMANENT = { ok: false, retry: false, status: 401 };

beforeEach(() => telemetry._resetMemo());

describe('telemetry flush', () => {
  it('never touches the transport while telemetry is disabled', async () => {
    const root = workspace({ enabled: false });
    const transport = {
      postBatch: () => {
        throw new Error('the transport must not be reachable while telemetry is disabled');
      },
    };
    const flush = makeFlusher({ projectRoot: root, env: TOKEN, transport });
    await expect(flush()).resolves.toMatchObject({ skipped: 'not_configured', sent: 0, kept_events: 0 });
  });

  it('never touches the transport for a committed opt-in this user never made (#348)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-flush-'));
    fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
    fs.writeFileSync(path.join(root, '.mobile-automator', 'config.json'), JSON.stringify({ telemetry: { enabled: true } }));
    spoolN(root, 2);
    const transport = {
      postBatch: () => {
        throw new Error('the transport must not be reachable without local consent');
      },
    };
    const flush = makeFlusher({ projectRoot: root, env: TOKEN, transport });
    await expect(flush()).resolves.toMatchObject({ skipped: 'not_consented_locally', sent: 0 });
  });

  it('never touches the transport under a kill switch, even with an enabled config', async () => {
    const root = workspace({ enabled: true });
    const transport = {
      postBatch: () => {
        throw new Error('the transport must not be reachable under GLIGHT_TELEMETRY=0');
      },
    };
    const flush = makeFlusher({ projectRoot: root, env: { ...TOKEN, GLIGHT_TELEMETRY: '0' }, transport });
    await expect(flush()).resolves.toMatchObject({ skipped: 'kill_switch', sent: 0, kept_events: 0 });
  });

  it('claims, posts and deletes', async () => {
    const root = workspace();
    spoolN(root, 3);
    const transport = stubTransport([OK]);

    const r = await makeFlusher({ projectRoot: root, env: TOKEN, transport })();

    expect(r).toMatchObject({ ok: true, sent: 3, dropped: 0, kept: 0 });
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]).toHaveLength(3);
    expect(fs.existsSync(spoolPath(root, {}))).toBe(false);
    expect(spool.listClaimed({ projectRoot: root, env: {} })).toEqual([]);
  });

  it('is a no-op with an empty spool', async () => {
    const root = workspace();
    const transport = stubTransport([OK]);
    const r = await makeFlusher({ projectRoot: root, env: TOKEN, transport })();
    expect(r).toMatchObject({ ok: true, sent: 0, kept: 0 });
    expect(transport.calls).toHaveLength(0);
  });

  it('keeps the claimed batch on a retryable failure and re-sends it next flush', async () => {
    const root = workspace();
    spoolN(root, 2);
    const transport = stubTransport([RETRY, OK]);
    const flush = makeFlusher({ projectRoot: root, env: TOKEN, transport });

    const first = await flush();
    expect(first).toMatchObject({ ok: false, sent: 0, kept: 1, kept_events: 2 });
    expect(spool.listClaimed({ projectRoot: root, env: {} })).toHaveLength(1);

    const second = await flush();
    expect(second).toMatchObject({ ok: true, sent: 2, kept: 0 });
    expect(spool.listClaimed({ projectRoot: root, env: {} })).toEqual([]);
  });

  it('drops a permanently-rejected batch so a revoked token cannot wedge the queue', async () => {
    const root = workspace();
    spoolN(root, 2);
    const transport = stubTransport([PERMANENT]);
    const r = await makeFlusher({ projectRoot: root, env: TOKEN, transport })();
    expect(r).toMatchObject({ ok: false, sent: 0, dropped: 2, kept: 0 });
    expect(spool.listClaimed({ projectRoot: root, env: {} })).toEqual([]);
  });

  it('backs off on repeated failure and resets on success', async () => {
    const root = workspace();
    const transport = stubTransport([RETRY]);
    const flush = makeFlusher({ projectRoot: root, env: TOKEN, transport });

    spoolN(root, 1);
    expect((await flush()).nextDelayMs).toBe(FLUSH_INTERVAL_MS * 2);
    expect((await flush()).nextDelayMs).toBe(FLUSH_INTERVAL_MS * 4);
    expect((await flush()).nextDelayMs).toBe(FLUSH_INTERVAL_MS * 8);

    const ok = makeFlusher({ projectRoot: root, env: TOKEN, transport: stubTransport([OK]) });
    expect((await ok()).nextDelayMs).toBe(FLUSH_INTERVAL_MS);
  });

  it('caps the backoff at half an hour', async () => {
    const root = workspace();
    spoolN(root, 1);
    const flush = makeFlusher({ projectRoot: root, env: TOKEN, transport: stubTransport([RETRY]) });
    let delay = 0;
    for (let i = 0; i < 20; i++) delay = (await flush()).nextDelayMs;
    expect(delay).toBe(MAX_FLUSH_INTERVAL_MS);
  });

  it('retries leftover batches before claiming a fresh one, oldest first', async () => {
    const root = workspace();
    spoolN(root, 1);
    await makeFlusher({ projectRoot: root, env: TOKEN, transport: stubTransport([RETRY]) })();

    spoolN(root, 1);
    const transport = stubTransport([OK]);
    const r = await makeFlusher({ projectRoot: root, env: TOKEN, transport })();

    expect(r).toMatchObject({ ok: true, sent: 2 });
    expect(transport.calls).toHaveLength(2); // the leftover, then the fresh claim
  });

  it('prunes claimed batches beyond the cap so a permanently-offline machine converges', async () => {
    const root = workspace();
    const failing = makeFlusher({ projectRoot: root, env: TOKEN, transport: stubTransport([RETRY]) });
    for (let i = 0; i < MAX_CLAIMED + 4; i++) {
      spoolN(root, 1);
      await failing();
    }
    expect(spool.listClaimed({ projectRoot: root, env: {} }).length).toBeLessThanOrEqual(MAX_CLAIMED);
  });

  it('chunks a large batch and stops at the first retryable chunk', async () => {
    const root = workspace();
    spoolN(root, 600); // > 2 * BATCH_SIZE
    const transport = stubTransport([OK, RETRY, OK]);
    const r = await makeFlusher({ projectRoot: root, env: TOKEN, transport })();
    expect(transport.calls.map((c) => c.length)).toEqual([250, 250]);
    // kept_events counts the WHOLE claimed batch: the file stays claimed —
    // including the 250 already sent — because delivery is at-least-once and
    // the retry unit is the file, not the unsent remainder.
    expect(r).toMatchObject({ ok: false, sent: 250, kept: 1, kept_events: 600 });
  });

  it('records its own outcome locally at debug — a user\'s flaky wifi is not a daemon failure', async () => {
    const root = workspace();
    spoolN(root, 2);
    const seen = [];
    await makeFlusher({
      projectRoot: root,
      env: TOKEN,
      transport: stubTransport([RETRY]),
      observe: (e) => seen.push(e),
    })();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ level: 'debug', event: 'telemetry.flush', ok: false, count: 2, http_status: 503 });
  });

  // A daemon builds ONE flusher and drains with it for its whole life, so a
  // decision taken by the first flush must not outlive a withdrawal (#348).
  describe('re-checks consent at egress, without a memo (#348)', () => {
    const configFile = (root) => path.join(root, '.mobile-automator', 'config.json');

    it('flusher uploads nothing after config flips to disabled mid-daemon', async () => {
      const root = workspace();
      const transport = stubTransport([OK]);
      const flush = makeFlusher({ projectRoot: root, env: TOKEN, transport });

      spoolN(root, 2);
      expect(await flush()).toMatchObject({ ok: true, sent: 2 });
      expect(transport.calls).toHaveLength(1);

      // Straight into the file, NOT through setEnabled: no memo reset may be
      // needed for a running flusher to see it.
      fs.writeFileSync(configFile(root), JSON.stringify({ telemetry: { enabled: false } }, null, 2));
      spoolN(root, 2);

      const r = await flush();
      expect(transport.calls).toHaveLength(1);
      expect(r).toMatchObject({ skipped: 'not_configured', sent: 0 });
      // Returned before claiming: the spool is where the verbs left it.
      expect(fs.existsSync(spoolPath(root, {}))).toBe(true);
      expect(spool.listClaimed({ projectRoot: root, env: {} })).toEqual([]);
    });

    it('flusher uploads nothing after this user withdraws local consent mid-daemon', async () => {
      const root = workspace();
      const transport = stubTransport([OK]);
      const flush = makeFlusher({ projectRoot: root, env: TOKEN, transport });

      spoolN(root, 2);
      expect(await flush()).toMatchObject({ ok: true, sent: 2 });

      setLocalConsent(root, false, { env: TOKEN });
      spoolN(root, 2);

      const r = await flush();
      expect(transport.calls).toHaveLength(1);
      expect(r).toMatchObject({ skipped: 'not_consented_locally', sent: 0 });
      expect(fs.existsSync(spoolPath(root, {}))).toBe(true);
      expect(spool.listClaimed({ projectRoot: root, env: {} })).toEqual([]);
    });

    it('stops between chunks when consent is withdrawn mid-flush', async () => {
      const root = workspace();
      spoolN(root, BATCH_SIZE + 10);
      const calls = [];
      const transport = {
        postBatch: async (payloads) => {
          calls.push(payloads);
          // The user runs `glight telemetry disable` while chunk 1 is in flight.
          setLocalConsent(root, false, { env: TOKEN });
          return OK;
        },
      };

      const r = await makeFlusher({ projectRoot: root, env: TOKEN, transport })();

      expect(calls).toHaveLength(1);
      expect(r).toMatchObject({ skipped: 'not_consented_locally', sent: BATCH_SIZE, dropped: 0 });
      // A withdrawal is not a network failure: no backoff.
      expect(r.nextDelayMs).toBe(FLUSH_INTERVAL_MS);
      // The batch being processed stays claimed: nothing more is uploaded, and
      // nothing is lost either.
      const claimed = spool.listClaimed({ projectRoot: root, env: {} });
      expect(claimed).toHaveLength(1);
      expect(spool.readBatch(claimed[0], { projectRoot: root, env: {} })).toHaveLength(BATCH_SIZE + 10);
    });

    it('does not let the MAX_CLAIMED prune delete the batch a withdrawal stopped on', async () => {
      const root = workspace();
      // The oldest leftover is two chunks long; MAX_CLAIMED leftovers in all.
      const failing = makeFlusher({ projectRoot: root, env: TOKEN, transport: stubTransport([RETRY]) });
      spoolN(root, BATCH_SIZE + 1);
      await failing();
      for (let i = 1; i < MAX_CLAIMED; i++) {
        spoolN(root, 1);
        await failing();
      }
      const [oldest] = spool.listClaimed({ projectRoot: root, env: {} });
      spoolN(root, 1); // the fresh claim makes MAX_CLAIMED + 1 batches

      const transport = {
        postBatch: async () => {
          setLocalConsent(root, false, { env: TOKEN });
          return OK;
        },
      };
      const r = await makeFlusher({ projectRoot: root, env: TOKEN, transport })();

      expect(r).toMatchObject({ skipped: 'not_consented_locally', sent: BATCH_SIZE });
      expect(fs.existsSync(oldest)).toBe(true);
      expect(spool.listClaimed({ projectRoot: root, env: {} })).toHaveLength(MAX_CLAIMED + 1);
    });

    it('stops before the next claimed batch when consent is withdrawn between batches', async () => {
      const root = workspace();
      // A leftover batch from an earlier retryable failure, then a fresh one.
      spoolN(root, 1);
      await makeFlusher({ projectRoot: root, env: TOKEN, transport: stubTransport([RETRY]) })();
      spoolN(root, 1);

      const calls = [];
      const transport = {
        postBatch: async (payloads) => {
          calls.push(payloads);
          fs.writeFileSync(configFile(root), JSON.stringify({ telemetry: { enabled: false } }, null, 2));
          return OK;
        },
      };
      const r = await makeFlusher({ projectRoot: root, env: TOKEN, transport })();

      expect(calls).toHaveLength(1);
      expect(r).toMatchObject({ skipped: 'not_configured', sent: 1 });
      // The sent leftover is gone; the fresh claim was never posted and stays.
      expect(spool.listClaimed({ projectRoot: root, env: {} })).toHaveLength(1);
    });
  });

  it('never rejects, whatever the transport does', async () => {
    const root = workspace();
    spoolN(root, 1);
    const transport = {
      postBatch: async () => {
        throw new Error('transport blew up in a way postBatch was supposed to catch');
      },
    };
    await expect(makeFlusher({ projectRoot: root, env: TOKEN, transport })()).resolves.toMatchObject({ ok: false });
  });
});
