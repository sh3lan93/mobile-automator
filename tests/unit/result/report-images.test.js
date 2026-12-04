'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const screenshots = require('../../../src/run/screenshots');
const { loadReportImages } = require('../../../src/result/report-images');
const { solidPng, writePng } = require('../../helpers/png');

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-report-images-'));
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

test('assertion actual and reference screenshots are loaded too', () => {
  writePng(path.join(root, 'actual.png'), png);
  writePng(path.join(root, 'ref.png'), png);
  const images = loadReportImages(root, [{
    assertion_results: [{ assertion_id: 'a1', status: 'passed', actual_screenshot: 'actual.png', reference_screenshot: 'ref.png' }],
  }]);
  expect([...images.keys()].sort()).toEqual(['actual.png', 'ref.png']);
  expect(images.get('actual.png')).toEqual({ dataUri: dataUriOf(png) });
});

test('a missing file is unavailable, not a throw', () => {
  const entry = loadReportImages(root, [stepResult('gone.png')]).get('gone.png');
  expect(entry).toEqual({ unavailable: expect.stringMatching(/not found/) });
});

test('a link inside the project is refused, never followed', () => {
  const secret = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mauto-report-secret-')), 'secret.png');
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
