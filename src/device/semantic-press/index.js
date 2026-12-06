'use strict';

const { AndroidResolver, IOSResolver, SemanticResolutionError, oneShotWait } = require('./resolver');
const { ownValue } = require('../../util/own-key');

const ACTION_METHOD = {
  press_back: 'pressBack',
  dismiss_keyboard: 'dismissKeyboard',
  grant_permission: 'grantPermission',
  deny_permission: 'denyPermission',
  clear_text: 'clearText',
};

const SEMANTIC_ACTIONS = Object.keys(ACTION_METHOD);

function isSemanticAction(token) {
  return Object.hasOwn(ACTION_METHOD, token);
}

const STRATEGIES = { android: AndroidResolver, ios: IOSResolver };

// Pick the per-platform resolver, or hard-fail (never silently forward).
function selectResolver(platform, bridge, wait) {
  const Strategy = ownValue(STRATEGIES, platform);
  if (!Strategy) {
    throw new SemanticResolutionError(
      `No semantic-action resolver for platform "${platform}".`,
      'Connect a supported Android or iOS device/simulator.'
    );
  }
  return new Strategy(bridge, wait);
}

// Perform one semantic action on the bridge's device: ask the device its
// platform, pick that platform's resolver, run the action's method. Returns
// what was done, `{ platform, mechanism, verified }`: `verified` says whether
// the action saw its effect on screen. The one implementation behind
// `glight press <action>` and `glight run`; a non-semantic token or an
// unsupported platform throws SemanticResolutionError before any device input.
// `wait(probe)` is how an action waits to see its effect: the caller's own
// budget in `glight run`, oneShotWait() if absent.
async function pressSemantic(bridge, action, { wait } = {}) {
  if (!isSemanticAction(action)) {
    throw new SemanticResolutionError(
      `"${action}" is not a semantic action.`,
      `Semantic actions: ${SEMANTIC_ACTIONS.join(', ')}.`
    );
  }
  const platform = await bridge.getPlatform();
  const resolver = selectResolver(platform, bridge, wait);
  const { mechanism, verified } = await resolver[ownValue(ACTION_METHOD, action)]();
  return { platform, mechanism, verified };
}

module.exports = {
  SEMANTIC_ACTIONS,
  ACTION_METHOD,
  isSemanticAction,
  selectResolver,
  pressSemantic,
  oneShotWait,
  SemanticResolutionError,
};
