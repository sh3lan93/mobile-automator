'use strict';

// A run as `glight run` makes one on a connected bridge: the device lookup, then
// handleRun with the record it found, or the lookup's own failure.

const { lookUpDevice } = require('../../src/run/device');
const { handleRun } = require('../../src/run/handle');

async function replay(deps, input) {
  const { device, failure } = await lookUpDevice(deps.bridge);
  return failure || handleRun(deps, { ...input, device });
}

module.exports = { replay };
