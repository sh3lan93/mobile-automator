'use strict';

// A daemon start that fails is reported in .session/daemon.log, the daemon's
// stderr, which is where a verb whose daemon never became ready sends the user
// (#346). A refusal's hint says what to do, so it must reach that log too, on
// the line after the message.
//
// The real bin is spawned: the top-level catch only runs under
// `require.main === module`. The start fails in ensureSessionDirs, before any
// engine exists, so no device is touched. The project root is deep enough that
// its socket falls back to <TMPDIR>/glight-<uid>, here (TMPDIR pointed into
// this test's own temp dir) a 0755 directory, which is refused not_private.

const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { writeStartFailure } = require('../../../bin/glight-session-daemon');
const { UnsafePathError } = require('../../../src/workspace/safe-fs');

const BIN = path.resolve(__dirname, '../../../bin/glight-session-daemon.js');

let base;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-daemon-fail-')));
});
afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('writeStartFailure', () => {
  test('writes the message, then the hint on its own line', () => {
    const lines = [];
    writeStartFailure(new UnsafePathError('/x/glight', 'world_writable'), (t) => lines.push(t));
    expect(lines).toEqual([
      'glight-session-daemon: Refusing to use workspace path /x/glight: it is writable by every user (world_writable).\n',
      expect.stringMatching(/^glight-session-daemon: hint: .*chmod o-w <path>.*\n$/),
    ]);
  });

  test('an error without a hint writes the message alone', () => {
    const lines = [];
    writeStartFailure(new Error('boom'), (t) => lines.push(t));
    expect(lines).toEqual(['glight-session-daemon: boom\n']);
  });
});

describe('bin/glight-session-daemon start failure', () => {
  test('a refused socket directory exits 1 with its message and hint on stderr', () => {
    const root = path.join(base, 'd'.repeat(80));
    fs.mkdirSync(root);
    const tmp = path.join(base, 'tmp');
    const sockDir = path.join(tmp, `glight-${process.getuid()}`);
    fs.mkdirSync(sockDir, { recursive: true });
    fs.chmodSync(sockDir, 0o755);

    const r = childProcess.spawnSync(process.execPath, [BIN], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        PATH: process.env.PATH,
        HOME: base,
        GLIGHT_SESSION_PROJECT_ROOT: root,
        TMPDIR: tmp,
        GLIGHT_LOG_DIR: path.join(base, 'logs'),
        GLIGHT_TELEMETRY: '0',
        DO_NOT_TRACK: '1',
      },
    });

    expect(r.status).toBe(1);
    // The banner opens the process's output (#163).
    expect(r.stderr).toMatch(new RegExp(`^\\n=== glight daemon \\S+Z pid=${r.pid} ===\\n`));
    expect(r.stderr).toContain(
      `glight-session-daemon: Refusing to use session socket directory ${sockDir}: other users can access it (not_private).\n` +
        "glight-session-daemon: hint: Other users could reach the device session's socket through it."
    );
    // Refused, never repaired.
    expect(fs.lstatSync(sockDir).mode & 0o777).toBe(0o755);
  });
});
