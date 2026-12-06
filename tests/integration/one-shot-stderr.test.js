'use strict';

// #385: a one-shot connection's engine is a direct child of the verb, so with
// the MCP SDK's default ('inherit') its log landed on the verb's stderr. These
// run in a child process because the thing under test is the real fd 2.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { logFilePath } = require('../../src/device/session-paths');

jest.setTimeout(60000);

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'glight.js');
const FIXTURE = path.join(REPO_ROOT, 'tests', 'fixtures', 'mcp-fixture-server.js');
const ENGINE_LINE = 'glight-fixture: engine log line';

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-oneshot-')));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

// A one-shot through the real resolveDeviceConnection, createCall and SDK. Only
// the engine binary (the fixture) and the daemon spawn (fails) are replaced.
const DRIVER = `
  const { resolveDeviceConnection } = require('./src/device/resolve-connection');
  const { createCall } = require('./src/device/mobile-mcp-client');
  const [root, fixture] = process.argv.slice(1);
  (async () => {
    const { source, close } = await resolveDeviceConnection({
      projectRoot: root,
      client: { isAlive: async () => false, tryConnect: async () => null },
      spawn: { spawnDaemon: async () => false },
      createCall: (opts) => createCall({ ...opts, server: { command: process.execPath, args: [fixture, 'noisy'] } }),
    });
    await close();
    console.log(source);
  })().catch((err) => { console.error(err); process.exit(1); });
`;

test('the engine of a one-shot logs to daemon.log, not to the verb stderr', () => {
  const r = spawnSync(process.execPath, ['-e', DRIVER, root, FIXTURE], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env },
    timeout: 30000,
  });
  expect(r.stderr).not.toContain(ENGINE_LINE);
  expect(r.stdout).toBe('oneshot\n');
  expect(r.status).toBe(0);
  const log = fs.readFileSync(logFilePath(root), 'utf8');
  expect(log).toMatch(new RegExp(`^\\n=== glight one-shot \\S+ pid=${r.pid} ===\\n${ENGINE_LINE}\\n$`));
});

// The real CLI and the real pinned engine, with no workspace. LOG_FILE is
// mobile-mcp's own setting: it logs there as well as to stderr, so it shows the
// engine started and logged these lines whether or not this host has any device
// tooling. Without it, an engine that never ran would pass this test.
test('glight devices with no workspace keeps the engine log off stderr', () => {
  const engineLog = path.join(root, 'engine.log');
  const cwd = path.join(root, 'cwd');
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true }); // stops discovery here
  const r = spawnSync(process.execPath, [CLI, 'devices'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, LOG_FILE: engineLog, MOBILEMCP_DISABLE_TELEMETRY: '1', GLIGHT_TELEMETRY: '0' },
    timeout: 45000,
  });
  const logged = fs.readFileSync(engineLog, 'utf8');
  for (const line of ['running on stdio', 'Invoking mobile_list_available_devices']) {
    expect(logged).toContain(line);
    expect(r.stderr).not.toContain(line);
  }
  expect(r.stdout.trim().split('\n')).toHaveLength(1);
  expect(JSON.parse(r.stdout)).toHaveProperty('schema_version');
  expect(fs.readdirSync(cwd)).toEqual(['.git']);
});
