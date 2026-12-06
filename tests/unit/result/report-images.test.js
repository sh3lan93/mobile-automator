'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const screenshots = require('../../../src/run/screenshots');
const { loadReportImages } = require('../../../src/result/report-images');
const { solidPng, writePng } = require('../../helpers/png');

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-report-images-'));
});
afterEach(() => {
  jest.restoreAllMocks();
});

const png = solidPng(2, 2, [255, 0, 0]);
const dataUriOf = (bytes) => `data:image/png;base64,${bytes.toString('base64')}`;

// One result naming `shot` as a step screenshot.
const stepResult = (shot) => ({ steps_executed: [{ step_id: 's1', status: 'passed', screenshot: shot }] });

test('a project-relative PNG becomes a data URI', () => {
  writePng(path.join(root, '.mobile-automator', 'screenshots', 'a.png'), png);
  const rel = path.join('.mobile-automator', 'screenshots', 'a.png');
  const images = loadReportImages(root, [stepResult(rel)]);
  expect(images).toBeInstanceOf(Map);
  expect(images.get(rel)).toEqual({ dataUri: dataUriOf(png) });
});

test('an absolute path is read as named', () => {
  const abs = path.join(root, 'shots', 'b.png');
  writePng(abs, png);
  expect(loadReportImages(root, [stepResult(abs)]).get(abs)).toEqual({ dataUri: dataUriOf(png) });
});

test('assertion actual, reference and diff screenshots are loaded too', () => {
  writePng(path.join(root, 'actual.png'), png);
  writePng(path.join(root, 'ref.png'), png);
  writePng(path.join(root, 'diff.png'), png);
  const images = loadReportImages(root, [{
    assertion_results: [{
      assertion_id: 'a1', status: 'failed', actual_screenshot: 'actual.png', reference_screenshot: 'ref.png', diff_screenshot: 'diff.png',
    }],
  }]);
  expect([...images.keys()].sort()).toEqual(['actual.png', 'diff.png', 'ref.png']);
  expect(images.get('diff.png')).toEqual({ dataUri: dataUriOf(png) });
  expect(images.get('actual.png')).toEqual({ dataUri: dataUriOf(png) });
});

test('the screenshot of a subscenario call\'s inner step is loaded too (#454)', () => {
  writePng(path.join(root, 'call.png'), png);
  writePng(path.join(root, 'inner.png'), png);
  const call = {
    step_id: 'sign_in', status: 'failed', screenshot: 'call.png',
    sub_steps_executed: [{ step_id: 'sign_in.tap_submit', status: 'failed', screenshot: 'inner.png' }],
  };
  const inline = { step_id: 'group', status: 'failed', sub_steps_executed: [{ step_id: 'inner', status: 'failed', screenshot: 'inline.png' }] };
  const images = loadReportImages(root, [{ steps_executed: [call, inline] }]);
  expect([...images.keys()]).toEqual(['call.png', 'inner.png']);
  expect(images.get('inner.png')).toEqual({ dataUri: dataUriOf(png) });
});

test('a missing file is unavailable, not a throw', () => {
  const entry = loadReportImages(root, [stepResult('gone.png')]).get('gone.png');
  expect(entry).toEqual({ unavailable: expect.stringMatching(/not found/) });
});

test('a link inside the project is refused, never followed', () => {
  const secret = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-report-secret-')), 'secret.png');
  writePng(secret, png);
  fs.symlinkSync(secret, path.join(root, 'linked.png'));
  const entry = loadReportImages(root, [stepResult('linked.png')]).get('linked.png');
  expect(entry).toEqual({ unavailable: expect.stringMatching(/^refused \(/) });
});

test('bytes without the PNG signature are unavailable', () => {
  fs.writeFileSync(path.join(root, 'fake.png'), '<svg onload="alert(1)"/>');
  expect(loadReportImages(root, [stepResult('fake.png')]).get('fake.png')).toEqual({ unavailable: 'not a PNG' });
});

test('a file past the PNG size cap is unavailable', () => {
  const big = path.join(root, 'big.png');
  const fd = fs.openSync(big, 'w');
  fs.ftruncateSync(fd, screenshots.PNG_MAX_BYTES + 1);
  fs.closeSync(fd);
  const entry = loadReportImages(root, [stepResult('big.png')]).get('big.png');
  expect(entry).toEqual({ unavailable: 'refused (too_large)' });
});

test('a path named twice is read once', () => {
  writePng(path.join(root, 'same.png'), png);
  const read = jest.spyOn(screenshots, 'readPngBytes');
  const images = loadReportImages(root, [
    stepResult('same.png'),
    { steps_executed: [{ step_id: 's2', screenshot: 'same.png' }], assertion_results: [{ actual_screenshot: 'same.png' }] },
  ]);
  expect(images.size).toBe(1);
  expect(read).toHaveBeenCalledTimes(1);
});

test('non-string and empty values, and malformed entries, are ignored', () => {
  const images = loadReportImages(root, [
    { steps_executed: [{ screenshot: null }, { screenshot: '' }, { screenshot: 42 }, null, 'x'], assertion_results: 'nope' },
    null,
  ]);
  expect(images.size).toBe(0);
});

// One list of image fields (#437): report-context.js's STEP_IMAGE_FIELDS and
// ASSERTION_IMAGE_FIELDS are what loadReportImages loads, toHtml shows and
// toJUnit attaches.
// The schema's screenshot fields are read, not restated, so a new one fails
// here until it is listed; and a fixture naming a distinct PNG under every
// field must render with every image embedded, so the loader and the renderer
// cannot read different lists.
describe('the image fields are one list, loaded and shown alike', () => {
  const schema = require('../../../src/schemas/result_schema.json');
  const { toHtml } = require('../../../src/result/html');
  const { toJUnit } = require('../../../src/result/junit');
  const { STEP_IMAGE_FIELDS, ASSERTION_IMAGE_FIELDS } = require('../../../src/result/report-context');

  const screenshotFields = (node) => Object.keys(node.properties).filter((k) => /screenshot/.test(k)).sort();
  const fieldsOf = (table) => table.map(([field]) => field).sort();

  test('the tables list exactly the schema\'s screenshot fields of a step and an assertion', () => {
    expect(fieldsOf(STEP_IMAGE_FIELDS)).toEqual(screenshotFields(schema.properties.steps_executed.items));
    expect(fieldsOf(ASSERTION_IMAGE_FIELDS)).toEqual(screenshotFields(schema.properties.assertion_results.items));
  });

  test('every screenshot field of the schema is loaded and embedded, none left unloaded', () => {
    const shot = (field) => {
      const file = `${field}.png`;
      writePng(path.join(root, file), png);
      return file;
    };
    const step = { step_id: 's1', status: 'passed' };
    for (const field of screenshotFields(schema.properties.steps_executed.items)) step[field] = shot(`step_${field}`);
    const assertion = { assertion_id: 'a1', status: 'failed', type: 'screenshot_match' };
    for (const field of screenshotFields(schema.properties.assertion_results.items)) assertion[field] = shot(`assertion_${field}`);
    const results = [{ run_id: 'run_20260101_000001', status: 'failed', steps_executed: [step], assertion_results: [assertion] }];

    const images = loadReportImages(root, results);
    const files = [...Object.values(step), ...Object.values(assertion)].filter((v) => /\.png$/.test(v));
    expect([...images.keys()].sort()).toEqual([...files].sort());

    const { html } = toHtml(results, { images });
    expect(html).not.toMatch(/image unavailable/);
    expect(html.split(dataUriOf(png)).length - 1).toBe(files.length);
    for (const file of files) expect(html).toMatch(new RegExp(`<figcaption>[a-z]+: ${file}</figcaption>`));
  });

  test('every screenshot field of a failed step and a failed assertion is a JUnit attachment', () => {
    const step = { step_id: 's1', status: 'failed', error_message: 'boom' };
    for (const field of screenshotFields(schema.properties.steps_executed.items)) step[field] = `step_${field}.png`;
    const assertion = { assertion_id: 'a1', status: 'failed', type: 'screenshot_match' };
    for (const field of screenshotFields(schema.properties.assertion_results.items)) assertion[field] = `assertion_${field}.png`;
    const { xml } = toJUnit([{ run_id: 'run_20260101_000001', status: 'failed', steps_executed: [step], assertion_results: [assertion] }]);
    const files = [...Object.values(step), ...Object.values(assertion)].filter((v) => /\.png$/.test(v));
    for (const file of files) expect(xml).toContain(`[[ATTACHMENT|${file}]]`);
  });
});
