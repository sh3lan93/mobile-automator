'use strict';

// Lookups keyed by input mauto does not control (#342).
//
// `TABLE[userValue]` on a plain object also finds what the object inherits:
// `constructor`, `toString` and `__proto__` resolve to Object.prototype
// members instead of being unknown. Every lookup keyed by CLI input, a file's
// contents or anything else from outside goes through ownValue / hasOwnKey, so
// only the table's own entries ever answer. tests/lint/own-key-lookups.test.js
// fails the build on a bare `UPPER_TABLE[variable]` that is not allowlisted.
//
// A dotted path (`config set app.android_package …`) is split only by
// pathSegments, which refuses the segments that reach a prototype. A walker
// that wrote through `__proto__` would pollute Object.prototype for the rest of
// the process; the same lint test fails on a `.split('.')` walk elsewhere.

// The table's own value for `key`, or `fallback` when it has none.
function ownValue(map, key, fallback = undefined) {
  return Object.hasOwn(map, key) ? map[key] : fallback;
}

// Whether `key` is one of the table's own entries.
function hasOwnKey(map, key) {
  return Object.hasOwn(map, key);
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

// The segments of a dotted key. Throws ForbiddenSegmentError when any is
// `__proto__`, `constructor` or `prototype`.
function pathSegments(key) {
  const segments = String(key).split('.');
  const bad = segments.find((s) => FORBIDDEN_SEGMENTS.includes(s));
  if (bad !== undefined) throw new ForbiddenSegmentError(bad);
  return segments;
}

module.exports = { ownValue, hasOwnKey, pathSegments, FORBIDDEN_SEGMENTS, ForbiddenSegmentError };
