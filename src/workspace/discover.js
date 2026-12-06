'use strict';

// Upward workspace discovery (#188).
//
// Every neighbouring tool a developer runs inside a repo — git, npm, cargo —
// walks up from cwd to find its root. The CLI used to join `<cwd>/mobile-automator`
// and stop, so from any subdirectory it reported a confident, well-formed answer
// about an empty workspace (`config get` with the value silently absent, an
// empty memory store). This module is the walk; src/cli.js decides what each
// verb does with its answer.
//
// The walk only reads: `fs.existsSync` for the markers, then (#346) lstat/fstat
// through safe-fs on the workspace it is about to adopt. `{ fs, getuid, env }`
// are injectable so the walk's termination and the owner check can be tested
// without a real filesystem root or a second uid.

const fsConstants = require('fs').constants;
const path = require('path');

const { fail } = require('../output/envelope');
const { PREVIOUS } = require('../brand');

const {
  WORKSPACE_DIRNAME,
  PREVIOUS_WORKSPACE_DIRNAME,
  LEGACY_WORKSPACE_DIRNAME,
  workspaceDir,
  previousWorkspaceDir,
} = require('./layout');
const { UnsafePathError, safeDir, openWorkspaceFile } = require('./safe-fs');

// The MARKER is `.glight/config.json`, not a bare `.glight/` directory:
// `glight setup` always writes config.json, so a real workspace always carries
// it, and an unrelated directory that merely shares the name does not count.
const MARKER_FILE = 'config.json';
function markerPath(dir) {
  return path.join(workspaceDir(dir), MARKER_FILE);
}

// The 1.x workspace marker (`.mobile-automator/config.json`). Only ever probed
// with existsSync: discovery never opens, vets or adopts the previous folder.
// `glight migrate` is what renames it.
function previousMarkerPath(dir) {
  return path.join(previousWorkspaceDir(dir), MARKER_FILE);
}

// The older visible-folder marker. Only ever probed with existsSync: glight
// never reads, moves or writes inside the legacy folder, it just tells the user
// where it is so they can `mv` it themselves.
function legacyMarkerPath(dir) {
  return path.join(dir, LEGACY_WORKSPACE_DIRNAME, MARKER_FILE);
}

// The fs codes that let discovery adopt a workspace it could not finish
// vetting: the marker raced away after existsSync saw it (ENOENT), or a
// directory or the marker is unreadable (EACCES, EPERM). None of them is a
// planted path, and the verb's own safe-fs read reports the real problem.
const ADOPT_UNVETTED_CODES = new Set(['ENOENT', 'EACCES', 'EPERM']);

// Is the workspace at `dir` safe to adopt? `{ adopt: true }` when it is (or
// could not be vetted for one of the reasons above); `{ adopt: false, unsafe }`
// with the refusal when it is not. Any other error (EMFILE, a bug) propagates:
// discovery never reads an unknown failure as "safe".
function vetWorkspace(dir, deps) {
  try {
    safeDir(dir, workspaceDir(dir), {}, deps);
    const fd = openWorkspaceFile(dir, markerPath(dir), fsConstants.O_RDONLY, 0o666, deps);
    deps.fs.closeSync(fd);
  } catch (err) {
    if (err instanceof UnsafePathError) return { adopt: false, unsafe: err };
    if (err && ADOPT_UNVETTED_CODES.has(err.code)) return { adopt: true };
    throw err;
  }
  return { adopt: true };
}

// Walk up from `startDir` and say what it found, as one of five outcomes told
// apart by `kind` (every consumer switches on it, so a new outcome cannot be
// silently read as another):
//
//   { kind: 'found',  root, searched }     the nearest workspace, vetted
//   { kind: 'previous', dir, searched }    `dir` holds a 1.x workspace
//   { kind: 'legacy', dir, searched }      `dir` holds a visible-folder workspace
//   { kind: 'unsafe', refusal, searched }  the nearest workspace was refused
//   { kind: 'none',   searched }           no workspace up to the boundary
//
// `searched` lists every directory checked, in order, so a caller that finds
// nothing can tell the user exactly where it looked.
//
// The walk stops AFTER checking a directory that contains `.git` (a directory,
// or a file — worktrees and submodules have a `.git` file). A workspace belongs
// to a project, and a project does not extend past its repository: without the
// boundary, a nested checkout with no workspace of its own would silently
// adopt whichever unrelated workspace happens to sit above it. The check is
// inclusive — a workspace at the repository root is the common case.
//
// The walk stops at the first directory holding ANY of the three markers, so
// the nearest workspace wins whichever name it uses. In that directory the
// probe order is new, previous, legacy: the new marker wins over an older one
// beside it (the user is mid-recovery, or migrated by hand and kept the old
// folder). A directory with only an older marker ends the walk as `previous`
// or `legacy`: carrying on to a new workspace further up would silently run
// every verb against the ancestor's state while the project's own is left
// behind. Neither older folder is ever adopted or read. There is no fallback.
//
// A directory that HAS the marker is vetted before it is adopted (#346): a
// checked-in `.glight/` can be a symlink, owned by someone else or
// world-writable, and adopting it would hand every verb (and the session
// socket under it) to whoever planted it. The vetting is safe-fs's, not a copy:
// the directory walk, then a read-only open of config.json. An unsafe
// workspace STOPS the walk as `unsafe`, carrying the refusal (an
// UnsafePathError); continuing to a safe ancestor would silently run against
// the wrong project. A race or an unreadable path (ENOENT, EACCES, EPERM)
// adopts it as before: the verb's own read will report the real problem. Any
// other error throws.
function findWorkspaceRoot(startDir, { fs = require('fs'), getuid, env } = {}) {
  const deps = { fs, getuid, env };
  const searched = [];
  let dir = path.resolve(startDir);
  for (;;) {
    searched.push(dir);
    if (fs.existsSync(markerPath(dir))) {
      const vetted = vetWorkspace(dir, deps);
      if (!vetted.adopt) return { kind: 'unsafe', refusal: vetted.unsafe, searched };
      return { kind: 'found', root: dir, searched };
    }
    if (fs.existsSync(previousMarkerPath(dir))) return { kind: 'previous', dir, searched };
    if (fs.existsSync(legacyMarkerPath(dir))) return { kind: 'legacy', dir, searched };
    if (fs.existsSync(path.join(dir, '.git'))) break;
    const parent = path.dirname(dir);
    if (parent === dir) break; // filesystem root
    dir = parent;
  }
  return { kind: 'none', searched };
}

// The workspace root a `findWorkspaceRoot` result supplies: `root` for
// `found`, null for every other outcome. The ONE place the tagged result
// becomes a root. A caller that only needs "is there a workspace, and where"
// reads this; one that must say WHY there is none switches on `kind`
// (workspaceFailure, setup).
function foundRoot(workspace) {
  return workspace.kind === 'found' ? workspace.root : null;
}

// The honest answer when discovery found nothing, for a verb that cannot work
// without a workspace. `environment` (exit 5), matching the CLI's other
// fixable-by-the-caller faults: an agent reading `ok:true` with a missing value
// cannot tell "unset" from "wrong directory", so this must not be a success.
function noWorkspaceFailure(searched) {
  return {
    envelope: fail(
      'environment',
      `no ${WORKSPACE_DIRNAME}/ workspace found (looked for ${WORKSPACE_DIRNAME}/config.json)`,
      `Searched: ${searched.join(', ')}. Run \`glight setup\` from your project root, or cd into the project that has one.`
    ),
    exitKind: 'environment',
  };
}

// A 1.x workspace (`.mobile-automator/`). 2.0 does not adopt it: `glight
// migrate` renames it and carries the rest of the upgrade over. The old daemon
// goes first: its socket and process carry 1.x names that `glight session end`
// cannot identify, so the hint names the process to kill, built from the one
// place the old daemon name is spelled.
function previousWorkspaceFailure(dir) {
  return {
    envelope: fail(
      'environment',
      `found a 1.x workspace ${previousWorkspaceDir(dir)}/ — the workspace directory is now ${WORKSPACE_DIRNAME}/`,
      `In ${dir}: stop any daemon the old version left running (pkill -f ${PREVIOUS.DAEMON_NAME}), then run \`glight migrate\` to move ${PREVIOUS_WORKSPACE_DIRNAME}/ to ${WORKSPACE_DIRNAME}/ — before any other glight verb.`
    ),
    exitKind: 'environment',
  };
}

// The older visible folder (`mobile-automator/`). There is no migration code for it: the fix is a
// one-line `mv`, but the old daemon must be stopped first
// (`glight session end` would itself look for the new directory and fail) and a
// stray new directory removed so `mv` renames instead of nesting.
function legacyWorkspaceFailure(dir) {
  return {
    envelope: fail(
      'environment',
      `found legacy workspace ${dir}/${LEGACY_WORKSPACE_DIRNAME}/ — the workspace directory is now ${WORKSPACE_DIRNAME}/`,
      `In ${dir}: stop any daemon the old version left running (pkill -f ${PREVIOUS.DAEMON_NAME}), delete ${WORKSPACE_DIRNAME}/ if it already exists, then run mv ${LEGACY_WORKSPACE_DIRNAME} ${WORKSPACE_DIRNAME} — before any other glight verb.`
    ),
    exitKind: 'environment',
  };
}

// The failure for a `findWorkspaceRoot` result that is not `found`, for a verb
// that cannot work without a workspace. Which failure each outcome gets is
// policy owned here, so callers hand over the whole result instead of choosing.
// A `found` result is a caller bug: there is nothing to fail.
function workspaceFailure(workspace) {
  switch (workspace.kind) {
    case 'unsafe':
      return {
        envelope: fail('environment', workspace.refusal.message, workspace.refusal.hint),
        exitKind: 'environment',
      };
    case 'previous':
      return previousWorkspaceFailure(workspace.dir);
    case 'legacy':
      return legacyWorkspaceFailure(workspace.dir);
    case 'none':
      return noWorkspaceFailure(workspace.searched);
    default:
      throw new Error(`workspaceFailure: no failure for a "${workspace.kind}" workspace`);
  }
}

module.exports = {
  findWorkspaceRoot,
  foundRoot,
  workspaceFailure,
  previousWorkspaceFailure,
  legacyWorkspaceFailure,
  // noWorkspaceFailure is exported for its own unit tests only; verbs go
  // through workspaceFailure.
  noWorkspaceFailure,
};
