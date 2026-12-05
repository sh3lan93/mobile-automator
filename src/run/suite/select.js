'use strict';

// `mauto suite <path...>` (#438): which scenarios it runs, in which order,
// decided before any device work.
//
// Each path is a scenario file or a directory. A directory contributes its
// `*.json` files, top level only (a `subscenarios/` directory under it is not
// swept in), sorted by name. Inputs keep the order given; a file named twice
// runs once, at its first place (deduped by resolved path). Every file is
// loaded strict through prepareScenario, the load `mauto run` makes, and any
// refusal refuses the whole suite: a file that cannot be read cannot be
// filtered by its tags either. Then the tag filters: --include-tags keeps a
// scenario carrying any listed tag, --exclude-tags drops one carrying any
// listed tag, and exclude wins. Nothing left is invalid_input.

const fs = require('fs');
const path = require('path');

const { fail } = require('../../output/envelope');
const { splitList } = require('../../config/coerce');
const { asArray } = require('../../util/as-array');
const { prepareScenario } = require('../prepare');

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    // Not there or not readable: left to the scenario load, which says why.
    return false;
  }
}

// The scenario files a path names: itself, or a directory's top-level *.json.
function filesOf(p) {
  if (!isDirectory(p)) return [p];
  return fs
    .readdirSync(p, { withFileTypes: true })
    .filter((entry) => !entry.isDirectory() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort()
    .map((name) => path.join(p, name));
}

const hasAny = (scenario, tags) => asArray(scenario.tags).some((tag) => tags.includes(tag));

// `paths` as given (resolved against `cwd`), `includeTags` / `excludeTags` the
// raw comma lists (undefined when not given). Returns `{ selected: [{ scenario,
// file, sha256 }] }` or `{ failure: { envelope, exitKind } }`.
function selectScenarios({ validators, projectRoot, cwd = process.cwd(), paths, includeTags, excludeTags }) {
  const files = [...new Set(asArray(paths).flatMap((p) => filesOf(path.resolve(cwd, String(p)))))];

  const loaded = [];
  for (const file of files) {
    const one = prepareScenario({ validators, projectRoot, file });
    if (one.failure) return one;
    loaded.push(one);
  }

  const include = includeTags === undefined ? null : splitList(includeTags);
  const exclude = excludeTags === undefined ? [] : splitList(excludeTags);
  const selected = loaded.filter(
    ({ scenario }) => (include === null || hasAny(scenario, include)) && !hasAny(scenario, exclude)
  );
  if (selected.length === 0) {
    const kind = 'invalid_input';
    return {
      failure: {
        envelope: fail(
          kind,
          'no scenario selected',
          'Pass scenario files or directories holding *.json scenarios; --include-tags and --exclude-tags then filter them by their tags.'
        ),
        exitKind: kind,
      },
    };
  }
  return { selected };
}

module.exports = { selectScenarios };
