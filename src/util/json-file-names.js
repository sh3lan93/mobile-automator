'use strict';

// The names of a directory's top-level `*.json` entries that are not
// directories, sorted: the files `glight suite <dir>` runs (#438) and the
// subscenarios `glight subscenario list` lists (#453). Nothing below the top
// level is swept in. A linked entry is kept: whoever reads it decides
// whether to follow it.
function jsonFileNames(dir, fs = require('fs')) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.isDirectory() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
}

module.exports = { jsonFileNames };
