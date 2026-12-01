'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');

const { captureOnFailure, isCapturable } = require('../../../src/observe/failure-capture');
const { tmpDir, snapshot } = require('../../helpers/workspace-safety');

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-failcap-'));
  fs.mkdirSync(path.join(root, '.mobile-automator'), { recursive: true });
  return root;
}

function traceEvents(root, runId) {
  const file = path.join(root, '.mobile-automator', '.logs', `run-${runId}.ndjson`);
  return fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];
}

const ENV = { MAUTO_LOG_LEVEL: 'info' };

const failing = (kind) => ({
  envelope: { ok: false, error: { kind, message: 'element not found' } },
  exitKind: kind,
});
const passing = () => ({ envelope: { ok: true, data: {} }, exitKind: 'ok' });

function fakeBridge() {
  const calls = [];
  return {
    calls,
    async screenshot(dest) {
      calls.push(dest);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, 'PNG');
      return dest;
    },
  };
}

describe('screenshot on device failure', () => {
  it('captures on a device failure and records the path in the trace', async () => {
    const root = workspace();
    const bridge = fakeBridge();

    const shot = await captureOnFailure({
      bridge, result: failing('device'), projectRoot: root, runId: 'smoke', verb: 'tap', env: ENV,
    });

    expect(shot).toBeTruthy();
    expect(fs.existsSync(shot)).toBe(true);
    // Under screenshots/, which .mobile-automator/.gitignore covers.
    expect(shot.startsWith(path.join(root, '.mobile-automator', 'screenshots', 'smoke'))).toBe(true);

    const events = traceEvents(root, 'smoke');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event: 'screenshot.on_failure', verb: 'tap', run_id: 'smoke', error_kind: 'device', path: shot,
    });
  });

  // A timed-out call may have PARTIALLY executed — session-client says so in
  // its own hint — so the screen is the only way to learn what happened. It is
  // arguably the more valuable of the two kinds.
  it('captures on a timeout too', async () => {
    const root = workspace();
    const shot = await captureOnFailure({
      bridge: fakeBridge(), result: failing('timeout'), projectRoot: root, runId: 'smoke', verb: 'type', env: ENV,
    });
    expect(shot).toBeTruthy();
    expect(traceEvents(root, 'smoke')[0].error_kind).toBe('timeout');
  });

  it('captures nothing on success, invalid_input or internal', async () => {
    const root = workspace();
    for (const result of [passing(), failing('invalid_input'), failing('internal')]) {
      const bridge = fakeBridge();
      const shot = await captureOnFailure({
        bridge, result, projectRoot: root, runId: 'smoke', verb: 'tap', env: ENV,
      });
      expect(shot).toBeNull();
      expect(bridge.calls).toEqual([]);
    }
    expect(traceEvents(root, 'smoke')).toEqual([]);
  });

  // test_failed / incomplete are outcomes, not faults: the device answered and
  // the app failed, and the evidence is the step's own screenshot. A second
  // capture would duplicate it. Pinned so "capture every non-ok" fails here.
  it('captures nothing on a test outcome (test_failed, incomplete)', async () => {
    const root = workspace();
    for (const kind of ['test_failed', 'incomplete']) {
      expect(isCapturable(failing(kind))).toBe(false);
      const bridge = fakeBridge();
      const shot = await captureOnFailure({
        bridge, result: failing(kind), projectRoot: root, runId: 'smoke', verb: 'assert', env: ENV,
      });
      expect(shot).toBeNull();
      expect(bridge.calls).toEqual([]);
    }
    expect(traceEvents(root, 'smoke')).toEqual([]);
  });

  it('captures nothing for `run`, whose step already took its own screenshot (#387)', async () => {
    const root = workspace();
    for (const kind of ['timeout', 'device']) {
      const bridge = fakeBridge();
      const shot = await captureOnFailure({
        bridge, result: failing(kind), projectRoot: root, runId: 'smoke', verb: 'run', env: ENV,
      });
      expect(shot).toBeNull();
      expect(bridge.calls).toEqual([]);
    }
    expect(traceEvents(root, 'smoke')).toEqual([]);
  });

  // No run id means no trace to reference the file from and no finalize to
  // collect it, so the PNG would be litter in a directory the user did not ask
  // us to fill. It also makes the run id the single switch for this slice.
  it('captures nothing without a usable run id', async () => {
    const root = workspace();
    for (const runId of [null, undefined, '', '../../escaped', 'a/b']) {
      const bridge = fakeBridge();
      const shot = await captureOnFailure({
        bridge, result: failing('device'), projectRoot: root, runId, verb: 'tap', env: ENV,
      });
      expect(shot).toBeNull();
      expect(bridge.calls).toEqual([]);
    }
  });

  // The same permission the file sink requires: a valid run id is not consent
  // to create .mobile-automator/ where no workspace exists. Without this gate
  // a failing verb would mkdir screenshots/ into an undiscoverable tree, the
  // #188 pathology.
  it('captures nothing when no .mobile-automator/ workspace exists at projectRoot', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-failcap-nows-'));
    const bridge = fakeBridge();
    const shot = await captureOnFailure({
      bridge, result: failing('device'), projectRoot: root, runId: 'smoke', verb: 'tap', env: ENV,
    });
    expect(shot).toBeNull();
    expect(bridge.calls).toEqual([]);
    expect(fs.existsSync(path.join(root, '.mobile-automator'))).toBe(false);
  });

  // THE property. The capture is itself a daemon round-trip and can fail for
  // exactly the reasons the original call failed.
  it('records and discards its own failure, never throwing and never touching the result', async () => {
    const root = workspace();
    const result = failing('device');
    const before = JSON.stringify(result);
    const bridge = {
      async screenshot() {
        const e = new Error('daemon socket closed');
        e.kind = 'device';
        throw e;
      },
    };

    let shot;
    await expect(
      (async () => {
        shot = await captureOnFailure({
          bridge, result, projectRoot: root, runId: 'smoke', verb: 'tap', env: ENV,
        });
      })()
    ).resolves.toBeUndefined();

    expect(shot).toBeNull();
    expect(JSON.stringify(result)).toBe(before);

    const events = traceEvents(root, 'smoke');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: 'screenshot.capture_failed', verb: 'tap' });
    expect(events[0].message).toContain('daemon socket closed');
  });

  // The module's own docstring claims "It never throws." runTracePath
  // short-circuits an INVALID run id before ever touching projectRoot, which
  // is why that path alone would not catch a regression here — it has to be a
  // VALID run id so the call reaches logsDir's path.join(projectRoot, ...) and
  // a non-string projectRoot throws a TypeError there instead of at a caller
  // this module does not control.
  it('never throws when projectRoot is not a string, even with a valid run id', async () => {
    const bridge = fakeBridge();
    await expect(
      captureOnFailure({
        bridge, result: failing('device'), projectRoot: undefined, runId: 'run_20260101_000001', verb: 'tap', env: ENV,
      })
    ).resolves.toBeNull();
  });

  // #347: the engine writes the PNG wherever it is told, so a committed
  // `screenshots -> /some/shared/0777 dir` would put a photograph of the app
  // in a directory every user can read and plant in. The destination is
  // walked first; a refusal is no capture, no bridge call, and (rule 2) the
  // verb's own result untouched.
  describe('never captures through a link (#347)', () => {
    // A bridge that writes only where it is told, creating nothing on the way.
    function plainBridge() {
      const calls = [];
      return {
        calls,
        async screenshot(dest) {
          calls.push(dest);
          fs.writeFileSync(dest, 'PNG');
          return dest;
        },
      };
    }

    it('refuses screenshots/ planted as a link to a world-writable outside dir', async () => {
      const root = workspace();
      const outside = tmpDir('mauto-failcap-outside-');
      fs.chmodSync(outside, 0o777);
      fs.symlinkSync(outside, path.join(root, '.mobile-automator', 'screenshots'));
      const result = failing('device');
      const before = JSON.stringify(result);
      const bridge = plainBridge();

      const shot = await captureOnFailure({
        bridge, result, projectRoot: root, runId: 'smoke', verb: 'tap', env: ENV,
      });

      expect(shot).toBeNull();
      expect(bridge.calls).toEqual([]);
      expect(snapshot(outside)).toEqual({});
      expect(JSON.stringify(result)).toBe(before);
      const events = traceEvents(root, 'smoke');
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ event: 'screenshot.capture_failed', verb: 'tap' });
      expect(events[0].message).toMatch(/^Refusing to use workspace path /);
    });

    it('a clean tree still captures, its directories created by the walk', async () => {
      const root = workspace();
      const bridge = plainBridge();

      const shot = await captureOnFailure({
        bridge, result: failing('device'), projectRoot: root, runId: 'smoke', verb: 'tap', env: ENV,
      });

      expect(shot).toBeTruthy();
      expect(bridge.calls).toEqual([shot]);
      expect(fs.readFileSync(shot, 'utf8')).toBe('PNG');
    });
  });

  it('survives a bridge with no screenshot method and an unwritable workspace', async () => {
    const root = workspace();
    await expect(
      captureOnFailure({ bridge: {}, result: failing('device'), projectRoot: root, runId: 'smoke', env: ENV })
    ).resolves.toBeNull();
    await expect(
      captureOnFailure({ bridge: null, result: failing('device'), projectRoot: root, runId: 'smoke', env: ENV })
    ).resolves.toBeNull();
  });

  // verb is NOT gated the way runId is: captureOnFailure trusts runTracePath to
  // reject a hostile run id, but nothing upstream constrains verb before it
  // reaches failureShotPath. It happens to be safe today only because verb is
  // always command.name() from a successfully-parsed commander command — a
  // guarantee this module does not control and should not depend on.
  describe('sanitizes verb before it becomes a path segment', () => {
    const screenshotsDir = (root) => path.join(root, '.mobile-automator', 'screenshots', 'smoke');

    it.each([
      ['../../../../tmp/evil', 'a traversal that escapes screenshots/<runId>/'],
      ['..', 'a bare parent-directory token'],
      ['a/b/c', 'a multi-segment verb that would silently mkdir -p nested dirs'],
    ])('keeps a hostile verb %s (%s) inside screenshots/<runId>/ with no nested dirs', async (verb) => {
      const root = workspace();
      const bridge = fakeBridge();

      const shot = await captureOnFailure({
        bridge, result: failing('device'), projectRoot: root, runId: 'smoke', verb, env: ENV,
      });

      expect(shot).toBeTruthy();
      // Exact-equality on the containing directory is the strong form of "stays
      // inside": a traversal would move dirname OUTSIDE screenshots/smoke, and a
      // multi-segment verb would move it to a NESTED child of screenshots/smoke.
      // Either failure mode shows up as this not holding.
      expect(path.dirname(shot)).toBe(screenshotsDir(root));
    });

    it('leaves the ordinary verb="tap" case byte-identical to today', async () => {
      const root = workspace();
      const shot = await captureOnFailure({
        bridge: fakeBridge(), result: failing('device'), projectRoot: root, runId: 'smoke', verb: 'tap', env: ENV,
      });
      expect(path.basename(shot)).toMatch(/^tap-.*\.png$/);
      expect(path.dirname(shot)).toBe(screenshotsDir(root));
    });
  });
});
