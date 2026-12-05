'use strict';

// tests/lint/upstream-citations.test.js
//
// #405: .github/upstream-watch.json lists every upstream issue a workaround
// here depends on, and scripts/upstream-watch.js opens an issue when one of
// them closes. The list is JSON, so the reasons live here. A citation the list
// does not know about is a workaround nobody will be told to remove; a list
// entry whose code moved on points the reader at nothing. So the list and the
// code are tied together both ways. Fail when:
//
//   a. the list fails loadWatchList (scripts/upstream-watch.js, the one
//      parser, shared with the watcher).
//   b. a file in the scanned corpus cites an upstream issue that is neither a
//      tracked entry listing that file as a workaround nor a `references`
//      entry for that file.
//   c. a tracked workaround's file is missing, is outside the scanned corpus,
//      lacks its symbol, or no longer cites its upstream issue.
//   d. a `references` entry's file is missing, is outside the corpus, or no
//      longer cites it.
//
// The corpus is what ships or runs: src/, bin/, scripts/, sample-app/scripts/,
// the E2E known-failures file and the workflows, enumerated by repoFiles().
// Tests and docs are left out on purpose: a test cites an issue as context
// for the guard it tests, and each exit condition already says to drop the
// guard and its tests; the docs describe the bug for readers.
//
// Citation forms, all normalised to `mobile-next/<repo>#N`: `mobilecli#N`,
// `mobile-mcp#N`, `mobile-next/<repo>#N` and
// `github.com/mobile-next/<repo>/issues/N` (or `/pull/N`).
//
// Each rule is a small pure predicate, fed the real data and a synthetic
// failing input, so the guard is proven to bite.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, repoFiles } = require('./docs-corpus');
const { loadWatchList } = require('../../scripts/upstream-watch');

const LIST_FILE = '.github/upstream-watch.json';
const CORPUS_SPECS = [
  'src',
  'bin',
  'scripts',
  'sample-app/scripts',
  'sample-app/scenarios/golden/known-failures.json',
  '.github/workflows',
];

const FORMS = [
  /github\.com\/mobile-next\/([\w.-]+)\/(?:issues|pull)\/(\d+)/g,
  /(?<![\w./-])mobile-next\/([\w.-]+)#(\d+)/g,
  /(?<![\w./-])(mobilecli|mobile-mcp)#(\d+)/g,
];

// --- pure predicates -------------------------------------------------------

/** Every upstream issue a text cites, normalised, sorted. */
function citations(text) {
  const found = new Set();
  for (const re of FORMS) {
    for (const m of text.matchAll(re)) found.add(`mobile-next/${m[1]}#${m[2]}`);
  }
  return [...found].sort();
}

/** b: citations the list does not account for. `files` maps path → text. */
function unlistedCitations(files, list) {
  const allowed = new Set([
    ...list.tracked.flatMap((e) => e.workarounds.map((w) => `${w.file} ${e.upstream}`)),
    ...list.references.map((r) => `${r.file} ${r.upstream}`),
  ]);
  return Object.entries(files).flatMap(([file, text]) =>
    citations(text)
      .filter((up) => !allowed.has(`${file} ${up}`))
      .map((up) => `${file} cites ${up}, which ${LIST_FILE} does not list for that file`),
  );
}

/** c: tracked workarounds whose code no longer matches the list. */
function workaroundProblems(files, list) {
  return list.tracked.flatMap((e) =>
    e.workarounds.flatMap(({ file, symbol }) => {
      const text = files[file];
      if (text === undefined) return [`${e.upstream}: ${file} is missing or outside the scanned corpus`];
      const problems = [];
      if (!text.includes(symbol)) problems.push(`${e.upstream}: ${file} no longer contains ${symbol}`);
      if (!citations(text).includes(e.upstream)) problems.push(`${e.upstream}: ${file} no longer cites it`);
      return problems;
    }),
  );
}

/** d: references whose file no longer cites them. */
function referenceProblems(files, list) {
  return list.references.flatMap(({ upstream, file }) => {
    const text = files[file];
    if (text === undefined) return [`${upstream}: reference file ${file} is missing or outside the scanned corpus`];
    return citations(text).includes(upstream) ? [] : [`${upstream}: reference file ${file} no longer cites it`];
  });
}

// --- the real data ----------------------------------------------------------

const listText = fs.readFileSync(path.join(REPO_ROOT, LIST_FILE), 'utf8');
const corpus = Object.fromEntries(
  repoFiles(...CORPUS_SPECS)
    .filter((rel) => fs.existsSync(path.join(REPO_ROOT, rel)))
    .map((rel) => [rel, fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')]),
);

describe('upstream citations vs .github/upstream-watch.json (#405)', () => {
  test('a. the list parses through the watcher\'s own loadWatchList', () => {
    expect(() => loadWatchList(listText)).not.toThrow();
  });

  const list = loadWatchList(listText);

  test('the corpus is not empty and holds at least one citation', () => {
    expect(Object.keys(corpus).length).toBeGreaterThan(0);
    expect(Object.values(corpus).some((t) => citations(t).length > 0)).toBe(true);
  });

  test('b. every upstream citation in the corpus is listed for its file', () => {
    expect(unlistedCitations(corpus, list)).toEqual([]);
  });

  test('c. every tracked workaround still exists, names its symbol and cites its upstream', () => {
    expect(workaroundProblems(corpus, list)).toEqual([]);
  });

  test('d. every reference is still cited by its file', () => {
    expect(referenceProblems(corpus, list)).toEqual([]);
  });
});

describe('the predicates bite', () => {
  const list = () => loadWatchList(listText);

  test.each([
    ['mobilecli#534', 'mobile-next/mobilecli#534'],
    ['(upstream mobile-mcp#459)', 'mobile-next/mobile-mcp#459'],
    ['see mobile-next/mobilecli#534 here', 'mobile-next/mobilecli#534'],
    ['https://github.com/mobile-next/mobilecli/issues/539', 'mobile-next/mobilecli#539'],
    ['https://github.com/mobile-next/mobile-mcp/pull/12', 'mobile-next/mobile-mcp#12'],
  ])('citations reads %s', (text, want) => {
    expect(citations(text)).toEqual([want]);
  });

  test('citations ignores package names and our own issues', () => {
    expect(citations('@mobilenext/mobilecli-darwin-arm64 1.0.21; see #251 and mobile-next/mobilecli')).toEqual([]);
  });

  test('a list that fails loadWatchList throws', () => {
    const bad = JSON.parse(listText);
    delete bad.tracked[0].exit;
    expect(() => loadWatchList(JSON.stringify(bad))).toThrow(/"exit"/);
  });

  test('b. a new citation the list does not know fails', () => {
    const files = { ...corpus, 'src/new.js': '// works around mobilecli#999' };
    expect(unlistedCitations(files, list())).toEqual([
      `src/new.js cites mobile-next/mobilecli#999, which ${LIST_FILE} does not list for that file`,
    ]);
  });

  test('b. a tracked issue cited from a file it does not list fails', () => {
    const files = { ...corpus, 'src/other.js': '// see mobilecli#539' };
    expect(unlistedCitations(files, list())).toHaveLength(1);
  });

  test('c. a workaround file that is gone, lost its symbol or its citation fails', () => {
    const l = list();
    const { file, symbol } = l.tracked[0].workarounds[0];
    const gone = { ...corpus };
    delete gone[file];
    expect(workaroundProblems(gone, l)).toEqual([expect.stringMatching(/missing/)]);
    expect(workaroundProblems({ ...corpus, [file]: corpus[file].split(symbol).join('renamed') }, l)).toEqual([
      expect.stringMatching(/no longer contains/),
    ]);
    const uncited = citations(corpus[file]).reduce(
      (t, up) => t.split(up).join('x').split(up.replace('mobile-next/', '')).join('x'),
      corpus[file],
    );
    expect(workaroundProblems({ ...corpus, [file]: uncited }, l)).toEqual([expect.stringMatching(/no longer cites/)]);
  });

  test('d. a reference whose file stopped citing it fails', () => {
    const l = list();
    expect(l.references.length).toBeGreaterThan(0);
    const { upstream, file } = l.references[0];
    const short = upstream.replace('mobile-next/', '');
    expect(referenceProblems({ ...corpus, [file]: corpus[file].split(short).join('x') }, l)).toEqual([
      expect.stringMatching(/no longer cites/),
    ]);
  });
});
