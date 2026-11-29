'use strict';

// The device half of a result's `metadata` (#389), from the record
// DeviceBridge#getDeviceInfo returns. Both fields are always strings, as the
// result schema requires; what cannot be read is 'unknown'.

const UNKNOWN = 'unknown';

// Android's engine `version` is the OS release; the result records the API
// level. Release 12 is left out: it is API 31 or 32 (12L).
const ANDROID_API_LEVELS = Object.freeze({
  '8.0': '26',
  '8.1': '27',
  9: '28',
  10: '29',
  11: '30',
  13: '33',
  14: '34',
  15: '35',
  16: '36',
});

const readable = (value) => (typeof value === 'string' && value.trim() !== '' ? value : UNKNOWN);

// A release may carry trailing patch zeros ('16.0', '8.1.0'); they are dropped
// one at a time, so '8.0.0' stops at the '8.0' entry.
function androidApiLevel(version) {
  let release = readable(version);
  while (!Object.hasOwn(ANDROID_API_LEVELS, release) && release.endsWith('.0')) {
    release = release.slice(0, -2);
  }
  return Object.hasOwn(ANDROID_API_LEVELS, release) ? ANDROID_API_LEVELS[release] : UNKNOWN;
}

function apiLevel({ platform, version }) {
  if (platform === 'ios') return readable(version);
  if (platform === 'android') return androidApiLevel(version);
  return UNKNOWN;
}

// A simulator or emulator is named after the device it models. Any other
// device's name may be its owner's ("Jane's iPhone"), and result files get
// committed, so only its model is ever recorded.
//
// mobile-mcp's legacy engine lists every Android device, a physical phone
// included, as an emulator with no model. Its name there is the AVD name, else
// the product model, else the device id, and an id is not a model.
function deviceModel({ id, type, name, model }) {
  const virtual = ['simulator', 'emulator'].includes(String(type).toLowerCase());
  if (!virtual) return readable(model);
  return name === id && readable(model) === UNKNOWN ? UNKNOWN : readable(name);
}

function deviceMetadata(record) {
  if (!record) return { device_model: UNKNOWN, api_level: UNKNOWN };
  return { device_model: deviceModel(record), api_level: apiLevel(record) };
}

module.exports = { deviceMetadata };
