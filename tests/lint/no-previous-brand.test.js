'use strict';

// The 1.x names are gone (#483): no file in the repository spells one, except
// where ALLOWLIST below says why it must. The guard reads every text file git
// knows (tracked, or untracked and not ignored) and fails with the offending
// `file:line` list.
//
// What counts as a previous name, all built from PREVIOUS in src/brand.js:
//
//  - the command name as a word, in any case, with `_` and `-` as word edges:
//    the command, the daemon name, the environment prefix and its variables,
//    and the 1.x field names that start with it;
//  - the package name, in any case: also the 1.x workspace folder, the old
//    repository slug and the old docs URL;
//  - the product name written as two words, in any case.
//
// The package name written as one word or with an underscore is not matched:
// the sample and showcase apps keep their application ids.
//
// Two rules:
//
//  1. A previous name appears only where ALLOWLIST permits it.
//  2. The old repository slug and the old docs URL appear only where
//     URL_ALLOWLIST says: the historical records (docs-corpus.js HISTORICAL),
//     this file and the redirect kit. So no live link points at them, and
//     ALLOWLIST does not relax this rule.
//
// An ALLOWLIST entry is { paths, why } with an optional `line` or `token`:
//
//  - paths: repo-relative; a path ending in `/` covers everything below it.
//  - no `line`, no `token`: the whole file may name the old brand.
//  - line: only lines matching it may.
//  - token: only that text may; the rest of the line is still checked.
//  - why: the reason the old name has to stay there. Required.
//
// Prefer the narrowest form. Every path of every entry must still permit
// something that exists, or the stale-entry test fails: delete the path when
// the old name leaves it.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, HISTORICAL, repoFiles } = require('./docs-corpus');
const { PREVIOUS } = require('../../src/brand');

const SELF = 'tests/lint/no-previous-brand.test.js';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const OWNER = 'sh3lan93';
const [FIRST_WORD, SECOND_WORD] = PREVIOUS.PACKAGE_NAME.split('-');

const PREVIOUS_NAME = new RegExp(
  [
    `(?<![a-z0-9])${escapeRe(PREVIOUS.CLI_NAME)}(?![a-z0-9])`,
    escapeRe(PREVIOUS.PACKAGE_NAME),
    `${escapeRe(FIRST_WORD)} ${escapeRe(SECOND_WORD)}`,
  ].join('|'),
  'i'
);

const PREVIOUS_URL = new RegExp(
  `${OWNER}/${escapeRe(PREVIOUS.PACKAGE_NAME)}|${OWNER}\\.github\\.io/${escapeRe(PREVIOUS.PACKAGE_NAME)}`,
  'i'
);

// A line that names a 1.x name beside what replaced it, or says it is a 1.x
// leftover: the shape of every upgrade pointer outside the upgrade guide.
const UPGRADE_LINE = /1\.x|before 2\.0|in 2\.0|\.glight|GLIGHT_|still set/;

// A line about `judge.by`, whose 1.x value the frozen result schema keeps.
const JUDGE_LINE = /judge|"by"|\bby: 'mauto'|decided the verdict|only the in-process runner writes/i;

const ALLOWLIST = [
  // ── 1. The owners of the previous names ──────────────────────────────────
  {
    paths: ['src/brand.js', 'tests/unit/brand.test.js'],
    why: 'PREVIOUS: the one place shipped code spells the 1.x names, and its unit test',
  },
  {
    paths: [
      'src/workspace/layout.js',
      'src/workspace/discover.js',
      'tests/unit/workspace/discover.test.js',
      'tests/integration/cli-workspace-discovery.test.js',
    ],
    why: 'the 1.x and the older visible workspace folder names: discovery recognises them so a verb can name the fix',
  },
  {
    paths: ['tests/unit/migrate/', 'tests/integration/migrate.test.js'],
    why: '`glight migrate` moves a 1.x project over; its tests build one (src/migrate/ itself reads the names from PREVIOUS)',
  },

  // ── 2. Frozen 1.x-era schema names ───────────────────────────────────────
  {
    paths: ['src/', 'tests/', 'docs/', 'PRIVACY.md'],
    token: /(?<![a-z0-9_])mauto_version(?![a-z0-9_])/,
    why: 'the `mauto_version` field of the result schema and of a telemetry event: both are frozen, so the field keeps its 1.x name',
  },
  {
    paths: [
      'src/result/flags.js',
      'src/run/assertions.js',
      'src/schemas/result_schema.json',
      'docs/reference/result-schema.md',
      'tests/unit/result/',
      'tests/unit/run/runner.test.js',
      'tests/unit/cli/run-verb.test.js',
      'tests/unit/cli/result-provenance.test.js',
      'tests/unit/e2e-harness/normalize-result.test.js',
    ],
    line: JUDGE_LINE,
    why: 'the `judge.by` value the CLI writes for its own verdict: an enum value of the frozen result schema',
  },
  {
    paths: ['tests/unit/result/bytes/'],
    token: /executor mauto version/,
    why: 'the HTML report labels an executor fact by its field name, so the pinned report bytes show the frozen `mauto_version` as words',
  },
  {
    paths: ['src/setup/scaffold.js', 'tests/unit/setup/scaffold.test.js'],
    line: /Managed by `mauto setup`/,
    why: 'the two .gitignore bodies 1.x setup wrote, pinned byte for byte so setup can recognise and replace an unedited one',
  },
  {
    paths: [
      'tests/fixtures/config_schema_v1.json',
      'tests/fixtures/result_schema_v1.json',
      'tests/fixtures/result_schema_v2.0.json',
      'tests/fixtures/scenario_schema_v2.0.json',
      'tests/fixtures/scenario_schema_v2.1.json',
      'tests/fixtures/scenario_schema_v2.2.json',
      'tests/fixtures/subscenario_schema_v1.json',
    ],
    why: 'byte-copied schema baselines of released versions: the additivity guards compare against them, so they are never edited',
  },
  {
    paths: ['sample-app/scenarios/golden/golden_search_empty.result.json'],
    why: 'a golden result file a 1.x run wrote: its provenance note and `judge.by` values are that run\'s',
  },

  // ── 3. Upgrade documentation ─────────────────────────────────────────────
  {
    paths: ['docs/guides/upgrade-to-2.md', 'docs/reference/stability.md'],
    why: 'the upgrade guide and the stability promise list each 1.x name beside its 2.0 name',
  },
  {
    paths: ['docs/reference/cli-verbs.md'],
    line: /\.mobile-automator|1\.x|previous_|leftovers|host_files|older visible/,
    why: 'the `migrate` and `doctor` sections name what they move and report',
  },
  {
    paths: [
      'README.md',
      'TROUBLESHOOTING.md',
      'CLAUDE.md',
      'docs/faq.md',
      'docs/getting-started/installation.md',
      'docs/guides/index.md',
      'docs/concepts/architecture.md',
      'docs/concepts/skills.md',
    ],
    line: UPGRADE_LINE,
    why: 'pointers to the upgrade: a reader who knows the tool by its 1.x name has to find them',
  },

  {
    paths: ['scripts/pages-redirect/README.md'],
    why: 'the redirect kit for the old docs URL: its README names the old address and the stub repository that would serve it',
  },

  // ── 4. History ───────────────────────────────────────────────────────────
  {
    paths: HISTORICAL,
    why: 'historical records: true on the date written, never rewritten',
  },
  {
    paths: ['scripts/build_changelog_page.py'],
    line: /as `mobile-automator`\)/,
    why: 'the changelog page intro says under which name the releases before 2.0 were published',
  },
  {
    paths: ['SECURITY.md'],
    line: /published as `mobile-automator`|npm view mobile-automator dist-tags/,
    why: 'supported versions: the 1.x line is published under the old package name (wording is the owner\'s to change)',
  },
  {
    paths: ['LICENSE'],
    line: /^\s*Copyright 2025 mobile-automator contributors$/,
    why: 'the copyright line names the holder as first published (the owner\'s to change)',
  },

  // ── 5. Things that still run a published 1.x ─────────────────────────────
  // S9 (#492) removes every entry in this group: when the two workflows
  // install 2.0, their scripts, write-ups and guards take the current names.
  {
    paths: [
      '.github/workflows/showcase-replay.yml',
      '.github/workflows/case-study-notesnook.yml',
      'showcase-app/ci/',
      'case-study/',
    ],
    why: 'S9 (#492) removes: the workflows install the 1.x release from npm, so they and their scripts call its command and read its workspace',
  },
  {
    paths: ['docs/case-studies/notesnook.md', 'showcase-app/README.md'],
    why: 'S9 (#492) removes: the case-study write-up and the showcase "run it in CI" walkthrough describe those 1.x workflows',
  },
  {
    paths: [
      'tests/lint/showcase-replay-workflow.test.js',
      'tests/lint/showcase-walkthrough.test.js',
      'tests/lint/case-study-workflow.test.js',
      'tests/lint/case-study-scenarios.test.js',
      'tests/unit/showcase-ci/',
      'tests/unit/case-study/',
    ],
    why: 'S9 (#492) removes: the guards and unit tests of those workflows and scripts pin the 1.x names they use',
  },
  {
    paths: ['tests/lint/CLAUDE.md'],
    line: /showcase replay workflow|case-study workflow/,
    why: 'S9 (#492) removes: the two paragraphs that describe those guards',
  },
  {
    paths: ['.gitignore', 'showcase-app/.gitignore'],
    line: /^\.mobile-automator\/$|[Cc]ase-study/,
    why: 'S9 (#492) removes: the workspace the 1.x workflows create in CI is ignored',
  },

  // ── 6. Guards that name the old strings in order to ban them ─────────────
  {
    paths: [
      SELF,
      'tests/lint/brand-single-source.test.js',
      'tests/lint/workspace-dirname-single-source.test.js',
      'tests/lint/retired-gates.test.js',
      'tests/lint/docs-no-stale-extension.test.js',
    ],
    why: 'guards: each spells the names it bans, in its patterns and its matcher tests',
  },
  {
    paths: ['tests/unit/guide/execute-content.test.js', 'tests/unit/guide/generate-content.test.js'],
    line: /mobile-automator\\\//,
    why: 'the pattern that keeps the older visible folder name out of the emitted guides',
  },

  // ── 7. Tests that exercise old-name handling on purpose ──────────────────
  {
    paths: [
      'tests/unit/init/doctor.test.js',
      'tests/unit/init/host-plan.test.js',
      'tests/unit/init/adapters.test.js',
      'tests/integration/cli-smoke.test.js',
    ],
    why: '`doctor` reports and `init` replaces what 1.x left in a project; these tests plant the 1.x files, MCP entry and variables',
  },
  {
    paths: ['tests/unit/observe/telemetry.test.js', 'tests/unit/cli.test.js'],
    line: /MAUTO_TELEMETRY/,
    why: 'the one 1.x variable still honoured: the telemetry opt-out keeps holding after the rename',
  },
  {
    paths: ['tests/unit/observe/consent.test.js'],
    line: /'mauto', 'telemetry-consent\.json'/,
    why: 'the 1.x per-user consent record that `migrate` copies from, pinned by value',
  },
  {
    paths: ['tests/unit/device/daemon-pid-identity.test.js'],
    line: /mauto-session-daemon/,
    why: 'a 1.x daemon must not be taken for this version\'s daemon',
  },
  {
    paths: ['tests/unit/device/session-protocol.test.js'],
    line: /mauto-session-proof|nonexistent-mauto-proof-root/,
    why: 'the handshake tag changed with the name, so a 1.x proof must not verify; the root string is the input of a pinned HMAC',
  },
  {
    paths: ['tests/unit/workspace/safe-fs-project.test.js'],
    line: /const previous = /,
    why: 'the 1.x workspace path, for the rename `migrate` does through safe-fs',
  },
];

// Rule 2's own, shorter list: where an old repository or docs URL may stand.
const URL_ALLOWLIST = [
  { paths: HISTORICAL, why: 'historical records: their links keep working through the redirect of the renamed repository' },
  { paths: [SELF], why: 'this guard: its matcher test spells the URLs it bans' },
  {
    paths: ['scripts/pages-redirect/README.md'],
    why: 'the redirect kit: it names the old docs URL it redirects from and the old repository slug a stub would take',
  },
];

const covers = (entryPath, file) => (entryPath.endsWith('/') ? file.startsWith(entryPath) : file === entryPath);
const entriesFor = (file, allowlist) => allowlist.filter((e) => e.paths.some((p) => covers(p, file)));
const isWholeFile = (entry) => !entry.line && !entry.token;
const withoutToken = (line, entry) => line.replace(new RegExp(entry.token.source, 'gi'), '');

// Whether `entry` lets this line name the old brand.
function permits(entry, line) {
  if (isWholeFile(entry)) return true;
  if (entry.line) return entry.line.test(line);
  return !PREVIOUS_NAME.test(withoutToken(line, entry));
}

// The 1-based numbers of the lines of `text` that name the old brand and that
// no entry permits. Tokens of every entry are removed first, so two frozen
// names on one line are both let through.
function offendingLines(text, entries) {
  if (entries.some(isWholeFile)) return [];
  const tokens = entries.filter((e) => e.token);
  const lines = entries.filter((e) => e.line);
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (!PREVIOUS_NAME.test(line)) return;
    const rest = tokens.reduce(withoutToken, line);
    if (!PREVIOUS_NAME.test(rest)) return;
    if (lines.some((e) => e.line.test(line))) return;
    out.push(i + 1);
  });
  return out;
}

const urlLines = (text) =>
  text
    .split('\n')
    .map((line, i) => (PREVIOUS_URL.test(line) ? i + 1 : 0))
    .filter(Boolean);

// Every text file of the repository as { file, text }. A file with a NUL byte
// in its first 8000 bytes is binary (git's own test) and is skipped.
function textFiles() {
  const out = [];
  for (const file of repoFiles()) {
    const abs = path.join(REPO_ROOT, file);
    let stat;
    try {
      stat = fs.lstatSync(abs);
    } catch {
      continue; // deleted in the working tree, not yet staged
    }
    if (!stat.isFile()) continue;
    const bytes = fs.readFileSync(abs);
    if (bytes.subarray(0, 8000).includes(0)) continue;
    out.push({ file, text: bytes.toString('utf8') });
  }
  return out;
}

function report(offenders, what) {
  if (offenders.length === 0) return;
  throw new Error(
    `${offenders.length} line(s) ${what}:\n\n  ${offenders.join('\n  ')}\n\n` +
      `Rename each to the current name (src/brand.js). If the old name has to stay, add the narrowest ` +
      `entry that covers it to ALLOWLIST in ${SELF}, with the reason in \`why\`.`
  );
}

describe('no file names the previous brand outside the allowlist', () => {
  const files = textFiles();

  test('the scan reaches code, docs, workflows, scripts and the apps', () => {
    const names = files.map((f) => f.file);
    expect(names).toEqual(
      expect.arrayContaining([
        'README.md',
        'package.json',
        'mkdocs.yml',
        'src/cli.js',
        'src/brand.js',
        'docs/index.md',
        '.github/workflows/release.yml',
        'scripts/build_llms_txt.py',
        'sample-app/README.md',
        'showcase-app/README.md',
        SELF,
      ])
    );
    expect(names).not.toContain('docs/assets/favicon.png');
  });

  test('1. a previous name appears only where the allowlist permits it', () => {
    const offenders = [];
    for (const { file, text } of files) {
      const entries = entriesFor(file, ALLOWLIST);
      if (PREVIOUS_NAME.test(file) && !entries.some(isWholeFile)) offenders.push(`${file} (the file name)`);
      for (const n of offendingLines(text, entries)) offenders.push(`${file}:${n}`);
    }
    report(offenders, 'name the previous brand outside the allowlist');
  });

  test('2. the old repository and docs URLs appear only where the URL allowlist permits', () => {
    const offenders = [];
    for (const { file, text } of files) {
      if (entriesFor(file, URL_ALLOWLIST).length > 0) continue;
      for (const n of urlLines(text)) offenders.push(`${file}:${n}`);
    }
    report(offenders, 'point at the old repository or the old docs URL');
  });

  test('every allowlist entry says why, and has one form', () => {
    for (const entry of [...ALLOWLIST, ...URL_ALLOWLIST]) {
      expect(entry.paths.length).toBeGreaterThan(0);
      expect(typeof entry.why).toBe('string');
      expect(entry.why.length).toBeGreaterThan(20);
      expect(Boolean(entry.line && entry.token)).toBe(false);
    }
  });

  test('no allowlist path is stale: each still permits a previous name in a file that exists', () => {
    const stale = [];
    for (const entry of ALLOWLIST) {
      for (const p of entry.paths) {
        const live = files.some(
          ({ file, text }) =>
            covers(p, file) &&
            text.split('\n').some((line) => {
              if (!PREVIOUS_NAME.test(line)) return false;
              if (entry.token) return withoutToken(line, entry) !== line;
              return permits(entry, line);
            })
        );
        if (!live) stale.push(`${p}  (${entry.why})`);
      }
    }
    for (const entry of URL_ALLOWLIST) {
      for (const p of entry.paths) {
        const live = files.some(({ file, text }) => covers(p, file) && urlLines(text).length > 0);
        if (!live) stale.push(`${p}  (URL_ALLOWLIST: ${entry.why})`);
      }
    }
    if (stale.length) {
      throw new Error(
        `${stale.length} allowlist path(s) in ${SELF} no longer permit anything. ` +
          `Delete each (and its entry when it was the last path):\n\n  ${stale.join('\n  ')}`
      );
    }
  });

  test('no path is listed twice in the same form', () => {
    const seen = new Set();
    for (const entry of ALLOWLIST) {
      for (const p of entry.paths) {
        const key = `${p}|${entry.line || ''}|${entry.token || ''}`;
        expect(seen.has(key) ? key : null).toBeNull();
        seen.add(key);
      }
    }
  });

  test('the name matcher', () => {
    const hit = (s) => PREVIOUS_NAME.test(s);
    expect(hit('run mauto setup')).toBe(true);
    expect(hit('`mauto`')).toBe(true);
    expect(hit('Mauto is a CLI')).toBe(true);
    expect(hit('env.MAUTO_LOG_DIR')).toBe(true);
    expect(hit('MAUTO="$bin" bash replay.sh')).toBe(true);
    expect(hit('FAKE_MAUTO')).toBe(true);
    expect(hit('mauto_version')).toBe(true);
    expect(hit('pkill -f mauto-session-daemon')).toBe(true);
    expect(hit('.logs/mauto.ndjson')).toBe(true);
    expect(hit('npm i -g mobile-automator')).toBe(true);
    expect(hit('.mobile-automator/config.json')).toBe(true);
    expect(hit('Mobile Automator Workspace Config')).toBe(true);
    expect(hit('the mobile automator project')).toBe(true);
    expect(hit(PREVIOUS.ENV_PREFIX)).toBe(true);
    expect(hit(PREVIOUS.DAEMON_NAME)).toBe(true);
    expect(hit(PREVIOUS.USER_DIRNAME)).toBe(true);
    // Not the old brand.
    expect(hit('io.github.sh3lan93.mobileautomator.showcase')).toBe(false);
    expect(hit('io/github/sh3lan93/mobile_automator/sample_shop')).toBe(false);
    expect(hit('semiautomatic')).toBe(false);
    expect(hit('mautonomous')).toBe(false);
    expect(hit('run glight setup; GLIGHT_LOG_DIR; npm i -g glight-cli')).toBe(false);
  });

  test('the URL matcher', () => {
    const hit = (s) => PREVIOUS_URL.test(s);
    expect(hit('https://github.com/sh3lan93/mobile-automator/issues/1')).toBe(true);
    expect(hit('git clone https://github.com/sh3lan93/mobile-automator.git')).toBe(true);
    expect(hit('https://sh3lan93.github.io/mobile-automator/guides/setup/')).toBe(true);
    expect(hit('"repo": "sh3lan93/mobile-automator"')).toBe(true);
    expect(hit('https://github.com/sh3lan93/glight')).toBe(false);
    expect(hit('https://sh3lan93.github.io/glight/')).toBe(false);
    expect(hit('npm i -g mobile-automator')).toBe(false);
  });

  test('the allowlist forms', () => {
    const text = [
      'clean',
      'was called mauto before 2.0',
      'executor: { mauto_version: version }',
      'mauto_version next to MAUTO_LOG_DIR',
      'run mauto setup',
    ].join('\n');
    const upgradeNote = { paths: ['x'], line: /before 2\.0/, why: '' };
    const frozenField = { paths: ['x'], token: /(?<![a-z0-9])mauto_version\b/, why: '' };

    expect(offendingLines(text, [])).toEqual([2, 3, 4, 5]);
    expect(offendingLines(text, [{ paths: ['x'], why: '' }])).toEqual([]);
    expect(offendingLines(text, [upgradeNote])).toEqual([3, 4, 5]);
    // A token lets only itself through: line 4 still names a 1.x variable.
    expect(offendingLines(text, [frozenField])).toEqual([2, 4, 5]);
    expect(offendingLines(text, [upgradeNote, frozenField])).toEqual([4, 5]);

    expect(covers('docs/plans/', 'docs/plans/a.md')).toBe(true);
    expect(covers('docs/plans/', 'docs/plans.md')).toBe(false);
    expect(covers('README.md', 'README.md')).toBe(true);
    expect(covers('README.md', 'docs/README.md')).toBe(false);
  });
});
