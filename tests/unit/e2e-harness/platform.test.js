'use strict';

const { PLATFORMS, e2ePlatform, assertRunPlatform } = require('../../../sample-app/scripts/lib/platform');

describe('e2ePlatform', () => {
  test('the platforms are android and ios', () => {
    expect(PLATFORMS).toEqual(['android', 'ios']);
  });

  test('accepts android and ios, trimmed', () => {
    expect(e2ePlatform({ E2E_PLATFORM: 'android' }, { required: true })).toBe('android');
    expect(e2ePlatform({ E2E_PLATFORM: ' ios ' }, { required: false })).toBe('ios');
  });

  test('rejects an unknown platform loudly, naming the valid ones', () => {
    expect(() => e2ePlatform({ E2E_PLATFORM: 'iOS' }, { required: false })).toThrow(/E2E_PLATFORM=iOS.*android, ios/);
  });

  test('unset is null when not required, and an error when it is', () => {
    expect(e2ePlatform({}, { required: false })).toBeNull();
    expect(e2ePlatform({ E2E_PLATFORM: ' ' }, { required: false })).toBeNull();
    expect(() => e2ePlatform({}, { required: true })).toThrow(/E2E_PLATFORM is not set.*platforms/);
  });
});

describe('assertRunPlatform', () => {
  test('passes when the run drove the requested platform', () => {
    expect(() => assertRunPlatform({ platform: 'ios' }, 'ios')).not.toThrow();
  });

  test('fails when the run drove another platform (a mislabelled leg)', () => {
    expect(() => assertRunPlatform({ platform: 'android' }, 'ios')).toThrow(/android.*E2E_PLATFORM=ios/);
  });

  test('fails when the run reports no platform', () => {
    expect(() => assertRunPlatform({ platform: null }, 'ios')).toThrow(/no platform/);
    expect(() => assertRunPlatform(undefined, 'ios')).toThrow(/no platform/);
  });

  test('checks nothing when no platform was requested', () => {
    expect(() => assertRunPlatform({ platform: 'android' }, null)).not.toThrow();
  });
});
