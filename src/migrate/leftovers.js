'use strict';

// What a 1.x install left behind in a project and its environment, as the
// checks `glight doctor` reports (#489). Read-only: nothing here writes,
// removes or renames. `glight migrate` is the verb that acts on them.
//
// It lives beside migrate because it asks migrate's questions with migrate's
// helpers, and because this directory is one of the two allowed to name the
// 1.x workspace folder. Nothing is decided twice:
//   - which paths 1.x `init` generated      host-plan.js (previousHostFiles)
//   - whether the 1.x MCP entry is there,
//     and whether it was edited             host-plan.js (inspectMcp)
//   - "is there anything at this path"      host-files.js (lexists)
//   - which `.gitignore` lines count        migrate.js (previousGitignoreLines)
//   - which variables count, and their
//     new names                             brand.js
//   - whether an old-named variable is
//     still read                            telemetry.js (killSwitchName)
//   - what to say about a 1.x workspace     discover.js (previousWorkspaceFailure)
//
// Every check is `{ name, status, message, found, fix }`: `status` is `pass`
// or `warn`, `found` lists what was found (empty on `pass`), and `fix` is what
// the user does about it (null on `pass`). A check never fails the verb.

const realFs = require('fs');
const path = require('path');

const { CLI_NAME, PREVIOUS, currentEnvName, previousEnvNamesSet } = require('../brand');
const { HOSTS, PREVIOUS_MCP_SERVER, inspectMcp, previousHostFiles, previousHostPlan } = require('../init/host-plan');
const { initCommands } = require('../init/stale-notice');
const { killSwitchName } = require('../observe/telemetry');
const { previousWorkspaceFailure } = require('../workspace/discover');
const { WORKSPACE_DIRNAME, PREVIOUS_WORKSPACE_DIRNAME } = require('../workspace/layout');
const { lexists } = require('./host-files');
const { previousGitignoreLines } = require('./migrate');

const MIGRATE = `\`${CLI_NAME} migrate\``;

function pass(name, message) {
  return { name, status: 'pass', message, found: [], fix: null };
}

function warn(name, message, found, fix) {
  return { name, status: 'warn', message, found, fix };
}

// Discovery stopped at a 1.x workspace. The words are the ones every verb
// that needs a workspace fails with there.
function workspaceCheck(workspace) {
  const name = 'previous_workspace';
  if (!workspace || workspace.kind !== 'previous') {
    return pass(name, `no ${PREVIOUS_WORKSPACE_DIRNAME}/ workspace here`);
  }
  const { envelope } = previousWorkspaceFailure(workspace.dir);
  return warn(name, envelope.error.message, [PREVIOUS_WORKSPACE_DIRNAME], envelope.hint);
}

// The 1.x MCP server entry, per host config that has one. `edited` is true
// when it is not the entry 1.x wrote, which `glight migrate` leaves in place.
function previousMcpEntries(projectRoot) {
  const { name, entry } = PREVIOUS_MCP_SERVER;
  const entries = [];
  for (const agent of HOSTS) {
    const rel = previousHostPlan(agent).mcp;
    if (!rel) continue;
    const { status, hasEntry } = inspectMcp(path.join(projectRoot, rel), name, entry);
    if (hasEntry) entries.push({ path: rel, what: 'mcp_entry', edited: status !== 'current' });
  }
  return entries;
}

// The hosts that have at least one of `files` (project-relative).
function hostsOf(files) {
  return HOSTS.filter((agent) => previousHostPlan(agent).files.some((rel) => files.includes(rel)));
}

// `glight migrate` needs a workspace to run in, current or 1.x; without one
// it refuses.
function canMigrate(workspace) {
  return Boolean(workspace) && (workspace.kind === 'found' || workspace.kind === 'previous');
}

// Where migrate would refuse, the fix is the two steps it would have taken.
function hostFilesFix({ files, entries, migratable }) {
  const byHand = (list) =>
    `remove the \`${PREVIOUS_MCP_SERVER.name}\` entry from ${list.map((e) => e.path).join(' and ')} by hand`;
  const steps = [];
  if (migratable) {
    const edited = entries.filter((e) => e.edited);
    if (files.length || edited.length < entries.length) steps.push(`run ${MIGRATE}`);
    if (edited.length) {
      steps.push(`${steps.length ? 'then ' : ''}${byHand(edited)} (${MIGRATE} leaves an edited entry in place)`);
    }
  } else {
    if (files.length) {
      steps.push(`delete them, then run ${initCommands(hostsOf(files)).map((c) => `\`${c}\``).join(' and ')}`);
    }
    if (entries.length) steps.push(byHand(entries));
  }
  return steps.join('; ');
}

function hostFilesCheck(projectRoot, { fs, workspace }) {
  const name = 'previous_host_files';
  const files = previousHostFiles(projectRoot)
    .filter((file) => lexists(fs, file))
    .map((file) => path.relative(projectRoot, file));
  const entries = previousMcpEntries(projectRoot);
  if (files.length === 0 && entries.length === 0) return pass(name, 'no host file or MCP server entry from 1.x');

  const parts = [];
  if (files.length) parts.push(`host files 1.x generated: ${files.join(', ')}`);
  for (const e of entries) {
    const state = e.edited ? 'edited since 1.x wrote it' : 'as 1.x wrote it';
    parts.push(`\`${PREVIOUS_MCP_SERVER.name}\` MCP server entry in ${e.path} (${state})`);
  }
  return warn(
    name,
    parts.join('; '),
    [...files.map((file) => ({ path: file, what: 'file' })), ...entries],
    hostFilesFix({ files, entries, migratable: canMigrate(workspace) })
  );
}

function gitignoreCheck(projectRoot, deps) {
  const name = 'previous_gitignore';
  const lines = previousGitignoreLines(projectRoot, deps);
  if (lines.length === 0) return pass(name, `.gitignore does not name ${PREVIOUS_WORKSPACE_DIRNAME}`);
  return warn(
    name,
    `.gitignore still names ${PREVIOUS_WORKSPACE_DIRNAME} (${lines.length} line(s))`,
    lines,
    `change ${PREVIOUS_WORKSPACE_DIRNAME} to ${WORKSPACE_DIRNAME} in those lines`
  );
}

// Names only, never a value: one of these variables held a token. `still_read`
// is true for the single old-named variable anything still reads, and only
// with the value that makes it an off-switch (that value is the one printed);
// asking telemetry about that one variable alone keeps the rule in
// telemetry.js.
function envCheck(env) {
  const name = 'previous_env_vars';
  const found = previousEnvNamesSet(env).map((variable) => ({
    name: variable,
    replacement: currentEnvName(variable),
    still_read: killSwitchName({ [variable]: env[variable] }) === variable,
  }));
  if (found.length === 0) return pass(name, `no ${PREVIOUS.ENV_PREFIX}* variable is set`);

  const parts = [];
  const ignored = found.filter((v) => !v.still_read);
  if (ignored.length) {
    parts.push(`set but no longer read: ${ignored.map((v) => `${v.name} (now ${v.replacement})`).join(', ')}`);
  }
  for (const v of found.filter((x) => x.still_read)) {
    parts.push(
      `${v.name}=${env[v.name]} still disables telemetry (the one 1.x variable still read, and only as this off-switch); move it to ${v.replacement}`
    );
  }
  return warn(name, parts.join('; '), found, 'rename each variable to its new name');
}

// The checks, in the order a user would fix them. `workspace` is the
// discovery result for where the user stands (null: not known, which reads as
// no workspace); `fs`, `getuid` and `env` are the seams migrate's own readers
// take.
function previousLeftoverChecks(projectRoot, { env = process.env, workspace = null, fs = realFs, getuid } = {}) {
  return [
    workspaceCheck(workspace),
    hostFilesCheck(projectRoot, { fs, workspace }),
    gitignoreCheck(projectRoot, { fs, getuid, env }),
    envCheck(env || {}),
  ];
}

module.exports = { previousLeftoverChecks, canMigrate };
