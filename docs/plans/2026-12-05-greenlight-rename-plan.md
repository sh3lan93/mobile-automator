# Greenlight Rename Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename mobile-automator to Greenlight everywhere (package, command, environment variables, workspace folder, host files, docs) in one 2.0 release, with a `glight migrate` verb for existing workspaces.

**Naming:** The product is "Greenlight" in prose. Every technical name is `glight`, except the npm package, which is `glight-cli` (npm refuses `glight` as too similar to `giget`): command, `glight-session-daemon`, `.glight/`, `GLIGHT_*`, `glight-<topic>` host files.

**Architecture:** One new leaf module, `src/brand.js`, becomes the single source of every brand-derived name outside the workspace folder (which `src/workspace/layout.js` already single-sources). Each surface is cut over in its own PR, old name out and new name in, with no fallback. The previous workspace name survives only as a constant that discovery uses to fail loudly and `migrate` uses to rename.

**Tech Stack:** Node.js >= 20, CommonJS, commander, jest, eslint, MkDocs, GitHub Actions, npm trusted publishing.

**Spec:** `docs/plans/2026-12-05-greenlight-rename-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Start only after the subscenarios milestone graduates as 1.2.0 and the four open items in the spec are closed (Task 0).
- Follow the milestone workflow in the root `CLAUDE.md`: PRD issue, one slice issue per task below, a worktree per slice, draft PR early, `Closes #<slice>` and `Refs #<prd>`.
- Every PR that touches `src/`, `bin/` or `package.json` bumps the version: `2.0.0-rc.1`, `-rc.2`, and so on. Task 9 graduates to `2.0.0`.
- No fallback to an old name anywhere. Old names may appear in shipped code only in `src/brand.js` (`PREVIOUS`), `src/workspace/layout.js`, `src/workspace/discover.js`, `src/migrate/` and `src/init/doctor.js`.
- Locked invariants hold: uniform envelope `{ok,data,error,hint,schema_version}`, one-shot verbs, no new `error.kind`, no exit-code change.
- Scenario and result schemas do not change, except prose in `description` fields.
- Historical files are not edited: `docs/plans/*` dated before 2026-12-05, earlier `CHANGELOG` entries.
- Each new guard or test is mutated and seen red before it is trusted, and the PR says so (CLAUDE.md step 8).
- `npm test`, `npm run lint` and `npm run lint:guides` pass at the end of every task, with output shown in the PR.

## Review Focus

1. **Old-named telemetry opt-out.** `MAUTO_TELEMETRY` set to a disabling value, `GLIGHT_TELEMETRY` unset: a user who opted out expects no events. Plan call, beyond the spec: this one variable is still honoured when it disables. Test in Task 1.
2. **Both folders present.** `.glight/` and `.mobile-automator/` side by side: verbs use `.glight/`; `migrate` refuses and names both paths. Tests in Tasks 4 and 5.
3. **Planted or unsafe old workspace.** `.mobile-automator` is a symlink or owned by another user: `migrate` must refuse through `safe-fs`, never rename it. Test in Task 5.
4. **Run from a subdirectory.** `glight migrate` from `project/app/src` finds `project/.mobile-automator/`, and does not climb past a `.git` boundary. Test in Task 5.
5. **A 1.x daemon still running.** Its socket and process carry old names that 2.0 cannot identify. The `previous` failure hint and the `migrate` envelope both tell the user to run `pkill -f mauto-session-daemon`. Tests in Tasks 4 and 5.

---

### Task 0: Gate (owner, no code)

- [x] Command clash with `RevylAI/greenlight` resolved 2026-12-05: the brand stays Greenlight, every technical name is `glight` (see the spec's Intent).
- [x] Repository name chosen 2026-12-05: `<REPO_SLUG>` is `sh3lan93/glight` and `<DOCS_URL>` is `https://sh3lan93.github.io/glight/` (a custom `glight.dev` domain is optional and would replace it).
- [ ] Trademark search by a lawyer.
- [ ] Publish a placeholder `glight-cli@0.0.0` by hand to claim the npm name; configure trusted publishing for it.
- [x] PRD #483 and slices #484–#492 filed 2026-12-05 (Task N is slice S N); milestone row and branch prefix `greenlight/<issue>-<slug>` added to `CLAUDE.md`.

### Task 1: Brand module and environment variables

**Files:**
- Create: `src/brand.js`, `tests/unit/brand.test.js`, `tests/lint/brand-single-source.test.js`
- Modify (every `MAUTO_*` read or write): `src/device/session-spawn.js`, `src/device/engine.js`, `src/device/timeout-scale.js`, `src/observe/transport.js`, `src/observe/telemetry.js`, `src/observe/settings.js`, `src/observe/paths.js`, `src/observe/append.js`, `src/workspace/safe-fs.js`, `bin/mauto-session-daemon.js`, plus tests, `.github/workflows/*`, `scripts/*`, `sample-app/scripts/*`, `showcase-app/` scripts that set them

**Interfaces:**
- Produces, from `src/brand.js` (a leaf: requires nothing):
  - `PACKAGE_NAME = 'glight-cli'`, `CLI_NAME = 'glight'`, `DAEMON_NAME = 'glight-session-daemon'`, `USER_DIRNAME = 'glight'`, `ENV_PREFIX = 'GLIGHT_'`
  - `envName(suffix: string): string`, e.g. `envName('TIMEOUT_SCALE') === 'GLIGHT_TIMEOUT_SCALE'`
  - `readEnv(suffix: string, env = process.env): string | undefined`
  - `PREVIOUS = { PACKAGE_NAME: 'mobile-automator', CLI_NAME: 'mauto', DAEMON_NAME: 'mauto-session-daemon', USER_DIRNAME: 'mauto', ENV_PREFIX: 'MAUTO_' }` (frozen)
  - `previousEnvNamesSet(env = process.env): string[]`, the sorted `MAUTO_*` keys present in `env`

- [ ] **Step 1: Write the failing tests** in `tests/unit/brand.test.js`:

```js
const brand = require('../../src/brand');
test('envName prefixes the suffix', () => {
  expect(brand.envName('TIMEOUT_SCALE')).toBe('GLIGHT_TIMEOUT_SCALE');
});
test('readEnv reads only the new name', () => {
  expect(brand.readEnv('LOG_LEVEL', { GLIGHT_LOG_LEVEL: 'debug' })).toBe('debug');
  expect(brand.readEnv('LOG_LEVEL', { MAUTO_LOG_LEVEL: 'debug' })).toBeUndefined();
});
test('previousEnvNamesSet lists old-named variables, sorted', () => {
  expect(brand.previousEnvNamesSet({ MAUTO_RUN_ID: '1', MAUTO_LOG_DIR: '/x', PATH: '/bin' }))
    .toEqual(['MAUTO_LOG_DIR', 'MAUTO_RUN_ID']);
});
test('PREVIOUS is frozen', () => { expect(Object.isFrozen(brand.PREVIOUS)).toBe(true); });
```

- [ ] **Step 2: Run** `npx jest tests/unit/brand.test.js`. Expected: FAIL, cannot find module.
- [ ] **Step 3: Implement `src/brand.js`** with the exports above.
- [ ] **Step 4: Write the failing telemetry test** (Review Focus 1) beside the existing settings tests: with `{ MAUTO_TELEMETRY: <each disabling value the current code accepts> }` and consent recorded, telemetry resolves to disabled; with `{ MAUTO_TELEMETRY: <an enabling value> }` alone it has no effect. Take the disabling values from `src/observe/settings.js`; do not invent new ones.
- [ ] **Step 5: Replace every `MAUTO_*` read and write** in the files above with `readEnv('<SUFFIX>')` / `envName('<SUFFIX>')`. In `src/observe/settings.js`, add the single exception: a disabling value under `PREVIOUS.ENV_PREFIX + 'TELEMETRY'` still disables. Update tests, workflows and scripts to the new variable names.
- [ ] **Step 6: Write `tests/lint/brand-single-source.test.js`**: fails when any file under `src/` or `bin/` other than `src/brand.js` contains the string `MAUTO_` or the regex `/GLIGHT_[A-Z]/` as a literal (new names must come from `envName`). Model it on `tests/lint/workspace-dirname-single-source.test.js`.
- [ ] **Step 7: See the guard red.** Add `process.env.GLIGHT_X` to any `src/` file, run `npx jest tests/lint/brand-single-source.test.js`, expect FAIL; revert.
- [ ] **Step 8: Run** `npm test && npm run lint`. Expected: PASS. `git grep -n "MAUTO_" -- src bin` prints only `src/brand.js` and the one line in `src/observe/settings.js` that builds the name from `PREVIOUS`.
- [ ] **Step 9: Bump to `2.0.0-rc.1`, add the changelog entry (`Removed`: `MAUTO_*`; `Changed`: `GLIGHT_*`), commit.**

### Task 2: Names outside the workspace

**Files:**
- Rename: `bin/mauto-session-daemon.js` → `bin/glight-session-daemon.js`; `tests/unit/bin/mauto-session-daemon*.test.js` → `glight-session-daemon*.test.js`
- Modify: `src/device/session-paths.js` (`SOCKET_NAME`, `privateSocketDir`), `src/device/session-protocol.js:88`, `src/device/process-identity.js:119`, `src/device/session-spawn.js`, `src/observe/consent.js` (`consentPath`), `src/observe/transport.js:49`, `package.json` (`bin`)

**Interfaces:**
- Consumes: `CLI_NAME`, `DAEMON_NAME`, `USER_DIRNAME`, `PREVIOUS` from Task 1.
- Produces:
  - Socket `<tmpdir>/glight-<uid>/glight.sock`; handshake `glight-session-proof:v1`; identity regex built from `DAEMON_NAME`; `ANON_DISTINCT_ID = 'glight-anonymous'`; any product identifier `src/observe/telemetry.js` puts in events is `PACKAGE_NAME`
  - `consentPath(deps)` → `<config>/glight/telemetry-consent.json`
  - `previousConsentPath({ env, homedir }): string` → `<config>/mauto/telemetry-consent.json`, exported from `src/observe/consent.js` for Task 5

- [ ] **Step 1: Update the existing tests first** so they assert the new values: socket dir and name, handshake string, `consentPath` ending in `glight/telemetry-consent.json`, `previousConsentPath` ending in `mauto/telemetry-consent.json`, and process identity: a command line containing `glight-session-daemon` is `'ours'`, one containing only `mauto-session-daemon` is `'other'`.
- [ ] **Step 2: Run** `npx jest tests/unit/device tests/unit/observe tests/unit/bin`. Expected: FAIL on the new values.
- [ ] **Step 3: Implement.** Build each name from `src/brand.js`; no literal `glight` in these files.
- [ ] **Step 4: Run** `npm test && npm run lint && npm run test:integration`. Expected: PASS.
- [ ] **Step 5: Bump to `-rc.2`, changelog, commit.**

### Task 3: Command, package and host files

**Files:**
- Rename: `bin/mauto.js` → `bin/glight.js`; `sample-app/scripts/lib/mauto.js`, `scripts/install-packed-mauto.sh`, `tests/unit/e2e-harness/mauto.test.js`, `tests/unit/showcase-ci/fake-mauto.js` to `glight` equivalents
- Modify: `package.json` (`name` becomes `glight-cli`, `bin`, `description`, `repository`, `homepage` left for Task 8), `src/cli.js:2168` (`.name(CLI_NAME)`) and every hint or message string in `src/` that names the command, `src/init/skill-meta.js`, `src/init/host-plan.js`, `src/init/adapters.js`, `src/mcp/prompts.js` and the MCP server name, `src/guide/content/*.md`, `src/guide/emitter.js`, `src/schemas/*.json` (`description` prose only), `scripts/cli-surface-baseline.js`, `tests/lint/cli-surface-additive.test.js`
- Create: `tests/fixtures/cli_surface_v2.json`

**Interfaces:**
- Consumes: `CLI_NAME`, `PACKAGE_NAME` from Task 1.
- Produces: `package.json` `bin` is exactly `{ "glight": "bin/glight.js", "glight-session-daemon": "bin/glight-session-daemon.js" }`; host files named `glight-generate`, `glight-execute`, `glight-setup`; baseline `cli_surface_v2.json` with program name `glight`.

- [ ] **Step 1: Update tests first**: skill names in `tests/unit/init/*`, MCP prompt names, the emitter tests, and a `package.json` test asserting the `bin` object above exactly.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL on names.
- [ ] **Step 3: Rename the files and replace the names.** In `src/` code, the program name comes from `CLI_NAME`; hint and message strings are written with the literal `glight`. In guide content replace `mauto` with `glight` and `mobile-automator-<topic>` with `glight-<topic>`; keep placeholder tokens untouched.
- [ ] **Step 4: Re-cut the surface baseline.** Point `scripts/cli-surface-baseline.js` and `tests/lint/cli-surface-additive.test.js` at `cli_surface_v2.json`, generate it, and delete `cli_surface_v1.json`. Diff v1 against v2: the only difference is the program name.
- [ ] **Step 5: See the guard red.** Remove one option from any command, run `npx jest tests/lint/cli-surface-additive.test.js`, expect FAIL; revert.
- [ ] **Step 6: Run** `npm test && npm run lint && npm run lint:guides && ./scripts/pack-smoke.sh`. Expected: PASS. `git grep -nw "mauto" -- src bin` prints only `src/brand.js`, `src/workspace/discover.js` and `src/workspace/layout.js` (cleared in Task 4).
- [ ] **Step 7: Bump to `-rc.3`, changelog, commit.**

### Task 4: Workspace folder

**Files:**
- Modify: `src/workspace/layout.js`, `src/workspace/discover.js`, `src/cli.js` (wherever discovery `kind` is switched on, including `setup`), `tests/lint/workspace-dirname-single-source.test.js`, `tests/lint/workspace-layout-frozen.test.js`, `tests/unit/workspace/*`, `.gitignore`, `sample-app/.gitignore`, any tracked fixture workspace

**Interfaces:**
- Produces, from `src/workspace/layout.js`: `WORKSPACE_DIRNAME = '.glight'`, `PREVIOUS_WORKSPACE_DIRNAME = '.mobile-automator'`, `LEGACY_WORKSPACE_DIRNAME = 'mobile-automator'` (unchanged), `workspaceDir(projectRoot)`, `previousWorkspaceDir(projectRoot): string`
- Produces, from `src/workspace/discover.js`: a fifth `findWorkspaceRoot` outcome `{ kind: 'previous', dir, searched }`, and `previousWorkspaceFailure(dir)` returning `{ envelope, exitKind: 'environment' }`

- [ ] **Step 1: Write the failing tests** in `tests/unit/workspace/discover.test.js`:

```js
test('a .mobile-automator workspace is reported as previous, not adopted', () => {
  // fs fake: <root>/.mobile-automator/config.json exists, no .glight
  expect(findWorkspaceRoot(root, deps)).toMatchObject({ kind: 'previous', dir: root });
});
test('.glight wins when both sit in one directory', () => {
  expect(findWorkspaceRoot(root, depsWithBoth)).toMatchObject({ kind: 'found', root });
});
test('a previous workspace ends the walk before a new one further up', () => {
  expect(findWorkspaceRoot(child, depsChildPreviousParentNew)).toMatchObject({ kind: 'previous', dir: child });
});
test('the previous failure names migrate and the old daemon', () => {
  const { envelope, exitKind } = previousWorkspaceFailure('/p');
  expect(exitKind).toBe('environment');
  expect(envelope.error.kind).toBe('environment');
  expect(envelope.hint).toContain('glight migrate');
  expect(envelope.hint).toContain('pkill -f mauto-session-daemon');
});
```

- [ ] **Step 2: Run** `npx jest tests/unit/workspace`. Expected: FAIL.
- [ ] **Step 3: Implement.** Probe order per directory: new marker, previous marker, legacy marker. Add the `previous` case to `workspaceFailure`. Change `legacyWorkspaceFailure`'s hint so its `mv` target is `.glight/`. Make every `kind` switch in `src/cli.js` handle `previous` (an unhandled kind already throws).
- [ ] **Step 4: Extend `workspace-dirname-single-source.test.js`** to cover `PREVIOUS_WORKSPACE_DIRNAME` and the literal `.mobile-automator`, allowing `src/workspace/` and `src/migrate/`.
- [ ] **Step 5: See it red.** Write `'.mobile-automator'` in a file under `src/result/`, run the lint test, expect FAIL; revert.
- [ ] **Step 6: Run** `npm test && npm run lint`. Expected: PASS.
- [ ] **Step 7: Bump to `-rc.4`, changelog, commit.**

### Task 5: `glight migrate`

**Files:**
- Create: `src/migrate/migrate.js`, `tests/unit/migrate/migrate.test.js`, `tests/integration/migrate.test.js`
- Modify: `src/cli.js` (register `migrate`, not wrapped in `requireWorkspace`), `src/observe/consent.js`, `src/init/host-plan.js` (export the list of previous generated paths), `tests/fixtures/cli_surface_v2.json`, `docs/reference/cli-verbs.md`

**Interfaces:**
- Consumes: `findWorkspaceRoot`, `previousWorkspaceDir`, `workspaceDir`, `safeDir`, `previousConsentPath`, `previousEnvNamesSet`, the `init` host-file writer.
- Produces:
  - `copyLocalConsent(projectRoot, deps): 'copied' | 'absent' | 'already_present'` in `src/observe/consent.js`; copies only this project's entry, never overwrites an entry already in the new file
  - `previousHostFiles(projectRoot): string[]` in `src/init/host-plan.js`; the `mobile-automator-<topic>` paths `init` used to generate
  - `migrateWorkspace(startDir, deps): { envelope, exitKind }` in `src/migrate/migrate.js`. Success `data`:

```js
{
  status: 'migrated' | 'nothing_to_do',
  root: '/abs/project',
  renamed: { from: '.mobile-automator', to: '.glight' } | null,
  consent: 'copied' | 'absent' | 'already_present',
  host_files: { written: [/* relative paths */], removed: [/* relative paths */] },
  leftovers: { gitignore: [/* matching lines */], env: [/* MAUTO_* names set */] },
}
```

- [ ] **Step 1: Write the failing unit tests** (`tests/unit/migrate/migrate.test.js`, real temp directories):
  - renames the folder: after the call `.glight/config.json` exists, `.mobile-automator` does not, `data.status === 'migrated'`, `data.renamed` equals the object above
  - idempotent: a second call returns `ok: true`, `status: 'nothing_to_do'`, `renamed: null`
  - both present: `ok: false`, `error.kind === 'environment'`, message contains both folder names, neither folder is touched
  - nothing present: `ok: false`, `error.kind === 'environment'`
  - from a subdirectory `a/b` of the project: migrates the project root's folder
  - stops at `.git`: an old workspace above a `.git` boundary is not migrated; result is the nothing-present failure
  - `.mobile-automator` is a symlink: `ok: false`, `error.kind === 'environment'`, the link and its target are untouched
  - consent: an entry for this project in the previous consent file appears in the new file; another project's entry does not; `data.consent === 'copied'`
  - host files: a pre-existing `.claude/commands/mobile-automator-execute.md` is listed in `host_files.removed` and gone; `glight-execute` is listed in `written`
  - leftovers: `.gitignore` containing `.mobile-automator/` yields that line in `leftovers.gitignore`, and the file is byte-identical afterwards; `env: { MAUTO_LOG_DIR: '/x' }` yields `['MAUTO_LOG_DIR']`
  - the `hint` on success contains `pkill -f mauto-session-daemon`
- [ ] **Step 2: Run** `npx jest tests/unit/migrate`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `migrateWorkspace`.** Vet the old folder with `safeDir` before `fs.renameSync`. Only host files that `previousHostFiles` names are removed, and only for hosts that have them; rewrite through the `init` code path, not a copy of it.
- [ ] **Step 4: Register the verb** in `src/cli.js` with `withEnvelope`, description "Move a .mobile-automator/ workspace to .glight/". Regenerate `cli_surface_v2.json` (an addition).
- [ ] **Step 5: Integration test** (`tests/integration/migrate.test.js`): spawn `bin/glight.js migrate` in a temp project holding a 1.x-shaped workspace; stdout is one envelope with `ok: true`; then `glight config get mode` succeeds from the same directory.
- [ ] **Step 6: See it red.** Remove the `safeDir` call; the symlink test must fail; restore.
- [ ] **Step 7: Run** `npm test && npm run lint && npm run test:integration`. Expected: PASS.
- [ ] **Step 8: Bump to `-rc.5`, changelog (`Added`: `glight migrate`), commit.**

### Task 6: `doctor` reports leftovers

**Files:**
- Modify: `src/init/doctor.js`, `src/init/stale-notice.js` if it lists host files, `tests/unit/init/doctor.test.js`

**Interfaces:**
- Consumes: `previousEnvNamesSet`, `previousHostFiles`.
- Produces: two entries in `doctor`'s existing check list, in the shape the file already uses: `previous_env_vars` (lists each old name with its new name) and `previous_host_files` (lists each leftover path; fix: `glight init`).

- [ ] **Step 1: Write failing tests**: with `env: { MAUTO_TIMEOUT_SCALE: '2' }` the report includes `MAUTO_TIMEOUT_SCALE` and `GLIGHT_TIMEOUT_SCALE`; with a leftover `mobile-automator-setup` skill folder the report lists its path; with neither, both checks pass.
- [ ] **Step 2: Run** `npx jest tests/unit/init/doctor.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the two checks.
- [ ] **Step 4: Run** `npm test && npm run lint`. Expected: PASS.
- [ ] **Step 5: Bump to `-rc.6`, changelog, commit.**

### Task 7: Docs and prose

**Files:**
- Modify: `README.md`, `docs/**` except `docs/plans/`, `mkdocs.yml`, `TROUBLESHOOTING.md`, `SECURITY.md`, `ROADMAP.md`, `CLAUDE.md`, `.github/CLAUDE.md`, `tests/lint/CLAUDE.md`, `sample-app/README.md`, `showcase-app/` docs, `case-study/` docs, `squirrel.toml`, `.github/workflows/*.yml` (names, install lines, release body), `.github/upstream-watch.json` prose, `CHANGELOG.md` (2.0 entry only)
- Rewrite: `docs/reference/stability.md`

- [ ] **Step 1: Replace names** across the files above: `mobile-automator` → `glight-cli` (npm package, install lines), `glight` (skills) or `Greenlight` (product in prose), `mauto` → `glight`, `MAUTO_` → `GLIGHT_`, `.mobile-automator/` → `.glight/`. Leave repository and docs URLs for Task 8.
- [ ] **Step 2: Rewrite the stability page** for 2.0. It must contain, under its own heading, that the 1.x names were removed in 2.0 without the deprecation step, the reason given in the spec's Constraints section, and that the deprecation rule applies in full from 2.0.
- [ ] **Step 3: Reword the root `CLAUDE.md` invariant** to "Preserve the `.glight/` workspace layout" and add a Known-rough-edges line describing the `previous` discovery outcome and `migrate`.
- [ ] **Step 4: Write the 2.0 changelog entry**: every removed name with its replacement, and the upgrade path in three steps: install `glight-cli`, run `glight migrate`, rename environment variables.
- [ ] **Step 5: Add an upgrade page** `docs/guides/upgrade-to-2.md`, linked from the README and `mkdocs.yml` nav, with the same three steps and the `pkill -f mauto-session-daemon` note.
- [ ] **Step 6: Run** `npm run lint:guides && npx jest tests/lint && mkdocs build --strict`. Expected: PASS. Fix every docs lint test that pinned an old name.
- [ ] **Step 7: Commit.** No version bump unless `src/` changed.

### Task 8: Old-name guard, repository move

**Files:**
- Create: `tests/lint/no-previous-brand.test.js`
- Modify: `package.json` (`repository`, `homepage`, `bugs`), `mkdocs.yml` (`site_url`, `repo_url`), every link to the old repository or docs URL

**Interfaces:**
- Consumes: `PREVIOUS` from Task 1; `<REPO_SLUG>` and `<DOCS_URL>` from Task 0.

- [ ] **Step 1: Write the guard.** It walks every tracked file and fails on a match of `/\bmauto\b|mobile-automator|MAUTO_/` outside this allowlist, which the test file holds as an explicit array:
  - `src/brand.js`, `src/workspace/layout.js`, `src/workspace/discover.js`, `src/migrate/`, `src/init/doctor.js`, `src/init/host-plan.js`, `src/observe/consent.js`, `src/observe/settings.js`
  - the tests of those modules, and `tests/lint/no-previous-brand.test.js` itself
  - `CHANGELOG.md`, `docs/changelog.md`, `docs/plans/`, `docs/guides/upgrade-to-2.md`, `docs/reference/stability.md`
  - Its failure message prints each offending `file:line`.
- [ ] **Step 2: Run it.** Expected: FAIL, listing whatever Tasks 1 to 7 missed. Fix each, or add to the allowlist only with a comment saying why the old name must stay.
- [ ] **Step 3: See it red on purpose.** Add `mauto` to `README.md`, run, expect FAIL; revert.
- [ ] **Step 4: Rename the repository** to `<REPO_SLUG>` (owner action), then update URLs. In the same step update the npm trusted publisher for `glight-cli` to the new repository name, or the 2.0.0 publish fails. Set up a redirect page at the old Pages URL pointing to `<DOCS_URL>`; GitHub redirects the repository but not Pages.
- [ ] **Step 5: Run** `npm test && npm run lint && npm run lint:guides`. Expected: PASS.
- [ ] **Step 6: Bump to `-rc.7`, commit.**

### Task 9: Release 2.0.0

**Files:**
- Modify: `package.json` (`version: 2.0.0`), `CHANGELOG.md` (rename `[Unreleased]`), `.github/workflows/release.yml` and `auto-tag.yml` (package name, install lines, `npm trust list glight-cli`), `.github/CLAUDE.md`

- [ ] **Step 1: Real-device check.** `MAUTO_BIN` in `sample-app/scripts/run-e2e.mjs` is now `GLIGHT_BIN`; run `GLIGHT_BIN=$(command -v glight) node sample-app/scripts/run-e2e.mjs` on Android and an iOS simulator. Expected: the same results as 1.2.0, including the entries in `known-failures.json`.
- [ ] **Step 2: Migrate a real 1.x workspace** by hand: install 1.2.0, run `mauto setup` in a scratch project, install the release candidate tarball, run `glight doctor` (expect the `previous` failure naming `migrate`), `glight migrate`, then `glight run` on one scenario. Paste the three envelopes into the PR.
- [ ] **Step 3: Graduate** to `2.0.0`, merge; confirm the pipeline tags, releases and publishes `glight-cli@2.0.0` (`npm view glight-cli dist-tags`).
- [ ] **Step 4: Deprecate the old package** (owner action, outward-facing): `npm deprecate mobile-automator "Renamed to glight-cli: npm i -g glight-cli, then run glight migrate"`.
- [ ] **Step 5: Close the milestone**; update the milestone row in `CLAUDE.md` to complete.
