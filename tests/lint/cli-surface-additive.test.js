'use strict';

// Structural guard: the `glight` command-line surface may only ever GROW (#372).
//
// Agents, CI scripts and host files (slash commands, rules, skills) call glight
// by verb path, positional and flag. Removing or renaming any of them, or
// making an optional positional required, breaks a caller that works today.
// Nothing else pins this: action-coverage.test.js reads the verb set but does
// not freeze it.
//
// The baseline is tests/fixtures/cli_surface_v2.json: every command path
// (subcommands included, `glight` being the root), its positional arguments in
// order (name, required, variadic) and its long option flags with the value
// each takes, read from buildProgram(). An option's arity is one of
// commander's spellings: `none` (a boolean flag), `[value]`, `<value>`,
// `[value...]`, `<value...>`. This guard fails when:
//   - a baseline command path is gone,
//   - a baseline long option is gone from its command,
//   - a baseline option's value got stricter: a flag or `[value]` that now
//     requires a value, a value-taking option that became a bare flag (the
//     value a caller passes would become a stray argument), or a variadic
//     option that now takes one value,
//   - a baseline positional is gone or renamed, became required, or stopped
//     being variadic,
//   - a command in the baseline gained a new REQUIRED positional.
// New commands, new options and new optional positionals pass, and so does
// loosening an option (`<value>` to `[value]`, a flag to `[value]`, one value
// to variadic).
//
// surface(), breakingChanges() and the regenerate command live in
// scripts/cli-surface-baseline.js. Regenerate the baseline with
// `node scripts/cli-surface-baseline.js` only to ADD what a release added: it
// refuses to write while any baseline entry is removed or tightened. Passing
// `--allow-breaking` to drop one is a breaking change: it needs a major
// version and the deprecation path in docs/reference/stability.md. This file
// never writes the fixture; the script's tests below write a temp copy.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT, surface, breakingChanges, readBaseline, main } = require('../../scripts/cli-surface-baseline');

const baseline = readBaseline();

describe('CLI surface is additive over v2', () => {
  const current = surface();

  it('has a non-trivial baseline to compare against', () => {
    expect(Object.keys(baseline).length).toBeGreaterThan(40);
    expect(baseline[`${ROOT} result add-step`].options).toHaveProperty('--run-id', '<value>');
    expect(baseline[`${ROOT} validate`].options).toHaveProperty('--strict', 'none');
    expect(baseline[`${ROOT} run`].arguments).toEqual([{ name: 'scenario', required: true, variadic: false }]);
  });

  it('removes, renames or tightens nothing in the baseline', () => {
    expect(breakingChanges(baseline, current)).toEqual([]);
  });
});

// The comparison is only as good as what it reports, so drive it through
// every rule with a fixture that is not the real program.
describe('breakingChanges()', () => {
  const base = {
    [ROOT]: { arguments: [], options: { '--human': 'none' } },
    [`${ROOT} go`]: {
      arguments: [
        { name: 'a', required: true, variadic: false },
        { name: 'b', required: false, variadic: true },
      ],
      options: { '--x': 'none', '--opt': '[value]', '--req': '<value>', '--many': '<value...>' },
    },
  };
  const clone = () => JSON.parse(JSON.stringify(base));

  it('passes an unchanged surface and additions', () => {
    const cur = clone();
    cur[`${ROOT} new`] = { arguments: [{ name: 'n', required: true, variadic: false }], options: {} };
    cur[`${ROOT} go`].options['--y'] = '<value>';
    cur[`${ROOT} go`].options['--x'] = '[value]';
    cur[`${ROOT} go`].options['--req'] = '[value...]';
    cur[`${ROOT} go`].arguments[0].required = false;
    cur[`${ROOT} go`].arguments.push({ name: 'c', required: false, variadic: false });
    expect(breakingChanges(base, cur)).toEqual([]);
  });

  it.each([
    ['a removed command', (c) => delete c[`${ROOT} go`], 'command removed'],
    ['a removed option', (c) => delete c[`${ROOT} go`].options['--x'], 'option --x removed'],
    ['a flag that now requires a value', (c) => (c[`${ROOT} go`].options['--x'] = '<value>'), '--x now requires a value'],
    ['an optional value made required', (c) => (c[`${ROOT} go`].options['--opt'] = '<value>'), '--opt now requires a value'],
    ['a value option made a bare flag', (c) => (c[`${ROOT} go`].options['--req'] = 'none'), '--req no longer takes a value'],
    ['a variadic option made single', (c) => (c[`${ROOT} go`].options['--many'] = '<value>'), '--many is no longer variadic'],
    ['a removed positional', (c) => c[`${ROOT} go`].arguments.pop(), 'positional <b> removed'],
    ['a renamed positional', (c) => (c[`${ROOT} go`].arguments[0].name = 'z'), 'renamed to <z>'],
    ['an optional positional made required', (c) => (c[`${ROOT} go`].arguments[1].required = true), 'became required'],
    ['a variadic positional made single', (c) => (c[`${ROOT} go`].arguments[1].variadic = false), 'no longer variadic'],
    [
      'a new required positional',
      (c) => c[`${ROOT} go`].arguments.push({ name: 'c', required: true, variadic: false }),
      'new required positional <c>',
    ],
  ])('fails %s', (_label, mutate, message) => {
    const cur = clone();
    mutate(cur);
    const found = breakingChanges(base, cur);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(message);
  });
});

// The regenerate script must not be a way around the guard above: it compares
// before it writes, and only --allow-breaking overrides that. Driven against a
// temp copy, never tests/fixtures/cli_surface_v2.json.
describe('scripts/cli-surface-baseline.js main()', () => {
  const base = {
    [ROOT]: { arguments: [], options: { '--human': 'none' } },
    [`${ROOT} validate`]: { arguments: [], options: { '--strict': 'none' } },
  };
  const narrowed = {
    [ROOT]: base[ROOT],
    [`${ROOT} validate`]: { arguments: [], options: {} },
  };
  let dir;
  let file;
  const quiet = { log: () => {}, error: () => {} };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-surface-'));
    file = path.join(dir, 'baseline.json');
    fs.writeFileSync(file, JSON.stringify({ commands: base }));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('refuses to write, exits 1 and names every breaking change', () => {
    const errors = [];
    const before = fs.readFileSync(file, 'utf8');
    expect(main([], { current: narrowed, baselinePath: file, log: () => {}, error: (m) => errors.push(m) })).toBe(1);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(errors.join('\n')).toContain(`${ROOT} validate: option --strict removed`);
  });

  it('writes a breaking surface only with --allow-breaking', () => {
    expect(main(['--allow-breaking'], { current: narrowed, baselinePath: file, ...quiet })).toBe(0);
    expect(readBaseline(file)).toEqual(narrowed);
  });

  it('writes additions without the flag', () => {
    const grown = { ...base, [`${ROOT} new`]: { arguments: [], options: {} } };
    expect(main([], { current: grown, baselinePath: file, ...quiet })).toBe(0);
    expect(readBaseline(file)).toEqual(grown);
  });

  it('rejects an unknown argument without writing', () => {
    const before = fs.readFileSync(file, 'utf8');
    expect(main(['--allow-breakin'], { current: narrowed, baselinePath: file, ...quiet })).toBe(2);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });
});
