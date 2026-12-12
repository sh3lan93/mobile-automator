'use strict';

// The README's proof (#523): the live npm and CI badges, and the one line
// under the demo that cites the Notesnook case study. Each can go wrong without
// anything else noticing: a badge that names a renamed workflow file or another
// package renders a grey "not found" image, and a figure retyped by hand
// drifts from the case study it cites. This guard reads the figures, the
// package and the workflow from their sources, never restating them.

const fs = require('fs');
const path = require('path');

const { PACKAGE_NAME } = require('../../src/brand');

const { REPO_ROOT } = require('./docs-corpus');
const README = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
const CASE_STUDY_REL = 'docs/case-studies/notesnook.md';
const CASE_STUDY = fs.readFileSync(path.join(REPO_ROOT, CASE_STUDY_REL), 'utf8');
const WORKFLOWS_DIR = path.join(REPO_ROOT, '.github', 'workflows');

const pkg = require('../../package.json');
const SITE_URL = /^site_url:\s*(\S+)/m.exec(
  fs.readFileSync(path.join(REPO_ROOT, 'mkdocs.yml'), 'utf8'),
)[1];

// "owner/name" from package.json's repository URL.
function repoSlug(url) {
  const m = /github\.com[/:]([^/]+\/[^/.]+)/.exec(url);
  if (!m) throw new Error(`no GitHub repository in ${url}`);
  return m[1];
}
const REPO = repoSlug(pkg.repository.url);

// Every `[![alt](image)](link)` badge in a text.
function badges(text) {
  const out = [];
  const re = /\[!\[([^\]]*)\]\(([^)\s]+)\)\]\(([^)\s]+)\)/g;
  let m;
  while ((m = re.exec(text)) !== null) out.push({ alt: m[1], image: m[2], link: m[3] });
  return out;
}

// Each figure with the rest of its clause, up to the next `,` `:` `;` `(` or
// the end ("55/55 runs passed on the default engine", "0 flaky"). The whole
// clause must appear in the case study, so a changed qualifier fails too: the
// legacy engine passed 20/55, and "55/55 runs passed on the legacy engine" is
// not in the page.
function figureClaims(line) {
  const prose = line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  return [...prose.matchAll(/\b\d+(?:\/\d+)?\b[^,:;()\n]*/g)]
    .map((m) => m[0].trim().replace(/\.$/, ''));
}

// The case study as plain text: no emphasis or code ticks, one space between
// words, so a figure that wraps a line or sits in bold still matches.
function plain(text) {
  return text.replace(/[*`]/g, '').replace(/\s+/g, ' ');
}

// Whether the case study states a claim as a whole: no digit, `/` or letter
// may run into either end, so "0 flaky" is not found inside "10 flaky".
function states(study, claim) {
  const escaped = claim.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w/])${escaped}(?![\\w/])`).test(study);
}

// The README line that links the published case study page.
function proofLine(text) {
  const slug = CASE_STUDY_REL.replace(/^docs\//, '').replace(/\.md$/, '/');
  const url = SITE_URL.replace(/\/?$/, '/') + slug;
  const lines = text.split('\n').filter((l) => l.includes(`](${url})`));
  return { lines };
}

describe('README proof (#523)', () => {
  const all = badges(README);

  describe('npm badges', () => {
    const npm = all.filter((b) => b.image.startsWith('https://img.shields.io/npm/'));

    test('there is a version badge and a monthly downloads badge', () => {
      const kinds = npm.map((b) => /^https:\/\/img\.shields\.io\/npm\/([a-z]+)\//.exec(b.image)?.[1]);
      expect(kinds).toEqual(expect.arrayContaining(['v', 'dm']));
    });

    test.each(['v', 'dm'])('the %s badge names the package from src/brand.js and links its npm page', (kind) => {
      const badge = npm.find((b) => b.image.startsWith(`https://img.shields.io/npm/${kind}/`));
      const named = /^https:\/\/img\.shields\.io\/npm\/[a-z]+\/([^/?#]+?)(?:\.svg)?(?:[?#].*)?$/.exec(badge.image)[1];
      expect(named).toBe(PACKAGE_NAME);
      expect(badge.link).toBe(`https://www.npmjs.com/package/${PACKAGE_NAME}`);
    });
  });

  describe('CI badge', () => {
    const ci = all.filter((b) => /\/actions\/workflows\/[^/]+\/badge\.svg/.test(b.image));

    test('there is exactly one', () => {
      expect(ci).toHaveLength(1);
    });

    test('it names an existing workflow of this repo, on main, and links that workflow', () => {
      const [badge] = ci;
      const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/workflows\/([^/]+)\/badge\.svg\?branch=([^&]+)$/.exec(
        badge.image,
      );
      expect(m).not.toBeNull();
      const [, repo, file, branch] = m;
      expect(repo).toBe(REPO);
      expect(branch).toBe('main');
      expect(fs.existsSync(path.join(WORKFLOWS_DIR, file))).toBe(true);
      expect(badge.link).toBe(`https://github.com/${REPO}/actions/workflows/${file}`);
    });
  });

  describe('Notesnook line', () => {
    const { lines } = proofLine(README);

    test('exactly one README line links the published case study page', () => {
      expect(lines).toHaveLength(1);
    });

    test('it states figures, so the check below cannot pass vacuously', () => {
      expect(figureClaims(lines[0]).length).toBeGreaterThanOrEqual(3);
    });

    test('every figure it states appears in the case study', () => {
      const study = plain(CASE_STUDY);
      const missing = figureClaims(lines[0]).filter((claim) => !states(study, claim));
      expect(missing).toEqual([]);
    });
  });
});
