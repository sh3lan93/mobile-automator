'use strict';

const { AndroidResolver, IOSResolver, SemanticResolutionError } = require('./resolver');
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
function selectResolver(platform, bridge, clock) {
  const Strategy = ownValue(STRATEGIES, platform);
  if (!Strategy) {
    throw new SemanticResolutionError(
      `No semantic-action resolver for platform "${platform}".`,
      'Connect a supported Android or iOS device/simulator.'
    );
  }
  return new Strategy(bridge, clock);
}

// Perform one semantic action on the bridge's device: ask the device its
// platform, pick that platform's resolver, run the action's method. Returns
// what was done, `{ platform, mechanism }`, with `verified` when the resolver
// says whether it saw the action take effect. The one implementation behind
// `mauto press <action>` and `mauto run`; a non-semantic token or an
// unsupported platform throws SemanticResolutionError before any device input.
// `clock` is what a resolver's wait reads time through (the real one if absent).
async function pressSemantic(bridge, action, { clock } = {}) {
  if (!isSemanticAction(action)) {
    throw new SemanticResolutionError(
      `"${action}" is not a semantic action.`,
      `Semantic actions: ${SEMANTIC_ACTIONS.join(', ')}.`
    );
  }
  const platform = await bridge.getPlatform();
  const resolver = selectResolver(platform, bridge, clock);
  const { mechanism, verified } = await resolver[ownValue(ACTION_METHOD, action)]();
  return { platform, mechanism, ...(verified === undefined ? {} : { verified }) };
}

module.exports = {
  SEMANTIC_ACTIONS,
  ACTION_METHOD,
  isSemanticAction,
  selectResolver,
  pressSemantic,
  SemanticResolutionError,
};
