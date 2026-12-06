'use strict';

// VendorAdapters — `glight init --agent <claude|cursor|gemini|copilot|agents>`.
//
// Each adapter installs native Agent Skills (open standard: a SKILL.md folder
// per topic) into the agent's skills directory, and is idempotent (re-running
// yields byte-identical files). claude/cursor additionally keep writing their
// thin slash-command/rule and merging the shared `glight` MCP server entry.
// Adapters never clobber a file they don't own.
//
// WHAT each host owns lives in host-plan.js (`planHost`); this module only
// applies that plan, so the staleness detector and the writers share one
// source (#144).
//
// Every host path sits in a checkout a clone can fill with symlinks
// (.claude/skills -> ~/.ssh, a dangling .mcp.json -> anywhere), so it is read
// and written only through safe-fs's 'path' scope (#347): a link on the way,
// or at the leaf, dangling or not, throws UnsafePathError and its target is
// never read, written or created.

const path = require('path');
const { isDeepStrictEqual } = require('util');

const { planHost, HOSTS, MCP_SERVER_ENTRY, SKILL_DEST } = require('./host-plan');
const { readProjectFile } = require('../workspace/safe-fs');
const { atomicProjectWrite } = require('../util/atomic');
const { ownValue } = require('../util/own-key');
const { CLI_NAME } = require('../brand');

// Returns 'created' | 'updated' | 'unchanged'.
function writeIfChanged(projectRoot, filePath, content) {
  const prev = readProjectFile(projectRoot, filePath);
  if (prev === content) return 'unchanged';
  atomicProjectWrite(projectRoot, filePath, content);
  return prev === null ? 'created' : 'updated';
}

// A host MCP config as `{ prev, doc }`: the text on disk (null when there is no
// file) and the object to edit, `{}` for a missing file or a document that is
// not an object. The one read both edits below make.
function readMcpConfig(projectRoot, filePath) {
  const prev = readProjectFile(projectRoot, filePath);
  if (prev === null) return { prev, doc: {} };
  let doc;
  try {
    doc = JSON.parse(prev);
  } catch (err) {
    // A hand-edited / partially-written host config. Surface a typed,
    // actionable error instead of a bare SyntaxError, and never clobber the
    // user's file — re-running converges once they fix it.
    const e = new Error(`existing MCP config is not valid JSON: ${filePath}`);
    e.code = 'corrupt_mcp_config';
    throw e;
  }
  if (doc == null || typeof doc !== 'object' || Array.isArray(doc)) doc = {};
  return { prev, doc };
}

const serializeMcpConfig = (doc) => JSON.stringify(doc, null, 2) + '\n';

// Returns { changed, status } where status is 'created' | 'updated' | 'unchanged'.
function mergeMcpConfig(projectRoot, filePath) {
  const { prev, doc } = readMcpConfig(projectRoot, filePath);
  if (doc.mcpServers == null || typeof doc.mcpServers !== 'object') {
    doc.mcpServers = {};
  }
  doc.mcpServers[CLI_NAME] = { ...MCP_SERVER_ENTRY };
  const next = serializeMcpConfig(doc);
  if (prev === next) return { changed: false, status: 'unchanged' };
  atomicProjectWrite(projectRoot, filePath, next);
  return { changed: true, status: prev === null ? 'created' : 'updated' };
}

// Takes the server entry `name` out of a host MCP config, but only when it is
// exactly `expected` (compared like the staleness check: key order aside), so
// an entry the user changed is theirs to keep. For `glight migrate`, which
// removes the entry 1.x `init` wrote. Returns:
//   'removed'  the entry was `expected`; the file is rewritten without it
//   'kept'     there is an entry under `name`, but not that one; untouched
//   'absent'   no file or no such entry; nothing is written
// A malformed config throws the same corrupt_mcp_config error as the merge.
function removeMcpServer(projectRoot, filePath, name, expected) {
  const { prev, doc } = readMcpConfig(projectRoot, filePath);
  const servers = doc.mcpServers;
  if (prev === null || servers == null || typeof servers !== 'object' || Array.isArray(servers)) return 'absent';
  if (!Object.hasOwn(servers, name)) return 'absent';
  if (!isDeepStrictEqual(ownValue(servers, name), expected)) return 'kept';
  delete servers[name];
  atomicProjectWrite(projectRoot, filePath, serializeMcpConfig(doc));
  return 'removed';
}

function makeAdapter(agent) {
  return {
    apply({ projectRoot }) {
      const plan = planHost(agent);
      const changes = [];
      for (const { rel, content } of plan.files) {
        const file = path.join(projectRoot, rel);
        changes.push({ path: file, status: writeIfChanged(projectRoot, file, content) });
      }
      if (plan.mcp) {
        const mcpPath = path.join(projectRoot, plan.mcp);
        changes.push({ path: mcpPath, status: mergeMcpConfig(projectRoot, mcpPath).status });
      }
      return { agent, changes };
    },
  };
}

const ADAPTERS = Object.fromEntries(HOSTS.map((agent) => [agent, makeAdapter(agent)]));

module.exports = { ADAPTERS, MCP_SERVER_ENTRY, SKILL_DEST, removeMcpServer };
