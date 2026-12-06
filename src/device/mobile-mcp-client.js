'use strict';

const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { injectDeviceArg } = require('./tool-args');
const { resolveSingleDevice } = require('./device-resolver');
const { normalizeDevices } = require('./device-model');
const { resolveEngineTelemetry } = require('../observe/telemetry');
const { ErrorCode } = require('@modelcontextprotocol/sdk/types.js');
const { argvPath } = require('./session-paths');
const { callTimeoutError } = require('./device-call');
const { SLOW_HOST_HINT, resolveTimeoutScale, scaleMs } = require('./timeout-scale');
const { CLI_NAME } = require('../brand');

// Bound on mobile-mcp's MCP initialize handshake (#156). Measured at ~200ms on
// mobile-mcp 1.0.5 — initialize touches no device — so 10s is ~50x headroom.
// The spawner kills an unready daemon when its readiness window closes, and a
// failed connect is reported only once the engine is reaped, so
// CONNECT_TIMEOUT_MS + ENGINE_REAP_MAX_MS, plus headroom for the daemon's own
// boot, MUST stay below session-spawn's DEFAULT_READY_TIMEOUT_MS — or the
// daemon is killed instead of failing with its own daemon.connect_failure.
// Pinned by tests/unit/device/timeout-invariant.test.js, at every scale.
// (The SDK's own default is 60s, which is longer than the window watching it.)
const CONNECT_TIMEOUT_MS = 10000;

// Bound on one tool call (#387): how long a one-shot waits for the engine.
// Stated rather than left to the SDK's default of the same value, so that it
// scales. A daemon's calls pass through here too, but its own shorter bound
// (session-daemon.js) must always expire first, so that a timeout there is
// recorded and answered by the daemon. Pinned by the same test.
const ONE_SHOT_CALL_TIMEOUT_MS = 60000;

// The effective bounds, at a GLIGHT_TIMEOUT_SCALE.
const scaledConnectTimeoutMs = (scale) => scaleMs(CONNECT_TIMEOUT_MS, scale);
const oneShotCallTimeoutMs = (scale) => scaleMs(ONE_SHOT_CALL_TIMEOUT_MS, scale);

// A failed connect terminates the engine at once rather than waiting out the
// SDK's fire-and-forget close (stdin end → 2s → SIGTERM → 2s → SIGKILL): an
// engine that never initialized has nothing to flush, and every second spent
// here is spent inside the spawner's readiness window. SIGTERM, SIGKILL after
// ENGINE_KILL_GRACE_MS, then up to ENGINE_KILL_GRACE_MS more for the death.
const ENGINE_KILL_GRACE_MS = 1000;
const ENGINE_REAP_MAX_MS = 2 * ENGINE_KILL_GRACE_MS;

// Resolve the mobile-mcp server entry point from the bundled, pinned
// dependency rather than fetching `@latest` at runtime. We read the package's
// own `bin` map (mcp-server-mobile -> lib/index.js) so the path stays correct
// across mobile-mcp versions, then spawn it with the current Node binary.
//
// Resolution is done lazily inside createCall (not at module load) so that the
// module can be required without mobile-mcp installed — the smoke test only
// asserts the module loads and exports createCall.
function resolveServerEntry() {
  const pkgPath = require.resolve('@mobilenext/mobile-mcp/package.json');
  const pkg = require('@mobilenext/mobile-mcp/package.json');
  const pkgDir = path.dirname(pkgPath);
  const binRel =
    typeof pkg.bin === 'string'
      ? pkg.bin
      : (pkg.bin && pkg.bin['mcp-server-mobile']) || pkg.main || 'lib/index.js';
  return path.join(pkgDir, binRel);
}

// The environment glight's own engine process is spawned with. Pure: returns a
// new object and never mutates baseEnv.
//
// MOBILEMCP_ALLOW_UNSAFE_URLS defaults to "1" (#212). mobile-mcp rejects every
// non-http(s) URL in mobile_open_url unless it is set, which blocks the
// documented `open_url` deep-link capability (myapp://...). That guard exists to
// stop an LLM whose ONLY reach is MCP from opening arbitrary schemes; an agent
// driving glight already has a shell and could open the same URL via adb or
// simctl, so under glight it protects nothing. The URL reaches the device as an
// argv element on the default mobilecli robot (no shell), and the legacy adb
// robot escapes shell metacharacters. A user-set value wins: the engine only
// accepts the exact string "1", so MOBILEMCP_ALLOW_UNSAFE_URLS=0 restores the
// guard. The env is read when the engine spawns, so a running session daemon
// must be ended (`glight session end`) before a change takes effect.
//
// MOBILEMCP_LEGACY_ROBOT is set to "1" when `engine` is 'legacy' (#251), the
// workspace `engine` key resolved by src/device/engine.js. mobile-mcp picks its
// robot once per process from that exact string. Same rule as above: a
// user-set value always wins, in either direction, and engine.js's
// resolveEngine reports the env as the source so the recorded engine matches
// the one that runs. Unlike the URL guard, a running daemon on the other
// engine needs no manual `session end`: resolve-connection.js restarts it.
//
// MOBILEMCP_DISABLE_TELEMETRY defaults to "1" (#213). Left unset, mobile-mcp
// sends a PostHog event on every tool call and a scarf.sh pixel once per
// process. glight's own telemetry is opt-in, and an engine it spawns on the
// user's behalf should not be quietly opt-out. The engine's gate is truthiness,
// so any non-empty value keeps it off and only an explicit empty string
// (MOBILEMCP_DISABLE_TELEMETRY=) opts back in; a user-set value is passed
// through verbatim. GLIGHT_TELEMETRY=0 and DO_NOT_TRACK=1 force it off whatever
// the user set. The decision lives in resolveEngineTelemetry so that
// `glight telemetry status` reports exactly what this hands the engine, and the
// same `glight session end` rule applies to a change.
//
// MOBILECLI_PATH is set root-relative when `projectRoot` is given (#236).
// mobile-mcp runs mobilecli by the absolute path its own resolver finds, and
// for an in-project install that path contains the project root, which `ps`
// shows every user on the host. mobile-mcp 1.0.5 takes MOBILECLI_PATH verbatim
// and spawns mobilecli without a cwd option, so the binary inherits the
// engine's cwd, which createCall pins to projectRoot: a root-relative path
// reaches the same file. The lookup itself stays mobile-mcp's
// (resolveMobilecli; tests/integration/mobile-mcp-contract.test.js fails if an
// engine bump moves it). A resolver that throws leaves the key unset, so the
// engine surfaces its own "mobilecli not found". A user-set value always wins.
// A bare relative name would be a PATH lookup for execFile, so a binary
// sitting directly in the root keeps a `./`.
function defaultResolveMobilecli() {
  return require('@mobilenext/mobile-mcp/lib/mobilecli.js').Mobilecli.getMobilecliPath();
}

function relativeMobilecliPath(projectRoot, resolveMobilecli) {
  let resolved;
  try {
    resolved = resolveMobilecli();
  } catch (_e) {
    return undefined;
  }
  if (!resolved) return undefined;
  const p = argvPath(projectRoot, resolved);
  return path.isAbsolute(p) || p.includes(path.sep) ? p : `.${path.sep}${p}`;
}

function buildEngineEnv({
  device = null,
  baseEnv = process.env,
  engine = null,
  projectRoot = null,
  resolveMobilecli = defaultResolveMobilecli,
} = {}) {
  const env = {
    ...baseEnv,
    MOBILEMCP_ALLOW_UNSAFE_URLS: baseEnv.MOBILEMCP_ALLOW_UNSAFE_URLS ?? '1',
    MOBILEMCP_DISABLE_TELEMETRY: resolveEngineTelemetry(baseEnv).disableValue,
  };
  if (engine === 'legacy' && baseEnv.MOBILEMCP_LEGACY_ROBOT === undefined) {
    env.MOBILEMCP_LEGACY_ROBOT = '1';
  }
  // mobile-mcp reads the target device from the environment / its own
  // selection; we pass it through when provided so callers can pin a device.
  if (device) env.MOBILE_MCP_DEVICE = device;
  if (projectRoot && baseEnv.MOBILECLI_PATH === undefined) {
    const mobilecli = relativeMobilecliPath(projectRoot, resolveMobilecli);
    if (mobilecli !== undefined) env.MOBILECLI_PATH = mobilecli;
  }
  return env;
}

// The SDK transport, remembering the engine pid the moment the child is spawned
// (#156). It has to be remembered: on a failed connect the SDK runs
// `void this.close()`, and StdioClientTransport.close() clears its pid
// synchronously — so by the time createCall's catch runs, `pid` is already null
// while the child may still be alive. `spawnedPid` is never cleared.
// Client.connect() awaits transport.start(), which is what makes start() the
// place to read it; tests/integration/engine-lifecycle.test.js pins that against
// the real SDK (a failed connect still reaps the engine).
function pidTracking(Transport) {
  return class PidTrackingTransport extends Transport {
    async start() {
      await super.start();
      this.spawnedPid = this.pid;
    }
  };
}

// Integration glue: spawns mobile-mcp over stdio and returns a `call`
// function shaped exactly like the one DeviceBridge expects.
//
// `projectRoot` (#236): the daemon passes its workspace root. The engine then
// runs with cwd = root, its in-project entry is passed relative to that root
// (argvPath), and so is MOBILECLI_PATH (buildEngineEnv): the engine is the
// daemon's long-lived child and `ps` shows its argv to every user on the host.
// Null keeps the absolute entry and the inherited cwd.
//
// `stderr` (#385): where the engine writes its log, an fd or 'ignore'. A
// one-shot passes the workspace log's, because its engine is the verb's own
// child. Null leaves the SDK's 'inherit': the daemon passes nothing, and its
// stderr already is daemon.log.
//
// `timeoutScale` (#387): the daemon passes the scale it records in its handle; a
// one-shot takes its environment's. The two bounds derive from it.
//
// `sdk`, `server` and `reaper` are test seams: production passes none of them.
// tests/unit/device/mobile-mcp-client-lifecycle.test.js drives this against a
// fake SDK; tests/integration/engine-lifecycle.test.js against the real SDK and
// a fixture MCP server.
async function createCall({
  device,
  engine = null,
  projectRoot = null,
  stderr = null,
  timeoutScale = resolveTimeoutScale(),
  connectTimeoutMs = scaledConnectTimeoutMs(timeoutScale),
  callTimeoutMs = oneShotCallTimeoutMs(timeoutScale),
  onEngineExit = null,
  sdk = { Client, StdioClientTransport },
  server = null,
  reaper = require('./process-reaper'),
} = {}) {
  // Resolved lazily, here, so the module still loads without mobile-mcp installed.
  // The relative entry and MOBILECLI_PATH only resolve because cwd is the same
  // projectRoot, so both come from it here.
  const entry = () => (projectRoot ? argvPath(projectRoot, resolveServerEntry()) : resolveServerEntry());
  const { command, args } = server || { command: process.execPath, args: [entry()] };
  const Transport = pidTracking(sdk.StdioClientTransport);
  const transport = new Transport({
    command,
    args,
    env: buildEngineEnv({ device, engine, projectRoot }),
    ...(projectRoot ? { cwd: projectRoot } : {}),
    ...(stderr !== null ? { stderr } : {}),
  });

  const client = new sdk.Client({ name: CLI_NAME, version: '0.1.0' }, { capabilities: {} });

  // Engine liveness (#156). The SDK fires onclose on EVERY child close — a real
  // engine death and our own close() alike — so `closing` separates the two.
  // A failed connect also sets it: that failure is reported by the throw.
  let closing = false;
  let reported = false;
  client.onclose = () => {
    if (closing || reported) return;
    reported = true;
    if (typeof onEngineExit === 'function') onEngineExit();
  };

  try {
    await client.connect(transport, { timeout: connectTimeoutMs });
  } catch (err) {
    closing = true;
    await reapEngine(transport.spawnedPid, reaper);
    throw connectError(err, connectTimeoutMs);
  }

  async function rawCall(toolName, toolArgs = {}) {
    let res;
    try {
      // undefined keeps the SDK's own result schema.
      res = await client.callTool({ name: toolName, arguments: toolArgs }, undefined, { timeout: callTimeoutMs });
    } catch (err) {
      if (!isLocalTimeout(err, callTimeoutMs)) throw err;
      const e = callTimeoutError(toolName, callTimeoutMs);
      e.cause = err;
      throw e;
    }
    return parseToolResult(res);
  }
  const { call } = makeCall({ rawCall, device });

  async function close() {
    closing = true;
    try {
      await client.close();
    } catch (_e) {
      // best-effort teardown
    }
  }

  return { call, close };
}

// The SDK's connect-failure cleanup is fire-and-forget, so the engine is
// terminated here, at once, and the error leaves createCall only once it is
// gone — nothing may outlive the failure it reports. The budget-0 check first:
// an engine that already exited (the ConnectionClosed path) is not signalled.
// group:false: the engine is not a process-group leader.
async function reapEngine(pid, reaper) {
  if (!pid) return;
  if (await reaper.waitForDeath(pid, { budgetMs: 0 })) return;
  await reaper.terminate(pid, { group: false, graceMs: ENGINE_KILL_GRACE_MS });
}

// Did the SDK's own timer for a request bounded at `timeoutMs` expire? The code
// alone does not say so: the SDK gives an error the engine SENT the engine's
// code, which can be the same number. The SDK's own timeout also carries the
// bound it applied as data. tests/integration/engine-lifecycle.test.js pins
// both against the real SDK.
function isLocalTimeout(err, timeoutMs) {
  return Boolean(err && err.code === ErrorCode.RequestTimeout && err.data && err.data.timeout === timeoutMs);
}

// A timed-out initialize becomes an error that names the bound; anything else
// (spawn ENOENT, a protocol mismatch) passes through untouched.
function connectError(err, timeoutMs) {
  if (!(err && err.code === ErrorCode.RequestTimeout)) return err;
  const e = new Error(`mobile-mcp did not finish initializing within ${timeoutMs}ms`);
  e.code = 'ENGINE_CONNECT_TIMEOUT';
  e.hint = SLOW_HOST_HINT;
  e.cause = err;
  return e;
}

// Pure orchestration over a low-level rawCall(toolName, args) => Promise<parsed>.
// Threads a concrete device id into every tool call except the discovery verb:
// the pin; else the device the call itself names (#396); else a single device
// auto-discovered lazily (cached after the first resolution). A pinned
// connection refuses a call that names another device: the verb chose its daemon
// before it connected, and a different one may have answered. Extracted from
// createCall so it is unit-testable without spawning mobile-mcp.
function makeCall({ rawCall, device = null }) {
  let resolvedPromise = null;
  function ensureDevice() {
    if (!resolvedPromise) {
      resolvedPromise = rawCall('mobile_list_available_devices', {})
        .then((listed) => resolveSingleDevice(normalizeDevices(listed))) // throws DeviceResolutionError on 0/many
        .catch((err) => {
          // A failed discovery must not wedge the cache: the next call re-lists.
          resolvedPromise = null;
          throw err;
        });
    }
    return resolvedPromise;
  }
  async function call(toolName, args = {}) {
    if (toolName === 'mobile_list_available_devices') {
      return rawCall(toolName, args);
    }
    const named = args.device;
    if (device != null && named != null && named !== device) {
      throw new Error(`this device connection is pinned to ${device}, not ${named}; nothing was sent to either device`);
    }
    const chosen = device ?? named;
    // The auto-resolved device can go stale (disconnected, a new one appears);
    // the cached id then fails every call with `Device "X" not found` until the
    // daemon restarts. Retry ONCE by busting the cache and re-resolving — but
    // only for an auto-resolved device (nothing chosen): a device the user
    // pinned or named must never silently be switched.
    let retried = false;
    for (;;) {
      const deviceId = chosen ?? (await ensureDevice());
      try {
        return await rawCall(toolName, injectDeviceArg(toolName, args, deviceId));
      } catch (err) {
        const staleAutoResolved =
          chosen == null && !retried && /Device .+ not found/i.test(err && err.message);
        if (!staleAutoResolved) throw err;
        retried = true;
        resolvedPromise = null;
      }
    }
  }
  return { call };
}

// Collect the text content blocks from an MCP tool result into one string.
function textContent(res) {
  const content = res && res.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n');
}

// mobile-mcp returns *recoverable* failures (its `ActionableError`) as ordinary
// text content WITHOUT the `isError` flag, appending this sentinel so an agent
// reads the hint and retries. We must treat those as failures too, otherwise
// the error text gets laundered into a successful `{ok:true}` envelope.
const MOBILE_MCP_ACTIONABLE_SUFFIX = '. Please fix the issue and try again.';

// mobile-mcp returns its payload as text content that is itself JSON.
// Parse defensively: prefer JSON text content, fall back to raw text/struct.
function parseToolResult(res) {
  if (!res) return null;

  // `isError` covers "real exceptions"; the sentinel covers ActionableError.
  // Surface both so device verbs fail honestly instead of reporting ok:true.
  if (res.isError) {
    throw new Error(textContent(res) || 'mobile-mcp tool call failed');
  }

  if (res.structuredContent !== undefined) return res.structuredContent;

  const content = res.content;
  if (Array.isArray(content)) {
    const texts = content
      .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text);
    for (const t of texts) {
      try {
        return JSON.parse(t);
      } catch (_e) {
        // not JSON; keep looking, fall through to raw join
      }
    }
    if (texts.length) {
      const joined = texts.join('\n');
      if (joined.endsWith(MOBILE_MCP_ACTIONABLE_SUFFIX)) {
        throw new Error(joined);
      }
      return joined;
    }
  }
  return res;
}

// resolveServerEntry is exported so tests/integration/mobile-mcp-contract.test.js
// spawns the pinned engine by the exact path production does, not a copy of it.
module.exports = {
  createCall,
  makeCall,
  parseToolResult,
  resolveServerEntry,
  CONNECT_TIMEOUT_MS,
  ONE_SHOT_CALL_TIMEOUT_MS,
  scaledConnectTimeoutMs,
  oneShotCallTimeoutMs,
  ENGINE_REAP_MAX_MS,
  buildEngineEnv,
};
