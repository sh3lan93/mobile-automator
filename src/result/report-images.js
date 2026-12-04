'use strict';

// The screenshots a report embeds (#437), read once per path. Its input is
// what the renderers take: finalized result objects, tolerated as junit.js
// tolerates them (a malformed entry or a non-string path is skipped). Every
// path a result names (a step's `screenshot`, an assertion's
// `actual_screenshot` and `reference_screenshot`) is read through
// readPngBytes (src/run/screenshots.js), i.e. safe-fs's readUserFile: inside
// the project a link on the way or at the leaf is refused, never followed
// (#347, #363), and a file past the PNG cap is refused unread.
//
// A result stores these paths relative to the project root (the runner and
// `result add-*` write them so), not to the shell's cwd, so a relative path is
// resolved against `projectRoot` before the read; an absolute one is read as
// named.
//
// The bytes become a data URI only after their PNG signature is checked, so
// the report never embeds anything but a PNG. A path that cannot be embedded
// (absent, refused, too large, unreadable, not a PNG) maps to a short reason
// and the report still renders: an image is evidence, not the verdict. Any
// other error is a bug and propagates.
//
//   loadReportImages(projectRoot, results)
//     -> Map<path as the result names it, { dataUri } | { unavailable: reason }>

const path = require('path');

const screenshots = require('../run/screenshots');
const { isTypedRefusal } = require('../output/typed-refusal');
const { isFsError } = require('../output/fs-error');
const { asArray } = require('../util/as-array');
const { isPlainObject } = require('../util/is-plain-object');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Every non-empty string screenshot path the results name, first-seen order.
function imagePaths(results) {
  const paths = new Set();
  const add = (value) => {
    if (typeof value === 'string' && value !== '') paths.add(value);
  };
  for (const result of asArray(results).filter(isPlainObject)) {
    for (const step of asArray(result.steps_executed).filter(isPlainObject)) add(step.screenshot);
    for (const assertion of asArray(result.assertion_results).filter(isPlainObject)) {
      add(assertion.actual_screenshot);
      add(assertion.reference_screenshot);
    }
  }
  return [...paths];
}

// Why `err` kept the image out: a refusal by its reason, an fs error by its
// code. Anything else is not ours to swallow.
function unavailableReason(err) {
  if (err && err.code === 'ENOENT') return 'not found';
  if (isTypedRefusal(err)) return `refused (${err.reason || err.message})`;
  if (isFsError(err)) return `unreadable (${err.code})`;
  throw err;
}

function loadImage(projectRoot, file) {
  let bytes;
  try {
    bytes = screenshots.readPngBytes(projectRoot, path.resolve(projectRoot, file));
  } catch (err) {
    return { unavailable: unavailableReason(err) };
  }
  if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return { unavailable: 'not a PNG' };
  }
  return { dataUri: `data:image/png;base64,${bytes.toString('base64')}` };
}

function loadReportImages(projectRoot, results) {
  return new Map(imagePaths(results).map((file) => [file, loadImage(projectRoot, file)]));
}

module.exports = { loadReportImages };
