'use strict';

// `glight elements --human` (#425): the element list one element per line, so a
// person reading a terminal sees what is on screen instead of the generic
// render's `ok: N item(s)`. src/cli.js attaches it only to handleElements'
// success envelope; a failure takes the generic render. JSON output never
// comes through here.

const { neutraliseControls } = require('./neutralise');

// Device strings are quoted with JSON.stringify so an embedded quote or newline
// is escaped and every element stays on its own line.
function elementLine(e, i) {
  // The type is printed bare but is device text too, so its newlines are escaped.
  const parts = [`  ${i + 1}.`, e.type == null ? '-' : neutraliseControls(e.type, { escapeNewlines: true })];
  if (e.text != null) parts.push(JSON.stringify(e.text));
  if (e.accessibility_label != null) parts.push(`label=${JSON.stringify(e.accessibility_label)}`);
  parts.push(`bounds=[${e.bounds.join(',')}]`, `center=${e.center.join(',')}`);
  return parts.join(' ');
}

function renderElementsHuman(envelope) {
  const elements = envelope.data;
  const lines = [`ok: ${elements.length} element(s)`, ...elements.map(elementLine)];
  if (envelope.hint) lines.push(`hint: ${envelope.hint}`);
  // Labels and types come from the app under test; JSON.stringify leaves C1
  // (e.g. U+009B, a one-byte CSI) raw, so never let it drive the terminal (#349).
  return neutraliseControls(lines.join('\n'));
}

module.exports = { renderElementsHuman };
