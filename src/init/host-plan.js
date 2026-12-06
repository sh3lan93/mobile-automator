'use strict';

// HostPlan — the single source of "what `glight init --agent <host>` owns".
//
// Every byte init writes is a pure function of the installed package: the
// rendered skills, the claude command bodies, the cursor rule and the `glight`
// MCP server entry. None of it reads config.json. So "is this host's
// integration stale?" is answered by "would init write different bytes?" — no
// version stamp exists or is needed (#144).
//
// The writers (adapters.js) and the detector (inspectHosts) both read
// `planHost`, so detection cannot drift from what init actually writes.

const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');

const guideEmitter = require('../guide/emitter');
const { renderSkill, readInvariants, SKILL_TOPICS } = require('./skill-renderer');
const { SKILL_META } = require('./skill-meta');
const { ownValue } = require('../util/own-key');
const { CLI_NAME, PREVIOUS } = require('../brand');

const TOPICS = ['generate', 'execute', 'setup'];

// The single glight MCP server entry merged into a vendor's mcp config.
const MCP_SERVER_ENTRY = { command: CLI_NAME, args: ['mcp'] };

// The entry 1.x `init` merged, under the key it used. Nothing writes it:
// `glight migrate` removes it, and only when it is still exactly this.
const PREVIOUS_MCP_SERVER = Object.freeze({
  name: PREVIOUS.CLI_NAME,
  entry: Object.freeze({ command: PREVIOUS.CLI_NAME, args: Object.freeze(['mcp']) }),
});

// Per-agent skills directory (relative to projectRoot). claude uses its own
// namespace; cursor/gemini/copilot each use their native dir; `agents` targets
// the open-standard location.
const SKILL_DEST = {
  claude: path.join('.claude', 'skills'),
  cursor: path.join('.cursor', 'skills'),
  gemini: path.join('.gemini', 'skills'),
  copilot: path.join('.github', 'skills'),
  agents: path.join('.agents', 'skills'),
};

const HOSTS = Object.keys(SKILL_DEST);

// Filesystem errno values that mean "the workspace's integration files can't
// be read the way they normally sit" — a file or its parent is missing,
// unreadable, or a directory sits where a file is expected. The advisory
// surfaces that consume the inspection without failing (`guide`'s notice,
// init's pre-run probe) treat these as "say nothing", never as a reason to
// fail the verb. Any other errno (or a non-errno throw) escapes: a defect in
// the inspection itself must be visible, not silently absorbed.
const ADVISORY_FS_CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'EISDIR', 'ENOTDIR']);

// BACK-COMPAT FALLBACK — NOT the live instruction surface for a current host.
//
// Claude Code merged custom commands into skills, and a same-named skill wins:
//   "if a skill and a command share the same name, the skill takes precedence"
//   https://code.claude.com/docs/en/skills
// We write both `glight-<topic>.md` here and a skill folder of the
// same name, so on any host with skills support THIS FILE IS NEVER READ.
// Editing it to change agent behavior on a current host does nothing — change
// `<topic>.invariants.md` (directives) or the guide content (workflow) instead.
//
// It still wins in two places, which is why it is kept and why it must not be
// thin: a Claude Code old enough to predate skills, and a workspace whose last
// `glight init` predates the release that started writing skills. On both, this
// file IS the registered surface — so it renders from the same two sources the
// skill does (`SKILL_META` + `<topic>.invariants.md`) and can never drift into
// being the weaker of the two. The `description` frontmatter matters for the
// same reason: without it a host derives one by truncating the body, which
// yields a description of the mechanism rather than of when to use this.
function claudeCommandBody(topic) {
  return (
    '---\n' +
    `description: ${SKILL_META[topic].description}\n` +
    '---\n\n' +
    `Run \`glight guide ${topic}\` and follow it.\n\n` +
    '## Non-negotiable directives (always apply)\n' +
    `${readInvariants(topic)}\n`
  );
}

function cursorRuleBody() {
  return (
    '---\n' +
    'description: Greenlight — drive mobile QA through the glight CLI.\n' +
    'alwaysApply: true\n' +
    '---\n\n' +
    guideEmitter.emitBootstrap() +
    '\nRun `glight guide <topic>` (generate|execute|setup) before a workflow. ' +
    'The execute guide starts with `glight run`. ' +
    'Drive the device only through `glight` verbs.\n'
  );
}

// Where init's files sit for one host under a name prefix, in write order: the
// claude commands, the cursor rule, then one skill folder per topic; `mcp` is
// the host config that takes the MCP server entry, or null. Paths are relative
// to the project root. The one layout, read twice: planHost under the current
// name, previousHostPlan under the 1.x one, so the two cannot drift apart.
function hostLayout(agent, prefix) {
  if (!Object.hasOwn(SKILL_DEST, agent)) {
    throw new Error(`unknown agent: ${agent}`);
  }
  const commands =
    agent === 'claude'
      ? TOPICS.map((topic) => ({ topic, rel: path.join('.claude', 'commands', `${prefix}-${topic}.md`) }))
      : [];
  const rule = agent === 'cursor' ? path.join('.cursor', 'rules', `${prefix}.mdc`) : null;
  // Only the folders we own are listed; foreign skill folders are never part
  // of a plan.
  const skills = SKILL_TOPICS.map((topic) => {
    const dir = path.join(ownValue(SKILL_DEST, agent), `${prefix}-${topic}`);
    return { topic, dir, rel: path.join(dir, 'SKILL.md') };
  });
  const mcp = agent === 'claude' ? '.mcp.json' : agent === 'cursor' ? path.join('.cursor', 'mcp.json') : null;
  return { commands, rule, skills, mcp };
}

// Everything init owns for one host, in write order. `files` are written whole;
// `mcp` (when non-null) is the host config into which the `glight` server entry
// is merged. Paths are relative to the project root.
function planHost(agent) {
  const layout = hostLayout(agent, CLI_NAME);
  const files = layout.commands.map(({ topic, rel }) => ({ rel, content: claudeCommandBody(topic) }));
  if (layout.rule) files.push({ rel: layout.rule, content: cursorRuleBody() });
  for (const { topic, dir, rel } of layout.skills) {
    const { dirName, content } = renderSkill(topic);
    // A skill's `name` frontmatter must equal its folder name, and the two are
    // built in different files.
    if (path.basename(dir) !== dirName) throw new Error(`skill ${topic}: folder ${dir} is not named ${dirName}`);
    files.push({ rel, content });
  }
  return { files, mcp: layout.mcp };
}

// What 1.x `init` generated for one host: the same layout under the 1.x
// package name. `files` in the order 1.x wrote them, `skillDirs` the folders
// its skills sat in, `mcp` the host config that took its server entry
// (PREVIOUS_MCP_SERVER) or null. Paths only: 2.0 holds no 1.x content, so a
// file is recognised by where it is, never by what it says.
function previousHostPlan(agent) {
  const layout = hostLayout(agent, PREVIOUS.PACKAGE_NAME);
  return {
    files: [...layout.commands.map(({ rel }) => rel), ...(layout.rule ? [layout.rule] : []), ...layout.skills.map(({ rel }) => rel)],
    skillDirs: layout.skills.map(({ dir }) => dir),
    mcp: layout.mcp,
  };
}

// Every path 1.x `init` could have generated under a project root, for every
// host, absolute, whether or not it exists. `glight migrate` removes the ones
// that do; `glight doctor` reports them.
function previousHostFiles(projectRoot) {
  return HOSTS.flatMap((agent) => previousHostPlan(agent).files.map((rel) => path.join(projectRoot, rel)));
}

function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

// The glight entry is compared semantically — the user's formatting, key order
// and other servers never make a host look stale. `name` and `expected` default
// to the entry init writes; `glight migrate` passes PREVIOUS_MCP_SERVER's to
// ask the same question about the 1.x entry.
function inspectMcp(file, name = CLI_NAME, expected = MCP_SERVER_ENTRY) {
  const raw = readOrNull(file);
  if (raw === null) return { status: 'missing', hasEntry: false };
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    return { status: 'unreadable', hasEntry: false };
  }
  if (doc == null || typeof doc !== 'object' || Array.isArray(doc)) {
    return { status: 'unreadable', hasEntry: false };
  }
  const servers = doc.mcpServers;
  const entry =
    servers && typeof servers === 'object' && !Array.isArray(servers) ? ownValue(servers, name) : undefined;
  if (entry === undefined) return { status: 'missing', hasEntry: false };
  return {
    status: isDeepStrictEqual(entry, expected) ? 'current' : 'outdated',
    hasEntry: true,
  };
}

// Per-host report of what init owns vs. what is on disk. Never throws on a
// malformed host config (that is reported as 'unreadable').
function inspectHosts(projectRoot) {
  return HOSTS.map((agent) => {
    const plan = planHost(agent);
    let installed = false;
    const files = plan.files.map(({ rel, content }) => {
      const abs = path.join(projectRoot, rel);
      const onDisk = readOrNull(abs);
      if (onDisk !== null) installed = true;
      const status = onDisk === null ? 'missing' : onDisk === content ? 'current' : 'outdated';
      return { path: abs, status };
    });
    let mcp = null;
    if (plan.mcp) {
      const abs = path.join(projectRoot, plan.mcp);
      const { status, hasEntry } = inspectMcp(abs);
      if (hasEntry) installed = true;
      mcp = { path: abs, status };
    }
    const stale =
      installed &&
      (files.some((f) => f.status !== 'current') || (mcp !== null && mcp.status !== 'current'));
    return { agent, installed, stale, files, mcp };
  });
}

module.exports = {
  HOSTS,
  ADVISORY_FS_CODES,
  MCP_SERVER_ENTRY,
  PREVIOUS_MCP_SERVER,
  SKILL_DEST,
  TOPICS,
  claudeCommandBody,
  cursorRuleBody,
  planHost,
  previousHostPlan,
  previousHostFiles,
  inspectMcp,
  inspectHosts,
};
