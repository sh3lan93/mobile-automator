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

const REPO_ROOT = path.resolve(__dirname, '..', '..');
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

// Each figure with the word after it ("55/55 runs", "0 flaky"), so a figure
// that matches the case study only by accident, in another sentence, does not
// pass.
function figureClaims(line) {
  const prose = line.replace(/\]\([^)]*\)/g, ']');
  return [...prose.matchAll(/\b\d+(?:\/\d+)?\s+[A-Za-z]+/g)].map((m) => m[0]);
}

// The case study as plain text: no emphasis or code ticks, one space between
// words, so a figure that wraps a line or sits in bold still matches.
function plain(text) {
  return text.replace(/[*`]/g, '').replace(/\s+/g, ' ');
}

// The README line that links the published case study page.
function proofLine(text) {
  const slug = CASE_STUDY_REL.replace(/^docs\//, '').replace(/\.md$/, '/');
  const url = SITE_URL.replace(/\/?$/, '/') + slug;
  const lines = text.split('\n').filter((l) => l.includes(`](${url})`));
  return { url, lines };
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
    const { url, lines } = proofLine(README);

    test('exactly one README line links the published case study page', () => {
      expect(lines).toHaveLength(1);
    });

    test('the page it links is built from the case study file', () => {
      const rel = url.slice(SITE_URL.replace(/\/?$/, '/').length).replace(/\/$/, '.md');
      expect(path.join('docs', rel)).toBe(CASE_STUDY_REL);
    });

    test('it states figures, so the check below cannot pass vacuously', () => {
      expect(figureClaims(lines[0]).length).toBeGreaterThanOrEqual(3);
    });

    test('every figure it states appears in the case study', () => {
      const study = plain(CASE_STUDY);
      const missing = figureClaims(lines[0]).filter((claim) => !study.includes(claim));
      expect(missing).toEqual([]);
    });
  });
});
