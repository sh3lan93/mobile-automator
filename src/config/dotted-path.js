'use strict';

// The one dotted-path walker over a config object (`app.android_package`),
// shared by the manager (config get/set/unset) and the read-side healing in
// coerce.js (#342). It walks own properties only: an inherited member
// (`toString`, `hasOwnProperty`) never answers a read and is never written
// through. Keys are split by pathSegments, which throws ForbiddenSegmentError
// on `__proto__`, `constructor` or `prototype`. That throw is the only
// refusal: `config get`/`set`/`unset` only map it to `invalid_input`. Never
// bypass it here: assigning a last segment `__proto__` on a plain object
// would set its prototype.

const { pathSegments } = require('../util/own-key');

// The value at `key`. A segment that is not an own property -> undefined.
function getPath(obj, key) {
  let cur = obj;
  for (const part of pathSegments(key)) {
    if (cur == null || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

// Set `key` to `value`, replacing a missing, inherited or non-object
// intermediate with a fresh own `{}`.
function setPath(obj, key, value) {
  const parts = pathSegments(key);
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!Object.hasOwn(cur, part) || cur[part] == null || typeof cur[part] !== 'object') {
      cur[part] = {};
    }
    cur = cur[part];
  }
  cur[parts[parts.length - 1]] = value;
}

// Remove `key`, reached through own properties only (the parent is found by
// getPath, so the walk is the same one a read takes). Returns whether a key
// was removed: an absent key, an inherited name or a missing / non-object
// intermediate removes nothing -> false. A parent left empty stays in place.
function deletePath(obj, key) {
  const parts = pathSegments(key);
  const last = parts[parts.length - 1];
  const parent = parts.length === 1 ? obj : getPath(obj, parts.slice(0, -1).join('.'));
  if (parent == null || typeof parent !== 'object' || !Object.hasOwn(parent, last)) return false;
  delete parent[last];
  return true;
}

module.exports = { getPath, setPath, deletePath };
