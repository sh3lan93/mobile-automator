'use strict';

// Regression tests for issue #146: commander parse errors (unknown option,
// missing option value, missing argument, unknown subcommand, …) must NOT
// bypass the uniform `{ok,error,hint,schema_version}` envelope contract.
// Without exitOverride, commander printed bare text to stderr and called
// process.exit(1) itself. These tests drive the REAL program through run()
// (which uses the real defaultEmit -> process.exit path) and assert stdout is
// always one JSON envelope with kind `invalid_input` + exit 3 — never bare
// text, never a stack trace.

const fs = require('fs');
const path = require('path');
const { CommanderError } = require('commander');

const cli = require('../../src/cli');
const { captureProcessIO } = require('../helpers/cli-harness');

// Run the real CLI entry point, capturing every write + exit code. stderr is
// captured because `diagnose()` dumps `err.stack` there for the `internal`
// kind — so a misclassified parse failure shows up as stderr noise as well as
// a wrong `error.kind`.
const runCli = (argv) => captureProcessIO(() => cli.run(['node', 'glight', ...argv]));

// The single JSON envelope line on stdout (everything else is ignored).
function envelopeLine(writes) {
  const json = writes.find((w) => w.trim().startsWith('{'));
  expect(json).toBeDefined();
  return JSON.parse(json);
}

describe('commander parse errors -> envelope (#146)', () => {
  test('unknown option: `glight elements --nonexistent-flag` -> invalid_input envelope, exit 3', async () => {
    const { writes, exitCodes } = await runCli(['elements', '--nonexistent-flag']);

    const env = envelopeLine(writes);
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toMatch(/unknown option '--nonexistent-flag'/);
    expect(env.hint).toMatch(/^Usage: glight elements/);
    expect(env.schema_version).toBe('2.1');
    expect(exitCodes).toEqual([3]);
  });

  test('missing requiredOption: `glight result add-step` (no --run-id) -> envelope, not bare text', async () => {
    const { writes, exitCodes } = await runCli(['result', 'add-step']);

    const env = envelopeLine(writes);
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toMatch(/required option '--run-id <id>' not specified/);
    expect(env.hint).toMatch(/^Usage: glight result add-step/);
    expect(exitCodes).toEqual([3]);
  });

  // Regression for the gap the original allowlist left open. Distinct from the
  // case above despite the near-identical commander code name: there the
  // required option was never supplied (`missingMandatoryOptionValue`); here it
  // IS supplied and its VALUE is missing (`optionMissingArgument`). That second
  // code was absent from COMMANDER_PARSE_CODES, so this invocation produced
  // `kind:"internal"`, exit 1, and a 10-frame stack trace on stderr.
  test('supplied option with no value: `glight result add-step --run-id` -> invalid_input, clean stderr', async () => {
    const { writes, errWrites, exitCodes } = await runCli(['result', 'add-step', '--run-id']);

    const env = envelopeLine(writes);
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toMatch(/option '--run-id <id>' argument missing/);
    expect(env.hint).toMatch(/^Usage: glight result add-step/);
    expect(exitCodes).toEqual([3]);
    expect(errWrites.join('')).toBe('');
  });

  test('unknown subcommand: `glight result nope` -> envelope', async () => {
    const { writes, exitCodes } = await runCli(['result', 'nope']);

    const env = envelopeLine(writes);
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toMatch(/unknown command 'nope'/);
    expect(exitCodes).toEqual([3]);
  });

  test('missing required argument: `glight screenshot` (needs <path>) -> envelope', async () => {
    const { writes, exitCodes } = await runCli(['screenshot']);

    const env = envelopeLine(writes);
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.error.message).toMatch(/required argument 'path'/);
    expect(exitCodes).toEqual([3]);
  });

  test('`glight --help` keeps human-readable help output + exit 0 (no envelope)', async () => {
    const { writes, exitCodes } = await runCli(['--help']);

    const text = writes.join('');
    expect(text).toMatch(/Usage: glight/);
    // Not `/^\s*\{/` — without the `m` flag that only inspects the START of the
    // joined string, which help output never occupies, so it passed vacuously.
    expect(text).not.toContain('"schema_version"');
    expect(exitCodes).toEqual([0]);
  });

  test('subcommand help: `glight result add-step --help` -> help text + exit 0, no envelope', async () => {
    const { writes, exitCodes } = await runCli(['result', 'add-step', '--help']);

    const text = writes.join('');
    expect(text).toMatch(/Usage: glight result add-step/);
    expect(text).not.toContain('"schema_version"');
    expect(exitCodes).toEqual([0]);
  });

  test('`glight --version` keeps human-readable version output + exit 0 (no envelope)', async () => {
    const { writes, exitCodes } = await runCli(['--version']);

    const text = writes.join('');
    expect(text.trim()).toMatch(/^\d+\.\d+\.\d+/); // semver
    expect(text).not.toContain('"schema_version"');
    expect(exitCodes).toEqual([0]);
  });

  test('`--human` renders a parse failure readably (not JSON), still exit 3', async () => {
    const { writes, exitCodes } = await runCli(['elements', '--nonexistent-flag', '--human']);

    const text = writes.join('');
    expect(text).toMatch(/error \[invalid_input\]:/);
    expect(text).toMatch(/hint: Usage: glight elements/);
    expect(text).not.toContain('"schema_version"');
    expect(exitCodes).toEqual([3]);
  });

  // PROPERTY: every malformed invocation — whatever commander calls it
  // internally — yields exactly one `invalid_input` envelope on stdout, exit 3,
  // and NOTHING on stderr. The previous version of this guard iterated the same
  // four codes the implementation allowlisted, so it could only ever confirm
  // what the code already did; it passed green while `--run-id` (no value)
  // emitted `internal` + a stack trace.
  describe.each([
    ['unknown option', ['elements', '--nonexistent-flag']],
    ['missing argument', ['screenshot']],
    ['unsupplied required option', ['result', 'add-step']],
    ['supplied option with no value', ['result', 'add-step', '--run-id']],
    ['unknown subcommand', ['result', 'nope']],
  ])('malformed invocation: %s', (_label, argv) => {
    test('-> exactly one invalid_input envelope, exit 3, clean stderr', async () => {
      const { writes, errWrites, exitCodes } = await runCli(argv);

      const jsonLines = writes.filter((w) => w.trim().startsWith('{'));
      expect(jsonLines).toHaveLength(1);

      const env = JSON.parse(jsonLines[0]);
      expect(env.ok).toBe(false);
      expect(env.error.kind).toBe('invalid_input');
      expect(exitCodes).toEqual([3]);
      expect(errWrites.join('')).toBe('');
    });
  });

  // DRIFT GUARD: assert against commander's REAL code surface rather than a
  // hand-copied list. Every code commander can emit must be a deliberate
  // decision — either a display outcome (help/version, handled in run()) or a
  // parse failure. None may reach `internal`, which is the panic bucket: it
  // maps to exit 1 and makes `diagnose()` dump a stack trace. A commander
  // upgrade that introduces a new code now fails this test instead of silently
  // turning a user typo into a fake crash.
  test('no commander error code falls through to the `internal` bucket', () => {
    // commander's `exports` map forbids deep subpath requires, so locate
    // lib/command.js relative to the resolved package entry point instead.
    const commanderRoot = path.dirname(require.resolve('commander'));
    const commanderSource = fs.readFileSync(
      path.join(commanderRoot, 'lib', 'command.js'),
      'utf8'
    );
    const codes = [...new Set(commanderSource.match(/'commander\.[a-zA-Z]+'/g) || [])].map((q) =>
      q.slice(1, -1)
    );

    // Sanity-check the scan itself: commander v12 defines 13 codes. If this
    // trips, the source layout changed and the guard below is inspecting air.
    expect(codes.length).toBeGreaterThanOrEqual(10);

    // Display outcomes never reach toEnvelope — run() short-circuits them.
    const DISPLAY_OUTCOMES = new Set([
      'commander.help',
      'commander.helpDisplayed',
      'commander.version',
    ]);

    const misclassified = codes
      .filter((code) => !DISPLAY_OUTCOMES.has(code))
      .filter((code) => cli.toEnvelope(new CommanderError(1, code, 'synthetic')).exitKind !== 'invalid_input');

    expect(misclassified).toEqual([]);
  });
});

// Issue #390: an unquoted `$VAR` holding "--device X" is one argv element in
// zsh. Commander reports an unknown option (or a missing required one, which
// it checks first); only the hint says why.
describe('a flag and its value in one argument -> hint names the cause (#390)', () => {
  const TAP_USAGE = 'Usage: glight tap [options]';
  const AT_MISSING = "error: required option '--at <x,y>' not specified";
  const joinedValue = (token, flag) =>
    `\`${token}\` arrived as one argument; pass \`${flag}\` and its value separately (zsh does not split unquoted variables).`;
  const joinedBoolean = (token, flag) =>
    `\`${token}\` arrived as one argument; \`${flag}\` takes no value, so pass each word as its own argument (zsh does not split unquoted variables).`;

  async function parseFailure(argv) {
    const { writes, errWrites, exitCodes } = await runCli(argv);
    const env = envelopeLine(writes);
    expect(Object.keys(env).sort()).toEqual(['error', 'hint', 'ok', 'schema_version']);
    expect(Object.keys(env.error).sort()).toEqual(['kind', 'message']);
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(exitCodes).toEqual([3]);
    expect(errWrites.join('')).toBe('');
    return { message: env.error.message, hint: env.hint };
  }

  test.each([
    [
      'unknown option on tap',
      ['tap', '--at', '1,2', '--device Pixel_9_Pro'],
      "error: unknown option '--device Pixel_9_Pro'",
      `${joinedValue('--device Pixel_9_Pro', '--device')} ${TAP_USAGE}`,
    ],
    [
      'required option on tap',
      ['tap', '--at 1,2'],
      AT_MISSING,
      `${joinedValue('--at 1,2', '--at')} ${TAP_USAGE}`,
    ],
    [
      'required option before a real `--`',
      ['tap', '--at 1,2', '--', 'text'],
      AT_MISSING,
      `${joinedValue('--at 1,2', '--at')} ${TAP_USAGE}`,
    ],
    [
      'joined token after an operand',
      ['screenshot', 'out.png', '--device X'],
      "error: unknown option '--device X'\n(Did you mean --device?)",
      `${joinedValue('--device X', '--device')} Usage: glight screenshot [options] <path>`,
    ],
    [
      'joined token after a bare `-` operand',
      ['tap', '-', '--at 1,2'],
      AT_MISSING,
      `${joinedValue('--at 1,2', '--at')} ${TAP_USAGE}`,
    ],
    [
      'boolean flag inherited from the root',
      ['elements', '--human yes'],
      "error: unknown option '--human yes'",
      `${joinedBoolean('--human yes', '--human')} Usage: glight elements [options]`,
    ],
    [
      'nested verb',
      ['result', 'add-step', '--run-id X'],
      "error: required option '--run-id <id>' not specified",
      `${joinedValue('--run-id X', '--run-id')} Usage: glight result add-step [options]`,
    ],
    [
      'value with more whitespace',
      ['tap', '--at 1, 2'],
      AT_MISSING,
      `${joinedValue('--at 1, 2', '--at')} ${TAP_USAGE}`,
    ],
    [
      'tab',
      ['tap', '--at\t1,2'],
      AT_MISSING,
      `${joinedValue('--at\t1,2', '--at')} ${TAP_USAGE}`,
    ],
    [
      'newline',
      ['tap', '--at\n1,2'],
      AT_MISSING,
      `${joinedValue('--at\n1,2', '--at')} ${TAP_USAGE}`,
    ],
    // Only the copy before `--` is a joined flag (#401).
    [
      'joined token repeated as a literal after `--`',
      ['tap', '--at 1,2', '--', '--at 1,2'],
      AT_MISSING,
      `${joinedValue('--at 1,2', '--at')} ${TAP_USAGE}`,
    ],
    // Commander takes this `--` as the value of --device, so it separates nothing.
    [
      'joined token after a `--` that is an option value',
      ['tap', '--device', '--', '--at 1,2'],
      AT_MISSING,
      `${joinedValue('--at 1,2', '--at')} ${TAP_USAGE}`,
    ],
    // Every leftover is looked at, not only the first flag-like one (#400).
    [
      'joined token after an unknown flag',
      ['tap', '--bogus', '--at 1,2'],
      AT_MISSING,
      `${joinedValue('--at 1,2', '--at')} ${TAP_USAGE}`,
    ],
    [
      'joined token after a misspelled joined one',
      ['tap', '--devce X', '--at 1,2'],
      AT_MISSING,
      `${joinedValue('--at 1,2', '--at')} ${TAP_USAGE}`,
    ],
    [
      'joined token after the unknown flag the message names',
      ['tap', '--at', '1,2', '--bogus', '--device X'],
      "error: unknown option '--bogus'",
      `${joinedValue('--device X', '--device')} ${TAP_USAGE}`,
    ],
    [
      'first of two joined tokens',
      ['tap', '--at 1,2', '--device X'],
      AT_MISSING,
      `${joinedValue('--at 1,2', '--at')} ${TAP_USAGE}`,
    ],
  ])('%s', async (_label, argv, message, hint) => {
    expect(await parseFailure(argv)).toEqual({ message, hint });
  });

  test.each([
    ['misspelled flag', ['tap', '--at', '1,2', '--devce X'], TAP_USAGE],
    ['flag the verb does not register', ['tap', '--at', '1,2', '--run-id X'], TAP_USAGE],
    ['unknown flag without whitespace', ['elements', '--nonexistent-flag'], 'Usage: glight elements [options]'],
    ['registered flag present, required one absent', ['tap', '--device', 'X Y'], TAP_USAGE],
    // Another commander code, with the joined token still among the leftovers.
    ['unknown command', ['nope', '--human yes'], 'Usage: glight [options] [command]'],
    // Text after `--` is an operand, although commander drops the separator.
    ['literal after `--`', ['tap', '--', '--at 1,2'], TAP_USAGE],
    ['literal after a flag and `--`', ['tap', '--device', 'X', '--', '--at 1,2'], TAP_USAGE],
    ['literal after an unknown flag and `--`', ['tap', '--bogus', '--', '--at 1,2'], TAP_USAGE],
    ['literal between two `--`', ['tap', '--bogus', '--', '--at 1,2', '--', 'x'], TAP_USAGE],
    // The flag is an option's value before `--` and a literal after it.
    ['literal flag without whitespace', ['tap', '--device', '--at', '--', '--at'], TAP_USAGE],
    // The same text is an option's value before `--` (#401).
    ['literal whose text is also an option value', ['tap', '--device', '--at 1,2', '--', '--at 1,2'], TAP_USAGE],
    [
      'literal whose text is also an option value, after an unknown flag',
      ['tap', '--bogus', '--device', '--at 1,2', '--', '--at 1,2'],
      TAP_USAGE,
    ],
    [
      'literal whose text is also an option value, on a nested verb',
      ['result', 'add-step', '--step-id', '--run-id X', '--', '--run-id X'],
      'Usage: glight result add-step [options]',
    ],
    ['operand with whitespace that is not a flag', ['tap', 'at 1,2'], TAP_USAGE],
  ])('%s keeps the usage-only hint', async (_label, argv, hint) => {
    expect((await parseFailure(argv)).hint).toBe(hint);
  });

  // No verb registers an optional-value flag today, so add one to a verb.
  test('optional-value flag takes a value', async () => {
    const program = cli.buildProgram();
    program.commands.find((c) => c.name() === 'elements').option('--depth [n]', 'synthetic');

    await expect(
      program.parseAsync(['node', 'glight', 'elements', '--depth 3'])
    ).rejects.toMatchObject({
      code: 'commander.unknownOption',
      hint: `${joinedValue('--depth 3', '--depth')} Usage: glight elements [options]`,
    });
  });

  test('--human renders the sentence and the usage line', async () => {
    const { writes, exitCodes } = await runCli(['tap', '--at', '1,2', '--device X', '--human']);

    expect(writes.join('')).toContain(`hint: ${joinedValue('--device X', '--device')} ${TAP_USAGE}`);
    expect(exitCodes).toEqual([3]);
  });
});
