'use strict';

// The workspace directory is named and located in exactly one place:
// src/workspace/layout.js. Ten call sites used to hard-code the name, so
// renaming the directory meant finding all ten by grep and trusting nobody
// added an eleventh. Three rules make the eleventh fail the build:
//
//  1. Nothing outside the owner directories references WORKSPACE_DIRNAME,
//     PREVIOUS_WORKSPACE_DIRNAME or LEGACY_WORKSPACE_DIRNAME. A site that
//     imports the name rebuilds the path itself (and its own copy of the
//     join); the workspace PATH is owned by workspaceDir(), so callers take
//     that and join their own subpath.
//  2. No string literal spells a directory name (current, previous or
//     legacy), which is what stops a bypassing `path.join(root, '.glight')`.
//  3. The previous name, `.mobile-automator`, appears nowhere in code outside
//     the owner directories, not even inside a longer string: 2.0 has no
//     fallback to a 1.x workspace, so nothing else has a reason to say it.
//
// The owner directories are src/workspace/ and src/migrate/ (`glight migrate`
// renames a previous workspace, so it names one).
//
// Comments are stripped before matching: prose may say `mobile-automator/`
// freely, only code that could become a path is an offence.
//
// src/brand.js is exempt from rule 2 by name: it holds the 1.x PACKAGE name
// (PREVIOUS.PACKAGE_NAME), which is spelled like the legacy directory. It is
// the single source of that name and builds no path.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { stripComments } = require('./js-source');
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const OWNER_DIRS = ['src/workspace/', 'src/migrate/'];
const BRAND_FILE = 'src/brand.js';

// A quoted/backticked literal that begins with the directory name and either
// ends there or continues into a path. `'glight-execute'` and URLs
// (the name is not at the start of the literal) do not match.
const LITERAL = /['"`](?:\.?mobile-automator|\.glight)(?:['"`]|\/)/;
const CONSTANT = /\b(?:LEGACY_|PREVIOUS_)?WORKSPACE_DIRNAME\b/;
// The previous directory name anywhere in a line of code.
const PREVIOUS_NAME = /\.mobile-automator/;

function offendingLines(source, pattern) {
  return stripComments(source)
    .split('\n')
    .map((text, i) => ({ line: i + 1, text }))
    .filter(({ text }) => pattern.test(text))
    .map(({ line }) => line);
}

function trackedSources() {
  return execFileSync('git', ['ls-files', '--', 'src', 'bin'], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(js|mjs)$/.test(f) && !OWNER_DIRS.some((dir) => f.startsWith(dir)));
}

function scan(pattern, exempt = []) {
  const offenders = [];
  for (const file of trackedSources()) {
    if (exempt.includes(file)) continue;
    const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    for (const line of offendingLines(source, pattern)) offenders.push(`${file}:${line}`);
  }
  return offenders;
}

describe('workspace directory has a single source', () => {
  test('the scan reads tracked sources and skips only the owner directories', () => {
    const files = trackedSources();
    expect(files).toContain('src/cli.js');
    expect(files).toContain('src/result/store.js');
    expect(files.filter((f) => OWNER_DIRS.some((dir) => f.startsWith(dir)))).toEqual([]);
  });

  test('nothing outside the owner directories references the directory-name constants', () => {
    expect(scan(CONSTANT)).toEqual([]);
  });

  test('nothing outside the owner directories spells a directory name as a literal', () => {
    expect(scan(LITERAL, [BRAND_FILE])).toEqual([]);
  });

  test('nothing outside the owner directories names the previous directory in code', () => {
    expect(scan(PREVIOUS_NAME)).toEqual([]);
  });

  test('the brand module, exempt from the literal rule, builds no path', () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, BRAND_FILE), 'utf8');
    expect(stripComments(source)).not.toMatch(/\brequire\s*\(|path\.|\bjoin\s*\(/);
  });

  test('the literal matcher', () => {
    expect(offendingLines("path.join(root, 'mobile-automator')", LITERAL)).toHaveLength(1);
    expect(offendingLines('".mobile-automator"', LITERAL)).toHaveLength(1);
    expect(offendingLines('`mobile-automator/results`', LITERAL)).toHaveLength(1);
    expect(offendingLines("path.join(root, '.glight')", LITERAL)).toHaveLength(1);
    expect(offendingLines('`.glight/results`', LITERAL)).toHaveLength(1);
    expect(offendingLines("'glight'", LITERAL)).toEqual([]);
    expect(offendingLines("'inside .glight/.'", LITERAL)).toEqual([]);
    expect(offendingLines("'glight-execute'", LITERAL)).toEqual([]);
    expect(offendingLines("'https://github.com/sh3lan93/mobile-automator'", LITERAL)).toEqual([]);
    expect(offendingLines('// mobile-automator/ tree', LITERAL)).toEqual([]);
    expect(offendingLines("/* 'mobile-automator' */", LITERAL)).toEqual([]);
    expect(offendingLines('workspaceDir(root)', LITERAL)).toEqual([]);
  });

  test('the constant matcher', () => {
    expect(offendingLines('path.join(root, WORKSPACE_DIRNAME)', CONSTANT)).toHaveLength(1);
    expect(offendingLines('const { LEGACY_WORKSPACE_DIRNAME } = x', CONSTANT)).toHaveLength(1);
    expect(offendingLines('const { PREVIOUS_WORKSPACE_DIRNAME } = x', CONSTANT)).toHaveLength(1);
    expect(offendingLines('// WORKSPACE_DIRNAME is the name', CONSTANT)).toEqual([]);
    expect(offendingLines('workspaceDir(root)', CONSTANT)).toEqual([]);
  });

  test('the previous-name matcher', () => {
    expect(offendingLines("path.join(root, '.mobile-automator')", PREVIOUS_NAME)).toHaveLength(1);
    expect(offendingLines("'move .mobile-automator/ by hand'", PREVIOUS_NAME)).toHaveLength(1);
    expect(offendingLines('// a .mobile-automator/ workspace', PREVIOUS_NAME)).toEqual([]);
    expect(offendingLines("'https://github.com/sh3lan93/mobile-automator'", PREVIOUS_NAME)).toEqual([]);
    expect(offendingLines('previousWorkspaceDir(root)', PREVIOUS_NAME)).toEqual([]);
  });

  test('layout.js holds the three names and the two path helpers', () => {
    const layout = require('../../src/workspace/layout');
    expect(layout.WORKSPACE_DIRNAME).toBe('.glight');
    expect(layout.PREVIOUS_WORKSPACE_DIRNAME).toBe('.mobile-automator');
    expect(layout.LEGACY_WORKSPACE_DIRNAME).toBe('mobile-automator');
    expect(layout.workspaceDir('/proj')).toBe(path.join('/proj', '.glight'));
    expect(layout.previousWorkspaceDir('/proj')).toBe(path.join('/proj', '.mobile-automator'));
    expect(Object.keys(layout).sort()).toEqual(
      ['LEGACY_WORKSPACE_DIRNAME', 'PREVIOUS_WORKSPACE_DIRNAME', 'WORKSPACE_DIRNAME', 'previousWorkspaceDir', 'workspaceDir'],
    );
  });
});
