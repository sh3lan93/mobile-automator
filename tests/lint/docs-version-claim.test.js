'use strict';

const fs = require('fs');
const path = require('path');

// A shipping doc must not claim which version is current (#406, gate #267).
// The version is `package.json`'s `version` and the registry's dist-tags; a
// hand-written "latest is v0.24.0" or "Status (v0.24.0)" goes stale on the next
// merge, and the root CLAUDE.md once carried both for weeks.
//
// Two rules, either one flags a line:
//
// 1. PHRASE: "latest" or "current" right next to a semver, whatever the
//    version. It keeps firing after the claim goes stale, which is the case the
//    equality rule cannot see.
// 2. EQUALITY: a semver equal to `package.json`'s version (read, never
//    restated), unless it reads as history ("since X", "before X", "X or
//    later", ...). Equality alone would be wrong: a feature PR writes "since X"
//    in the very PR that bumps the version to X, and that is a true, durable
//    statement. The history markers live in HISTORICAL_BEFORE / HISTORICAL_AFTER.
//
// The corpus is `shippingDocs()` from ./docs-corpus (historical records such as
// CHANGELOG.md and docs/plans/ are already excluded there).

const { REPO_ROOT, shippingDocs } = require('./docs-corpus');

// "latest"/"current"/"currently" and a semver in the same clause, either order.
// Forward: the keyword, then within PHRASE_WINDOW characters (no sentence end or
// semicolon in between) a semver that does not read as history, so
// "the latest release (v0.36.1)" is caught and "current state (new in 0.21.0)"
// is not. Backward: a semver followed by "is (the) latest/current" or
// "(latest)". Proximity rather than a list of filler words, so a reworded claim
// is caught.
const PHRASE_WINDOW = 40;
const KEYWORD = /\b(?:latest|current(?:ly)?)\b/gi;
const CLAUSE_END = /[.;](?=\s|$)/;
const VERSION_FIRST = /^[\s`*)]*(?:is\s+(?:the\s+)?(?:latest|current)\b|\(\s*(?:latest|current)\s*\))/i;

// A semver token, not part of a longer dotted number.
const SEMVER = /(?<![\w.])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)(?![\w-]|\.\d)/g;

// Text that, ending right before the version (markdown emphasis, code ticks and
// an opening parenthesis stripped), makes the version a historical reference.
// Only markers a real historical sentence uses; each one is a hole in the
// equality rule ("as of X" is a status claim, so it is deliberately absent).
// Widen it only with a test case in the `clean` table below.
const HISTORICAL_BEFORE = [
  'since',
  'before',
  'older than',
  'new in',
  'first published release',
  'reproduced',
  'measured on release',
];

// Text that, starting right after the version, makes it a historical bound.
const HISTORICAL_AFTER = ['or later'];

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BEFORE_RE = new RegExp(`(?:^|\\W)(?:${HISTORICAL_BEFORE.map(escape).join('|')})$`, 'i');
const AFTER_RE = new RegExp(`^[\\s\`*]*(?:${HISTORICAL_AFTER.map(escape).join('|')})`, 'i');

function readsAsHistory(line, start, end) {
  const before = line.slice(0, start).replace(/[\s`*(]+$/, '');
  if (BEFORE_RE.test(before)) return true;
  return AFTER_RE.test(line.slice(end));
}

/**
 * Every current-version claim on one line of prose.
 *
 * @param {string} line
 * @param {string} version  package.json's `version`
 * @returns {{rule: 'phrase'|'equality', text: string}[]}
 */
function versionClaims(line, version) {
  const claims = [];
  for (const k of line.matchAll(KEYWORD)) {
    const from = k.index + k[0].length;
    const rest = line.slice(from);
    const cut = rest.search(CLAUSE_END);
    const clause = cut === -1 ? rest : rest.slice(0, cut);
    for (const m of clause.matchAll(SEMVER)) {
      if (m.index > PHRASE_WINDOW) break;
      const start = from + m.index;
      if (readsAsHistory(line, start, start + m[0].length)) continue;
      claims.push({ rule: 'phrase', text: line.slice(k.index, start + m[0].length) });
      break;
    }
  }
  for (const m of line.matchAll(SEMVER)) {
    const end = m.index + m[0].length;
    const versionFirst = line.slice(end).match(VERSION_FIRST);
    if (versionFirst) {
      claims.push({ rule: 'phrase', text: m[0] + versionFirst[0] });
      continue;
    }
    if (m[1] !== version) continue;
    if (readsAsHistory(line, m.index, end)) continue;
    claims.push({ rule: 'equality', text: m[0] });
  }
  return claims;
}

describe('versionClaims', () => {
  const flagged = [
    ['Status (v0.24.0): published.', '0.24.0'],
    ['first published release **v0.23.8** (2026-08-30), `latest` is **v0.24.0**.', '0.24.0'],
    ['first published release **v0.23.8** (2026-08-30), `latest` is **v0.24.0**.', '0.43.5'],
    ['Version: see `package.json` (0.24.0 at last edit)', '0.24.0'],
    ['(latest **0.36.1**)', '0.43.5'],
    ['current version v0.24.0', '0.43.5'],
    ['Status as of v0.43.5: published.', '0.43.5'],
    ['The latest npm version 0.36.1', '0.43.5'],
    ['the latest version on npm is 0.36.1', '0.43.5'],
    ['Latest release, v0.36.1', '0.43.5'],
    ['latest tag: `v0.36.1`', '0.43.5'],
    ['Currently at v0.36.1.', '0.43.5'],
    ['the latest release (v0.36.1)', '0.43.5'],
    ['Latest version (0.36.1) on npm', '0.43.5'],
    ['v0.36.1 is the latest release', '0.43.5'],
    ['0.36.1 is current', '0.43.5'],
    ['Greenlight 0.36.1 (latest)', '0.43.5'],
  ];
  it.each(flagged)('flags %j @%s', (line, version) => {
    expect(versionClaims(line, version)).not.toEqual([]);
  });

  const clean = [
    ['| Not pinned, started by glight before 0.43.0 |', '0.43.0'],
    ['## Reproduced (0.42.0, iPhone 17 Pro simulator)', '0.42.0'],
    // A dated measurement names the release it ran on (the Notesnook case study).
    ['Five runs per engine, measured on release **2.0.1** of `glight-cli`', '2.0.1'],
    ['`glight` older than 0.40.16 does not', '0.40.16'],
    ['Workspaces created by `glight setup` 0.40.3 or later track', '0.40.3'],
    ['keeps the workspace mode (since 0.40.10; on earlier', '0.40.10'],
    ['Long-press **(new in 0.21.0)**; defaults to 1000 ms (since 0.40.7)', '0.40.7'],
    ['current state instead **(new in 0.21.0; cold start by default since 0.34.0)**', '0.43.5'],
    // PHRASE_WINDOW: same clause, version more than 40 characters after "current".
    ['the current behaviour of the session daemon, which was reworked heavily, changed in 0.40.0', '0.43.5'],
    // CLAUSE_END: a sentence end, or a semicolon, separates the keyword from the version.
    ['the current mode is agnostic. Fixed in 0.40.0', '0.43.5'],
    ['the current mode is agnostic; fixed in 0.40.0', '0.43.5'],
    ['first published release **v0.23.8** (2026-08-30)', '0.23.8'],
    ["the current version is `package.json`'s `version`", '0.43.5'],
  ];
  it.each(clean)('passes %j @%s', (line, version) => {
    expect(versionClaims(line, version)).toEqual([]);
  });

  it('names the rule that fired', () => {
    expect(versionClaims('Status (v0.24.0): published.', '0.24.0')).toEqual([
      { rule: 'equality', text: 'v0.24.0' },
    ]);
    expect(versionClaims('(latest **0.36.1**)', '0.43.5')).toEqual([
      { rule: 'phrase', text: 'latest **0.36.1' },
    ]);
  });
});

describe('shipping docs claim no current version', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const files = shippingDocs();

  it('finds docs to scan', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it(`no doc states the current version (${version}) or a "latest"/"current" version`, () => {
    const offenders = [];
    for (const rel of files) {
      const lines = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (versionClaims(line, version).length) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    if (offenders.length) {
      throw new Error(
        `Shipping docs claim a current/latest version, which goes stale on the next merge:\n` +
          offenders.map((o) => `  ${o}`).join('\n') +
          `\n\nPoint readers at package.json's \`version\` or \`npm view glight-cli dist-tags\` ` +
          `instead, or phrase the version as history ("since X", "before X", "X or later"; ` +
          `markers: HISTORICAL_BEFORE / HISTORICAL_AFTER in tests/lint/docs-version-claim.test.js).`
      );
    }
  });
});
