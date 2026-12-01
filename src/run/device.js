'use strict';

const { PLATFORM_UNKNOWN } = require('../device/bridge');
const { isTimeoutError } = require('../device/device-call');
const { deviceFail } = require('../output/device-fail');

// Look up the device a run drives, for the executor's platform and the result's
// metadata (#389). Asked as soon as the bridge connects, before the run opens or
// records anything. Returns { device }, which is null only when the bridge itself
// says it cannot report the platform (its PLATFORM_UNKNOWN failure): the steps
// will fail on their own if the device is truly gone, and the run's hints then
// say so. Or { failure }, the device envelope to return instead of running, when
// the engine did not answer in time (#387). Any other error propagates.
async function lookUpDevice(bridge) {
  try {
    return { device: await bridge.getDeviceInfo() };
  } catch (err) {
    if (err && err.code === PLATFORM_UNKNOWN) return { device: null };
    if (isTimeoutError(err)) return { failure: deviceFail(err) };
    throw err;
  }
}

module.exports = { lookUpDevice };
