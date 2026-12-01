'use strict';

// `mauto run`'s frozen contract — the keys of `data` and the outcome exit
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
const { RUN_DATA_KEYS } = require('../../src/run/summary');

const DOC = 'docs/reference/cli-verbs.md';
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('cli-verbs.md states the `mauto run` contract the code has', () => {
  const row = read(DOC)
    .split('\n')
    .find((l) => l.startsWith('| `mauto run <scenario>'));

  test('is part of the shipping doc corpus and has a `mauto run` row', () => {
    expect(shippingDocs()).toContain(DOC);
    expect(row).toBeDefined();
  });

  test('the row lists exactly the keys of `data`, in order', () => {
    expect(row).toContain(`Returns \`{${RUN_DATA_KEYS.join(', ')}}\``);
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
])('%s lists every outcome of `mauto run`', (doc, rowStart) => {
  test.each([['passed', EXIT.OK], ...['test_failed', 'incomplete', 'timeout'].map((k) => [k, exitCodeFor(k)])])(
    '%s',
    (kind, code) => {
      const row = read(doc).split('\n').find((l) => l.startsWith(rowStart(code, kind)));
      expect(row).toBeDefined();
      if (kind === 'timeout') expect(row).toMatch(/not a verdict/i);
    }
  );
});
