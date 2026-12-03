'use strict';

const fs = require('fs');
const path = require('path');

// The device engine's version is written by hand in shipping docs: the
// mobile-mcp pin ("`@mobilenext/mobile-mcp`, pinned at 1.0.21") and the
// mobilecli it brings in transitively ("bundling mobilecli 1.0.25", and the
// runnable `npx -y mobilecli@1.0.25 agent install`). Each is a copy of
// the pinned engine's version, and a pin bump that misses one leaves a
// stale claim — or, for the agent-install command, a user installing an agent
// from a different release than the engine they run (#419 review round 1).
//
// Truth is derived, never restated: the mobile-mcp pin from package.json's
// `dependencies`, mobilecli through `resolveMobilecliVersion` — the one reader
// the runtime agent-install hint also uses, which resolves the copy the pinned
// mobile-mcp actually spawns, not whichever mobilecli npm hoisted. Every
// claim shape below must also match somewhere in the corpus, so a reworded doc
// cannot turn this guard into one that scans nothing and passes.
//
// Historical claims ("since mobile-mcp 1.0.11", "moved to mobile-mcp 1.0.5")
// do not match any shape: each shape names the pin or a runnable command.

const { REPO_ROOT, shippingDocs } = require('./docs-corpus');
const pkg = require('../../package.json');
const { resolveMobilecliVersion } = require('../../src/device/engine-hints');

const MOBILE_MCP = pkg.dependencies['@mobilenext/mobile-mcp'];
const MOBILECLI = resolveMobilecliVersion();

const V = '(\\d+\\.\\d+\\.\\d+)';
const SHAPES = [
  { engine: 'mobile-mcp', want: MOBILE_MCP, re: new RegExp(`@mobilenext/mobile-mcp@${V}`, 'g') },
  {
    engine: 'mobile-mcp',
    want: MOBILE_MCP,
    re: new RegExp(`\`@mobilenext/mobile-mcp\`,?\\s+(?:pinned\\s+at\\s+)?${V}`, 'g'),
  },
  { engine: 'mobile-mcp', want: MOBILE_MCP, re: new RegExp(`\\(mobile-mcp\\s+${V}\\)`, 'g') },
  { engine: 'mobilecli', want: MOBILECLI, re: new RegExp(`mobilecli@${V}`, 'g') },
  { engine: 'mobilecli', want: MOBILECLI, re: new RegExp(`bundling\\s+mobilecli\\s+${V}`, 'g') },
];

/**
 * Every engine-version claim in one document's text.
 *
 * @param {string} text
 * @returns {{shape: number, engine: string, want: string, got: string, line: number}[]}
 */
function engineClaims(text) {
  const out = [];
  SHAPES.forEach((s, shape) => {
    for (const m of text.matchAll(s.re)) {
      const line = text.slice(0, m.index).split('\n').length;
      out.push({ shape, engine: s.engine, want: s.want, got: m[1], line });
    }
  });
  return out;
}

describe('engine pin claims in shipping docs match the pinned engine', () => {
  test('the truth is derivable', () => {
    expect(MOBILE_MCP).toMatch(/^\d+\.\d+\.\d+$/);
    expect(MOBILECLI).toMatch(/^\d+\.\d+\.\d+$/);
  });

  const claims = shippingDocs().flatMap((rel) =>
    engineClaims(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')).map((c) => ({ rel, ...c }))
  );

  test('every claim shape still matches somewhere (the guard is not scanning nothing)', () => {
    const seen = new Set(claims.map((c) => c.shape));
    const unseen = SHAPES.filter((_, i) => !seen.has(i)).map((s) => String(s.re));
    expect(unseen).toEqual([]);
  });

  test('no shipping doc names a different pinned engine version', () => {
    const stale = claims
      .filter((c) => c.got !== c.want)
      .map((c) => `${c.rel}:${c.line} names ${c.engine} ${c.got}; the pin resolves ${c.want}`);
    expect(stale).toEqual([]);
  });

  describe('claim shapes', () => {
    test.each([
      ['(`@mobilenext/mobile-mcp`, pinned at 9.9.9)', 'mobile-mcp', '9.9.9'],
      ['`@mobilenext/mobile-mcp@9.9.9`, bundling mobilecli 8.8.8', 'mobilecli', '8.8.8'],
      ['The device engine (mobile-mcp\n9.9.9) drives', 'mobile-mcp', '9.9.9'],
      ['npx -y mobilecli@8.8.8 agent install', 'mobilecli', '8.8.8'],
    ])('%j is a claim', (text, engine, got) => {
      expect(engineClaims(text)).toEqual(expect.arrayContaining([expect.objectContaining({ engine, got })]));
    });

    test.each([
      'Since mobile-mcp 1.0.11 the engine installs it',
      '0.27 moved the device engine to mobile-mcp 1.0.5, which drives',
      'npx -y mobilecli@<pinned> agent install',
    ])('%j is history or a placeholder, not a claim', (text) => {
      expect(engineClaims(text)).toEqual([]);
    });
  });
});
