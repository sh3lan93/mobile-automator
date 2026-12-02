'use strict';

// The one dotted-path walker over a config object (`app.android_package`),
// shared by the manager (config get/set) and the read-side healing in
// coerce.js. Keys are split only by pathSegments, which throws
// ForbiddenSegmentError on `__proto__`, `constructor` or `prototype`, so no
// walk ever reaches a prototype and `config set __proto__.x` cannot pollute
// Object.prototype (#342).

const { pathSegments } = require('../util/own-key');

// The value at `key`. Missing path -> undefined.
function getPath(obj, key) {
  let cur = obj;
  for (const part of pathSegments(key)) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

// Set `key` to `value`, creating (or replacing non-object) intermediates.
function setPath(obj, key, value) {
  const parts = pathSegments(key);
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (cur[part] == null || typeof cur[part] !== 'object') {
      cur[part] = {};
    }
    cur = cur[part];
  }
  cur[parts[parts.length - 1]] = value;
}

module.exports = { getPath, setPath };
