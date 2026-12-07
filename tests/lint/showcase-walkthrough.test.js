'use strict';

// Build-time guard over the showcase walkthrough (#312, PRD #304).
//
// The showcase README walks a newcomer from a fresh clone to replaying their
// own recording on the other platform, and three other pages point into it.
// Prose drifts quietly: a step gets renamed or dropped, a scenario is added
// without a row (or a row outlives its file), a link to `#walkthrough` or into
// TROUBLESHOOTING.md dies with a heading rename, or a rewrite starts implying
// the shipped scenarios were recorded or that replay needs an agent. Each rule
// below makes one of those a failure:
//
//   1. the README and the docs page are in the shipping-doc corpus, so every
//      prose guard scans them too;
//   2. the README's numbered `###` steps under `## Walkthrough` are exactly
//      WALKTHROUGH, in order and numbered 1..N;
//   3. docs/examples/showcase.md links to the full walkthrough and is in the
//      mkdocs nav (it is a pointer and restates none of the steps);
//   4. the Scenarios table has one row per file in showcase-app/scenarios/,
//      and no row for a file that is not there; so does the docs page's table,
//      and the number of scenarios it says the app ships is that count;
//   5. README.md and sample-app/README.md link to the walkthrough;
//   6. steps 4, 5 and 7 replay with `glight run`, step 6 says recording needs an
//      AI agent following `glight guide generate`, and the walkthrough says the
//      shipped scenarios are curated fixtures, not recordings;
//   7. every TROUBLESHOOTING.md anchor the README links names a real heading;
//   8. step 8 links the replay workflow and every `ci/` script it runs, names
//      each secret the workflow reads and the steps and env keys it tells a
//      copier to edit, and its result table is exactly replay.sh's classes
//      with glight's exit codes.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, repoFiles, shippingDocs } = require('./docs-corpus');
const { fencedBlocks, headings, requireSection, codeKeyedRows } = require('./markdown');
const { loadWorkflow } = require('./workflow-guard');
const { EXIT } = require('../../src/output/envelope');
const { replayClasses } = require('./replay-classes');

const README = 'showcase-app/README.md';
const DOCS_PAGE = 'docs/examples/showcase.md';
const MKDOCS = 'mkdocs.yml';
const SCENARIOS = 'showcase-app/scenarios/';
const WORKFLOW = '.github/workflows/showcase-replay.yml';
const WALKTHROUGH_URL = 'https://github.com/sh3lan93/glight/blob/main/showcase-app/README.md#walkthrough';

// The walkthrough's steps, in order: what the README's numbered headings must be.
const WALKTHROUGH = [
  'Clone and add your TMDB key',
  'Build and install on an emulator and a simulator',
  'Install Greenlight and create a workspace',
  'Replay a shipped scenario on Android',
  'Replay the same file on iOS',
  'Record a flow of your own',
  'Replay your recording on the other platform',
  'Replay in CI',
];

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

const readme = read(README);
const walkthrough = requireSection(readme, '## Walkthrough', README);
const steps = headings(walkthrough)
  .filter((h) => h.level === 3)
  .map((h) => /^(\d+)\. (.*)$/.exec(h.text))
  .filter(Boolean)
  .map(([, n, title]) => ({ n: Number(n), title }));
const step = (n) => {
  const s = steps.find((x) => x.n === n);
  if (!s) throw new Error(`${README}: the walkthrough has no step ${n}`);
  return requireSection(walkthrough, `### ${s.n}. ${s.title}`, README);
};

describe('showcase walkthrough — in the shipping-doc corpus', () => {
  test.each([README, DOCS_PAGE])('%s is a shipping doc', (rel) => {
    expect(shippingDocs()).toContain(rel);
  });
});

describe('showcase walkthrough — the steps', () => {
  test('the README walkthrough steps are the expected titles, in order', () => {
    expect(steps.map((s) => s.title)).toEqual(WALKTHROUGH);
  });

  test('the README walkthrough steps are numbered 1..N', () => {
    expect(steps.map((s) => s.n)).toEqual(WALKTHROUGH.map((_, i) => i + 1));
  });
});

describe('showcase walkthrough — the docs-site page', () => {
  const page = read(DOCS_PAGE);

  test('links to the full walkthrough', () => {
    expect(page).toContain(`](${WALKTHROUGH_URL})`);
  });

  test('is in the mkdocs nav', () => {
    expect(read(MKDOCS)).toMatch(/^\s*-\s.*:\s*examples\/showcase\.md\s*$/m);
  });
});

describe('showcase walkthrough — the Scenarios table', () => {
  const files = repoFiles(SCENARIOS)
    .filter((f) => f.endsWith('.json') && !f.slice(SCENARIOS.length).includes('/'))
    .map((f) => f.slice(SCENARIOS.length));
  const rows = codeKeyedRows(requireSection(readme, '## Scenarios', README));

  test('showcase-app/scenarios holds at least one scenario (the rule below is not vacuous)', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  const oneToOne = (tableRows) => ({
    missingRows: files.filter((f) => !tableRows.includes(f)),
    rowsWithoutFile: tableRows.filter((r) => !files.includes(r)),
  });

  test('every scenario file has a row, and every row names a file that exists', () => {
    expect(oneToOne(rows)).toEqual({ missingRows: [], rowsWithoutFile: [] });
  });

  test('the docs page tables the same files, and every count of them it states is the file count', () => {
    const page = read(DOCS_PAGE);
    expect(oneToOne(codeKeyedRows(requireSection(page, '## What the scenarios cover', DOCS_PAGE))))
      .toEqual({ missingRows: [], rowsWithoutFile: [] });
    const counts = [...page.matchAll(/\b(\d+) (?:platform-agnostic )?scenarios\b/g)].map((m) => Number(m[1]));
    expect(counts.length).toBeGreaterThan(0);
    expect(counts.filter((n) => n !== files.length)).toEqual([]);
  });
});

describe('showcase walkthrough — linked from the repo READMEs', () => {
  test.each([
    ['README.md', 'showcase-app/README.md#walkthrough'],
    ['sample-app/README.md', '../showcase-app/README.md#walkthrough'],
  ])('%s links to the walkthrough', (rel, href) => {
    expect(read(rel)).toContain(`](${href})`);
  });
});

describe('showcase walkthrough — replay without an agent, record with one', () => {
  const runsGlight = (body) =>
    fencedBlocks(body).some((b) => b.lines.some((l) => !/^\s*#/.test(l) && /\bglight run\b/.test(l)));

  test.each([4, 5, 7])('step %i replays with `glight run` in a fenced block', (n) => {
    expect(runsGlight(step(n))).toBe(true);
  });

  test('step 6 says recording needs an AI agent following `glight guide generate`', () => {
    const body = step(6);
    expect(body).toMatch(/Recording needs an AI agent/);
    expect(body).toContain('`glight guide generate`');
  });

  test('the walkthrough says the shipped scenarios are curated fixtures, not recordings', () => {
    expect(walkthrough).toContain('The shipped scenarios are curated fixtures');
    expect(walkthrough).toContain('They are not recordings made with Greenlight');
  });
});

describe('showcase walkthrough — the troubleshooting link resolves', () => {
  // GitHub's heading anchor: lowercase, drop everything but letters, digits,
  // spaces, `-` and `_`, then spaces to `-`.
  const slug = (text) => text.toLowerCase().replace(/[^a-z0-9 _-]/g, '').replace(/ /g, '-');

  test('every TROUBLESHOOTING.md anchor the README links names a real heading there', () => {
    const anchors = [...readme.matchAll(/\]\(\.\.\/TROUBLESHOOTING\.md#([^)]+)\)/g)].map((m) => m[1]);
    expect(anchors.length).toBeGreaterThan(0);
    const slugs = headings(read('TROUBLESHOOTING.md')).map((h) => slug(h.text));
    expect(anchors.filter((a) => !slugs.includes(a))).toEqual([]);
  });
});

describe('showcase walkthrough — step 8, the workflow to copy', () => {
  const body = step(8);
  const raw = read(WORKFLOW);
  const wf = loadWorkflow(WORKFLOW);
  const stepNames = Object.values(wf.jobs).flatMap((j) => j.steps.map((s) => s.name));
  const unique = (re, text) => [...new Set([...text.matchAll(re)].map((m) => m[1]))].sort();

  test('links the workflow and every ci/ script it runs', () => {
    const scripts = unique(/\bbash (ci\/[\w-]+\.sh)\b/g, raw);
    expect(scripts).toContain('ci/replay.sh');
    const links = unique(/\]\(([^)]+)\)/g, body);
    expect(links).toEqual([`../${WORKFLOW}`, ...scripts].sort());
  });

  test('names every secret the workflow reads', () => {
    const secrets = unique(/\bsecrets\.(\w+)/g, raw);
    expect(secrets.length).toBeGreaterThan(0);
    expect(secrets.filter((s) => !body.includes(`\`${s}\``))).toEqual([]);
  });

  test('the jobs, env keys and steps it tells a copier to edit exist in the workflow', () => {
    for (const job of ['key', 'tmdb']) {
      expect(body).toContain(`\`${job}\` job`);
      expect(Object.keys(wf.jobs)).toContain(job);
    }
    for (const key of ['REPLAY_PROBE', 'SCENARIOS', 'SUBSCENARIOS']) {
      expect(body).toContain(`\`${key}\``);
      expect(Object.keys(wf.env)).toContain(key);
    }
    for (const label of ['(app-specific)', '(generic)', 'Create the glight workspace', 'Install the subscenarios']) {
      expect(body).toContain(`"${label}"`);
      expect(stepNames.filter((n) => n.includes(label))).not.toEqual([]);
    }
  });

  test('the result table is exactly the classes replay.sh reports, with glight\'s exit codes', () => {
    const classes = replayClasses();
    expect(classes.length).toBeGreaterThan(0);
    expect(unique(/^\| `([a-z_]+)` \|/gm, body)).toEqual(classes);
    const code = (name) => Number(new RegExp(`^\\| \`${name}\` \\| (\\d+)`, 'm').exec(body)[1]);
    expect(['passed', 'flaky', 'failed', 'outage', 'needs_agent'].map(code))
      .toEqual([EXIT.OK, EXIT.OK, EXIT.TEST_FAILED, EXIT.TEST_FAILED, EXIT.INCOMPLETE]);
  });
});
