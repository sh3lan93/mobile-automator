'use strict';

// The host-file half of `glight migrate` (#488): for each host that still has
// something 1.x `init` generated, write what the current `init` writes, then
// remove the 1.x files.
//
// Nothing here knows what a host file looks like. WHERE the 1.x files sat
// comes from host-plan.js (previousHostPlan, the current layout under the 1.x
// name), the new files are written by the same adapter `glight init` runs,
// and every removal goes through safe-fs's project scope, so a `.claude`
// planted as a link is refused, never deleted through.
//
// A host is touched only when it has a 1.x file or the 1.x MCP entry: a host
// the user never initialised gets nothing, and one already on the 2.0 names
// is `glight doctor`'s business, not this verb's.
//
// Order, per host: write the new files first, remove the old ones after. A
// write that fails leaves the old files where they were.

const realFs = require('fs');
const path = require('path');

const { ADAPTERS, removeMcpServer } = require('../init/adapters');
const { HOSTS, PREVIOUS_MCP_SERVER, inspectMcp, previousHostPlan } = require('../init/host-plan');
const { ownValue } = require('../util/own-key');
const { removeProjectDirIfEmpty, removeProjectFile } = require('../workspace/safe-fs');

// lstat, not existsSync: a dangling link under a 1.x name is still something
// 1.x left behind.
function lexists(fs, file) {
  try {
    fs.lstatSync(file);
    return true;
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return false;
    throw err;
  }
}

// One host. Pushes onto `report` as it goes, so what was done before a throw
// is still reported.
function migrateHost(projectRoot, agent, adapters, fs, report) {
  const plan = previousHostPlan(agent);
  const present = plan.files.filter((rel) => lexists(fs, path.join(projectRoot, rel)));
  const mcpFile = plan.mcp ? path.join(projectRoot, plan.mcp) : null;
  const { name, entry } = PREVIOUS_MCP_SERVER;
  const hasEntry = mcpFile !== null && inspectMcp(mcpFile, name, entry).hasEntry;
  if (present.length === 0 && !hasEntry) return;

  const { changes } = ownValue(adapters, agent).apply({ projectRoot });
  for (const { path: file, status } of changes) {
    if (status !== 'unchanged') report.written.push(path.relative(projectRoot, file));
  }

  for (const rel of present) {
    if (removeProjectFile(projectRoot, path.join(projectRoot, rel))) report.removed.push(rel);
    // The folder a 1.x skill sat in goes with it, unless something else is in
    // there: that is the user's, and so is the folder then.
    const dir = path.dirname(rel);
    if (plan.skillDirs.includes(dir)) removeProjectDirIfEmpty(projectRoot, path.join(projectRoot, dir));
  }

  if (hasEntry) {
    const outcome = removeMcpServer(projectRoot, mcpFile, name, entry);
    if (outcome === 'removed' && !report.written.includes(plan.mcp)) report.written.push(plan.mcp);
    if (outcome === 'kept') report.edited.push(plan.mcp);
  }
}

// Returns `{ written, removed, edited, failed }`, paths relative to the
// project root:
//   written  files the current init created or changed (a host MCP config the
//            1.x entry was taken out of counts)
//   removed  1.x files removed
//   edited   host MCP configs whose 1.x entry is not the one 1.x wrote, and
//            was left in place
//   failed   `{ step, err }` per host whose migration threw; the other hosts
//            are still done
function migrateHostFiles(projectRoot, { adapters = ADAPTERS, fs = realFs } = {}) {
  const report = { written: [], removed: [], edited: [], failed: [] };
  for (const agent of HOSTS) {
    try {
      migrateHost(projectRoot, agent, adapters, fs, report);
    } catch (err) {
      report.failed.push({ step: `host_files:${agent}`, err });
    }
  }
  return report;
}

module.exports = { migrateHostFiles, lexists };
