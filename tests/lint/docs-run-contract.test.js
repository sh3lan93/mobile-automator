'use strict';

// `glight run`'s frozen contract — the keys of `data` and the outcome exit
// codes, the engine timeout that is not a verdict included (#387) — is what a CI job branches on, and docs/reference/cli-verbs.md is
// where a user reads it. Both are derived here from the code that owns them
// (RUN_DATA_KEYS in src/run/summary.js, EXIT in src/output/envelope.js), so a
// new key or a renumbered exit fails the reference instead of leaving it
// stale. The execute guides are pinned the same way in
// tests/unit/guide/execute-content.test.js.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, shippingDocs } = require('./docs-corpus');
const { EXIT, exitCodeFor } = require('../../src/output/envelope');
const { RUN_DATA_KEYS, runData } = require('../../src/run/summary');

const DOC = 'docs/reference/cli-verbs.md';
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('cli-verbs.md states the `glight run` contract the code has', () => {
  const row = read(DOC)
    .split('\n')
    .find((l) => l.startsWith('| `glight run <scenario>'));

  test('is part of the shipping doc corpus and has a `glight run` row', () => {
    expect(shippingDocs()).toContain(DOC);
    expect(row).toBeDefined();
  });

  test('the row lists exactly the keys of `data`, in order', () => {
    expect(row).toContain(`Returns \`{${RUN_DATA_KEYS.join(', ')}}\``);
  });

  // The count keys, read off a built value (#470), so a key added to
  // `data.steps` or `data.assertions` fails the reference until it is listed.
  test('the page lists the keys of `data.steps` and `data.assertions`, in order', () => {
    const built = runData({ run_id: 'r', scenario_id: 's', status: 'passed' }, { projectRoot: '/p', resultFile: '/p/r.json' });
    expect(read(DOC)).toContain(`\`data.steps\` counts \`{${Object.keys(built.steps).join(', ')}}\``);
    expect(read(DOC)).toContain(`\`data.assertions\` counts \`{${Object.keys(built.assertions).join(', ')}}\``);
  });

  test('the row gives the four outcome exit codes', () => {
    expect(row).toContain(
      `Exits \`${EXIT.OK}\` passed, \`${EXIT.TEST_FAILED}\` \`test_failed\`, \`${EXIT.INCOMPLETE}\` \`incomplete\`, ` +
      `\`${exitCodeFor('timeout')}\` \`timeout\``
    );
  });

  test('the outcomes note has a bullet for each outcome, with its exit code', () => {
    const note = read(DOC).split('!!! note "`run` outcomes and exit codes"')[1].split('!!! note')[0];
    expect(note).toContain('ends one of four ways');
    for (const kind of ['test_failed', 'incomplete', 'timeout']) {
      expect(note).toContain(`- **\`${kind}\`** (exit \`${exitCodeFor(kind)}\`)`);
    }
    expect(note).toContain(`- **Passed** (\`ok: true\`, exit \`${EXIT.OK}\`)`);
  });
});

// The other places a CI author reads the codes: a table row per outcome, and
// the timeout's row says it is not a verdict.
describe.each([
  ['docs/faq.md', (code, kind) => `| \`${code}\` | \`${kind}\``],
  ['docs/guides/execute.md', (code, kind) => `| \`${kind}\` | \`${code}\` |`],
])('%s lists every outcome of `glight run`', (doc, rowStart) => {
  test.each([['passed', EXIT.OK], ...['test_failed', 'incomplete', 'timeout'].map((k) => [k, exitCodeFor(k)])])(
    '%s',
    (kind, code) => {
      const row = read(doc).split('\n').find((l) => l.startsWith(rowStart(code, kind)));
      expect(row).toBeDefined();
      if (kind === 'timeout') expect(row).toMatch(/not a verdict/i);
    }
  );
});

// `glight suite`'s frozen `data` (#438): the row and the note in cli-verbs.md
// list the keys SUITE_DATA_KEYS has, and the note lists the keys of each
// scenario entry and of `totals` as suiteData builds them (read off a built
// value, so the doc is checked against the code, not against a copy of it).
describe('cli-verbs.md states the `glight suite` contract the code has', () => {
  const { SUITE_DATA_KEYS, suiteData } = require('../../src/run/suite/summary');
  const doc = read(DOC);
  const row = doc.split('\n').find((l) => l.startsWith('| `glight suite <path...>'));
  const note = (doc.split('!!! note "`suite` selection, policy and exit codes"')[1] || '').split('!!! note')[0];
  const built = suiteData([{ scenario_id: 's', status: 'passed' }], { durationSeconds: 0 });

  test('has a `glight suite` row and a suite note', () => {
    expect(row).toBeDefined();
    expect(note).not.toBe('');
  });

  test('the row lists exactly the keys of `data`, in order', () => {
    expect(row).toContain(`Returns \`{${SUITE_DATA_KEYS.join(', ')}}\``);
  });

  test('the note has a bullet for every key of `data`, in order', () => {
    const bullets = [...note.matchAll(/^ {4}- `([a-z_]+)`(?:, `([a-z_]+)`)?:/gm)].flatMap((m) => m.slice(1).filter(Boolean));
    expect(bullets).toEqual([...SUITE_DATA_KEYS]);
  });

  test('the note lists the keys of each scenario entry and of `totals`, in order', () => {
    expect(note).toContain(`\`{${Object.keys(built.scenarios[0]).join(', ')}}\``);
    expect(note).toContain(`\`{${Object.keys(built.totals).join(', ')}}\``);
  });

  test('the row gives the outcome exit codes in precedence order', () => {
    expect(row).toContain(
      `Exits \`${EXIT.TEST_FAILED}\` if any scenario is \`test_failed\`, else \`${exitCodeFor('timeout')}\` if any timed out ` +
        `(no verdict), else \`${EXIT.INCOMPLETE}\` if any is \`incomplete\`, else \`${EXIT.OK}\``
    );
  });
});
