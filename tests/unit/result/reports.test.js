'use strict';

// The report registry (src/result/reports.js, #437) is the one place a format
// is wired: each entry must reach `glight run`'s frozen data and be accepted by
// `glight result export`.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { REPORTS, REPORT_FORMATS, reportFor } = require('../../../src/result/reports');
const { RUN_DATA_KEYS } = require('../../../src/run/summary');
const { handleResultExport } = require('../../../src/cli');

test('registers junit then html, the order glight run writes them', () => {
  expect(REPORTS.map((r) => r.format)).toEqual(['junit', 'html']);
  expect(REPORT_FORMATS).toEqual(['junit', 'html']);
});

test.each(REPORTS.map((r) => [r.format, r]))('%s: its dataKey is a key of the run data', (format, report) => {
  expect(RUN_DATA_KEYS).toContain(report.dataKey);
});

test('the run data carries a path key for every report and no other *_path but result_path', () => {
  const reportKeys = RUN_DATA_KEYS.filter((k) => k.endsWith('_path') && k !== 'result_path');
  expect(reportKeys).toEqual(REPORTS.map((r) => r.dataKey));
});

test('flags, options, data keys and document keys are unique', () => {
  for (const field of ['format', 'flag', 'option', 'dataKey', 'documentKey']) {
    const values = REPORTS.map((r) => r[field]);
    expect(new Set(values).size).toBe(values.length);
  }
});

test('reportFor finds only own entries', () => {
  expect(reportFor('junit')).toBe(REPORTS[0]);
  expect(reportFor('constructor')).toBeUndefined();
  expect(reportFor('toString')).toBeUndefined();
});

describe('every registered format is accepted by result export', () => {
  let root;
  const RUN_ID = 'run_20260101_000001';
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-reports-'));
    const dir = path.join(root, '.mobile-automator', 'results');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${RUN_ID}.json`),
      JSON.stringify({ run_id: RUN_ID, scenario_id: 's', status: 'passed', steps_executed: [], assertion_results: [] })
    );
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test.each(REPORTS.map((r) => [r.format, r]))('%s', (format, report) => {
    const r = handleResultExport({ projectRoot: root, cwd: root }, { runIds: [RUN_ID], format });
    expect(r.exitKind).toBe('ok');
    expect(typeof r.envelope.data[report.documentKey]).toBe('string');
  });
});
