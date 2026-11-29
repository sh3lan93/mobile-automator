'use strict';

// The one owner of a result's metadata fields (#389).

const {
  METADATA_FIELDS, completeMetadata, resolveMetadata, recordedMetadata,
} = require('../../../src/result/metadata');
const { toJUnit } = require('../../../src/result/junit');
const schema = require('../../../src/schemas/result_schema.json');

test('the fields and timestamp are exactly the ones the result schema requires', () => {
  expect([...METADATA_FIELDS, 'timestamp']).toEqual(schema.properties.metadata.required);
});

test('JUnit prints the fields in order, then timestamp', () => {
  const metadata = { timestamp: 't', environment: 'e', api_level: 'l', device_model: 'm', app_version: 'v' };
  const { xml } = toJUnit([{ run_id: 'r', status: 'passed', metadata }]);
  expect([...xml.matchAll(/name="metadata\.(\w+)"/g)].map((m) => m[1]))
    .toEqual(['app_version', 'device_model', 'api_level', 'environment', 'timestamp']);
});

test.each([undefined, null, ''])('completeMetadata fills a %j field with unknown and drops other keys', (missing) => {
  expect(completeMetadata({ app_version: '1.0', device_model: missing, extra: 'x' })).toEqual({
    app_version: '1.0', device_model: 'unknown', api_level: 'unknown', environment: 'unknown',
  });
});

test('resolveMetadata: supplied, else recorded, else unknown, with its own timestamp', () => {
  expect(resolveMetadata(
    { app_version: '2.0', device_model: 'unknown' },
    { app_version: '1.0', device_model: 'Pixel 7', api_level: '34' }
  )).toEqual({
    app_version: '2.0', device_model: 'unknown', api_level: '34', environment: 'unknown', timestamp: expect.any(String),
  });
  expect(resolveMetadata({ timestamp: 't' }, null).timestamp).toBe('t');
});

test('recordedMetadata keeps only string fields, and is null when there are none', () => {
  expect(recordedMetadata({ device_model: 'Pixel 7', api_level: 34, timestamp: 't' })).toEqual({ device_model: 'Pixel 7' });
  expect(recordedMetadata({ timestamp: 't' })).toBeNull();
  expect(recordedMetadata('Pixel 7')).toBeNull();
});
