'use strict';

// Which device platform a real-device E2E leg drives (#415).
//
// Known failures can be scoped to a platform (lib/known-failures.js), so the
// leg says which one it is with E2E_PLATFORM. It is required whenever an entry
// in known-failures.json names `platforms`: guessing would apply one
// platform's excuses to the other's run. And the leg's word is checked
// against the run's own record, the platform `mauto run` wrote into the
// executor block of its envelope data (src/run/handle.js), so a mislabelled
// leg fails loudly instead of excusing the wrong failures.

const PLATFORMS = Object.freeze(['android', 'ios']);

function e2ePlatform(env, { required }) {
  const raw = env && typeof env.E2E_PLATFORM === 'string' ? env.E2E_PLATFORM.trim() : '';
  if (!raw) {
    if (required) {
      throw new Error(
        `E2E_PLATFORM is not set, but sample-app/scenarios/golden/known-failures.json scopes entries to platforms; set it to one of ${PLATFORMS.join(', ')}.`
      );
    }
    return null;
  }
  if (!PLATFORMS.includes(raw)) {
    throw new Error(`E2E_PLATFORM=${raw} is not a platform the E2E knows (valid: ${PLATFORMS.join(', ')}).`);
  }
  return raw;
}

// `executor` is the run envelope's `data.executor`.
function assertRunPlatform(executor, platform) {
  if (platform === null || platform === undefined) return;
  const actual = executor && typeof executor.platform === 'string' ? executor.platform : null;
  if (actual === null) {
    throw new Error(`mauto run reports no platform for the device it drove, so E2E_PLATFORM=${platform} cannot be confirmed.`);
  }
  if (actual !== platform) {
    throw new Error(`mauto run drove a ${actual} device, but E2E_PLATFORM=${platform}.`);
  }
}

module.exports = { PLATFORMS, e2ePlatform, assertRunPlatform };
