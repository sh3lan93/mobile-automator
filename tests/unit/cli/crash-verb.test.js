'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleCrashList, handleCrashGet, buildProgram, toEnvelope } = require('../../../src/cli');
const sessionPaths = require('../../../src/device/session-paths');
const { CANARY, tmpDir, snapshot } = require('../../helpers/workspace-safety');

const CRASHES = [
  { id: 'r-old', process: 'com.acme.app', timestamp: '2026-09-01T09:00:00.000Z' },
  { id: 'r-new', process: 'com.acme.app', timestamp: '2026-09-05T10:30:00.000Z' },
  { id: 'r-undated', process: 'com.acme.app', timestamp: null },
];

const bridgeReturning = (crashes) => ({ listCrashes: async () => crashes });

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-crash-verb-'));
}

describe('handleCrashList', () => {
  it('reports every crash when no watermark applies', async () => {
    const r = await handleCrashList({ deviceBridge: bridgeReturning(CRASHES), projectRoot: tmpRoot() });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.ok).toBe(true);
    expect(r.envelope.data.count).toBe(3);
    expect(r.envelope.data.since).toBeNull();
    expect(r.envelope.data.crashes.map((c) => c.id)).toEqual(['r-old', 'r-new', 'r-undated']);
  });

  it('scopes to --since and reports undated reports separately rather than dropping them', async () => {
    const r = await handleCrashList(
      { deviceBridge: bridgeReturning(CRASHES), projectRoot: tmpRoot() },
      { since: '2026-09-05T00:00:00.000Z' }
    );
    expect(r.envelope.data.crashes.map((c) => c.id)).toEqual(['r-new']);
    expect(r.envelope.data.since).toBe('2026-09-05T00:00:00.000Z');
    // Neither claimed as in-window nor silently discarded.
    expect(r.envelope.data.unattributed).toBe(1);
  });

  it('rejects an unparseable --since instead of silently listing everything', async () => {
    const r = await handleCrashList(
      { deviceBridge: bridgeReturning(CRASHES), projectRoot: tmpRoot() },
      { since: 'yesterday' }
    );
    expect(r.exitKind).toBe('invalid_input');
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error.message).toMatch(/since/i);
  });

  it('fails loudly when the engine cannot look — never ok:true with an empty list', async () => {
    const bridge = {
      listCrashes: async () => {
        throw new Error('mobilecli is not available or not working properly');
      },
    };
    const r = await handleCrashList({ deviceBridge: bridge, projectRoot: tmpRoot() });
    expect(r.exitKind).toBe('device');
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error.kind).toBe('device');
    expect(r.envelope.error.message).toMatch(/mobilecli is not available/);
    expect(r.envelope.hint).toMatch(/glight devices/);
    // The hint must not teach the engine's vocabulary to the user.
    expect(r.envelope.hint).not.toMatch(/mobile_/);
  });

  it('surfaces the bridge hint when an iOS simulator\'s empty list cannot be trusted (mobilecli#539)', async () => {
    const { DeviceBridge } = require('../../../src/device/bridge');
    const deviceBridge = new DeviceBridge({
      device: 'sim-1',
      call: async (tool) =>
        tool === 'mobile_list_crashes'
          ? []
          : { devices: [{ id: 'sim-1', name: 'iPhone 15', platform: 'ios', type: 'simulator', state: 'online' }] },
    });
    const r = await handleCrashList({ deviceBridge, projectRoot: tmpRoot() });
    expect(r.exitKind).toBe('device');
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error.kind).toBe('device');
    expect(r.envelope.error.message).toMatch(/iOS simulator/);
    expect(r.envelope.hint).toContain('mobilecli/issues/539');
    expect(r.envelope.hint).not.toMatch(/mobile_/);
  });

  it('surfaces the engine-switch hint when the engine\'s crash tool cannot find the device (#423)', async () => {
    const { CrashListUnavailableError } = require('../../../src/device/crash-model');
    const bridge = {
      listCrashes: async () => {
        throw new CrashListUnavailableError('emulator-5554', 'device not found: emulator-5554');
      },
    };
    const r = await handleCrashList({ deviceBridge: bridge, projectRoot: tmpRoot() });
    expect(r.exitKind).toBe('device');
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error.kind).toBe('device');
    expect(r.envelope.hint).toContain('glight config set engine mobilecli');
    expect(r.envelope.hint).not.toMatch(/mobile_/);
  });

  it('reports an honest empty list when the device genuinely has none', async () => {
    const r = await handleCrashList({ deviceBridge: bridgeReturning([]), projectRoot: tmpRoot() });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data).toEqual({ crashes: [], count: 0, since: null, unattributed: 0 });
  });
});

describe('handleCrashGet', () => {
  const REPORT = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join('\n');
  const bridge = { getCrash: async () => REPORT };

  it('returns a bounded head by default and says so', async () => {
    const r = await handleCrashGet({ deviceBridge: bridge }, 'r1');
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.crash_id).toBe('r1');
    expect(r.envelope.data.truncated).toBe(true);
    expect(r.envelope.data.report.split('\n')).toHaveLength(200);
    expect(r.envelope.data.report.startsWith('line 1')).toBe(true);
  });

  it('honours --full', async () => {
    const r = await handleCrashGet({ deviceBridge: bridge }, 'r1', { full: true });
    expect(r.envelope.data.truncated).toBe(false);
    expect(r.envelope.data.report.split('\n')).toHaveLength(300);
  });

  it('marks a short report untruncated', async () => {
    const r = await handleCrashGet({ deviceBridge: { getCrash: async () => 'boom' } }, 'r1');
    expect(r.envelope.data.truncated).toBe(false);
    expect(r.envelope.data.report).toBe('boom');
  });

  it('--out writes the FULL report to disk and returns the path, not the bytes', async () => {
    const root = tmpRoot();
    const dest = path.join(root, 'crash.txt');
    const r = await handleCrashGet({ deviceBridge: bridge, projectRoot: root, cwd: root }, 'r1', { out: dest });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.path).toBe(dest);
    expect(r.envelope.data).not.toHaveProperty('report');
    expect(fs.readFileSync(dest, 'utf8').split('\n')).toHaveLength(300);
  });

  it('reports an unwritable --out as an environment failure, not a device one', async () => {
    const root = tmpRoot();
    const r = await handleCrashGet({ deviceBridge: bridge, projectRoot: root, cwd: root }, 'r1', {
      out: path.join(root, 'no', 'such', 'dir', 'crash.txt'),
    });
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.error.kind).toBe('environment');
    expect(r.envelope.error.message).toMatch(/^could not write the crash report to /);
    expect(r.envelope.hint).toBe('Check the directory exists and is writable.');
  });

  it('propagates an engine failure as a device failure', async () => {
    const failing = {
      getCrash: async () => {
        throw new Error('crash report r1 not found');
      },
    };
    const r = await handleCrashGet({ deviceBridge: failing }, 'r1');
    expect(r.exitKind).toBe('device');
    expect(r.envelope.error.message).toMatch(/not found/);
  });
});

// #371: the id reaches the engine, which reads an iOS-simulator report by that
// name from a directory; an id that is not one report name is refused before
// any device call or file write.
describe('handleCrashGet when the engine\'s crash tool cannot find the device (#423)', () => {
  it('fails `device` with the engine-switch hint', async () => {
    const { CrashListUnavailableError } = require('../../../src/device/crash-model');
    const bridge = {
      getCrash: async () => {
        throw new CrashListUnavailableError('emulator-5554', 'device not found: emulator-5554');
      },
    };
    const r = await handleCrashGet({ deviceBridge: bridge }, 'r1');
    expect(r.exitKind).toBe('device');
    expect(r.envelope.error.kind).toBe('device');
    expect(r.envelope.hint).toContain('glight config set engine mobilecli');
  });
});

describe('handleCrashGet refuses an id that is not a report name (#371)', () => {
  function spyBridge() {
    const calls = [];
    return { calls, getCrash: async (id) => { calls.push(id); return 'report'; } };
  }

  it.each([['../../etc/passwd'], ['/abs'], ['..'], ['-x'], ['']])('%p', async (id) => {
    const bridge = spyBridge();
    const r = await handleCrashGet({ deviceBridge: bridge }, id);
    expect(r.exitKind).toBe('invalid_input');
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error.kind).toBe('invalid_input');
    expect(r.envelope.error.message).toMatch(/is not a report name/);
    expect(r.envelope.hint).toMatch(/glight crash list/);
    expect(bridge.calls).toEqual([]);
  });

  it('refuses before --out is touched: no device call, no file', async () => {
    const root = tmpRoot();
    const dest = path.join(root, 'crash.txt');
    const bridge = spyBridge();
    const r = await handleCrashGet({ deviceBridge: bridge, projectRoot: root, cwd: root }, 'a/b', { out: dest });
    expect(r.exitKind).toBe('invalid_input');
    expect(bridge.calls).toEqual([]);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('never puts a raw control character in the message', async () => {
    const bridge = spyBridge();
    const r = await handleCrashGet({ deviceBridge: bridge }, 'a\u001b[2J\n\u007f\u009bb');
    expect(r.exitKind).toBe('invalid_input');
    // eslint-disable-next-line no-control-regex
    expect(r.envelope.error.message).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(bridge.calls).toEqual([]);
  });
});

// #347: --out is a path the user (or an agent) chose, and the checkout is
// untrusted: a cloned repo can commit a link anywhere in it. Outside the
// workspace the report may land only where the engine lets itself write (the
// project, the OS temp directory and, on macOS, /tmp), checked before the
// device is asked; inside it the workspace rules apply. Either way the leaf is
// opened O_NOFOLLOW, a hard link refused, and the truncate deferred until the
// checks pass. These are the handler's cases (refused before the device is
// asked, the write, the envelope); which directories are roots (home, /tmp,
// the temp dir) is tested on the module, tests/unit/workspace/output-roots.test.js.
describe('handleCrashGet --out confinement (#347)', () => {
  const REPORT = 'FATAL EXCEPTION: main\n  at com.acme.Boom.run(Boom.java:1)';

  // A project one level below its own temp dir (so `..` stays in a temp dir),
  // an outside dir holding the canary, and the temp and home dirs the handler
  // is told about: four different places.
  function setup() {
    const base = tmpDir('glight-crash-out-');
    const root = path.join(base, 'project');
    const ws = path.join(root, '.mobile-automator');
    fs.mkdirSync(ws, { recursive: true });
    const outside = tmpDir('glight-crash-outside-');
    fs.writeFileSync(path.join(outside, 'target.txt'), CANARY);
    const tmp = tmpDir('glight-crash-tmp-');
    const home = tmpDir('glight-crash-home-');
    return { base, root, ws, outside, tmp, home };
  }

  async function getWith({ root, tmp, home }, out, { cwd = root } = {}) {
    const asked = [];
    const deviceBridge = {
      getCrash: async (id) => {
        asked.push(id);
        return REPORT;
      },
    };
    // A refusal is thrown to the envelope boundary, as the verb's wrapper
    // sees it: map it there.
    const r = await handleCrashGet(
      { deviceBridge, projectRoot: root, cwd, outRootsHost: { tmpdir: () => tmp, platform: 'linux', homedir: () => home } },
      'r1',
      { out }
    ).catch(toEnvelope);
    return { r, asked };
  }

  function expectRefused(r, message) {
    expect(r.exitKind).toBe('environment');
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.error.kind).toBe('environment');
    expect(r.envelope.error.message).toMatch(message);
    // The refusal's own hint, never the generic filesystem one.
    expect(r.envelope.hint).not.toBe('Check the directory exists and is writable.');
    expect(r.envelope.hint).toEqual(expect.any(String));
    expect(JSON.stringify(r)).not.toContain(CANARY);
  }

  it('--out ../outside.txt outside the project and the temp dir is invalid_input, before the device is asked', async () => {
    const s = setup();
    const before = snapshot(s.base);

    const { r, asked } = await getWith(s, '../outside.txt');

    expect(r.exitKind).toBe('invalid_input');
    expect(r.envelope.error.kind).toBe('invalid_input');
    expect(r.envelope.error.message).toContain(path.join(s.base, 'outside.txt'));
    expect(r.envelope.hint).toContain(s.root);
    expect(r.envelope.hint).toContain(s.tmp);
    expect(asked).toEqual([]);
    expect(fs.existsSync(path.join(s.base, 'outside.txt'))).toBe(false);
    expect(snapshot(s.base)).toEqual(before);
  });

  // The leaf is checked by the write's own open (O_NOFOLLOW), the one place
  // that checks it: after the device call, before a byte is written.
  it('--out .mobile-automator/crash.txt that links to an outside file is refused at the write, the file unchanged', async () => {
    const s = setup();
    fs.symlinkSync(path.join(s.outside, 'target.txt'), path.join(s.ws, 'crash.txt'));
    const before = snapshot(s.outside);

    const { r, asked } = await getWith(s, '.mobile-automator/crash.txt');

    expectRefused(r, /^Refusing to use workspace path /);
    expect(asked).toEqual(['r1']);
    expect(r.envelope.error.message).toContain(path.join(s.ws, 'crash.txt'));
    expect(fs.readFileSync(path.join(s.outside, 'target.txt'), 'utf8')).toBe(CANARY);
    expect(snapshot(s.outside)).toEqual(before);
  });

  it('a dangling link in the workspace is refused and its target never created', async () => {
    const s = setup();
    fs.symlinkSync(path.join(s.outside, 'new.txt'), path.join(s.ws, 'crash.txt'));
    const before = snapshot(s.outside);

    const { r } = await getWith(s, '.mobile-automator/crash.txt');

    expectRefused(r, /^Refusing to use workspace path /);
    expect(fs.existsSync(path.join(s.outside, 'new.txt'))).toBe(false);
    expect(snapshot(s.outside)).toEqual(before);
  });

  it('a symlinked workspace directory on the way (.mobile-automator/reports -> outside) is refused before the device is asked', async () => {
    const s = setup();
    fs.symlinkSync(s.outside, path.join(s.ws, 'reports'));
    const before = snapshot(s.outside);

    const { r, asked } = await getWith(s, '.mobile-automator/reports/crash.txt');

    expectRefused(r, /^Refusing to use workspace path /);
    // Refused at target time: a planted link costs no device work.
    expect(asked).toEqual([]);
    expect(r.envelope.error.message).toContain(path.join(s.ws, 'reports'));
    expect(snapshot(s.outside)).toEqual(before);
  });

  it('a project-root leaf that is a symlink is refused as a path', async () => {
    const s = setup();
    fs.symlinkSync(path.join(s.outside, 'target.txt'), path.join(s.root, 'crash.txt'));
    const before = snapshot(s.outside);

    const { r } = await getWith(s, 'crash.txt');

    expectRefused(r, /^Refusing to use path /);
    expect(r.envelope.error.message).toContain(path.join(s.root, 'crash.txt'));
    expect(snapshot(s.outside)).toEqual(before);
  });

  it('a project-root leaf hard-linked to an outside file is refused, and the outside file is not emptied', async () => {
    const s = setup();
    fs.linkSync(path.join(s.outside, 'target.txt'), path.join(s.root, 'crash.txt'));
    const before = snapshot(s.outside);

    const { r } = await getWith(s, 'crash.txt');

    expectRefused(r, /^Refusing to use path .*\(hardlink\)\.$/);
    expect(fs.readFileSync(path.join(s.outside, 'target.txt'), 'utf8')).toBe(CANARY);
    expect(snapshot(s.outside)).toEqual(before);
  });

  it('a path in the temp dir is written whole; data.path is the --out as given', async () => {
    const s = setup();
    const out = path.join(s.tmp, 'crash.txt');

    const { r, asked } = await getWith(s, out);

    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data).toEqual({ crash_id: 'r1', path: out, truncated: false });
    expect(asked).toEqual(['r1']);
    expect(fs.readFileSync(out, 'utf8')).toBe(REPORT);
  });

  it('an existing regular file is overwritten, not appended to', async () => {
    const s = setup();
    const out = path.join(s.tmp, 'crash.txt');
    fs.writeFileSync(out, 'x'.repeat(REPORT.length * 3));

    const { r } = await getWith(s, out);

    expect(r.exitKind).toBe('ok');
    expect(fs.readFileSync(out, 'utf8')).toBe(REPORT);
  });

  it('a relative --out resolves against cwd, and data.path keeps it as given', async () => {
    const s = setup();
    const sub = path.join(s.root, 'sub');
    fs.mkdirSync(sub);

    const { r } = await getWith(s, 'crash.txt', { cwd: sub });

    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.path).toBe('crash.txt');
    expect(fs.readFileSync(path.join(sub, 'crash.txt'), 'utf8')).toBe(REPORT);
  });

  // The pre-check walks the workspace directories without creating any: a
  // failed device call leaves nothing behind.
  it('a failed getCrash with --out in a new workspace subdirectory leaves no directory behind', async () => {
    const s = setup();
    const deviceBridge = {
      getCrash: async () => {
        throw new Error('crash report r1 not found');
      },
    };

    const r = await handleCrashGet(
      { deviceBridge, projectRoot: s.root, cwd: s.root },
      'r1',
      { out: '.mobile-automator/new/dir/x.txt' }
    ).catch(toEnvelope);

    expect(r.exitKind).toBe('device');
    expect(fs.existsSync(path.join(s.ws, 'new'))).toBe(false);
  });

  it('a clean workspace path is written, its missing directories created', async () => {
    const s = setup();

    const { r } = await getWith(s, '.mobile-automator/crashes/r1.txt');

    expect(r.exitKind).toBe('ok');
    expect(fs.readFileSync(path.join(s.ws, 'crashes', 'r1.txt'), 'utf8')).toBe(REPORT);
  });

});

describe('registration', () => {
  it('registers `crash list` and `crash get`', () => {
    const cmd = buildProgram().commands.find((c) => c.name() === 'crash');
    expect(cmd).toBeDefined();
    expect(cmd.commands.map((c) => c.name()).sort()).toEqual(['get', 'list']);
  });

  it('includes `add-crash` in `result`\'s subcommand list', () => {
    const resultCmd = buildProgram().commands.find((c) => c.name() === 'result');
    expect(resultCmd.commands.map((c) => c.name())).toContain('add-crash');
  });
});

// `crash list`/`crash get` are registered under one commander subcommand, so
// they collapse to the single verb name `crash` — the same mechanism that
// collapses `config get/set` to `config`. That means a failing `crash get`
// goes through connectBridge's post-fn probeCrashes() hook exactly like any
// other device verb, unless `crash` is in PROBE_EXEMPT_VERBS. This exercises
// that through the real program, not just handleCrashGet in isolation —
// handleCrashGet alone can't see connectBridge's probe wiring.
describe('interaction with the failure-path crash probe', () => {
  function writeHandle(root, handle) {
    fs.mkdirSync(sessionPaths.sessionDir(root), { recursive: true });
    fs.writeFileSync(sessionPaths.handlePath(root), JSON.stringify(handle));
  }

  it('does not re-probe crashes on its own failure — no double listCrashes call, no stapled hint', async () => {
    const root = tmpRoot();
    writeHandle(root, { started_at: '2026-09-05T10:00:00.000Z' });
    const listCrashesCalls = [];
    const RECENT_CRASH = { id: 'c1', process: 'com.acme.app', timestamp: '2026-09-05T10:30:00.000Z' };

    const deviceBridgeFactory = async () => ({
      bridge: {
        getCrash: async () => {
          throw new Error('crash report c-bad-id not found');
        },
        listCrashes: async () => {
          listCrashesCalls.push(true);
          return [RECENT_CRASH];
        },
      },
      close: async () => {},
    });
    const emitted = [];

    await buildProgram({
      projectRoot: root,
      deviceBridgeFactory,
      emit: (r) => emitted.push(r),
    }).parseAsync(['node', 'glight', 'crash', 'get', 'c-bad-id']);

    expect(listCrashesCalls).toHaveLength(0);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].envelope.error.message).toBe('crash report c-bad-id not found');
    expect(emitted[0].envelope.data).toBeUndefined();
    expect(emitted[0].envelope.hint).not.toMatch(/crashed during this session/);
  });
});
