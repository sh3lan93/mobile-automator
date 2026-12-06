'use strict';

// The one place the per-project workspace is named and located. The workspace
// is hidden (`.glight/`) so it stays out of the way in a project root. Every
// path in the CLI is built from workspaceDir(), and
// tests/lint/workspace-dirname-single-source.test.js fails the build if any
// file outside src/workspace/ (and src/migrate/) names the constants or spells
// one of the directories as a string literal.
//
// The two older names exist only so a workspace left under one of them can be
// recognised and reported; nothing reads from or writes to either:
//   - PREVIOUS_WORKSPACE_DIRNAME, the 1.x hidden folder. `glight migrate`
//     renames it; previousWorkspaceDir() is where it sits.
//   - LEGACY_WORKSPACE_DIRNAME, the visible folder that came before the hidden one.
//
// A leaf module (requires only `path`) so anything can import it without a cycle.

const path = require('path');

const WORKSPACE_DIRNAME = '.glight';
const PREVIOUS_WORKSPACE_DIRNAME = '.mobile-automator';
const LEGACY_WORKSPACE_DIRNAME = 'mobile-automator';

// The workspace root under a project root. Callers join their own subpath onto
// this rather than rebuilding it from the name.
function workspaceDir(projectRoot) {
  return path.join(projectRoot, WORKSPACE_DIRNAME);
}

// Where a 1.x workspace sits under a project root. For recognising and
// renaming it only: no verb builds a path below this.
function previousWorkspaceDir(projectRoot) {
  return path.join(projectRoot, PREVIOUS_WORKSPACE_DIRNAME);
}

module.exports = {
  WORKSPACE_DIRNAME,
  PREVIOUS_WORKSPACE_DIRNAME,
  LEGACY_WORKSPACE_DIRNAME,
  workspaceDir,
  previousWorkspaceDir,
};
