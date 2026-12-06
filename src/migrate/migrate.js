'use strict';

// `glight migrate` (#488): carry a project from 1.x to 2.0.
//
//   1. Rename the workspace folder (1.x name -> current name). Nothing inside
//      it is read or rewritten: scenarios, results, memory and config are the
//      same bytes under a new parent.
//   2. Copy this project's telemetry consent from the 1.x per-user record.
//   3. Replace the host files 1.x `init` generated (host-files.js).
//   4. Report, without editing: `.gitignore` lines that name the old folder,
//      and old-prefix environment variables that are set.
//
// The project is found by discovery's own walk (findWorkspaceRoot), so it
// works from a subdirectory and never climbs past a `.git` boundary. There is
// no second walker here: this module only reads the walk's answer.
//
// It refuses, before touching anything, when both folders exist, when there is
// no 1.x workspace, and when the old folder fails safe-fs's directory rule (a
// link, not a directory, another user's, world-writable).
//
// The rename goes first because it is the one step every other verb depends
// on, and it is a single rename(2): the workspace is at one name or the other,
// never half-moved. Steps 2 and 3 run after it and each is attempted whatever
// happened to the others. When one fails, the verb FAILS (the success `data`
// has no place to say "partly"), the message says the folder is already
// moved, and `data` carries what was done. Every step is idempotent, so the
// fix is to run it again.
//
// Run again on a migrated project it succeeds: `nothing_to_do` when nothing
// changed, and the leftovers are reported every time.
//
// What it leaves alone, on purpose: the old log file inside `.logs/`, the
// `.gitignore`, the environment, the 1.x per-user consent file, and any 1.x
// daemon still running (2.0 cannot identify one; the hint names the process).

const realFs = require('fs');
const path = require('path');

const { CLI_NAME, PREVIOUS, envName, previousEnvNamesSet } = require('../brand');
const { copyLocalConsent } = require('../observe/consent');
const { ok, fail } = require('../output/envelope');
const { isFsError } = require('../output/fs-error');
const { typedFail } = require('../output/typed-fail');
const { isTypedRefusal } = require('../output/typed-refusal');
const { findWorkspaceRoot, workspaceFailure } = require('../workspace/discover');
const {
  WORKSPACE_DIRNAME,
  PREVIOUS_WORKSPACE_DIRNAME,
  workspaceDir,
  previousWorkspaceDir,
} = require('../workspace/layout');
const { readProjectFile, safePreviousWorkspaceDir } = require('../workspace/safe-fs');
const { migrateHostFiles } = require('./host-files');

const MIGRATE_DESCRIPTION = `Move a ${PREVIOUS_WORKSPACE_DIRNAME}/ workspace to ${WORKSPACE_DIRNAME}/`;

const RENAMED = Object.freeze({ from: PREVIOUS_WORKSPACE_DIRNAME, to: WORKSPACE_DIRNAME });
const NOTHING_MOVED = 'Nothing was moved or changed.';

// Is there anything at `file`, a dangling link included? existsSync would call
// a dangling link absent, and a rename onto one replaces it.
function lexists(fs, file) {
  try {
    fs.lstatSync(file);
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') return false;
    throw err;
  }
}

function environmentFailure(message, hint) {
  return { envelope: fail('environment', message, hint), exitKind: 'environment' };
}

function bothPresent(root) {
  return environmentFailure(
    `both ${previousWorkspaceDir(root)}/ and ${workspaceDir(root)}/ exist, so there is no safe way to move one onto the other`,
    `${NOTHING_MOVED} ${CLI_NAME} uses ${WORKSPACE_DIRNAME}/. Compare the two, keep one (remove ${WORKSPACE_DIRNAME}/ if it is the empty or newer one, or ${PREVIOUS_WORKSPACE_DIRNAME}/ if it is already carried over), then run \`${CLI_NAME} migrate\` again.`
  );
}

// The old folder as safe-fs sees it: null when it may be renamed, else the
// refusal as a failure.
function refusalOfPrevious(root, deps) {
  try {
    safePreviousWorkspaceDir(root, deps);
    return null;
  } catch (err) {
    if (isTypedRefusal(err)) return typedFail(err, { hintAfter: NOTHING_MOVED });
    throw err;
  }
}

// Discovery found no workspace of any name. The walk only counts a folder with
// config.json in it, so something else may still sit under the old name (a
// link, a file, a folder without a config): say that instead of "none", from
// the directories the walk already listed.
function nothingToMigrate(searched, deps) {
  for (const dir of searched) {
    if (!lexists(deps.fs, previousWorkspaceDir(dir))) continue;
    return (
      refusalOfPrevious(dir, deps) ||
      environmentFailure(
        `${previousWorkspaceDir(dir)}/ has no config.json, so it is not a 1.x workspace`,
        `${NOTHING_MOVED} If it is one, restore its config.json and run \`${CLI_NAME} migrate\` again; otherwise \`${CLI_NAME} setup\` creates a new workspace.`
      )
    );
  }
  return environmentFailure(
    `no ${PREVIOUS_WORKSPACE_DIRNAME}/ workspace found to migrate (looked for ${PREVIOUS_WORKSPACE_DIRNAME}/config.json)`,
    `Searched: ${searched.join(', ')}. Run \`${CLI_NAME} migrate\` inside the project that has one. A project that never used 1.x has nothing to migrate: \`${CLI_NAME} setup\` creates its workspace.`
  );
}

// The project `.gitignore` lines that name the 1.x workspace folder, as
// written (a trailing CR aside). Reported by `glight migrate`, and for
// `glight doctor` to report; never edited. A missing file has none, and so
// does one safe-fs refuses to read (a link): a leftover report is not worth
// failing a verb over.
function previousGitignoreLines(projectRoot, deps = {}) {
  let text;
  try {
    text = readProjectFile(projectRoot, path.join(projectRoot, '.gitignore'), {}, deps);
  } catch (err) {
    if (isTypedRefusal(err)) return [];
    throw err;
  }
  if (text === null) return [];
  return text.split(/\r?\n/).filter((line) => line.includes(PREVIOUS_WORKSPACE_DIRNAME));
}

// The envelope kind of a step that threw, by the rules the envelope boundary
// uses: a typed refusal's own kind, a malformed host config is the user's
// input (as `glight init` reports it), a filesystem error is the environment,
// and anything else is a bug.
function kindOf(err) {
  if (isTypedRefusal(err)) return err.kind;
  if (err && err.code === 'corrupt_mcp_config') return 'invalid_input';
  if (isFsError(err)) return 'environment';
  return 'internal';
}

const messageOf = (err) => (err && err.message) || String(err);

const DAEMON_HINT = `Stop any daemon the 1.x version left running: pkill -f ${PREVIOUS.DAEMON_NAME}.`;

// What the user still has to do by hand, one sentence each.
function leftoverHints({ leftovers, edited }) {
  const hints = [];
  if (leftovers.gitignore.length) {
    hints.push(
      `.gitignore still names ${PREVIOUS_WORKSPACE_DIRNAME} (${leftovers.gitignore.length} line(s), in data.leftovers.gitignore): change them to ${WORKSPACE_DIRNAME}.`
    );
  }
  if (leftovers.env.length) {
    const renames = leftovers.env.map((name) => `${name} (now ${envName(name.slice(PREVIOUS.ENV_PREFIX.length))})`);
    hints.push(`Set but no longer read: ${renames.join(', ')}.`);
  }
  for (const rel of edited) {
    hints.push(
      `${rel} has a \`${PREVIOUS.CLI_NAME}\` server entry that is not the one 1.x wrote, so it was left in place: remove it by hand.`
    );
  }
  return hints;
}

// Steps 2 to 4, on a project whose workspace is at the current name. `renamed`
// is RENAMED when this run moved it, null when it was already there.
function finishMigration(root, renamed, { env, homedir, getuid, fs, adapters }) {
  const failed = [];

  let consent = null;
  try {
    consent = copyLocalConsent(root, { env, homedir, getuid });
  } catch (err) {
    failed.push({ step: 'consent', err });
  }

  const hosts = migrateHostFiles(root, { adapters, fs });
  failed.push(...hosts.failed);

  const leftovers = {
    gitignore: previousGitignoreLines(root, { fs, getuid, env }),
    env: previousEnvNamesSet(env),
  };
  const changed =
    renamed !== null || consent === 'copied' || hosts.written.length > 0 || hosts.removed.length > 0;
  const data = {
    status: changed ? 'migrated' : 'nothing_to_do',
    root,
    renamed,
    consent,
    host_files: { written: hosts.written, removed: hosts.removed },
    leftovers,
  };
  const hints = [DAEMON_HINT, ...leftoverHints({ leftovers, edited: hosts.edited })];

  if (failed.length === 0) return { envelope: ok(data, hints.join(' ')), exitKind: 'ok' };

  const kind = kindOf(failed[0].err);
  const where = renamed
    ? `moved ${PREVIOUS_WORKSPACE_DIRNAME}/ to ${WORKSPACE_DIRNAME}/`
    : `the workspace is already at ${WORKSPACE_DIRNAME}/`;
  const what = failed.map(({ step, err }) => `${step}: ${messageOf(err)}`).join('; ');
  const fixes = failed.map(({ err }) => (isTypedRefusal(err) ? err.hint : null)).filter(Boolean);
  return {
    envelope: fail(
      kind,
      `${where}, but the rest of the migration failed (${what})`,
      [
        `The workspace folder is in place and usable. Fix what failed, see data.failed; it is safe to run \`${CLI_NAME} migrate\` again, and it finishes the rest.`,
        ...fixes,
        ...hints,
      ].join(' '),
      { ...data, failed: failed.map(({ step, err }) => ({ step, message: messageOf(err) })) }
    ),
    exitKind: kind,
  };
}

// The verb. `startDir` is where the user stands. `deps`: `env`, `homedir` and
// `getuid` (the consent record and the owner check), `fs` (discovery and the
// rename), `adapters` (the `glight init` writers). Returns
// `{ envelope, exitKind }`. Success `data`:
//
//   {
//     status: 'migrated' | 'nothing_to_do',   // did this run change anything
//     root: '/abs/project',
//     renamed: { from, to } | null,           // null: already at the new name
//     consent: 'copied' | 'absent' | 'already_present',
//     host_files: { written: [rel], removed: [rel] },
//     leftovers: { gitignore: [line], env: [name] },
//   }
//
// A failure after the rename carries the same `data` (consent null when that
// step is the one that failed) plus `failed: [{ step, message }]`.
function migrateWorkspace(startDir, deps = {}) {
  const { fs = realFs, env = process.env, homedir, getuid, adapters } = deps;
  const fsDeps = { fs, getuid, env };
  const steps = { env, homedir, getuid, fs, adapters };

  const workspace = findWorkspaceRoot(startDir, fsDeps);
  switch (workspace.kind) {
    case 'found':
      // Discovery prefers the current folder and does not look beside it.
      if (lexists(fs, previousWorkspaceDir(workspace.root))) return bothPresent(workspace.root);
      return finishMigration(workspace.root, null, steps);
    case 'previous': {
      const root = workspace.dir;
      // `previous` only says the current folder is not a workspace yet (no
      // config.json): anything at all under that name is in the way.
      if (lexists(fs, workspaceDir(root))) return bothPresent(root);
      const refused = refusalOfPrevious(root, fsDeps);
      if (refused) return refused;
      fs.renameSync(previousWorkspaceDir(root), workspaceDir(root));
      return finishMigration(root, RENAMED, steps);
    }
    case 'unsafe':
    case 'legacy':
      // A refused current workspace, or the older visible folder, which has no
      // migration: the failure every other verb gives.
      return workspaceFailure(workspace);
    case 'none':
      return nothingToMigrate(workspace.searched, fsDeps);
    default:
      throw new Error(`migrate: unknown workspace kind "${workspace.kind}"`);
  }
}

module.exports = { MIGRATE_DESCRIPTION, migrateWorkspace, previousGitignoreLines };
