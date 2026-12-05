#!/usr/bin/env node
'use strict';

// How release.yml marks a GitHub Release (#372):
//
//   prerelease  the version has a `-` suffix (rc, beta, ...) or its major is 0
//   latest      not a prerelease, and no graduated release tag is higher
//
// The old inline expression checked only `beta`, `alpha` and `0.`, so a
// `1.0.0-rc.1` Release would have been marked Latest. `latest` is computed
// rather than left to the action's `legacy` default (which marks by date), so
// a 1.0.x backport cut after 1.1.0 does not take Latest from it.
//
//   node scripts/release-flags.js <version>
//
// prints the two flags and appends `prerelease=…` and `latest=…` to
// $GITHUB_OUTPUT. Exit 2 when the version is unparseable or git fails.
//
// The ordering is scripts/version-order.js, the one comparison in the repo;
// the tags are read by version-gate.js's gitTags().

const { parseVersion, compareVersions, highestRelease } = require('./version-order');
const { gitTags, appendGithubOutput } = require('./version-gate');

/**
 * @param {string} version  `X.Y.Z` with an optional `-prerelease`, no `v`
 * @param {string[]} tags   tag names; the version's own tag may be among them
 * @returns {{ prerelease: boolean, latest: boolean }}
 */
function releaseFlags(version, tags) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`cannot parse version "${version}" (expected X.Y.Z or X.Y.Z-prerelease, no "v")`);
  const prerelease = parsed.prerelease.length > 0 || parsed.core[0] === 0;
  if (prerelease) return { prerelease, latest: false };
  // Only graduated tags compete for Latest: a pending 1.1.0-rc.1 must not
  // stop 1.0.5 from being the Latest release.
  const top = highestRelease(tags.filter((t) => typeof t === 'string' && !t.includes('-')));
  // >= because the tag being released already exists when release.yml runs.
  const latest = top === null || compareVersions(version, top.version) >= 0;
  return { prerelease, latest };
}

function main(argv, { readTags = gitTags, log = console.log, error = console.error, writeOutput = appendGithubOutput } = {}) {
  if (argv.length !== 1) {
    error('usage: node scripts/release-flags.js <version>');
    return 2;
  }
  try {
    const { prerelease, latest } = releaseFlags(argv[0], readTags());
    writeOutput(`prerelease=${prerelease}`);
    writeOutput(`latest=${latest}`);
    log(`release ${argv[0]}: prerelease=${prerelease} latest=${latest}`);
    return 0;
  } catch (err) {
    error(`release-flags: ${err.message}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { releaseFlags, main };
