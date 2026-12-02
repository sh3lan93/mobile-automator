'use strict';

// The legacy engine's TextField-label floor (#373). Before it was measured,
// every page said labels come back "on recent Android (verified on API 36;
// not on API 33)", which left API 34 and 35 open. The measurement on
// 2026-12-02 closed the gap: API 36 has the uiautomator `hint`, 33, 34 and 35
// do not. The floor is restated in several reader-facing pages, so this guard
// fails when a shipping doc or guide still carries the pre-measurement
// wording, the way the execute guide and sample-app README once did.

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, shippingDocs } = require('./docs-corpus');

// Pre-measurement phrasings. Each one claims (or implies) that the floor
// between API 33 and API 36 is unknown.
const STALE = [
  /verified on API 36/i,
  /verified API 36/i,
  /floor between is unverified/i,
  /not (?:on )?API 33\b(?![^.]*\b34\b)/i,
];

describe('legacy label floor (#373)', () => {
  const docs = shippingDocs();

  test('the corpus includes the guide content and the sample-app README', () => {
    expect(docs).toEqual(expect.arrayContaining(['src/guide/content/execute.aware.md', 'sample-app/README.md']));
  });

  test.each(docs)('%s states the measured floor, not the pre-measurement wording', (rel) => {
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    const hits = text
      .split('\n')
      .map((line, i) => ({ line: i + 1, text: line }))
      .filter(({ text: line }) => STALE.some((re) => re.test(line)))
      .map(({ line, text: t }) => `${rel}:${line}: ${t.trim()}`);
    expect(hits).toEqual([]);
  });
});
