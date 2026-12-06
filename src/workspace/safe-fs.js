'use strict';

// Safe I/O inside the workspace (#345). `.glight/` is checked into
// repos and copied between machines, so its contents are untrusted: a cloned
// repo can ship `memory/` as a symlink to ~/.ssh, a config.json that links to a
// secret, or a dangling `lock` that points a write anywhere the user can reach.
// Plain fs calls follow all of those. Every workspace read and write therefore
// goes through here, and refuses rather than follows:
//
//   - every directory from `.glight` down must be a real directory
//     (lstat, never stat), owned by us, and not world-writable;
//   - the leaf is opened with O_NOFOLLOW (a symlink leaf fails in the kernel,
//     with no check-then-open race) and O_NONBLOCK (a planted FIFO cannot hang
//     the verb), and must then fstat as a regular file;
//   - a write never goes to a leaf with a second hard link, which would be a
//     file outside the workspace by another name.
//
// The rest of a checkout is just as untrusted, and glight writes there too
// (#347): the host files `glight init` installs (.claude/skills/...,
// .mcp.json). So the same rules come in two scopes, one directory walk and one
// leaf open between them:
//
//   - 'workspace' (safeDir, the *WorkspaceFile helpers, safeWorkspaceDest):
//     the path must resolve inside .glight/;
//   - 'path' (readProjectFile, createProjectFile): it must resolve inside the
//     project root.
//
// Both check every directory below the project root down to the file's own;
// the scope's one row of SCOPES sets the containment bound and words the
// refusal.
//
// A path the user chose (--out, --junit, a screenshot destination) is sorted
// by userPath, on the path inProject re-roots, into one of those two or a
// third, 'outside':
//
//   - 'workspace': inside .glight/, the workspace rules;
//   - 'path': inside the project root but outside the workspace
//     (`reports/r.xml`, where a cloned repo can commit `reports` as a link to
//     anywhere), the same rules as glight's own host files there (#362).
//     userFile (result export --out, run --junit, crash get --out) and
//     userDest (glight screenshot <path>) apply them;
//   - 'outside': anywhere else (an explicit /tmp/x.png), the user's own call.
//
// Each of the three is a row of SCOPES, which says what it does; a refusal's
// `err.scope` is its row's policy scope.
//
// userDir stays two-way (workspace, or the user's call): its one caller is
// GLIGHT_LOG_DIR, which the environment chooses, not the checkout.
//
// A path the user named to read (a scenario, a reference screenshot) goes
// through readUserFile, on the same userPath scopes: inside the
// workspace or the project it is the checked walk and leaf of that scope;
// outside the project it is the user's own file, read as named (links
// followed), only size-capped (#363).
//
// Components above and including the project root are never checked: a
// project reached through a symlinked parent (macOS /tmp -> /private/tmp, a
// symlinked checkout) is the user's own choice, and containment compares
// realpaths. `g+w` is accepted because Ubuntu's default umask 002 makes every
// directory group-writable; only `o+w` lets a stranger plant a link. Root in a
// CI container over a checkout owned by another uid can set
// GLIGHT_TRUST_WORKSPACE_OWNER=1, which skips the owner comparison and nothing
// else, like git's safe.directory. It trusts the checkout, so it applies
// where the checkout's own rules run: every directory and leaf of the
// workspace and project scopes (their walks, their leaf opens and
// destinations), and a log or spool leaf only when its directory lands in the
// workspace. Every other leaf is opened under STRICT_LEAF (#363), where it
// never applies: an --out or --junit target outside the project, the
// per-user consent file, and a leaf in a GLIGHT_LOG_DIR outside the
// workspace. Such a GLIGHT_LOG_DIR may lie inside the project: userDir is
// two-way, so there it is the environment's choice, used as given with no
// walk, and its leaves get the strict rule whatever the checkout's trust.
// Nor does the override apply to the device session, whose policy
// (src/device/session-dir.js) compares the owner outright. Which rule a leaf
// in a directory the user chose gets is decided once, where userDirLeaves
// settles that directory, and its writer and reader (the log sink, readTrace)
// both go through it.
//
// Every directory check runs under a policy (dirPolicy, below): the owner rule,
// the forbidden mode bits, and what a refusal says. WORKSPACE_DIR is the
// default, for any directory in `.glight/`. A caller with stricter
// needs (the device session, src/device/session-dir.js) defines its own policy
// and hands it to safeDir or checkDir; this module holds no caller's policy.
//
// Requires only layout, so device and store modules can import it without a
// cycle. It knows nothing of envelopes: a refusal carries its own kind and
// hint, and cli.js's toEnvelope maps it like any other typed error.

const nodeFs = require('fs');
const path = require('path');

const { TypedRefusal } = require('../output/typed-refusal');
const { workspaceDir, previousWorkspaceDir } = require('./layout');
const { envName, readEnv } = require('../brand');

// The variable that lets a trusted checkout skip the owner comparison, named
// once for the two hints that print it.
const TRUST_OWNER_ENV = envName('TRUST_WORKSPACE_OWNER');

const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
const READ_CHUNK = 64 * 1024;

// Plain-English reason text: the envelope message says what is wrong with the
// path, the hint (from the policy, below) says what to do about it.
// The owner check always states its own foreign_owner text, naming both uids
// (see checkOwner); the one here is for a refusal built without that detail.
const REASONS = {
  symlink: 'it is a symbolic link',
  escape: 'it resolves outside the .glight/ workspace',
  foreign_owner: 'it is owned by another user',
  not_regular: 'it is not a regular file',
  not_directory: 'it is not a directory',
  world_writable: 'it is writable by every user',
  not_private: 'other users can access it',
  hardlink: 'it has more than one hard link',
  too_large: 'it is larger than the size limit',
};

const HINTS = {
  symlink:
    'glight never follows links inside .glight/. Replace the link with a real directory or file inside .glight/.',
  escape:
    'glight only reads and writes inside .glight/. Replace any link on the way with a real directory or file inside .glight/.',
  foreign_owner:
    `Workspace files must belong to the user running glight. Fix the ownership (chown), or set ${TRUST_OWNER_ENV}=1 if you trust this checkout (for example a CI container running as root); it skips only the owner check.`,
  not_regular: 'Replace it with a regular file, or delete it and let glight recreate it.',
  not_directory: 'Replace it with a real directory, or delete it and let glight recreate it.',
  world_writable: 'Any user could plant files there. Remove the world-write bit, for example: chmod o-w <path>.',
  hardlink: 'A second hard link would make glight write to a file outside the workspace. Delete it and let glight recreate it.',
  too_large: 'Workspace files are small; a file this size was not written by glight. Delete or shrink it.',
};

const FALLBACK_REASON = 'it is not safe to use';
const FALLBACK_HINT = 'Inspect the path and replace it with a real file or directory inside .glight/.';

// A directory policy: everything one directory check needs, and everything a
// refusal under it says, so no check or message reads a field the policy might
// not have. Built only by dirPolicy, which requires every field below:
//   - subject: what a refusal calls the path ("workspace path").
//   - hints: reason -> what to do about it; fallbackHint for any other reason.
//   - trustOverride: whether GLIGHT_TRUST_WORKSPACE_OWNER=1 may skip the owner
//     comparison. Right for a checkout someone may own as another uid, wrong
//     for anything only we should be able to use.
//   - forbiddenBits, modeReason: the mode bits that refuse it, and the reason.
// Two optional fields: `reasons`, reason-text overrides laid over REASONS (the
// path scope words an escape differently), and `scope`, the SCOPES name a
// refusal under the policy reports as err.scope (null for a caller's own).
const POLICY_FIELDS = ['subject', 'hints', 'fallbackHint', 'trustOverride', 'forbiddenBits', 'modeReason'];

function dirPolicy(fields) {
  const policy = {};
  for (const key of POLICY_FIELDS) {
    if (fields[key] === undefined) throw new TypeError(`dirPolicy: missing ${key}`);
    policy[key] = fields[key];
  }
  if (typeof policy.trustOverride !== 'boolean') throw new TypeError('dirPolicy: trustOverride must be a boolean');
  if (!REASONS[policy.modeReason]) throw new TypeError(`dirPolicy: unknown modeReason ${policy.modeReason}`);
  policy.hints = Object.freeze({ ...policy.hints });
  policy.reasons = Object.freeze({ ...REASONS, ...fields.reasons });
  policy.scope = fields.scope === undefined ? null : fields.scope;
  return Object.freeze(policy);
}

// Any directory in .glight/, and the wording of every refusal that
// is not a directory's (a leaf, an escape): `g+w` is accepted (Ubuntu's umask
// 002), `o+w` is not, and the owner override applies.
const WORKSPACE_DIR = dirPolicy({
  scope: 'workspace',
  subject: 'workspace path',
  hints: HINTS,
  fallbackHint: FALLBACK_HINT,
  trustOverride: true,
  forbiddenBits: 0o002,
  modeReason: 'world_writable',
});

// A path outside the workspace (a host file `glight init` writes, a file the
// user named with --out): the workspace's rules, worded for the project. Only
// the texts that would name the workspace differ; every other reason falls
// back to the workspace ones, so both scopes read the same there.
const PROJECT_PATH = dirPolicy({
  ...WORKSPACE_DIR,
  scope: 'path',
  subject: 'path',
  reasons: { escape: 'it resolves outside the project directory' },
  hints: {
    ...HINTS,
    symlink: 'glight never writes through a symbolic link. Replace the link with a real directory or file, then re-run.',
    escape:
      'glight only writes inside the project directory. Replace any link on the way with a real directory inside the project.',
    foreign_owner:
      `Files glight writes must belong to the user running glight. Fix the ownership (chown), or set ${TRUST_OWNER_ENV}=1 if you trust this checkout (for example a CI container running as root); it skips only the owner check.`,
    hardlink:
      'A second hard link would make glight write to another file by a different name. Delete it and let glight recreate it.',
    too_large: 'A file this size was not written by glight. Delete or shrink it.',
  },
  fallbackHint: 'Inspect the path and replace it with a real file or directory inside the project.',
});

// The leaf owner rule, stated once (#363). A leaf is opened under a policy,
// and its owner is compared under that policy's trustOverride, the same field
// every directory check reads: a confined row's policy for a leaf the
// workspace or project scope opens (the override applies, as it does to the
// directory the leaf sits in), else STRICT_LEAF, the default. STRICT_LEAF is
// the one strict leaf rule: the override never applies, and its foreign_owner
// refusal never offers it.
//
// It is the 'outside' row's policy, so withScope('outside') re-words a strict
// refusal into the same words, and no other scope wraps a strict open. Its
// wording is its own and path-neutral (subject 'path', reported as the path
// scope), because a strict leaf is one no checked walk vouches for (an --out
// target outside the project, a leaf in a GLIGHT_LOG_DIR outside the
// workspace, the per-user consent file). Only the owner hint differs from the
// path scope's, and only the escape hint, which no leaf open throws, names
// the project.
const STRICT_LEAF = dirPolicy({
  ...PROJECT_PATH,
  trustOverride: false,
  hints: {
    ...PROJECT_PATH.hints,
    foreign_owner:
      'Files glight uses outside the checkout must belong to the user running glight. Fix the ownership (chown), or choose a path of your own.',
  },
  fallbackHint: 'Inspect the path and replace it with a regular file of your own.',
});

// The one scope table: a scope name -> everything that scope means, so a
// scope is added or renamed in one row and no entry point below tests a scope
// by name. A row's fields are named for the helper that reads them (walk:
// walkScope; destCreates, destLeaf: destInScope; userDir, userDirLeaf:
// userDirLeaves), and a refusal's `err.scope` is always its row's
// `policy.scope`. `policy` also holds the owner rule of a leaf opened in the
// scope (openLeafInScope, checkDestLeaf).
//
// Why the rows differ: 'workspace' and 'path' are confined, walked within
// .glight/ and the project root (#347, #362). 'outside' is the
// user's own call: nothing is walked, and a destination is handed over
// byte-for-byte (`glight screenshot /tmp/x.png` keeps working), but its leaf
// open is still checked, under STRICT_LEAF. userDir's one caller is
// GLIGHT_LOG_DIR, which the environment chooses, not the checkout, so only
// the workspace row confines it (out of #362's scope); `userDirLeaf` is the
// owner rule of a leaf in that directory, WORKSPACE_DIR where it is confined,
// STRICT_LEAF where it is the user's own (#363).
//
// An unknown scope's wording reads as the workspace one. A caller's own policy
// (src/device/session-dir.js) is handed to the check as `policy` and never
// listed here.

// A directory the user chose and owns: made with a plain recursive mkdir when
// `create`, then used as given (never re-rooted).
const usersOwnDir = (root, { given }, { create }, d) => {
  if (create) d.fs.mkdirSync(given, { recursive: true });
  return given;
};

const SCOPES = Object.freeze({
  workspace: Object.freeze({
    policy: WORKSPACE_DIR,
    walk: (root, dir, opts, d) => walkDirs(root, workspaceDir(root), dir, opts, d),
    destCreates: true,
    destLeaf: true,
    userDir: (root, { path: p }, { create }, d) => {
      walkDirs(root, workspaceDir(root), p, { create }, d);
      return p;
    },
    userDirLeaf: WORKSPACE_DIR,
  }),
  path: Object.freeze({
    policy: PROJECT_PATH,
    walk: (root, dir, opts, d) => walkDirs(root, root, dir, opts, d),
    destCreates: false,
    destLeaf: true,
    userDir: usersOwnDir,
    userDirLeaf: STRICT_LEAF,
  }),
  outside: Object.freeze({
    policy: STRICT_LEAF,
    walk: (root, dir, { create = false } = {}, d) => {
      if (create) d.fs.mkdirSync(dir, { recursive: true });
      return null;
    },
    destCreates: false,
    destLeaf: false,
    userDir: usersOwnDir,
    userDirLeaf: STRICT_LEAF,
  }),
});

// A refusal carries its own envelope fields, like the repo's other typed
// errors: `kind` is always environment (the checkout is wrong, not the verb's
// input), `message` and `hint` are the envelope text verbatim. So any boundary
// that maps `err.kind`/`err.hint` (deviceFail, toEnvelope) reports it correctly
// without knowing this class.
//
// The wording comes from a policy: `policy` when the check ran under a
// caller's own, else SCOPES[scope].policy ('workspace', the default, for a path under
// .glight/; 'path' for any other path glight writes). `kind`, `code`
// and `reason` are the same whatever the wording. A scoped entry point
// re-words what the checks throw once, through withScope.
class UnsafePathError extends TypedRefusal {
  // `file` is always the path that was refused, never where a link points:
  // the target is attacker-chosen and must not reach an envelope. `detail` is
  // the reason text when the check states its own (the owner check names both
  // uids), else the policy's text for `reason`. It must never be file content.
  constructor(file, reason, { scope = 'workspace', policy = (SCOPES[scope] || SCOPES.workspace).policy, detail } = {}) {
    super(
      'environment',
      `Refusing to use ${policy.subject} ${file}: ${detail || policy.reasons[reason] || FALLBACK_REASON} (${reason}).`,
      policy.hints[reason] || policy.fallbackHint
    );
    this.code = 'EUNSAFEPATH';
    this.path = file;
    this.reason = reason;
    this.scope = policy.scope;
    this.detail = detail;
  }

  // The same refusal (path, reason, detail, code, kind) worded for `scope`.
  inScope(scope) {
    return new UnsafePathError(this.path, this.reason, { scope, detail: this.detail });
  }
}

// Run `fn`, re-wording any refusal it throws for `scope`. The one place a
// scope is applied: the checks stay scope-free, and each scoped entry point
// wraps its whole body once.
function withScope(scope, fn) {
  try {
    return fn();
  } catch (err) {
    if (err instanceof UnsafePathError) throw err.inScope(scope);
    throw err;
  }
}

function resolveDeps(deps = {}) {
  return {
    fs: deps.fs || nodeFs,
    getuid: deps.getuid || process.getuid,
    env: deps.env || process.env,
  };
}

// The one owner comparison. `trustOverride` is the policy's: whether GLIGHT_TRUST_WORKSPACE_OWNER=1 may skip it.
function ownedByUs(st, { getuid, env }, trustOverride) {
  if (trustOverride && readEnv('TRUST_WORKSPACE_OWNER', env) === '1') return true;
  return st.uid === getuid();
}

// A foreign owner is named by uid, both of them, so the user knows whom to
// chown to (or that they are running as the wrong user) (D-c). A uid is a
// number from lstat, never file content, so it may reach an envelope.
function checkOwner(p, st, d, policy) {
  if (ownedByUs(st, d, policy.trustOverride)) return;
  throw new UnsafePathError(p, 'foreign_owner', {
    policy,
    detail: `it is owned by uid ${st.uid}; you are uid ${d.getuid()}`,
  });
}

// The one directory check: a real directory, owned under the policy's rule,
// with none of its forbidden mode bits.
function checkDirComponent(p, st, d, policy) {
  if (st.isSymbolicLink()) throw new UnsafePathError(p, 'symlink', { policy });
  if (!st.isDirectory()) throw new UnsafePathError(p, 'not_directory', { policy });
  checkOwner(p, st, d, policy);
  if (st.mode & policy.forbiddenBits) throw new UnsafePathError(p, policy.modeReason, { policy });
}

// lstat one directory level, making it first when it is missing and `create`
// is set. Non-recursive on purpose: the caller has already checked the parent,
// and checks what this returns. A mkdir race (EEXIST) is fine: whatever won it
// is what gets checked.
function lstatOrMkdir(fs, p, create, mode) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code !== 'ENOENT' || !create) throw err;
  }
  try {
    fs.mkdirSync(p, { mode });
  } catch (mkErr) {
    if (mkErr.code !== 'EEXIST') throw mkErr;
  }
  return fs.lstatSync(p);
}

// The leaf rules shared by every leaf glight opens or hands to a writer: it is
// ours under `policy`'s owner rule (a confined row's policy, else
// STRICT_LEAF: see STRICT_LEAF) and, when it will be written, has exactly
// one hard link (a second one would be a file elsewhere by another name).
function checkLeafOwnership(p, st, writes, d, policy) {
  checkOwner(p, st, d, policy);
  if (writes && st.nlink !== 1) throw new UnsafePathError(p, 'hardlink', { policy });
}

// Check ONE directory under a caller-supplied policy, making it first (`mode`,
// subject to the umask) when it is missing and `create` is set. Only this
// level is made: its parent must exist. Never chmodded, so a mode the policy
// forbids is refused rather than repaired. No workspace context: for a
// directory inside the workspace, use safeDir, which also walks the
// components above it. Throws UnsafePathError, or the fs error (ENOENT for a
// missing directory without `create`). Returns nothing.
function checkDir(dir, policy, { create = false, mode } = {}, deps = {}) {
  const d = resolveDeps(deps);
  checkDirComponent(dir, lstatOrMkdir(d.fs, dir, create, mode), d, policy);
}

// Every open, check-only walk and destination check below is one function
// over the SCOPES rows, so the scopes differ only there.

// The row's walk of `dir` (see SCOPES). Its refusals are not re-worded here:
// an entry point wraps them in withScope.
function walkScope(projectRoot, scope, dir, opts, deps) {
  return SCOPES[scope].walk(projectRoot, dir, opts, resolveDeps(deps));
}

// An open under a scope: the row's walk of the file's directory (creating the
// missing ones under O_CREAT), then the checked leaf. Returns an fd the caller
// closes.
function openInScope(projectRoot, scope, file, flags, mode, deps) {
  const resolved = path.resolve(file);
  walkScope(projectRoot, scope, path.dirname(resolved), { create: Boolean(flags & nodeFs.constants.O_CREAT) }, deps);
  return openLeafInScope(scope, resolved, flags, mode, deps);
}

// The leaf half of openInScope, for a leaf whose directory is settled: the
// checked leaf open (openOwnedLeaf) under the row's policy, a refusal worded
// for the scope. Returns an fd the caller closes.
function openLeafInScope(scope, file, flags, mode, deps) {
  const { policy } = SCOPES[scope];
  return withScope(scope, () => openOwnedLeaf(path.resolve(file), flags, { mode, policy }, deps));
}

// A destination another process writes, under a scope: the row's walk of its
// directory (created or check-only), then checkDestLeaf when the row checks
// the leaf. Returns `resolved`.
function destInScope(projectRoot, scope, resolved, deps) {
  const row = SCOPES[scope];
  walkScope(projectRoot, scope, path.dirname(resolved), row.destCreates ? { create: true } : { missingOk: true }, deps);
  return row.destLeaf ? checkDestLeaf(resolved, resolveDeps(deps), row.policy) : resolved;
}

// Lexical containment of two resolved paths. The filesystem root is the one
// parent that already ends in a separator; appending another would make it
// `//`, inside which nothing lies.
function isInside(child, parent) {
  const prefix = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return child === parent || child.startsWith(prefix);
}

// The one directory walk. `dir` must lie lexically inside `within` (else
// escape); then every component strictly below the project root, down to and
// including `dir`, is lstat-checked, the missing ones created one level at a
// time when asked. The project root and its ancestors are never checked (see
// the header). Last, realpath(dir) must lie inside realpath(within). Returns
// the realpath of `dir`.
//
// `missingOk` (without `create`) is the check-only walk for a directory a
// later write will create: a missing component is nothing to refuse (nothing
// below it exists, so nothing below it can be a link), so the walk stops there,
// the components above it checked, the deepest existing one realpath-checked
// when it lies within the bound, and returns null. Without it a missing
// component throws ENOENT, as it always has.
//
// Every component above `dir` is checked as a WORKSPACE_DIR; `dir` itself
// under `policy` (default WORKSPACE_DIR), so a caller can hold its own
// directory to a stricter rule (session-dir.js's .session/).
function walkDirs(projectRoot, within, dir, { create = false, mode, missingOk = false, policy = WORKSPACE_DIR } = {}, d) {
  const { fs } = d;
  const root = path.resolve(projectRoot);
  const bound = path.resolve(within);
  const target = path.resolve(dir);
  if (!isInside(target, bound)) throw new UnsafePathError(target, 'escape');

  const rel = path.relative(root, target);
  const parts = rel ? rel.split(path.sep) : [];
  let p = root;
  for (let i = 0; i < parts.length; i++) {
    p = path.join(p, parts[i]);
    let st;
    try {
      st = lstatOrMkdir(fs, p, create, mode);
    } catch (err) {
      if (err.code === 'ENOENT' && !create && missingOk) return checkDeepestExisting(path.dirname(p), bound, fs);
      throw err;
    }
    checkDirComponent(p, st, d, i === parts.length - 1 ? policy : WORKSPACE_DIR);
  }

  // The lstat walk already proves there is no link below the root; this
  // catches anything it cannot see (a component swapped mid-walk).
  const real = fs.realpathSync(target);
  if (!isInside(real, fs.realpathSync(bound))) throw new UnsafePathError(target, 'escape');
  return real;
}

// The end of a missingOk walk that stopped at a missing component: `existing`
// is the deepest directory there. Above the bound (the bound itself is
// missing) there is nothing of the bound's to compare; within it, its realpath
// must stay within the bound's, as a full walk's would.
function checkDeepestExisting(existing, bound, fs) {
  if (isInside(existing, bound) && !isInside(fs.realpathSync(existing), fs.realpathSync(bound))) {
    throw new UnsafePathError(existing, 'escape');
  }
  return null;
}

// A workspace directory: `.glight` down to `dir`, one lstat per
// component, creating the missing ones when asked. Returns the realpath of
// `dir`; with `missingOk`, null when it does not exist yet (see walkDirs).
// `dir` itself is checked under `policy` (default WORKSPACE_DIR), every
// component above it as a WORKSPACE_DIR.
function safeDir(projectRoot, dir, { create = false, mode, missingOk = false, policy = WORKSPACE_DIR } = {}, deps = {}) {
  return walkScope(projectRoot, 'workspace', dir, { create, mode, missingOk, policy }, deps);
}

const OPEN_SYMLINK_CODES = new Set([
  'ELOOP', // Linux and macOS: O_NOFOLLOW on a symlink
  'EMLINK', // FreeBSD's spelling of the same refusal
]);
const OPEN_NOT_REGULAR_CODES = new Set([
  'ENXIO', // a FIFO with no reader opened O_WRONLY|O_NONBLOCK, or a socket on Linux
  'EOPNOTSUPP', // a socket on macOS
  'EISDIR', // a directory opened for writing
]);

// The one O_NOFOLLOW leaf open. No owner, hard-link or directory checks (it
// has no project context); openOwnedLeaf layers the leaf ones on top and the
// directory walk the rest. The caller closes the returned fd.
function openLeaf(file, flags, mode = 0o666, deps = {}) {
  const { fs } = resolveDeps(deps);
  const { O_NOFOLLOW, O_NONBLOCK } = nodeFs.constants;
  let fd;
  try {
    fd = fs.openSync(file, flags | O_NOFOLLOW | O_NONBLOCK, mode);
  } catch (err) {
    if (OPEN_SYMLINK_CODES.has(err.code)) throw new UnsafePathError(file, 'symlink');
    if (OPEN_NOT_REGULAR_CODES.has(err.code)) throw new UnsafePathError(file, 'not_regular');
    throw err;
  }
  let stat;
  try {
    stat = fs.fstatSync(fd);
  } catch (err) {
    closeQuietly(fs, fd);
    throw err;
  }
  if (!stat.isFile()) {
    closeQuietly(fs, fd);
    throw new UnsafePathError(file, 'not_regular');
  }
  return { fd, stat };
}

function closeQuietly(fs, fd) {
  try {
    fs.closeSync(fd);
  } catch (_) {
    // already closed or invalid: nothing to release
  }
}

// The checked leaf open, for a leaf whose directory the caller has already
// walked: openLeaf, then the leaf must be ours and, for an open that writes,
// have exactly one hard link. Returns an fd the caller closes; on a refusal
// the fd is closed first.
//
// `singleLink` applies the one-hard-link rule to a read too. A reader that
// uploads and then deletes what it read (the telemetry spool, #348) must not
// read a file elsewhere by another name: its contents would ship as ours.
//
// `policy` is the leaf owner rule (see STRICT_LEAF): STRICT_LEAF by default,
// a confined row's policy only for a leaf whose directory a confined walk
// settled (a workspace or project scope's). A caller that leaves it out gets the owner compared
// outright. Only safe-fs's own entry points and userDirLeaves's leaves pass
// one.
//
// `file` reaches open(2) exactly as given: a relative name is opened relative
// to the process's current directory itself, never through a path rebuilt
// from that directory's name (path.resolve), which another process could have
// renamed meanwhile. The session client relies on this to read a leaf in a
// directory it has entered and checked (#361). `resolved` only names the leaf
// in a refusal.
function openOwnedLeaf(file, flags, { mode = 0o666, singleLink = false, policy = STRICT_LEAF } = {}, deps = {}) {
  const d = resolveDeps(deps);
  const { O_WRONLY, O_RDWR, O_TRUNC } = nodeFs.constants;
  const resolved = path.resolve(file);
  const writes = Boolean(flags & (O_WRONLY | O_RDWR));
  // O_TRUNC acts inside open(), before the owner and hard-link checks could
  // refuse: a hard link to a file outside would already be emptied. Open
  // without it and truncate only once every check has passed.
  let opened;
  try {
    opened = openLeaf(file, flags & ~O_TRUNC, mode, deps);
  } catch (err) {
    // openLeaf has no policy: its refusal is worded under the leaf's, like
    // every other refusal of this open, and names the resolved leaf.
    if (err instanceof UnsafePathError) throw new UnsafePathError(resolved, err.reason, { policy });
    throw err;
  }
  const { fd, stat } = opened;
  try {
    checkLeafOwnership(resolved, stat, writes || singleLink, d, policy);
    if (writes && flags & O_TRUNC) d.fs.ftruncateSync(fd, 0);
  } catch (err) {
    closeQuietly(d.fs, fd);
    throw err;
  }
  return fd;
}

// Open a workspace file: a checked directory walk, then the checked leaf.
// Returns an fd the caller closes. O_CREAT also creates the missing
// directories.
function openWorkspaceFile(projectRoot, file, flags, mode = 0o666, deps = {}) {
  return openInScope(projectRoot, 'workspace', file, flags, mode, deps);
}

// THE way to create a new workspace file (a temp file, a lock, a sidecar).
// Exclusive: O_WRONLY|O_CREAT|O_EXCL, plus the O_NOFOLLOW|O_NONBLOCK every
// leaf open adds, so it never opens anything already there, a planted link
// included. Missing parent directories are created by the same checked walk
// as openWorkspaceFile, because this is openWorkspaceFile. An existing leaf
// fails with its fs code (EEXIST) intact, which the lock's retry relies on.
// `mode` is subject to the umask. Returns an fd the caller closes.
function createWorkspaceFile(projectRoot, file, { mode = 0o666 } = {}, deps = {}) {
  const { O_WRONLY, O_CREAT, O_EXCL } = nodeFs.constants;
  return openWorkspaceFile(projectRoot, file, O_WRONLY | O_CREAT | O_EXCL, mode, deps);
}

// THE way to delete a workspace file. The parent is walked first (no create):
// unlinking through a symlinked parent would delete a file outside the
// workspace, so that throws UnsafePathError instead. unlink(2) removes a
// symlink leaf itself, never its target, so the leaf needs no check. Returns
// true when it removed the file, false when the file or a parent directory
// does not exist. Any other fs error propagates.
function removeWorkspaceFile(projectRoot, file, deps = {}) {
  return removeInScope(projectRoot, 'workspace', file, UNLINK, deps);
}

// removeWorkspaceFile's project-rooted twin, for a file glight wrote elsewhere
// in the project (a host file a previous `glight init` generated): the same
// walk, bounded by the project root, a refusal worded for the 'path' scope.
function removeProjectFile(projectRoot, file, deps = {}) {
  return withScope('path', () => removeInScope(projectRoot, 'path', file, UNLINK, deps));
}

// Removes a project directory when nothing is left in it, after the same walk
// of its parent. True when it removed it; false when it is absent, still holds
// something, or is not a directory (rmdir(2) never follows or removes a link).
function removeProjectDirIfEmpty(projectRoot, dir, deps = {}) {
  return withScope('path', () => removeInScope(projectRoot, 'path', dir, RMDIR, deps));
}

// A removal that leaves the entry in place without being a fault: it is not
// there, or (rmdir only) it is not an empty directory.
const UNLINK = Object.freeze({ call: (fs, p) => fs.unlinkSync(p), notRemoved: new Set(['ENOENT']) });
const RMDIR = Object.freeze({
  call: (fs, p) => fs.rmdirSync(p),
  notRemoved: new Set(['ENOENT', 'ENOTEMPTY', 'EEXIST', 'ENOTDIR']),
});

// The one removal: the scope's walk of the parent (no create), then `how`
// (UNLINK or RMDIR) on the leaf.
function removeInScope(projectRoot, scope, target, how, deps) {
  const { fs } = resolveDeps(deps);
  const resolved = path.resolve(target);
  try {
    walkScope(projectRoot, scope, path.dirname(resolved), {}, deps);
    how.call(fs, resolved);
  } catch (err) {
    if (how.notRemoved.has(err.code)) return false;
    throw err;
  }
  return true;
}

// The vetting of a 1.x workspace folder, for `glight migrate`, which renames
// it: safeDir's walk and directory rule (a real directory, ours, not
// world-writable, resolving to itself), bounded by the previous folder, since
// safeDir's own bound is the current one. Returns its realpath; a missing
// folder throws ENOENT. Nothing below it is read or checked: it is moved
// whole, and discovery vets it as a workspace on the next verb.
function safePreviousWorkspaceDir(projectRoot, deps = {}) {
  const dir = previousWorkspaceDir(projectRoot);
  return withScope('workspace', () => walkDirs(projectRoot, dir, dir, {}, resolveDeps(deps)));
}

// The one capped read: `open()` returns the fd. When the file (or a parent
// dir) does not exist it returns null (a state file that is simply not there
// yet), or with `throwIfAbsent` lets the fs's own ENOENT through, its message
// intact, for a caller that reports a missing file the user named (a
// scenario, a PNG).
// Reads at most maxBytes + 1 so a planted huge file costs nothing. Decoded
// with `encoding`; null returns the Buffer, byte for byte (a scenario is
// hashed on exactly what was read, #275). A too_large refusal is worded under
// `policy` (the leaf's, for readOwnedLeaf).
function readCapped(open, file, { maxBytes, encoding = 'utf8', throwIfAbsent = false, policy = WORKSPACE_DIR }, deps) {
  const { fs } = resolveDeps(deps);
  let fd;
  try {
    fd = open();
  } catch (err) {
    if (err.code === 'ENOENT' && !throwIfAbsent) return null;
    throw err;
  }
  try {
    const chunks = [];
    let total = 0;
    const limit = maxBytes + 1;
    while (total < limit) {
      const buf = Buffer.alloc(Math.min(READ_CHUNK, limit - total));
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      chunks.push(n === buf.length ? buf : buf.subarray(0, n));
      total += n;
    }
    if (total > maxBytes) throw new UnsafePathError(path.resolve(file), 'too_large', { policy });
    const bytes = Buffer.concat(chunks, total);
    return encoding === null ? bytes : bytes.toString(encoding);
  } finally {
    closeQuietly(fs, fd);
  }
}

// The capped utf8 read of a leaf whose directory has been settled (a
// userDirLeaves leaf's read): openOwnedLeaf read-only, null when it does not
// exist, too_large past maxBytes. `singleLink` and `policy` as for
// openOwnedLeaf.
function readOwnedLeaf(file, { maxBytes = DEFAULT_MAX_BYTES, singleLink = false, policy = STRICT_LEAF } = {}, deps = {}) {
  const open = () => openOwnedLeaf(file, nodeFs.constants.O_RDONLY, { singleLink, policy }, deps);
  return readCapped(open, file, { maxBytes, policy }, deps);
}

// Read a workspace file (utf8, or the Buffer with `encoding: null`). null when
// it (or a parent dir) does not exist; its ENOENT with `throwIfAbsent`.
function readWorkspaceFile(projectRoot, file, { maxBytes = DEFAULT_MAX_BYTES, encoding = 'utf8', throwIfAbsent = false } = {}, deps = {}) {
  const open = () => openWorkspaceFile(projectRoot, file, nodeFs.constants.O_RDONLY, 0o666, deps);
  return readCapped(open, file, { maxBytes, encoding, throwIfAbsent }, deps);
}

// A workspace destination another process writes: the engine saves a
// screenshot to a path, so glight never holds the fd. The directory is walked
// and created like any workspace write; then the leaf is lstat'd (it is never
// opened): absent is fine, anything there must be a regular file of ours with
// one link. The writer's open comes after this check, but every directory on
// the way is ours and not world-writable, so only a process already running
// as the user could swap the leaf in between. Returns the resolved path.
function safeWorkspaceDest(projectRoot, file, deps = {}) {
  return destInScope(projectRoot, 'workspace', path.resolve(file), deps);
}

// The leaf of a destination another process writes, lstat'd, never opened:
// absent is fine, anything there must be a regular file of ours with one
// link, owned under the row's `policy`. The leaf half of destInScope, for
// every confined scope. Returns `resolved`.
function checkDestLeaf(resolved, d, policy) {
  let st;
  try {
    st = d.fs.lstatSync(resolved);
  } catch (err) {
    if (err.code === 'ENOENT') return resolved;
    throw err;
  }
  if (st.isSymbolicLink()) throw new UnsafePathError(resolved, 'symlink');
  if (!st.isFile()) throw new UnsafePathError(resolved, 'not_regular');
  checkLeafOwnership(resolved, st, true, d, policy);
  return resolved;
}

// Where `file` lands in the project: its absolute path under
// path.resolve(projectRoot), or null when it names a place outside it.
//
// Lexical first. A path not lexically in the project may still reach the
// project root through a symlinked ancestor (macOS /tmp -> /private/tmp; the
// logical path zsh's `pwd` shows while process.cwd() is physical), so its
// ancestors are realpath'd, and the first one that is the project root
// re-roots the rest of the path under it. Top-down, shallowest first, on
// purpose: a workspace directory planted as a link back to the root realpaths
// to the root too, and matching it would carry the path out of the workspace,
// past the very link the walk must refuse. Ancestors that do not resolve are
// skipped. Lookups only (realpath); never throws for an ordinary path.
function inProject(projectRoot, file, deps = {}) {
  const { fs } = resolveDeps(deps);
  const root = path.resolve(projectRoot);
  const resolved = path.resolve(file);
  if (isInside(resolved, root)) return resolved;

  let realRoot;
  try {
    realRoot = fs.realpathSync(root);
  } catch (_) {
    return null;
  }
  const ancestors = [];
  for (let a = path.dirname(resolved); ; a = path.dirname(a)) {
    ancestors.unshift(a);
    if (path.dirname(a) === a) break;
  }
  for (const a of ancestors) {
    let real;
    try {
      real = fs.realpathSync(a);
    } catch (_) {
      continue;
    }
    if (real !== realRoot) continue;
    return path.join(root, path.relative(a, resolved));
  }
  return null;
}

// A project file outside the workspace (a host file `glight init` writes:
// .claude/skills/..., .mcp.json): the same walk, bounded by the project root
// instead of the workspace, then the checked leaf. A refusal from either is
// worded for the 'path' scope (by its callers, which wrap it in withScope).
function openProjectFile(projectRoot, file, flags, mode, deps) {
  return openInScope(projectRoot, 'path', file, flags, mode, deps);
}

// readWorkspaceFile's project-rooted twin: utf8 (the Buffer with `encoding:
// null`), null when the file or a parent dir does not exist, capped at
// maxBytes (`throwIfAbsent` as for readWorkspaceFile). A symlink leaf,
// dangling or not, is refused, never read as absent.
function readProjectFile(projectRoot, file, { maxBytes = DEFAULT_MAX_BYTES, encoding = 'utf8', throwIfAbsent = false } = {}, deps = {}) {
  const open = () => openProjectFile(projectRoot, file, nodeFs.constants.O_RDONLY, 0o666, deps);
  return withScope('path', () => readCapped(open, file, { maxBytes, encoding, throwIfAbsent }, deps));
}

// A file the user named to read (#363): a scenario, a reference screenshot.
// utf8, or the Buffer with `encoding: null`; null when it (or a
// parent dir) does not exist, or the fs's own ENOENT with `throwIfAbsent`;
// refused past maxBytes (too_large).
//   - in the workspace or elsewhere in the project: openInScope on the path
//     userPath re-roots, so a committed `flows -> /outside` or a leaf link is
//     refused, never followed;
//   - outside the project, or anywhere when projectRoot is null (no
//     checkout): the user's own file, read as they named it. A link is
//     followed, and only the size cap applies: no owner, link or regular-file
//     check, as `cat` would read it. Its one refusal, too_large, is worded
//     under the outside row's policy (the path scope).
function readUserFile(projectRoot, file, { maxBytes = DEFAULT_MAX_BYTES, encoding = 'utf8', throwIfAbsent = false } = {}, deps = {}) {
  const { O_RDONLY } = nodeFs.constants;
  const { path: p, scope } = userPath(projectRoot, file, deps);
  const open =
    scope === 'outside'
      ? () => resolveDeps(deps).fs.openSync(p, O_RDONLY)
      : () => openInScope(projectRoot, scope, p, O_RDONLY, 0o666, deps);
  return withScope(scope, () => readCapped(open, p, { maxBytes, encoding, throwIfAbsent }, deps));
}

// createWorkspaceFile's project-rooted twin: exclusive (O_WRONLY|O_CREAT|
// O_EXCL), missing directories below the project root created by the checked
// walk, an existing leaf failing EEXIST intact. Returns an fd the caller
// closes.
function createProjectFile(projectRoot, file, { mode = 0o666 } = {}, deps = {}) {
  const { O_WRONLY, O_CREAT, O_EXCL } = nodeFs.constants;
  return withScope('path', () => openProjectFile(projectRoot, file, O_WRONLY | O_CREAT | O_EXCL, mode, deps));
}

// Paths the user chose (--out, --junit, a screenshot destination, a
// GLIGHT_LOG_DIR): `{ path, scope }`, scope 'workspace', 'path' (in the project,
// outside the workspace) or 'outside', each a row of SCOPES. In the
// workspace and the project `path` is the one inProject re-roots (through an
// aliased root it differs from the one given, and every check and write must
// use the checked one); outside it is the given path resolved. The entry
// points below make the choice, so no caller tests a scope's bound, swaps
// paths or swaps in its own open; a caller may read `scope` only for a policy
// of its own on top (crash get --out's roots apply outside the workspace).
// A null projectRoot means there is no checkout (validate run where no
// workspace was found): everything is 'outside', the user's own. Anything
// else but a non-empty path is a caller's bug, and throws TypeError: the one
// projectRoot guard, so every entry point (readUserFile, userDirLeaves,
// userDir, userDest, userFile) checks it the same way.
function userPath(projectRoot, file, deps) {
  if (projectRoot !== null && (typeof projectRoot !== 'string' || projectRoot === '')) {
    throw new TypeError('safe-fs: projectRoot must be a non-empty path, or null for no checkout');
  }
  if (projectRoot === null) return { path: path.resolve(file), scope: 'outside' };
  const p = inProject(projectRoot, file, deps);
  if (!p) return { path: path.resolve(file), scope: 'outside' };
  return { path: p, scope: isInside(p, path.resolve(workspaceDir(projectRoot))) ? 'workspace' : 'path' };
}

// A directory the user chose: its row's userDir (see SCOPES). The checked
// walk when it lands in the workspace; anywhere else, the project included, a
// plain recursive mkdir when `create` (GLIGHT_LOG_DIR stays out of #362: see
// the header). Returns the settled directory:
//   - `path`: the one to use (re-rooted inside the workspace, as given
//     anywhere else), not its realpath, for a caller that lists or renames in
//     it;
//   - `leaf(name)`: `name`'s basename inside it, as `{ path, open, read }`.
//     `open(flags, { mode, singleLink })` is openOwnedLeaf and returns an fd
//     the caller closes; `read({ maxBytes, singleLink })` is readOwnedLeaf.
// The leaf owner rule is the row's `userDirLeaf`, bound here once from where
// the directory landed (#363): WORKSPACE_DIR in the workspace
// (GLIGHT_TRUST_WORKSPACE_OWNER=1 applies), STRICT_LEAF anywhere else. No
// caller passes it.
function userDirLeaves(projectRoot, dir, { create = false } = {}, deps = {}) {
  const { path: p, scope } = userPath(projectRoot, dir, deps);
  const row = SCOPES[scope];
  const settled = row.userDir(projectRoot, { path: p, given: path.resolve(dir) }, { create }, resolveDeps(deps));
  const policy = row.userDirLeaf;
  const leaf = (name) => {
    const file = path.join(settled, path.basename(name));
    return {
      path: file,
      open: (flags, { mode, singleLink } = {}) => openOwnedLeaf(file, flags, { mode, singleLink, policy }, deps),
      read: ({ maxBytes, singleLink } = {}) => readOwnedLeaf(file, { maxBytes, singleLink, policy }, deps),
    };
  };
  return { path: settled, leaf };
}

// userDirLeaves's directory alone, as a string, for a caller that only walks
// or lists the directory (a trace prune) and opens no leaf through it.
function userDir(projectRoot, dir, opts = {}, deps = {}) {
  return userDirLeaves(projectRoot, dir, opts, deps).path;
}

// A file another process writes at a path the user chose (the engine's
// screenshot): destInScope under its row of SCOPES (#362: in the project the
// walk creates nothing, then the leaf check; outside, the resolved path
// byte-for-byte), a refusal worded for the scope. Returns the path to hand
// over.
function userDest(projectRoot, file, deps = {}) {
  const { path: dest, scope } = userPath(projectRoot, file, deps);
  return withScope(scope, () => destInScope(projectRoot, scope, dest, deps));
}

// A file glight writes itself at a path the user chose: userPath's `path`,
// and `scope`, plus
//   - `open(file, flags, mode)` for it or a sibling in the same directory (a
//     temp file): openInScope under its row of SCOPES, a refusal worded for
//     the scope. In the workspace or the project (#362) every directory is
//     walked (created under O_CREAT, never through a link); outside, O_CREAT
//     makes it with a plain recursive mkdir. Then the checked leaf: O_NOFOLLOW,
//     ours and with one link. Returns an fd the caller closes.
//   - `preflight()`: the row's walk, check-only, creating nothing, for a
//     caller that refuses a bad path before it does other work (run --junit,
//     crash get --out). A missing directory is nothing to refuse. Outside the
//     project it checks nothing.
function userFile(projectRoot, file, deps = {}) {
  const target = userPath(projectRoot, file, deps);
  const { scope } = target;
  const dir = path.dirname(target.path);
  return {
    ...target,
    open: (f, flags, mode = 0o666) => withScope(scope, () => openInScope(projectRoot, scope, f, flags, mode, deps)),
    preflight: () => {
      withScope(scope, () => walkScope(projectRoot, scope, dir, { missingOk: true }, deps));
    },
  };
}

// The outside row's leaf open, for a file outside any project whose
// directory the caller has settled itself (the per-user telemetry consent
// record): openLeafInScope('outside'), so it is the same open userFile uses
// outside the project, minus the walk. O_NOFOLLOW, ours under STRICT_LEAF
// (no checked walk vouches for it, so the owner override never applies,
// #363), one link
// for a write, the truncate deferred; a refusal worded under STRICT_LEAF
// (err.scope 'path'). Creates no directory. Returns an fd the caller closes.
function openUserLeaf(file, flags, mode = 0o666, deps = {}) {
  return openLeafInScope('outside', file, flags, mode, deps);
}

// The lenient readers, for state files where absent or garbled is a normal
// state and a refused path never is. Absent, unreadable (EIO, EACCES, ...) or,
// for the JSON reader, unparseable all read as null, so a verb treats it as "no
// selection / no session". An UnsafePathError always propagates: a planted
// link is never quietly read as "nothing there", it fails the verb environment.
function readWorkspaceFileOrNull(projectRoot, file, opts = {}, deps = {}) {
  try {
    return readWorkspaceFile(projectRoot, file, opts, deps);
  } catch (err) {
    if (err instanceof UnsafePathError) throw err;
    return null;
  }
}

function readWorkspaceJsonOrNull(projectRoot, file, opts = {}, deps = {}) {
  const raw = readWorkspaceFileOrNull(projectRoot, file, opts, deps);
  if (raw == null) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

module.exports = {
  UnsafePathError,
  // The generic primitives for a caller with its own policy (the device
  // session, session-dir.js): build a policy, then check one directory or a
  // workspace walk under it.
  dirPolicy,
  WORKSPACE_DIR,
  checkDir,
  safeDir,
  openLeaf,
  // The checked leaf open, for a caller that walked the directory itself.
  openOwnedLeaf,
  // Its capped read, for a reader that settled the directory itself (the spool).
  readOwnedLeaf,
  openWorkspaceFile,
  createWorkspaceFile,
  removeWorkspaceFile,
  removeProjectFile,
  removeProjectDirIfEmpty,
  safePreviousWorkspaceDir,
  readWorkspaceFile,
  readWorkspaceFileOrNull,
  readWorkspaceJsonOrNull,
  // A workspace file another process writes (the engine's screenshot).
  safeWorkspaceDest,
  // Where a path lands in the project (re-rooted through an aliased root), or
  // null: the one re-root, which userPath builds on.
  inProject,
  // Paths the user chose: each entry point classifies the path (userPath,
  // private) and applies its scope's rules. userDir is the directory alone;
  // userDirLeaves adds its owner-bound leaves.
  userDir,
  userDirLeaves,
  userDest,
  userFile,
  openUserLeaf,
  // The one containment test (`child` is `parent` or below it), for a caller
  // that bounds a path the user chose by roots of its own (crash get --out).
  isInside,
  // A file the user named to read: checked inside the checkout, as named outside.
  readUserFile,
  // The path scope: project files outside the workspace.
  readProjectFile,
  createProjectFile,
};
