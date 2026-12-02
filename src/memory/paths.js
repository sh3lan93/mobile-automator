'use strict';

const path = require('path');
const { workspaceDir } = require('../workspace/layout');
const { sessionDir } = require('../device/session-paths');
const { ownValue } = require('../util/own-key');

// Canonical on-disk names for the three memory files. Keys are the stable
// `--kind` identifiers used across verbs; values are the markdown filenames.
const FILES = {
  'run-history': 'run-history.md',
  'app-knowledge': 'app-knowledge.md',
  preferences: 'preferences.md',
};

// The stable `--kind` identifiers, derived from FILES so there is a single
// source of truth for "which memory kinds exist".
const KINDS = Object.keys(FILES);

// The two hand-authorable kinds. `run-history` is machine-owned (auto-harvested
// on `result finalize`) and is NOT a valid `memory add`/`forget` target.
const AGENT_KINDS = ['app-knowledge', 'preferences'];

// Markdown headers per kind, colocated with FILES/KINDS since they're the
// same per-kind metadata.
const HEADERS = {
  'run-history': '# Run History',
  'app-knowledge': '# App Knowledge',
  preferences: '# Preferences',
};

function memoryDir(projectRoot) {
  return path.join(workspaceDir(projectRoot), 'memory');
}

function memoryFile(projectRoot, name) {
  return path.join(memoryDir(projectRoot), ownValue(FILES, name, name));
}

// The advisory lock guarding read-modify-write of the shared memory files.
// Lives in .session/ (already gitignored) alongside the device-session state.
function lockPath(projectRoot) {
  return path.join(sessionDir(projectRoot), 'memory.lock');
}

module.exports = { memoryDir, memoryFile, sessionDir, lockPath, FILES, KINDS, AGENT_KINDS, HEADERS };
