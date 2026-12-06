'use strict';

// Brand-derived names have a single source: src/brand.js. This guard covers
// the environment-variable prefix (the first surface moved there, #484) and
// the names outside the workspace (#485): the daemon command and file, the
// session socket, the per-user socket directory, the handshake tag and the
// anonymous telemetry id.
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
//  c. A previous derived name (the 1.x daemon name, socket name, per-user
//     socket directory, handshake tag, anonymous id) is spelled in no file
//     under src/ or bin/ but src/brand.js, comments included. A hint that
//     must print the old daemon name builds it from PREVIOUS.DAEMON_NAME.
//  d. No .js / .mjs file under src/ or bin/ but src/brand.js spells a current
//     derived name in code; it is built from DAEMON_NAME, CLI_NAME or
//     USER_DIRNAME. Comments may name one.
//
// c and d match the name only where a derived-name suffix follows it, so the
// command name by itself (in help text, hints and guide prose until #486
// moves it) is not their business. For the same reason the per-user config
// directory, a bare quoted name passed to path.join, is not matched: it is
// spelled exactly like the command name. tests/unit/observe/consent.test.js
// pins that one by value.
//
// The names are read from src/brand.js, never restated here.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { stripComments } = require('./js-source');
const { ENV_PREFIX, CLI_NAME, DAEMON_NAME, PREVIOUS } = require('../../src/brand');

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

// A name followed by what makes it a derived name: `-session-` (the daemon
// and the handshake tag), `.sock`, `-anonymous`, and `-${` / `-<` (the
// per-user socket directory, in a template literal or in prose).
const derivedName = (name) => new RegExp(`${name}(?:-session-|\\.sock|-anonymous|-\\$\\{|-<)`);
const PREVIOUS_DERIVED = derivedName(PREVIOUS.CLI_NAME);
const CURRENT_DERIVED = derivedName(CLI_NAME);

const previousDerivedLines = (source) => matchingLines(source, (line) => PREVIOUS_DERIVED.test(line));
const currentDerivedLines = (source) => matchingLines(stripComments(source), (line) => CURRENT_DERIVED.test(line));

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
      `bin/${DAEMON_NAME}.js`,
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

  test('c. a previous derived name is spelled only in src/brand.js', () => {
    expect(scan(files, previousDerivedLines)).toEqual([]);
  });

  test('d. no source file spells a current derived name; they are built from the brand module', () => {
    expect(scan(files.filter((f) => /\.(js|mjs)$/.test(f)), currentDerivedLines)).toEqual([]);
  });

  test('the derived-name matchers', () => {
    expect(previousDerivedLines("if (!/mauto-session-daemon/.test(out)) return 'other';")).toEqual([1]);
    expect(previousDerivedLines('// see bin/mauto-session-daemon.js')).toEqual([1]);
    expect(previousDerivedLines("const SOCKET_NAME = 'mauto.sock';")).toEqual([1]);
    expect(previousDerivedLines('`mauto-session-proof:v1\\n`')).toEqual([1]);
    expect(previousDerivedLines("'mauto-anonymous'")).toEqual([1]);
    expect(previousDerivedLines('path.join(tmpdir(), `mauto-${getuid()}`)')).toEqual([1]);
    expect(previousDerivedLines('// <os.tmpdir()>/mauto-<uid>')).toEqual([1]);
    // The command name by itself is not a derived name.
    expect(previousDerivedLines("'Run mauto session end, then mauto setup.'")).toEqual([]);
    expect(previousDerivedLines(".name('mauto')")).toEqual([]);
    expect(previousDerivedLines('`pkill -f ${PREVIOUS.DAEMON_NAME}`')).toEqual([]);

    expect(currentDerivedLines("spawn('glight-session-daemon')")).toEqual([1]);
    expect(currentDerivedLines("const SOCKET_NAME = 'glight.sock';")).toEqual([1]);
    expect(currentDerivedLines('`glight-${getuid()}`')).toEqual([1]);
    expect(currentDerivedLines('// bin/glight-session-daemon.js writes this')).toEqual([]);
    expect(currentDerivedLines('const SOCKET_NAME = `${CLI_NAME}.sock`;')).toEqual([]);
    expect(currentDerivedLines("'Run glight session end.'")).toEqual([]);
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

  test('src/brand.js holds the daemon name, current and previous', () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, BRAND_FILE), 'utf8');
    expect(previousDerivedLines(source)).toHaveLength(1);
    expect(currentDerivedLines(source)).toHaveLength(1);
  });
});
