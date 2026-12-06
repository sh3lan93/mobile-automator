#!/usr/bin/env node
'use strict';

// Build a static tree that redirects every page of the old docs site to the
// same path on the new one (#491). GitHub redirects a renamed repository, but
// not its Pages site, so the old docs URL answers 404 unless something is
// published there. See README.md beside this file for how, and for what
// publishing it costs.
//
//   node scripts/pages-redirect/build.js --sitemap <sitemap.xml> --to <new docs URL> \
//     --from-path </old-base-path/> --out <dir>
//
// For each <loc> in the sitemap (the pages the new site really has) it writes
// <out>/<path>/index.html with a meta refresh and a canonical link to the new
// URL. <out>/404.html covers every other path with a small inline script that
// keeps the path, the query and the fragment. Exit 2 on a usage error or a
// sitemap that does not belong to --to.

const fs = require('fs');
const path = require('path');

const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const withSlash = (s) => (s.endsWith('/') ? s : `${s}/`);

/**
 * The site-relative path of every page in a sitemap, sorted, '' for the root.
 *
 * @param {string} sitemapXml
 * @param {string} to  the new docs URL the sitemap was built for
 * @returns {string[]}
 */
function pagePaths(sitemapXml, to) {
  const base = withSlash(to);
  const paths = new Set();
  for (const [, raw] of sitemapXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const loc = raw.replace(/&amp;/g, '&');
    if (!loc.startsWith(base)) throw new Error(`sitemap URL ${loc} is not under ${base}`);
    const rel = decodeURI(loc.slice(base.length).split(/[?#]/)[0]);
    if (rel.split('/').includes('..') || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) {
      throw new Error(`sitemap URL ${loc} does not name a path inside the site`);
    }
    paths.add(rel);
  }
  if (paths.size === 0) throw new Error('the sitemap lists no page');
  return [...paths].sort();
}

/** The page left at an old path: it sends the reader, and a crawler, to `url`. */
function redirectPage(url) {
  const u = escapeHtml(url);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>This page has moved</title>',
    `<link rel="canonical" href="${u}">`,
    `<meta http-equiv="refresh" content="0; url=${u}">`,
    '</head>',
    '<body>',
    `<p>This page has moved to <a href="${u}">${u}</a>.</p>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * The 404 page of the old site: any path under `fromPath` goes to the same
 * path under `to`. Without script it still links to the new site's root.
 */
function notFoundPage(fromPath, to) {
  const base = withSlash(to);
  const u = escapeHtml(base);
  // JSON.stringify output is safe inside <script> once `<` is escaped.
  const js = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>This site has moved</title>',
    '<meta name="robots" content="noindex">',
    '<script>',
    `var from = ${js(withSlash(fromPath))}, to = ${js(base)};`,
    'var p = location.pathname;',
    'var rest = p.indexOf(from) === 0 ? p.slice(from.length) : "";',
    'location.replace(to + rest + location.search + location.hash);',
    '</script>',
    '</head>',
    '<body>',
    `<p>This site has moved to <a href="${u}">${u}</a>.</p>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * Every file of the redirect tree as `{ file, content }`, `file` relative to
 * the tree's root with `/` separators.
 */
function redirectTree({ sitemapXml, to, fromPath }) {
  const base = withSlash(to);
  const files = pagePaths(sitemapXml, to).map((rel) => ({
    // A directory URL gets an index.html; a URL that names a file is that file.
    file: rel === '' || rel.endsWith('/') ? `${rel}index.html` : /\.html?$/.test(rel) ? rel : `${rel}/index.html`,
    content: redirectPage(base + encodeURI(rel)),
  }));
  files.push({ file: '404.html', content: notFoundPage(fromPath, to) });
  // Without this GitHub Pages runs Jekyll, which drops paths that start with `_`.
  files.push({ file: '.nojekyll', content: '' });
  return files;
}

function writeTree(files, outDir) {
  for (const { file, content } of files) {
    const abs = path.join(outDir, ...file.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

const USAGE =
  'usage: node scripts/pages-redirect/build.js --sitemap <sitemap.xml> --to <new docs URL> --from-path </old-base-path/> --out <dir>';

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = { '--sitemap': 'sitemap', '--to': 'to', '--from-path': 'fromPath', '--out': 'out' }[argv[i]];
    if (!key || argv[i + 1] === undefined) throw new Error(USAGE);
    opts[key] = argv[i + 1];
  }
  if (!opts.sitemap || !opts.to || !opts.fromPath || !opts.out) throw new Error(USAGE);
  if (!/^https:\/\/[^\s"<>]+$/.test(opts.to)) throw new Error(`--to must be an https URL, got ${opts.to}`);
  if (!/^\/[^\s"<>]*$/.test(opts.fromPath)) throw new Error(`--from-path must start with /, got ${opts.fromPath}`);
  return opts;
}

function main(argv, { log = console.log, error = console.error } = {}) {
  try {
    const opts = parseArgs(argv);
    const files = redirectTree({
      sitemapXml: fs.readFileSync(opts.sitemap, 'utf8'),
      to: opts.to,
      fromPath: opts.fromPath,
    });
    writeTree(files, opts.out);
    log(`wrote ${files.length} files to ${opts.out} (${files.length - 2} pages, 404.html, .nojekyll)`);
    return 0;
  } catch (err) {
    error(err instanceof Error ? err.message : String(err));
    return 2;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { pagePaths, redirectPage, notFoundPage, redirectTree, writeTree, main };
