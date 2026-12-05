'use strict';

// Brand-derived names have a single source: src/brand.js. This guard covers
// the environment-variable prefix (the first surface moved there, #484).
//
//  a. The previous prefix is spelled in no file under src/ or bin/ but
//     src/brand.js, comments, guide prose and schema descriptions included.
//     The one old-named variable still honoured (the telemetry opt-out) builds
//     its name from PREVIOUS.ENV_PREFIX.
//  b. No .js / .mjs file under src/ or bin/ but src/brand.js spells a
//     current-prefix variable name in code. A reader calls readEnv('<SUFFIX>')
//     and a message that prints a name calls envName('<SUFFIX>'), so the
//     prefix changes in one place. Comments may name a variable (stripped
//     before matching, as in workspace-dirname-single-source.test.js), and
//     guide prose and schema descriptions are exempt: they document the names
//     to users.
//
// The prefixes are read from src/brand.js, never restated here.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { stripComments } = require('./js-source');
const { ENV_PREFIX, PREVIOUS } = require('../../src/brand');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BRAND_FILE = 'src/brand.js';

const CURRENT_NAME = new RegExp(`${ENV_PREFIX}[A-Z]`);

function matchingLines(text, test) {
  return text
    .split('\n')
    .map((line, i) => ({ n: i + 1, line }))
    .filter(({ line }) => test(line))
    .map(({ n }) => n);
}

const previousPrefixLines = (source) => matchingLines(source, (line) => line.includes(PREVIOUS.ENV_PREFIX));
const currentNameLines = (source) => matchingLines(stripComments(source), (line) => CURRENT_NAME.test(line));

function shippedFiles() {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'src', 'bin'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((f) => f && f !== BRAND_FILE && fs.existsSync(path.join(REPO_ROOT, f)));
}

function scan(files, lines) {
  const offenders = [];
  for (const file of files) {
    const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    for (const n of lines(source)) offenders.push(`${file}:${n}`);
  }
  return offenders;
}

describe('brand names have a single source', () => {
  const files = shippedFiles();

  test('the scan reaches the shipped code, guide prose and schemas', () => {
    expect(files).toEqual(expect.arrayContaining([
      'src/cli.js',
      'bin/mauto-session-daemon.js',
      'src/observe/telemetry.js',
      'src/guide/content/execute.aware.md',
      'src/schemas/config_schema.json',
    ]));
    expect(files).not.toContain(BRAND_FILE);
  });

  test('a. the previous environment prefix is spelled only in src/brand.js', () => {
    expect(scan(files, previousPrefixLines)).toEqual([]);
  });

  test('b. no source file spells a current environment variable name; they come from envName / readEnv', () => {
    expect(scan(files.filter((f) => /\.(js|mjs)$/.test(f)), currentNameLines)).toEqual([]);
  });

  test('the previous-prefix matcher', () => {
    expect(previousPrefixLines("env.MAUTO_LOG_DIR")).toEqual([1]);
    expect(previousPrefixLines("// MAUTO_LOG_DIR in a comment")).toEqual([1]);
    expect(previousPrefixLines("ok\nconst MAUTO_SERVER = 1;")).toEqual([2]);
    expect(previousPrefixLines("PREVIOUS.ENV_PREFIX + 'TELEMETRY'")).toEqual([]);
    expect(previousPrefixLines("'mauto-session-daemon'")).toEqual([]);
  });

  test('the current-name matcher', () => {
    expect(currentNameLines('process.env.GLIGHT_X')).toEqual([1]);
    expect(currentNameLines("env['GLIGHT_LOG_DIR']")).toEqual([1]);
    expect(currentNameLines('`set GLIGHT_TELEMETRY=0`')).toEqual([1]);
    expect(currentNameLines('// GLIGHT_LOG_DIR decides the directory')).toEqual([]);
    expect(currentNameLines('/* GLIGHT_LOG_DIR */ readEnv("LOG_DIR")')).toEqual([]);
    expect(currentNameLines("envName('LOG_DIR')")).toEqual([]);
    expect(currentNameLines("const ENV_PREFIX = 'GLIGHT_';")).toEqual([]);
  });

  test('src/brand.js holds both prefixes', () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, BRAND_FILE), 'utf8');
    expect(previousPrefixLines(source)).toHaveLength(1);
    expect(source).toContain(`'${ENV_PREFIX}'`);
  });
});
