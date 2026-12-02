'use strict';

// Lookups keyed by input mauto does not control (#342).
//
// `TABLE[userValue]` on a plain object also finds what the object inherits:
// `constructor`, `toString` and `__proto__` resolve to Object.prototype
// members instead of being unknown. One convention covers every lookup keyed
// by CLI input, a file's contents or anything else from outside, so only the
// table's own entries ever answer:
//   - a lookup that returns a value: ownValue(table, key, fallback)
//   - a membership check: Object.hasOwn(table, key)
// tests/lint/own-key-lookups.test.js fails the build on a bare
// `UPPER_TABLE[variable]` that is not allowlisted, and on any
// `hasOwnProperty` (`.call` or method form) in src/.
//
// A dotted path (`config set app.android_package …`) is split only by
// pathSegments, which refuses the segments forbiddenSegment names: the ones
// that reach a prototype. A walker
// that wrote through `__proto__` would pollute Object.prototype for the rest of
// the process; the same lint test fails on a `.split('.')` walk elsewhere.

// The table's own value for `key`, or `fallback` when it has none.
function ownValue(map, key, fallback = undefined) {
  return Object.hasOwn(map, key) ? map[key] : fallback;
}

const FORBIDDEN_SEGMENTS = Object.freeze(['__proto__', 'constructor', 'prototype']);

// A dotted path naming a segment that reaches a prototype. Distinct from
// safe-fs's UnsafePathError, which is about filesystem paths.
class ForbiddenSegmentError extends Error {
  constructor(segment) {
    super(`"${segment}" is not allowed as a key segment`);
    this.name = 'ForbiddenSegmentError';
    this.segment = segment;
  }
}

// The first segment of a dotted key that is `__proto__`, `constructor` or
// `prototype`, or null when there is none. The one rule for a forbidden key:
// pathSegments throws on it, and the CLI boundary refuses it.
function forbiddenSegment(key) {
  const bad = String(key).split('.').find((s) => FORBIDDEN_SEGMENTS.includes(s));
  return bad === undefined ? null : bad;
}

// The segments of a dotted key. Throws ForbiddenSegmentError when any is
// forbidden (see forbiddenSegment).
function pathSegments(key) {
  const bad = forbiddenSegment(key);
  if (bad !== null) throw new ForbiddenSegmentError(bad);
  return String(key).split('.');
}

module.exports = { ownValue, forbiddenSegment, pathSegments, FORBIDDEN_SEGMENTS, ForbiddenSegmentError };
