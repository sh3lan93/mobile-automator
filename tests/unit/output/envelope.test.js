'use strict';

const {
  SCHEMA_VERSION,
  EXIT,
  ERROR_KINDS,
  ok,
  fail,
  exitCodeFor,
  render,
} = require('../../../src/output/envelope');

describe('envelope', () => {
  test('SCHEMA_VERSION is 2.1', () => {
    expect(SCHEMA_VERSION).toBe('2.1');
  });

  test('EXIT map has the documented codes', () => {
    expect(EXIT).toEqual({
      OK: 0,
      DEVICE: 2,
      INVALID_INPUT: 3,
      TARGET_NOT_FOUND: 4,
      ENVIRONMENT: 5,
      TEST_FAILED: 6,
      INCOMPLETE: 7,
      CANCEL: 130,
    });
  });

  describe('ok()', () => {
    test('wraps data with ok:true and schema_version', () => {
      const env = ok({ a: 1 });
      expect(env).toEqual({
        ok: true,
        data: { a: 1 },
        schema_version: '2.1',
      });
    });

    test('handles array data', () => {
      const env = ok([{ text: 'x' }]);
      expect(env.ok).toBe(true);
      expect(env.data).toEqual([{ text: 'x' }]);
    });
  });

  describe('fail()', () => {
    test('builds error envelope with default null hint', () => {
      const env = fail('device', 'no device');
      expect(env).toEqual({
        ok: false,
        error: { kind: 'device', message: 'no device' },
        hint: null,
        schema_version: '2.1',
      });
    });

    test('carries a hint when provided', () => {
      const env = fail('invalid_input', 'bad json', 'check the file');
      expect(env.hint).toBe('check the file');
      expect(env.error).toEqual({ kind: 'invalid_input', message: 'bad json' });
    });
  });

  describe('exitCodeFor()', () => {
    test.each([
      ['ok', 0],
      ['device', 2],
      ['invalid_input', 3],
      ['target_not_found', 4],
      ['environment', 5],
      ['test_failed', 6],
      ['incomplete', 7],
      ['cancel', 130],
      ['internal', 1],
    ])('maps %s -> %i', (kind, code) => {
      expect(exitCodeFor(kind)).toBe(code);
    });

    // The test-outcome codes must stay apart from every tooling code (1-5),
    // or CI loses the ability to tell "the app is broken" from "glight is".
    test('test_failed and incomplete do not collide with any tooling exit code', () => {
      const tooling = [1, EXIT.DEVICE, EXIT.INVALID_INPUT, EXIT.TARGET_NOT_FOUND, EXIT.ENVIRONMENT];
      expect(tooling).not.toContain(exitCodeFor('test_failed'));
      expect(tooling).not.toContain(exitCodeFor('incomplete'));
    });

    test('unknown kind falls back to internal (1)', () => {
      expect(exitCodeFor('something_else')).toBe(1);
    });
  });

  describe('ERROR_KINDS', () => {
    test('includes the test-outcome kinds', () => {
      expect(ERROR_KINDS).toContain('test_failed');
      expect(ERROR_KINDS).toContain('incomplete');
    });
  });

  // Frozen at 1.0 (#372): callers branch on error.kind and on the exit code it
  // maps to, so both the set and the map are part of the stability promise.
  // Adding a kind is a minor and is done by editing this table, which is the
  // reviewable act; removing one, or moving a kind to another code, is a major.
  // The map is read through exitCodeFor() over ERROR_KINDS, since
  // KIND_TO_CODE itself is not exported.
  describe('error kinds and their exit codes (frozen)', () => {
    const FROZEN = Object.freeze({
      ok: 0,
      device: 2,
      timeout: 2,
      invalid_input: 3,
      target_not_found: 4,
      environment: 5,
      test_failed: 6,
      incomplete: 7,
      cancel: 130,
      internal: 1,
      partial: 1,
    });

    test('ERROR_KINDS is exactly the frozen set', () => {
      expect([...ERROR_KINDS].sort()).toEqual(Object.keys(FROZEN).sort());
    });

    test('every kind maps to its frozen exit code', () => {
      const map = Object.fromEntries(ERROR_KINDS.map((kind) => [kind, exitCodeFor(kind)]));
      expect(map).toEqual(FROZEN);
    });
  });

  describe('render()', () => {
    test('default renders JSON string of the envelope', () => {
      const env = ok({ a: 1 });
      expect(render(env)).toBe(JSON.stringify(env));
    });

    test('human mode renders readable text for ok', () => {
      const out = render(ok({ a: 1 }), { human: true });
      expect(out).toMatch(/ok/i);
      expect(out).not.toBe(JSON.stringify(ok({ a: 1 })));
    });

    test('human mode renders readable text for fail including message', () => {
      const out = render(fail('device', 'no device connected'), { human: true });
      expect(out).toMatch(/no device connected/);
    });
  });
});

// #349: device-sourced text must not reach a terminal as raw control chars.
describe('render neutralises control characters (#349)', () => {
  // eslint-disable-next-line no-control-regex -- matching control chars is the point
  const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

  test('human error render carries no raw control characters', () => {
    const out = render(fail('device', '\u001b[2J\u009b', 'hint\u0007'), { human: true });
    expect(out).not.toMatch(CONTROL);
    expect(out).toContain('\n'); // the error/hint separator survives
  });

  test('human ok render carries no raw control characters from data keys or hint', () => {
    const out = render(ok({ ['bad\u001b[31mkey']: 1 }, 'h\u009bint'), { human: true });
    expect(out).not.toMatch(CONTROL);
  });

  test('JSON render escapes C1 losslessly', () => {
    const out = render(fail('device', 'a\u009bb'));
    expect(out).toContain('\\u009b');
    expect(out).not.toContain('\u009b');
    expect(JSON.parse(out).error.message).toBe('a\u009bb');
  });
});
