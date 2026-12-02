'use strict';

const {
  ownValue,
  pathSegments,
  forbiddenSegment,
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

describe('module surface', () => {
  it('exports no membership wrapper: callers use Object.hasOwn directly', () => {
    expect(Object.keys(require('../../../src/util/own-key')).sort()).toEqual(
      ['FORBIDDEN_SEGMENTS', 'ForbiddenSegmentError', 'forbiddenSegment', 'ownValue', 'pathSegments'],
    );
  });
});

describe('forbiddenSegment', () => {
  it.each([
    ['__proto__', '__proto__'],
    ['__proto__.mode', '__proto__'],
    ['constructor.prototype.x', 'constructor'],
    ['app.prototype', 'prototype'],
    ['a.b.constructor', 'constructor'],
  ])('names the first forbidden segment of %s', (key, segment) => {
    expect(forbiddenSegment(key)).toBe(segment);
  });

  it.each(['mode', 'app.android_package', 'toString', 'my_constructor.prototypes', '', 42])(
    'is null for %j',
    (key) => {
      expect(forbiddenSegment(key)).toBeNull();
    }
  );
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
