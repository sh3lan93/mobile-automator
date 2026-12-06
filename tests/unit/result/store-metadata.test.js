'use strict';

// Run metadata across finalizes (#389): a field is the supplied value, else
// the recorded one, else 'unknown'; timestamp is fresh per finalize.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { ResultStore, readFinalizedResult } = require('../../../src/result/store');
const { createCliAjv } = require('../../../src/schemas/cli-ajv');
const schema = require('../../../src/schemas/result_schema.json');

const RUN_ID = 'run_20261129_100000';
const validate = (() => {
  const ajv = createCliAjv();
  ajv.addFormat('date-time', true);
  return ajv.compile(schema);
})();

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-store-metadata-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

// A fresh store per call: each one-shot verb is its own process.
const open = (extra = {}) => new ResultStore({ runId: RUN_ID, scenarioId: 's', projectRoot: root, ...extra });
const file = () => path.join(root, '.mobile-automator', 'results', `${RUN_ID}.json`);
const onDisk = () => JSON.parse(fs.readFileSync(file(), 'utf8'));
const DEVICE = { app_version: 'unknown', device_model: 'iPhone 15', api_level: '17.0', environment: 'ci' };
const UNKNOWN = { app_version: 'unknown', device_model: 'unknown', api_level: 'unknown', environment: 'unknown' };
const fields = ({ app_version, device_model, api_level, environment }) => ({ app_version, device_model, api_level, environment });

// A runner's incomplete run, then the agent's verdict: the file is in progress.
function reopened(metadata) {
  open().addAssertion({ step_id: 'a', assertion_id: 'looks', type: 'visual_state', status: 'needs_agent' });
  open().finalize({ metadata });
  open().addAssertion({ step_id: 'a', assertion_id: 'looks', type: 'visual_state', status: 'passed' });
}

test('a run re-opened by add-assertion and finalized without metadata keeps it', () => {
  reopened(DEVICE);
  expect(onDisk()._in_progress).toBe(true);
  expect(onDisk().metadata).toEqual(DEVICE);
  const result = open().finalize({ metadata: {} });
  expect(fields(result.metadata)).toEqual(DEVICE);
  expect(onDisk().metadata).toEqual(result.metadata);
  expect(validate(result)).toBe(true);
});

test.each([
  ['addStep', (s) => s.addStep({ step_id: 'b', status: 'pass' })],
  ['addObservation', (s) => s.addObservation({ type: 'regression', message: 'm' })],
  ['addCrash', (s) => s.addCrash({ crash_id: 'c' })],
  ['captureVariable', (s) => s.captureVariable('k', 'v')],
])('%s keeps it too', (_name, write) => {
  open().finalize({ metadata: DEVICE });
  write(open());
  expect(fields(open().finalize({}).metadata)).toEqual(DEVICE);
});

test('a supplied field overrides only itself', () => {
  reopened(DEVICE);
  expect(fields(open().finalize({ metadata: { app_version: '2.0' } }).metadata)).toEqual({ ...DEVICE, app_version: '2.0' });
});

test("a supplied 'unknown' replaces the recorded value", () => {
  reopened(DEVICE);
  expect(fields(open().finalize({ metadata: UNKNOWN }).metadata)).toEqual(UNKNOWN);
});

test('an empty supplied value supplies nothing', () => {
  reopened(DEVICE);
  expect(fields(open().finalize({ metadata: { device_model: '' } }).metadata)).toEqual(DEVICE);
});

test('re-finalizing with no write in between keeps it, with a fresh timestamp', () => {
  open().finalize({ metadata: { ...DEVICE, timestamp: '2020-01-01T00:00:00.000Z' } });
  const { metadata } = open().finalize({});
  expect(fields(metadata)).toEqual(DEVICE);
  expect(metadata.timestamp).not.toBe('2020-01-01T00:00:00.000Z');
});

test('the recorded value is read under the lock, not when the store was opened', () => {
  const stale = open();
  open().finalize({ metadata: DEVICE });
  expect(fields(stale.finalize({}).metadata)).toEqual(DEVICE);
});

test('constructor metadata counts as supplied, below finalize metadata', () => {
  reopened(DEVICE);
  const store = open({ metadata: { device_model: 'Pixel 7', api_level: '34' } });
  expect(fields(store.finalize({ metadata: { api_level: '35' } }).metadata))
    .toEqual({ ...DEVICE, device_model: 'Pixel 7', api_level: '35' });
});

test('an in-progress run that was never finalized carries no metadata', () => {
  open().addStep({ step_id: 'a', status: 'pass' });
  expect(onDisk()).not.toHaveProperty('metadata');
  expect(fields(open().finalize({}).metadata)).toEqual(UNKNOWN);
});

test('an in-progress run carrying metadata still reads as not finalized', () => {
  reopened(DEVICE);
  expect(readFinalizedResult(root, RUN_ID).error.message).toBe(`run ${RUN_ID} is not finalized`);
});

describe('files written by older versions or by hand', () => {
  const write = (extra) => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify({
      run_id: RUN_ID, scenario_id: 's', schema_version: '2.0', status: 'passed',
      steps_executed: [], assertion_results: [], observations: [], captured_variables: {}, ...extra,
    }));
  };

  test.each([
    ['no metadata', {}],
    ['null', { metadata: null }],
    ['a string', { metadata: 'iPhone' }],
    ['an array', { metadata: ['iPhone'] }],
    ['a number', { metadata: 3 }],
    ['non-string fields', { metadata: { app_version: 1, device_model: {}, api_level: 34, environment: [] } }],
    ['empty fields', { metadata: { app_version: '', device_model: '', api_level: '', environment: '' } }],
  ])('%s: finalizes with every field unknown', (_label, extra) => {
    write(extra);
    open().addStep({ step_id: 'a', status: 'pass' });
    expect(onDisk()).not.toHaveProperty('metadata');
    const result = open().finalize({});
    expect(fields(result.metadata)).toEqual(UNKNOWN);
    expect(validate(result)).toBe(true);
  });

  test('one good field among bad ones is kept, and nothing else is copied', () => {
    write({ metadata: { device_model: 'Pixel 7', api_level: 34, extra: 'x', timestamp: 5 } });
    const result = open().finalize({});
    expect(result.metadata).toEqual({ ...UNKNOWN, device_model: 'Pixel 7', timestamp: expect.any(String) });
    expect(validate(result)).toBe(true);
  });
});
