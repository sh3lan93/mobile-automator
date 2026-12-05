'use strict';

const {
  TIMEOUT_SCALE_ENV,
  MIN_TIMEOUT_SCALE,
  MAX_TIMEOUT_SCALE,
  SLOW_HOST_HINT,
  resolveTimeoutScale,
  handleTimeoutScale,
  scaleMs,
} = require('../../../src/device/timeout-scale');

describe('resolveTimeoutScale', () => {
  test.each([
    ['1', 1],
    ['1.5', 1.5],
    ['3', 3],
    ['10', 10],
    ['10.0', 10],
  ])('%p is %p', (raw, expected) => {
    expect(resolveTimeoutScale({ GLIGHT_TIMEOUT_SCALE: raw })).toBe(expected);
  });

  test('absent is 1', () => {
    expect(resolveTimeoutScale({})).toBe(1);
  });

  test.each([
    [''], [' '], ['3x'], ['x3'], ['abc'], ['NaN'], ['Infinity'], ['-3'], ['+3'], ['0'], ['0.5'],
    ['0.999'], ['10.01'], ['11'], ['1e1'], ['0x3'], ['3,5'], ['1.'], ['.5'], ['3 4'], [' 3'], ['3\n'],
  ])('%p is refused: 1, never a throw', (raw) => {
    expect(resolveTimeoutScale({ GLIGHT_TIMEOUT_SCALE: raw })).toBe(1);
  });

  test('reads process.env by default', () => {
    const saved = process.env[TIMEOUT_SCALE_ENV];
    process.env[TIMEOUT_SCALE_ENV] = '4';
    try {
      expect(resolveTimeoutScale()).toBe(4);
    } finally {
      if (saved === undefined) delete process.env[TIMEOUT_SCALE_ENV];
      else process.env[TIMEOUT_SCALE_ENV] = saved;
    }
  });
});

describe('handleTimeoutScale', () => {
  test.each([[1], [1.5], [3], [10]])('a recorded %p is read back', (scale) => {
    expect(handleTimeoutScale({ timeout_scale: scale })).toBe(scale);
  });

  test.each([
    [null],
    [undefined],
    [{}], // a daemon older than the field
    [{ timeout_scale: null }],
    [{ timeout_scale: '3' }], // the daemon records a number
    [{ timeout_scale: 0.5 }],
    [{ timeout_scale: 0 }],
    [{ timeout_scale: -3 }],
    [{ timeout_scale: 11 }],
    [{ timeout_scale: 1e9 }],
    [{ timeout_scale: NaN }],
    [{ timeout_scale: [3] }],
    [{ timeout_scale: true }],
  ])('%p is 1', (handle) => {
    expect(handleTimeoutScale(handle)).toBe(1);
  });
});

describe('scaleMs', () => {
  test('returns an integer', () => {
    expect(scaleMs(10000, 3)).toBe(30000);
    expect(scaleMs(1001, 1.5)).toBe(1502);
    expect(Number.isInteger(scaleMs(10000, 1.23456789))).toBe(true);
  });

  test('scale 1 changes nothing', () => {
    expect(scaleMs(25000, 1)).toBe(25000);
  });
});

test('the slow-host hint names the variable and its range', () => {
  expect(SLOW_HOST_HINT).toContain(TIMEOUT_SCALE_ENV);
  expect(SLOW_HOST_HINT).toContain(`${MIN_TIMEOUT_SCALE} to ${MAX_TIMEOUT_SCALE}`);
});
