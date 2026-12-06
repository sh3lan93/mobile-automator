'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { readHandle, readSessionId, handleServesNamedDevice, sessionTimeoutScale } = require('../../../src/device/session-handle');
const { MAX_TIMEOUT_SCALE } = require('../../../src/device/timeout-scale');
const paths = require('../../../src/device/session-paths');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-handle-'));
}

function writeHandle(root, handle) {
  fs.mkdirSync(paths.sessionDir(root), { recursive: true });
  fs.writeFileSync(paths.handlePath(root), JSON.stringify(handle, null, 2) + '\n');
}

describe('readHandle', () => {
  it('reads the handle a running daemon wrote', () => {
    const root = tmpRoot();
    writeHandle(root, { pid: 42, session_id: 'abcdef0123456789', device: 'emulator-5554' });
    expect(readHandle(root)).toMatchObject({ pid: 42, device: 'emulator-5554' });
  });

  it('returns null when there is no handle', () => {
    expect(readHandle(tmpRoot())).toBeNull();
  });

  it('returns null on a truncated handle rather than throwing', () => {
    const root = tmpRoot();
    fs.mkdirSync(paths.sessionDir(root), { recursive: true });
    fs.writeFileSync(paths.handlePath(root), '{"pid": 42, "session');
    expect(readHandle(root)).toBeNull();
  });
});

describe('readSessionId', () => {
  it('extracts the id', () => {
    const root = tmpRoot();
    writeHandle(root, { pid: 42, session_id: 'abcdef0123456789' });
    expect(readSessionId(root)).toBe('abcdef0123456789');
  });

  it('returns null for a pre-0.25 handle that predates the field', () => {
    const root = tmpRoot();
    writeHandle(root, { pid: 42, device: null, socket: '/tmp/x.sock' });
    expect(readSessionId(root)).toBeNull();
  });

  it('returns null rather than a non-string when the handle is corrupt', () => {
    const root = tmpRoot();
    writeHandle(root, { session_id: 12345 });
    expect(readSessionId(root)).toBeNull();
  });

  // session_id is sends:true on the grounds that it is random hex. A handle is
  // a plain file, so a stale, hand-edited or corrupt one must not be able to
  // put anything else on the wire.
  it.each([
    ['a path and app id', '/Users/alice/acme-checkout-v2 com.acme.unreleased'],
    ['uppercase hex', 'ABCDEF0123456789'],
    ['15 chars', 'abcdef012345678'],
    ['17 chars', 'abcdef01234567890'],
    ['empty string', ''],
    ['a number', 12345],
    ['an object', {}],
    ['an array', []],
    ['null', null],
  ])('returns null for a session_id that is %s', (_label, value) => {
    const root = tmpRoot();
    writeHandle(root, { pid: 42, session_id: value });
    expect(readSessionId(root)).toBeNull();
  });
});

// #396: an older daemon drops the device a call names, so only an explicit true
// counts.
describe('handleServesNamedDevice', () => {
  it('is true for a handle that says so', () => {
    expect(handleServesNamedDevice({ per_call_device: true })).toBe(true);
  });

  it.each([
    ['no handle', null],
    ["an older daemon's handle", { device: null, engine: 'mobilecli' }],
    ['false', { per_call_device: false }],
    ['a string', { per_call_device: 'true' }],
    ['a number', { per_call_device: 1 }],
  ])('is false for %s', (_label, handle) => {
    expect(handleServesNamedDevice(handle)).toBe(false);
  });
});

// #387: how long to wait on this workspace's daemon.
describe('sessionTimeoutScale', () => {
  it.each([
    [3, 1, 3], // the daemon is the more patient one: never give up before it
    [1, 3, 3],
    [3, 3, 3],
  ])('daemon at %p, own %p: %p', (recorded, own, expected) => {
    const root = tmpRoot();
    writeHandle(root, { pid: 42, timeout_scale: recorded });
    expect(sessionTimeoutScale(root, { own })).toBe(expected);
  });

  it('is our own scale when there is no handle, or an older daemon\'s', () => {
    const root = tmpRoot();
    expect(sessionTimeoutScale(root, { own: 2 })).toBe(2);
    writeHandle(root, { pid: 42 });
    expect(sessionTimeoutScale(root, { own: 2 })).toBe(2);
  });

  it('never exceeds the maximum, whatever the handle says', () => {
    const root = tmpRoot();
    writeHandle(root, { pid: 42, timeout_scale: 1e9 });
    expect(sessionTimeoutScale(root, { own: 1 })).toBe(1);
  });

  // `session end` reads only this from the handle: a refused path must not stop
  // it from ending the daemon, nor make it conclude early that one is stuck.
  it('a refused handle does not throw: it is the longest wait', () => {
    const root = fs.realpathSync(tmpRoot());
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, JSON.stringify({ pid: 1, timeout_scale: 2 }));
    fs.mkdirSync(paths.sessionDir(root), { recursive: true });
    fs.symlinkSync(outside, paths.handlePath(root));
    expect(sessionTimeoutScale(root, { own: 1 })).toBe(MAX_TIMEOUT_SCALE);
  });
});

describe('readHandle refuses a symlinked handle (#345)', () => {
  const { UnsafePathError } = require('../../../src/workspace/safe-fs');

  it('throws UnsafePathError for a session.json that links outside, never reading it', () => {
    const root = fs.realpathSync(tmpRoot());
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, JSON.stringify({ pid: 1, session_id: 'abcdef0123456789' }));
    fs.mkdirSync(paths.sessionDir(root), { recursive: true });
    fs.symlinkSync(outside, paths.handlePath(root));
    expect(() => readHandle(root)).toThrow(UnsafePathError);
    expect(() => readSessionId(root)).toThrow(UnsafePathError);
  });

  it('throws UnsafePathError through a symlinked .session/', () => {
    const root = fs.realpathSync(tmpRoot());
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'session.json'), JSON.stringify({ pid: 1 }));
    fs.mkdirSync(path.join(root, '.mobile-automator'));
    fs.symlinkSync(outside, paths.sessionDir(root));
    expect(() => readHandle(root)).toThrow(UnsafePathError);
  });
});
