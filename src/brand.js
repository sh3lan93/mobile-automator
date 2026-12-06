'use strict';

// Every brand-derived name outside the workspace folder, in one place. (The
// workspace folder's own name is single-sourced by src/workspace/layout.js.)
//
// A leaf: this module loads nothing, so anything may load it.
//
// Environment variables are never spelled out elsewhere in src/ or bin/: a
// reader takes readEnv('LOG_DIR'), and a message that must print a name takes
// envName('LOG_DIR'). tests/lint/brand-single-source.test.js fails the build
// on a spelled-out name, old or new.
//
// PREVIOUS holds the 1.x names. Nothing reads through them; they exist so the
// tool can recognise what an upgrade left behind (previousEnvNamesSet) and say
// so.

const PACKAGE_NAME = 'glight-cli';
const CLI_NAME = 'glight';
const DAEMON_NAME = 'glight-session-daemon';
const USER_DIRNAME = 'glight';
const ENV_PREFIX = 'GLIGHT_';

const PREVIOUS = Object.freeze({
  PACKAGE_NAME: 'mobile-automator',
  CLI_NAME: 'mauto',
  DAEMON_NAME: 'mauto-session-daemon',
  USER_DIRNAME: 'mauto',
  ENV_PREFIX: 'MAUTO_',
});

// The full variable name for a suffix: envName('LOG_DIR') is the log-dir
// variable under the current prefix.
function envName(suffix) {
  return ENV_PREFIX + suffix;
}

// The variable's value, read under the current prefix only. There is no
// fallback to a previous prefix.
function readEnv(suffix, env = process.env) {
  return env ? env[envName(suffix)] : undefined;
}

// The previous-prefix variables present in `env`, sorted. They are ignored by
// readEnv, so this is how a caller reports them.
function previousEnvNamesSet(env = process.env) {
  return Object.keys(env || {}).filter((name) => name.startsWith(PREVIOUS.ENV_PREFIX)).sort();
}

// The current name of a previous-prefix variable: the same suffix under the
// current prefix. For reporting a leftover; nothing reads through it.
function currentEnvName(previousName) {
  return envName(previousName.slice(PREVIOUS.ENV_PREFIX.length));
}

module.exports = {
  PACKAGE_NAME,
  CLI_NAME,
  DAEMON_NAME,
  USER_DIRNAME,
  ENV_PREFIX,
  PREVIOUS,
  envName,
  readEnv,
  previousEnvNamesSet,
  currentEnvName,
};
