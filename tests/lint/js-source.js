'use strict';

// Source-text helpers shared by the guards that scan src/ and bin/ line by
// line (workspace-dirname-single-source, brand-single-source). A new guard of
// that kind imports these; it does not grow a private copy.

// Blank out comments but keep newlines so reported line numbers stay true.
// A `//` inside a string (https://...) must not start a comment, so strings
// are consumed first.
function stripComments(source) {
  return source.replace(
    /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match, str) => (str !== undefined ? str : match.replace(/[^\n]/g, ' ')),
  );
}

module.exports = { stripComments };
