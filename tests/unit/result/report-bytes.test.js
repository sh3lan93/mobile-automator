'use strict';

// The JUnit and HTML reports of every fixture, pinned byte for byte (#454).
// A subscenario call changes what a report shows for that call only: a result
// with no call must render exactly as it did before calls were reported, so
// each fixture's documents are committed under bytes/ and compared here.
// A deliberate change to a renderer rewrites the committed files in the same
// change, so the diff shows what every report gained or lost.
//
// bytes/<fixture>.junit.xml and bytes/<fixture>.html are the fixture alone;
// bytes/all.* is every fixture in one document (the HTML summary table), with
// each image the fixtures name embedded as the same PNG.

const fs = require('fs');
const path = require('path');

const { toJUnit } = require('../../../src/result/junit');
const { toHtml } = require('../../../src/result/html');
const { resultImages } = require('../../../src/result/report-context');

const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const BYTES_DIR = path.join(__dirname, 'bytes');
const PNG_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const NAMES = fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length)).sort();
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, `${name}.json`), 'utf8'));
const committed = (file) => fs.readFileSync(path.join(BYTES_DIR, file), 'utf8');

// Every image the results name, as the same embedded PNG.
const imagesFor = (results) => new Map(results.flatMap(resultImages)
  .filter(({ file }) => typeof file === 'string' && file !== '')
  .map(({ file }) => [file, { dataUri: PNG_URI }]));

// What each committed file holds.
const DOCUMENTS = [
  ...NAMES.flatMap((name) => [
    [`${name}.junit.xml`, () => toJUnit([fixture(name)]).xml],
    [`${name}.html`, () => toHtml([fixture(name)]).html],
  ]),
  ['all.junit.xml', () => toJUnit(NAMES.map(fixture)).xml],
  ['all.html', () => {
    const results = NAMES.map(fixture);
    return toHtml(results, { images: imagesFor(results) }).html;
  }],
];

test('the fixtures dir holds the fixtures this pins', () => {
  expect(NAMES.length).toBeGreaterThan(0);
});

test.each(DOCUMENTS)('%s renders byte for byte as committed', (file, render) => {
  expect(render()).toBe(committed(file));
});
