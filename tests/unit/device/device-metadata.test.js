'use strict';

// The device half of a result's metadata (#389), from a device record.

const fs = require('fs');
const path = require('path');

const { deviceMetadata } = require('../../../src/device/device-metadata');
const { deviceRecords } = require('../../../src/device/device-model');

const FIXTURES = path.join(__dirname, '..', '..', 'fixtures', 'device', 'mobile-mcp-1.0.13');
const captured = (source, platform) =>
  deviceRecords(JSON.parse(fs.readFileSync(path.join(FIXTURES, `${source}.devices.txt`), 'utf8')))
    .find((d) => d.platform === platform);

describe('captured device lists', () => {
  test.each([
    ['android-default', 'android', { device_model: 'Pixel 9 Pro', api_level: '36' }],
    ['android-legacy', 'android', { device_model: 'Pixel 9 Pro', api_level: '36' }],
    ['ios-sim', 'ios', { device_model: 'iPhone 15', api_level: '17.0' }],
    ['android-legacy', 'ios', { device_model: 'iPhone 15', api_level: '17.0' }],
  ])('%s: the %s device', (source, platform, expected) => {
    expect(deviceMetadata(captured(source, platform))).toEqual(expected);
  });
});

describe('device_model', () => {
  const modelOf = (record) => deviceMetadata(record).device_model;

  test.each(['simulator', 'emulator', 'Simulator', 'EMULATOR'])('a %s is named by its name', (type) => {
    expect(modelOf({ platform: 'ios', type, name: 'iPhone 15', model: 'm' })).toBe('iPhone 15');
  });

  // A real device's name is often its owner's; result files get committed.
  test.each(['real', 'REAL', 'cloud', '', null, undefined])('type %j: the model, never the name', (type) => {
    const record = { id: 'x', platform: 'ios', type, name: "Jane's iPhone", model: 'iPhone16,2', version: '18.1' };
    expect(modelOf(record)).toBe('iPhone16,2');
    expect(JSON.stringify(deviceMetadata({ ...record, model: null }))).not.toContain('Jane');
    expect(modelOf({ ...record, model: null })).toBe('unknown');
  });

  test.each([null, undefined, '', '  ', 7, {}])('an unreadable name or model (%j) is unknown', (value) => {
    expect(modelOf({ platform: 'ios', type: 'simulator', name: value, model: 'm' })).toBe('unknown');
    expect(modelOf({ platform: 'ios', type: 'real', name: 'n', model: value })).toBe('unknown');
  });
});

// mobile-mcp's legacy engine lists every Android device as an emulator with no
// model: its name is the AVD name, else ro.product.model, else the device id.
describe('device_model where the name may be only the id', () => {
  const modelOf = (record) => deviceMetadata({ platform: 'android', type: 'emulator', ...record }).device_model;

  test('a physical Android device on the legacy engine is named by its product model', () => {
    expect(modelOf({ id: 'R5CT1234', name: 'SM-S921B', model: null })).toBe('SM-S921B');
  });

  test.each([null, undefined, '', ' '])('a name that is the id, with model %j, is unknown', (model) => {
    expect(modelOf({ id: 'R5CT1234', name: 'R5CT1234', model })).toBe('unknown');
  });

  test('a one-word AVD, whose name and id agree, keeps its name when it has a model', () => {
    expect(modelOf({ id: 'Pixel', name: 'Pixel', model: 'sdk_gphone64_arm64' })).toBe('Pixel');
  });
});

describe('api_level', () => {
  const levelOf = (platform, version) => deviceMetadata({ platform, version }).api_level;

  test.each([
    ['8.0', '26'], ['8.0.0', '26'], ['8.1', '27'], ['8.1.0', '27'], ['9', '28'], ['9.0', '28'], ['10', '29'],
    ['11', '30'], ['13', '33'], ['14', '34'], ['15', '35'], ['16', '36'], ['16.0', '36'], ['16.0.0', '36'],
  ])('Android %s is API %s', (version, level) => {
    expect(levelOf('android', version)).toBe(level);
  });

  // 12 is API 31 or 32 (12L), so it is not guessed; 8 alone could be 8.0 or 8.1.
  test.each([
    '12', '12.0', '8', '7.1.2', '16.1', '17', 'Baklava', 'unknown', '', ' ', null, undefined, 16, {},
    'toString', 'constructor', '__proto__', 'hasOwnProperty',
  ])('Android %j is unknown', (version) => {
    expect(levelOf('android', version)).toBe('unknown');
  });

  test.each(['17.0', '18.6.2', '26'])('iOS %s is recorded as it is', (version) => {
    expect(levelOf('ios', version)).toBe(version);
  });

  test.each(['', ' ', null, undefined, 17])('an unreadable iOS version (%j) is unknown', (version) => {
    expect(levelOf('ios', version)).toBe('unknown');
  });

  test.each([null, undefined, 'tvos'])('platform %j is unknown', (platform) => {
    expect(levelOf(platform, '16')).toBe('unknown');
  });
});

test.each([null, undefined])('no record (%j): both unknown', (record) => {
  expect(deviceMetadata(record)).toEqual({ device_model: 'unknown', api_level: 'unknown' });
});
