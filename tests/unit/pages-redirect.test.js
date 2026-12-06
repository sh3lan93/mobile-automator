'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { pagePaths, redirectPage, notFoundPage, redirectTree, main } = require('../../scripts/pages-redirect/build');

const TO = 'https://sh3lan93.github.io/glight/';
const FROM_PATH = '/old-site/';

const sitemap = (...locs) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset>\n${locs.map((l) => `<url><loc>${l}</loc><lastmod>2026-12-06</lastmod></url>`).join('\n')}\n</urlset>\n`;

const SITEMAP = sitemap(`${TO}`, `${TO}guides/setup/`, `${TO}reference/cli-verbs/`, `${TO}guides/setup/`);

describe('pages-redirect', () => {
  test('pagePaths: each page once, relative to the new docs URL, the root as an empty path', () => {
    expect(pagePaths(SITEMAP, TO)).toEqual(['', 'guides/setup/', 'reference/cli-verbs/']);
    // The docs URL may be given without its trailing slash.
    expect(pagePaths(SITEMAP, TO.slice(0, -1))).toEqual(['', 'guides/setup/', 'reference/cli-verbs/']);
  });

  test('pagePaths refuses a sitemap of another site, an empty one and a path that climbs out', () => {
    expect(() => pagePaths(sitemap('https://example.com/a/'), TO)).toThrow(/not under/);
    expect(() => pagePaths('<urlset></urlset>', TO)).toThrow(/lists no page/);
    expect(() => pagePaths(sitemap(`${TO}../../etc/`), TO)).toThrow(/inside the site/);
    expect(() => pagePaths(sitemap(`${TO}a/%2e%2e/b/`), TO)).toThrow(/inside the site/);
    expect(() => pagePaths(sitemap(`${TO}/abs/`), TO)).toThrow(/inside the site/);
  });

  test('redirectPage: a meta refresh and a canonical link to the new URL, escaped', () => {
    const html = redirectPage(`${TO}guides/setup/`);
    expect(html).toContain(`<meta http-equiv="refresh" content="0; url=${TO}guides/setup/">`);
    expect(html).toContain(`<link rel="canonical" href="${TO}guides/setup/">`);
    expect(html).toContain(`<a href="${TO}guides/setup/">`);

    const hostile = redirectPage(`${TO}a"><script>x</script>/`);
    expect(hostile).not.toContain('<script>');
    expect(hostile).toContain('a&quot;&gt;&lt;script&gt;');
  });

  test('notFoundPage: the script keeps the path below the old base, the query and the fragment', () => {
    const html = notFoundPage(FROM_PATH, TO);
    const script = /<script>\n([\s\S]*?)\n<\/script>/.exec(html)[1];
    const landing = (pathname, search = '', hash = '') => {
      let target = null;
      const location = { pathname, search, hash, replace: (u) => { target = u; } };
      new Function('location', script)(location);
      return target;
    };
    expect(landing('/old-site/guides/gone/')).toBe(`${TO}guides/gone/`);
    expect(landing('/old-site/search.html', '?q=tap', '#top')).toBe(`${TO}search.html?q=tap#top`);
    expect(landing('/old-site/')).toBe(TO);
    // Served from somewhere else: the new site's root, never a path built from an unknown prefix.
    expect(landing('/elsewhere/x/')).toBe(TO);
    // Without script the page still links to the new site.
    expect(html).toContain(`<a href="${TO}">`);
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  test('notFoundPage: a base that would close the script element cannot', () => {
    const html = notFoundPage('/</script><script>alert(1)//', TO);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });

  test('redirectTree: an index.html per page at the same path, a 404 page and .nojekyll', () => {
    const files = redirectTree({ sitemapXml: sitemap(`${TO}`, `${TO}guides/setup/`, `${TO}legacy.html`, `${TO}no-slash`), to: TO, fromPath: FROM_PATH });
    expect(files.map((f) => f.file)).toEqual([
      'index.html',
      'guides/setup/index.html',
      'legacy.html',
      'no-slash/index.html',
      '404.html',
      '.nojekyll',
    ]);
    const byFile = Object.fromEntries(files.map((f) => [f.file, f.content]));
    expect(byFile['index.html']).toContain(`url=${TO}">`);
    expect(byFile['guides/setup/index.html']).toContain(`url=${TO}guides/setup/">`);
    expect(byFile['legacy.html']).toContain(`url=${TO}legacy.html">`);
    expect(byFile['404.html']).toContain('"/old-site/"');
  });

  describe('main', () => {
    let dir;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-redirect-'));
    });
    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    test('writes the tree', () => {
      const sitemapFile = path.join(dir, 'sitemap.xml');
      fs.writeFileSync(sitemapFile, SITEMAP);
      const out = path.join(dir, 'out');
      const logs = [];
      const code = main(['--sitemap', sitemapFile, '--to', TO, '--from-path', FROM_PATH, '--out', out], { log: (m) => logs.push(m), error: () => {} });
      expect(code).toBe(0);
      expect(logs[0]).toMatch(/wrote 5 files .* \(3 pages, 404\.html, \.nojekyll\)/);
      expect(fs.readFileSync(path.join(out, 'reference', 'cli-verbs', 'index.html'), 'utf8')).toContain(`url=${TO}reference/cli-verbs/">`);
      expect(fs.existsSync(path.join(out, '404.html'))).toBe(true);
      expect(fs.readFileSync(path.join(out, '.nojekyll'), 'utf8')).toBe('');
    });

    test.each([
      ['no arguments', []],
      ['an unknown flag', ['--nope', 'x']],
      ['a flag with no value', ['--sitemap']],
      ['a missing --out', ['--sitemap', 's', '--to', TO, '--from-path', FROM_PATH]],
      ['a --to that is not https', ['--sitemap', 's', '--to', 'http://x/', '--from-path', FROM_PATH, '--out', 'o']],
      ['a --from-path without a leading slash', ['--sitemap', 's', '--to', TO, '--from-path', 'old/', '--out', 'o']],
    ])('exits 2 on %s, and writes nothing', (_name, argv) => {
      const errors = [];
      expect(main(argv, { log: () => {}, error: (m) => errors.push(m) })).toBe(2);
      expect(errors).toHaveLength(1);
    });

    test('exits 2 when the sitemap belongs to another site', () => {
      const sitemapFile = path.join(dir, 'sitemap.xml');
      fs.writeFileSync(sitemapFile, sitemap('https://example.com/'));
      const out = path.join(dir, 'out');
      const errors = [];
      expect(main(['--sitemap', sitemapFile, '--to', TO, '--from-path', FROM_PATH, '--out', out], { log: () => {}, error: (m) => errors.push(m) })).toBe(2);
      expect(errors[0]).toMatch(/not under/);
      expect(fs.existsSync(out)).toBe(false);
    });
  });
});
