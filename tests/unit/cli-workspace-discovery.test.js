'use strict';

// buildProgram's workspace wiring (#188), in-process: which verbs require a
// discovered workspace, which tolerate its absence, and where the creating
// verbs write. The spawned end-to-end reproduction lives in
// tests/integration/cli-workspace-discovery.test.js.

const os = require('os');
const fs = require('fs');
const path = require('path');

const { buildProgram } = require('../../src/cli');
const { UnsafePathError } = require('../../src/workspace/safe-fs');

function tmpDir() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-cli-ws-')));
}

// Emitters double: captures both the envelope path and the raw-content path
// (guide/schema/bootstrap/memory show) without ending the test process.
function captureEmitters() {
  const calls = [];
  return {
    calls,
    emitters: {
      emit: (r) => calls.push(r),
      emitRaw: (raw, exitKind) => calls.push({ raw, exitKind }),
      finish: () => {},
      setVerb: () => {},
      setRunId: () => {},
      setSessionId: () => {},
      getRunId: () => null,
      getVerb: () => null,
    },
  };
}

async function runIn({ workspace, cwd }, ...argv) {
  const { calls, emitters } = captureEmitters();
  await buildProgram({ workspace, cwd, emitters }).parseAsync(['node', 'glight', ...argv]);
  return calls;
}

describe('buildProgram workspace wiring (#188)', () => {
  describe('no workspace discovered', () => {
    let cwd;
    let workspace;

    beforeEach(() => {
      cwd = tmpDir();
      workspace = { kind: 'none', searched: [cwd, path.dirname(cwd)] };
    });

    test.each([
      [['config', 'get', 'mode']],
      [['config', 'set', 'app_id', 'x']],
      [['memory', 'show']],
      [['memory', 'add', 'x', '--kind', 'preferences']],
      [['memory', 'forget', '--kind', 'preferences', '--match', 'x']],
      [['result', 'add-step', '--run-id', 'r1', '--step-id', 's', '--status', 'pass']],
      [['result', 'add-assertion', '--run-id', 'r1', '--step-id', 's', '--type', 'element_visible', '--pass', 'true']],
      [['result', 'add-crash', '--run-id', 'r1', '--crash-id', 'c1']],
      [['result', 'finalize', '--run-id', 'r1']],
      [['session', 'start']],
      [['devices', 'use', 'emulator-5554']],
    ])('%j fails environment with the searched paths in the hint', async (argv) => {
      const calls = await runIn({ workspace, cwd }, ...argv);
      expect(calls).toHaveLength(1);
      expect(calls[0].exitKind).toBe('environment');
      expect(calls[0].envelope.ok).toBe(false);
      expect(calls[0].envelope.error.kind).toBe('environment');
      expect(calls[0].envelope.hint).toContain(cwd);
      expect(fs.existsSync(path.join(cwd, '.glight'))).toBe(false);
    });

    test('guide is tolerant: raw content, no failure', async () => {
      const calls = await runIn({ workspace, cwd }, 'guide', 'execute');
      expect(calls).toHaveLength(1);
      expect(calls[0].exitKind).toBe('ok');
      expect(typeof calls[0].raw).toBe('string');
      expect(calls[0].raw.length).toBeGreaterThan(0);
    });

    // The daemon is a per-workspace artifact; with no workspace there is
    // nowhere legitimate to put its .session/ tree, so the connection seam
    // must be told not to autostart one (the verb connects one-shot instead).
    // assert gets the discovered root, never cwd: a reference comparison with
    // no workspace has nowhere legitimate to write its screenshots.
    test('assert screenshot_match fails environment instead of writing under cwd', async () => {
      const { calls, emitters } = captureEmitters();
      await buildProgram({
        workspace,
        cwd,
        emitters,
        deviceBridgeFactory: async () => ({ bridge: {}, close: async () => {} }),
      }).parseAsync(['node', 'glight', 'assert', 'screenshot_match', '--reference', 'r.png', '--device', 'emulator-5554']);
      expect(calls).toHaveLength(1);
      expect(calls[0].exitKind).toBe('environment');
      expect(calls[0].envelope.error.message).toMatch(/needs a workspace/);
      expect(fs.existsSync(path.join(cwd, '.glight'))).toBe(false);
    });

    test('device verbs never autostart a daemon: connectBridge passes autostart:false', async () => {
      const factoryArgs = [];
      const { calls, emitters } = captureEmitters();
      await buildProgram({
        workspace,
        cwd,
        emitters,
        deviceBridgeFactory: async (args) => {
          factoryArgs.push(args);
          return { bridge: { listDevices: async () => [] }, close: async () => {} };
        },
      }).parseAsync(['node', 'glight', 'devices']);
      expect(factoryArgs).toEqual([{ device: null, projectRoot: cwd, autostart: false }]);
      expect(calls[0].envelope.ok).toBe(true);
      expect(fs.existsSync(path.join(cwd, '.glight'))).toBe(false);
    });

    test('setup scaffolds in cwd with no ancestor hint', async () => {
      const calls = await runIn({ workspace, cwd }, 'setup');
      expect(calls[0].envelope.ok).toBe(true);
      expect(calls[0].envelope.hint).toBeUndefined();
      expect(fs.existsSync(path.join(cwd, '.glight', 'config.json'))).toBe(true);
    });
  });

  // The three refusal outcomes, injected so only buildProgram's switch on `kind`
  // can satisfy these: cwd holds no workspace, so a gate that let either kind
  // through would read config from cwd and answer ok:true.
  describe.each([
    ['unsafe', (cwd) => ({
      kind: 'unsafe',
      refusal: new UnsafePathError(path.join(path.dirname(cwd), '.glight'), 'symlink'),
      searched: [cwd, path.dirname(cwd)],
    }), /\(symlink\)/],
    ['legacy', (cwd) => ({ kind: 'legacy', dir: path.dirname(cwd), searched: [cwd, path.dirname(cwd)] }), /legacy workspace/],
    ['previous', (cwd) => ({ kind: 'previous', dir: path.dirname(cwd), searched: [cwd, path.dirname(cwd)] }), /1\.x workspace/],
  ])('discovery reports %s', (_kind, make, message) => {
    let cwd;
    let workspace;

    beforeEach(() => {
      cwd = tmpDir();
      workspace = make(cwd);
    });

    test('a gated verb fails environment with that outcome\'s failure', async () => {
      const calls = await runIn({ workspace, cwd }, 'config', 'get', 'mode');
      expect(calls).toHaveLength(1);
      expect(calls[0].exitKind).toBe('environment');
      expect(calls[0].envelope.error.message).toMatch(message);
      expect(fs.existsSync(path.join(cwd, '.glight'))).toBe(false);
    });

    test('a tolerant device verb runs one-shot against cwd: no autostart', async () => {
      const factoryArgs = [];
      const { emitters } = captureEmitters();
      await buildProgram({
        workspace,
        cwd,
        emitters,
        deviceBridgeFactory: async (args) => {
          factoryArgs.push(args);
          return { bridge: { listDevices: async () => [] }, close: async () => {} };
        },
      }).parseAsync(['node', 'glight', 'devices']);
      expect(factoryArgs).toEqual([{ device: null, projectRoot: cwd, autostart: false }]);
    });

    test('setup refuses and scaffolds nothing', async () => {
      const calls = await runIn({ workspace, cwd }, 'setup');
      expect(calls[0].exitKind).toBe('environment');
      expect(calls[0].envelope.error.message).toMatch(message);
      expect(fs.existsSync(path.join(cwd, '.glight'))).toBe(false);
    });
  });

  describe('workspace discovered in an ancestor', () => {
    let root;
    let sub;
    let workspace;

    beforeEach(() => {
      root = tmpDir();
      fs.mkdirSync(path.join(root, '.glight'));
      fs.writeFileSync(path.join(root, '.glight', 'config.json'), '{"mode":"platform-agnostic"}\n');
      sub = path.join(root, 'pkg');
      fs.mkdirSync(sub);
      workspace = { kind: 'found', root, searched: [sub, root] };
    });

    test('config get reads the ancestor workspace', async () => {
      const calls = await runIn({ workspace, cwd: sub }, 'config', 'get', 'mode');
      expect(calls[0].envelope).toMatchObject({ ok: true, data: { value: 'platform-agnostic' } });
    });

    test('device verbs autostart the daemon inside the discovered workspace', async () => {
      const factoryArgs = [];
      const { emitters } = captureEmitters();
      await buildProgram({
        workspace,
        cwd: sub,
        emitters,
        deviceBridgeFactory: async (args) => {
          factoryArgs.push(args);
          return { bridge: { listDevices: async () => [] }, close: async () => {} };
        },
      }).parseAsync(['node', 'glight', 'devices']);
      expect(factoryArgs).toEqual([{ device: null, projectRoot: root, autostart: true }]);
    });

    test('setup creates a nested workspace in cwd and hints at the ancestor', async () => {
      const calls = await runIn({ workspace, cwd: sub }, 'setup');
      expect(calls[0].exitKind).toBe('ok');
      expect(calls[0].envelope.ok).toBe(true);
      expect(calls[0].envelope.hint).toContain(root);
      expect(fs.existsSync(path.join(sub, '.glight', 'config.json'))).toBe(true);
    });

    test('setup in the workspace root itself carries no ancestor hint', async () => {
      const calls = await runIn({ workspace: { kind: 'found', root, searched: [root] }, cwd: root }, 'setup');
      expect(calls[0].envelope.ok).toBe(true);
      expect(calls[0].envelope.hint).toBeUndefined();
    });
  });
});
