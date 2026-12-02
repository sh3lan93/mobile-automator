'use strict';

const {
  ownValue,
  hasOwnKey,
  pathSegments,
  FORBIDDEN_SEGMENTS,
  ForbiddenSegmentError,
} = require('../../../src/util/own-key');

const TABLE = { aware: 'platform-aware', zero: 0, empty: '' };

describe('ownValue', () => {
  it('returns an own entry, falsy ones included', () => {
    expect(ownValue(TABLE, 'aware')).toBe('platform-aware');
    expect(ownValue(TABLE, 'zero', 'fb')).toBe(0);
    expect(ownValue(TABLE, 'empty', 'fb')).toBe('');
  });

  it('returns the fallback (default undefined) for a missing key', () => {
    expect(ownValue(TABLE, 'nope')).toBeUndefined();
    expect(ownValue(TABLE, 'nope', null)).toBeNull();
  });

  it('never resolves an inherited Object.prototype member', () => {
    for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(ownValue(TABLE, key)).toBeUndefined();
      expect(ownValue(TABLE, key, 'fb')).toBe('fb');
    }
  });

  it('accepts a non-string key the way bracket access would', () => {
    expect(ownValue({ 1: 'one' }, 1)).toBe('one');
    expect(ownValue(TABLE, undefined, 'fb')).toBe('fb');
  });
});

describe('hasOwnKey', () => {
  it('is true only for own keys', () => {
    expect(hasOwnKey(TABLE, 'zero')).toBe(true);
    expect(hasOwnKey(TABLE, 'constructor')).toBe(false);
    expect(hasOwnKey(TABLE, '__proto__')).toBe(false);
    expect(hasOwnKey(TABLE, 'toString')).toBe(false);
  });
});

describe('pathSegments', () => {
  it('splits a dotted key into its segments', () => {
    expect(pathSegments('mode')).toEqual(['mode']);
    expect(pathSegments('app.android_package')).toEqual(['app', 'android_package']);
    expect(pathSegments(42)).toEqual(['42']);
  });

  it('lists exactly the three forbidden segments, frozen', () => {
    expect([...FORBIDDEN_SEGMENTS].sort()).toEqual(['__proto__', 'constructor', 'prototype']);
    expect(Object.isFrozen(FORBIDDEN_SEGMENTS)).toBe(true);
  });

  it.each([
    ['__proto__', '__proto__'],
    ['__proto__.mode', '__proto__'],
    ['constructor.prototype.x', 'constructor'],
    ['app.prototype', 'prototype'],
    ['app.constructor.x', 'constructor'],
  ])('refuses %s, naming the segment', (key, segment) => {
    let caught;
    try {
      pathSegments(key);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ForbiddenSegmentError);
    expect(caught.segment).toBe(segment);
    expect(caught.message).toContain(segment);
  });

  it('allows segments that only contain a forbidden word', () => {
    expect(pathSegments('my_constructor.prototypes')).toEqual(['my_constructor', 'prototypes']);
  });
});
