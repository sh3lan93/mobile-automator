'use strict';

// Why `s` cannot be one path segment, or null when it can: not empty, not
// `.`/`..`, no `/` or `\`, no NUL. The shared core of every check that lets a
// caller-supplied string name a single file or directory (reference
// screenshots, crash report ids #371); a caller adds its own stricter rules on
// top rather than restating these.
function pathSegmentRefusal(s) {
  if (s === '') return 'empty';
  if (s === '.' || s === '..') return 'a dot path segment';
  if (/[/\\]/.test(s)) return 'contains a path separator';
  if (s.includes('\0')) return 'contains a NUL character';
  return null;
}

module.exports = { pathSegmentRefusal };
