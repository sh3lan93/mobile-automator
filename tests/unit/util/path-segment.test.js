'use strict';

const { pathSegmentRefusal } = require('../../../src/util/path-segment');

describe('pathSegmentRefusal', () => {
  it.each([
    ['', /empty/],
    ['.', /dot/],
    ['..', /dot/],
    ['a/b', /separator/],
    ['/abs', /separator/],
    ['a\\b', /separator/],
    ['a\u0000b', /NUL/],
  ])('refuses %p', (s, reason) => {
    expect(pathSegmentRefusal(s)).toMatch(reason);
  });

  it.each([['a'], ['a..b'], ['.hidden'], ['My App-2026.ips'], ['x:y']])('accepts %p', (s) => {
    expect(pathSegmentRefusal(s)).toBeNull();
  });
});
