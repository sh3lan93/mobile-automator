'use strict';

// Structural drift guard for issue #149: the daemon's per-call timeout must stay
// BELOW the client's request timeout so the daemon's timeout error always wins
// the race and reaches the client as an honest {kind:'timeout'} reply instead of
// being dropped by the client's own timeout (which would read as a false-failure
// and prompt a retry → double-execution).
//
// Every invariant is checked at every scale (#387), through the functions
// production takes its effective bounds from.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { requestTimeoutMs, DEFAULT_TIMEOUT_MS } = require('../../../src/device/session-client');
const { daemonCallTimeoutMs, DAEMON_CALL_TIMEOUT_MS } = require('../../../src/device/session-daemon');
const { endBudgetMs, END_BUDGET_MS } = require('../../../src/device/session-end');
const { sessionTimeoutScale } = require('../../../src/device/session-handle');
const { scaledReadyTimeoutMs, DEFAULT_READY_TIMEOUT_MS } = require('../../../src/device/session-spawn');
const {
  scaledConnectTimeoutMs,
  oneShotCallTimeoutMs,
  CONNECT_TIMEOUT_MS,
  ONE_SHOT_CALL_TIMEOUT_MS,
  ENGINE_REAP_MAX_MS,
} = require('../../../src/device/mobile-mcp-client');
const {
  MIN_TIMEOUT_SCALE,
  MAX_TIMEOUT_SCALE,
  resolveTimeoutScale,
} = require('../../../src/device/timeout-scale');
const paths = require('../../../src/device/session-paths');

const SCALES = [MIN_TIMEOUT_SCALE, 1.5, 3, MAX_TIMEOUT_SCALE];

test('scale 1 is the base constants, unchanged', () => {
  expect(requestTimeoutMs(1)).toBe(DEFAULT_TIMEOUT_MS);
  expect(daemonCallTimeoutMs(1)).toBe(DAEMON_CALL_TIMEOUT_MS);
  expect(endBudgetMs(1)).toBe(END_BUDGET_MS);
  expect(scaledReadyTimeoutMs(1)).toBe(DEFAULT_READY_TIMEOUT_MS);
  expect(scaledConnectTimeoutMs(1)).toBe(CONNECT_TIMEOUT_MS);
  expect(oneShotCallTimeoutMs(1)).toBe(ONE_SHOT_CALL_TIMEOUT_MS);
});

test('every effective bound grows with the scale', () => {
  for (const fn of [requestTimeoutMs, daemonCallTimeoutMs, endBudgetMs, scaledReadyTimeoutMs, scaledConnectTimeoutMs, oneShotCallTimeoutMs]) {
    const values = SCALES.map(fn);
    expect(values.every((v, i) => Number.isInteger(v) && (i === 0 || v > values[i - 1]))).toBe(true);
  }
});

describe('daemon/client timeout invariant (#149)', () => {
  test.each(SCALES)('CLIENT_TIMEOUT > DAEMON_CALL_TIMEOUT at scale %p', (scale) => {
    expect(requestTimeoutMs(scale)).toBeGreaterThan(daemonCallTimeoutMs(scale));
  });

  // #387: the daemon's engine call passes through the one-shot bound too, so
  // that bound must never be the one that expires.
  test.each(SCALES)('the MCP SDK bound > DAEMON_CALL_TIMEOUT at scale %p', (scale) => {
    expect(oneShotCallTimeoutMs(scale)).toBeGreaterThan(daemonCallTimeoutMs(scale));
  });
});

// #156: `session end` must outwait a daemon that is legitimately finishing —
// a drain bounded by the daemon call timeout, then the SDK's ~4s close ladder —
// before it concludes the daemon is stuck and escalates.
describe('session end budget invariant (#156)', () => {
  test.each(SCALES)('END_BUDGET > DAEMON_CALL_TIMEOUT + SDK close escalation at scale %p', (scale) => {
    expect(endBudgetMs(scale)).toBeGreaterThan(daemonCallTimeoutMs(scale) + 4000);
  });
});

// #387: a daemon keeps the scale it started with, and a later verb's
// environment can ask for another. The verb waits by the larger of the two, so
// the invariants above hold between THAT daemon and THAT verb.
describe('a daemon and a verb at different scales (#387)', () => {
  const pairs = SCALES.flatMap((daemon) => SCALES.map((verb) => [daemon, verb]));

  test.each(pairs)('daemon at %p, verb at %p', (daemon, verb) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-invariant-'));
    fs.mkdirSync(paths.sessionDir(root), { recursive: true });
    fs.writeFileSync(paths.handlePath(root), JSON.stringify({ pid: 1, timeout_scale: daemon }));
    const scale = sessionTimeoutScale(root, { own: verb });
    expect(requestTimeoutMs(scale)).toBeGreaterThan(daemonCallTimeoutMs(daemon));
    expect(endBudgetMs(scale)).toBeGreaterThan(daemonCallTimeoutMs(daemon) + 4000);
    expect(requestTimeoutMs(scale)).toBeGreaterThanOrEqual(requestTimeoutMs(verb));
  });
});

// #156: the spawner kills a daemon that is not ready when its window closes, so
// the daemon's WHOLE connect-failure path must end first — otherwise it is
// killed instead of failing honestly with daemon.connect_failure. That path is
// not the connect bound alone: the failure is recorded only after the engine is
// reaped (ENGINE_REAP_MAX_MS), and the window is counted from spawn(), so the
// daemon's own boot (node start, module load, cleanStale's `ps`) comes first.
// Comparing CONNECT_TIMEOUT_MS alone once let a 14.1s failure race a 15s kill.
const DAEMON_BOOT_MARGIN_MS = 2000;

describe('connect/readiness timeout invariant (#156)', () => {
  const connectFailureMs = (scale) => scaledConnectTimeoutMs(scale) + ENGINE_REAP_MAX_MS + DAEMON_BOOT_MARGIN_MS;

  test.each(SCALES)('CONNECT_TIMEOUT + ENGINE_REAP_MAX + boot margin < READY_TIMEOUT at scale %p', (scale) => {
    expect(connectFailureMs(scale)).toBeLessThan(scaledReadyTimeoutMs(scale));
  });

  // #387: why GLIGHT_TIMEOUT_SCALE has a floor. The reap and the boot do not
  // shrink with the scale, so below 1 the readiness window stops covering them.
  test('a scale below 1 would break it, and is refused', () => {
    expect(connectFailureMs(0.5)).toBeGreaterThan(scaledReadyTimeoutMs(0.5));
    expect(resolveTimeoutScale({ GLIGHT_TIMEOUT_SCALE: '0.5' })).toBe(MIN_TIMEOUT_SCALE);
  });
});
