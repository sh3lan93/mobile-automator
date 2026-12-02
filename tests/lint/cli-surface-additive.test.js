'use strict';

// Structural guard: the `mauto` command-line surface may only ever GROW (#372).
//
// Agents, CI scripts and host files (slash commands, rules, skills) call mauto
// by verb path, positional and flag. Removing or renaming any of them, or
// making an optional positional required, breaks a caller that works today.
// Nothing else pins this: action-coverage.test.js reads the verb set but does
// not freeze it.
//
// The baseline is tests/fixtures/cli_surface_v1.json: every command path
// (subcommands included, `mauto` being the root), its positional arguments in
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
// Regenerate the baseline with `node tests/lint/cli-surface-additive.test.js`
// only to ADD what a release added. Regenerating it so that an entry
// disappears is a breaking change: it needs a major version and the
// deprecation path in docs/reference/stability.md.

const fs = require('fs');
const path = require('path');

const BASELINE_PATH = path.join(__dirname, '..', 'fixtures', 'cli_surface_v1.json');
const ROOT = 'mauto';

// An option's value arity, from commander's Option fields: `required` is
// `<value>`, `optional` is `[value]`, neither is a bare flag.
function arity(option) {
  if (!option.required && !option.optional) return 'none';
  const inner = option.variadic ? 'value...' : 'value';
  return option.required ? `<${inner}>` : `[${inner}]`;
}

// What a caller may pass after the flag, per arity string.
function parseArity(a) {
  if (a === 'none') return { value: 'none', variadic: false };
  return { value: a.startsWith('<') ? 'required' : 'optional', variadic: a.endsWith('...>') || a.endsWith('...]') };
}

// Every way changing an option from `base` to `cur` arity breaks a caller.
function arityBreaks(base, cur) {
  const b = parseArity(base);
  const c = parseArity(cur);
  const found = [];
  if (b.value !== 'required' && c.value === 'required') found.push(`now requires a value (${base} -> ${cur})`);
  if (b.value !== 'none' && c.value === 'none') found.push(`no longer takes a value (${base} -> ${cur})`);
  if (b.variadic && !c.variadic && c.value !== 'none') found.push(`is no longer variadic (${base} -> ${cur})`);
  return found;
}

// The surface as the program registers it, keyed by space-joined command path.
function surface() {
  const { buildProgram } = require('../../src/cli');
  const commands = {};
  (function visit(cmd, at) {
    commands[at] = {
      arguments: cmd.registeredArguments.map((a) => ({
        name: a.name(),
        required: a.required,
        variadic: a.variadic,
      })),
      options: Object.fromEntries(
        cmd.options
          .filter((o) => o.long)
          .map((o) => [o.long, arity(o)])
          .sort(([a], [b]) => a.localeCompare(b))
      ),
    };
    for (const sub of cmd.commands) visit(sub, `${at} ${sub.name()}`);
  })(buildProgram({}), ROOT);
  return commands;
}

// Every way `current` breaks a caller of `baseline`. A pure function, so the
// fixture cases below can drive it without the real program.
function breakingChanges(baseline, current) {
  const found = [];
  for (const [at, base] of Object.entries(baseline)) {
    const cur = current[at];
    if (!cur) {
      found.push(`${at}: command removed`);
      continue;
    }
    for (const [opt, baseArity] of Object.entries(base.options)) {
      if (!(opt in cur.options)) found.push(`${at}: option ${opt} removed`);
      else for (const why of arityBreaks(baseArity, cur.options[opt])) found.push(`${at}: option ${opt} ${why}`);
    }
    base.arguments.forEach((b, i) => {
      const c = cur.arguments[i];
      if (!c) found.push(`${at}: positional <${b.name}> removed`);
      else if (c.name !== b.name) found.push(`${at}: positional <${b.name}> renamed to <${c.name}>`);
      else {
        if (!b.required && c.required) found.push(`${at}: positional <${b.name}> became required`);
        if (b.variadic && !c.variadic) found.push(`${at}: positional <${b.name}> is no longer variadic`);
      }
    });
    cur.arguments.slice(base.arguments.length).forEach((c) => {
      if (c.required) found.push(`${at}: new required positional <${c.name}>`);
    });
  }
  return found;
}

if (require.main === module) {
  const body = {
    _comment:
      'Generated by `node tests/lint/cli-surface-additive.test.js`. The frozen mauto CLI surface (#372). ' +
      'Regenerate only to add entries; an entry that disappears is a breaking change.',
    commands: surface(),
  };
  fs.writeFileSync(BASELINE_PATH, JSON.stringify(body, null, 2) + '\n');
  console.log(`wrote ${Object.keys(body.commands).length} command paths to ${BASELINE_PATH}`);
} else {
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')).commands;

  describe('CLI surface is additive over v1', () => {
    const current = surface();

    it('has a non-trivial baseline to compare against', () => {
      expect(Object.keys(baseline).length).toBeGreaterThan(40);
      expect(baseline[`${ROOT} result add-step`].options).toHaveProperty('--run-id', '<value>');
      expect(baseline[`${ROOT} validate`].options).toEqual({ '--strict': 'none' });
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
}
