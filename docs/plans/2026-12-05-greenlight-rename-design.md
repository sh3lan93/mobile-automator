# Rename mobile-automator to Greenlight: design

Date: 2026-12-05. Status: awaiting approval. No code has been written.

## Intent

The tool is being prepared for a public marketing launch. `mobile-automator` is a generic name and `mauto` is an abbreviation of it; the launch needs a brand people recognise and remember. The owner chose **Greenlight**: the tests pass, you are cleared to ship.

**Brand and technical name differ.** The product is called Greenlight in prose, on the site and in the docs. Everything a machine reads uses `glight`: the command, workspace folder, environment-variable prefix and host-file names. The npm package alone is `glight-cli`: on 2026-12-05 npm refused to publish `glight` as too similar to the existing package `giget`, and the owner chose `glight-cli`. The reason is an existing tool: `RevylAI/greenlight` (about 2,500 stars, checked 2026-12-05) is a CLI for mobile developers that installs a `greenlight` command through Homebrew and `go install` and reads a `.greenlight.yml` file in the project root. Told of this, the owner kept the brand and changed the command. The owner's first choice, `gl`, was dropped because the oh-my-zsh git plugin defines `gl` as an alias for `git pull`.

The owner wants one name everywhere, so this is a full rename (command, environment variables, workspace folder, package, repository, docs), not a brand laid over the old names.

## Goals

- Every user-facing name becomes Greenlight, in one release.
- After that release the code holds one name, not two.
- An existing workspace moves to the new names with one command.

## Non-goals

- No change to the scenario schema (2.0, 2.1, 2.2) or the result schema.
- No behaviour change beyond naming. The only new verb is the migration verb; no verb is removed and no option changes.
- No change to the layout inside the workspace folder; only the folder's own name changes.
- No rename of `mobile-mcp` or of anything upstream.
- No period in which old and new names both work.

## Anti-goals

- An old `.mobile-automator/` workspace that is silently ignored: it must fail loudly and name the fix.
- Old names left behind in shipped code, generated host files or current docs.
- A second copy of any name: each name is defined once and derived everywhere else (CLAUDE.md step 8).

## Constraints

- **Locked invariants** (CLAUDE.md): uniform envelope, one-shot verbs, reasoning pulled through `guide`, device driven only through the CLI's verbs. The invariant "preserve the `.mobile-automator/` workspace layout" is honoured in substance (contents and layout are untouched, and `migrate` carries existing data over) and is reworded to the new folder name as part of this work.
- **The stability promise is knowingly broken once.** `docs/reference/stability.md` says a frozen surface is removed only after a minor release deprecates it. This design skips that step. The owner's reason: on 2026-12-05 the owner was the only user, so a deprecation period would protect nobody. The 2.0 stability page and the changelog must say this plainly, and the promise applies in full from 2.0 onward.
- **Frozen-surface guards** in `tests/lint/` and the baselines in `tests/fixtures/` are re-cut for 2.0 in this release. That is permitted only because this is a major.
- **Version line.** The repository carries one release-candidate line at a time. The rename starts after the subscenarios milestone graduates as 1.2.0, and ships as `2.0.0-rc.N` slices that graduate to 2.0.0.
- **Trusted publishing** is configured per npm package, so the first publish of the new package name is done by hand before the pipeline takes over.

## Approaches

| | What ships | Trade-off |
|---|---|---|
| A. 2.0 adds, 3.0 removes | 2.0 introduces the new names; the old ones keep working, deprecated, until 3.0 | Nobody breaks, but the code carries both names for a whole major |
| B. 1.x deprecates, 2.0 removes | A 1.x minor adds the new names and deprecates the old; 2.0 removes them | Keeps the promise to the letter; needs name fallbacks, hints, two published packages and tests for both names |
| **C. Hard cut in 2.0** | 2.0 has only the new names plus a migration verb | Least code and one name at once; breaks the published deprecation promise |

**Chosen: C**, by the owner. The owner first chose B, then reported being the tool's only user. With no one to protect, B's compatibility work has no beneficiary, so the owner switched to the hard cut.

## The name map

| Surface | Today | Greenlight |
|---|---|---|
| npm package | `mobile-automator` | `glight-cli` |
| CLI command | `mauto` (alias `mobile-automator`) | `glight` |
| Daemon command | `mauto-session-daemon` | `glight-session-daemon` |
| Environment variables | `MAUTO_*` (15 in `src/` and `bin/`) | `GLIGHT_*`, same suffixes |
| Workspace folder | `.mobile-automator/` (`WORKSPACE_DIRNAME`, `src/workspace/layout.js`) | `.glight/` |
| Host skills and slash commands | `mobile-automator-generate`, `-execute`, `-setup` (`src/init/skill-meta.js`, `src/init/host-plan.js`) | `glight-generate`, `-execute`, `-setup` |
| Telemetry consent file | `~/.config/mauto/telemetry-consent.json` (`src/observe/consent.js`) | `~/.config/glight/telemetry-consent.json` |
| Session socket | `$TMPDIR/mauto-<uid>/mauto.sock` (`src/device/session-paths.js`) | `$TMPDIR/glight-<uid>/glight.sock` |
| Session handshake string | `mauto-session-proof:v1` (`src/device/session-protocol.js`) | `glight-session-proof:v1` |
| Daemon identity check | `/mauto-session-daemon/` (`src/device/process-identity.js`) | matches `glight-session-daemon` |
| Anonymous telemetry id | `mauto-anonymous` (`src/observe/transport.js`) | `glight-anonymous` |
| MCP server and prompt names | mobile-automator / mauto | glight |
| Docs site | `site_name: mobile-automator`, `sh3lan93.github.io/mobile-automator/` | Greenlight, `sh3lan93.github.io/glight/` |
| Repository | `sh3lan93/mobile-automator` | `sh3lan93/glight` |

Design calls (the author's, not the owner's):

- The internal names (socket, handshake, identity check, anonymous id) are renamed outright. With a hard cut, a 1.x CLI and a 2.0 daemon never need to talk to each other.

## What 2.0 does

**Package.** `glight-cli` is published with the commands `glight` and `glight-session-daemon` only. `mobile-automator` gets no further release; it is marked with `npm deprecate`, pointing at `glight-cli`. Its last version stays installable, and because the two packages share no command name they can be installed side by side.

**Environment variables.** Only `GLIGHT_*` is read. Design call: `glight doctor` reports any `MAUTO_*` variable that is set, with its new name, because a silently ignored variable is the hardest leftover to notice.

**Workspace.** Discovery (`src/workspace/discover.js`) looks only for `.glight/config.json`. When it finds `.mobile-automator/config.json` and no `.glight/`, the verb fails `environment` with a hint naming `glight migrate`. This is a new discovery result beside the existing `legacy` one. The older visible `mobile-automator/` folder (`LEGACY_WORKSPACE_DIRNAME`) keeps its present behaviour, a failure with a manual `mv` hint, with the hint's target changed to `.glight/`; `migrate` does not handle it.

**Migration verb.** `glight migrate`, run in a project:

- renames `.mobile-automator/` to `.glight/`;
- copies the telemetry consent entry to the new location, so recorded consent is not lost;
- regenerates host files under the new names and removes the `mobile-automator-<topic>` files `init` generated earlier;
- reports in its envelope what it did, plus any old names it saw in `.gitignore` and any `MAUTO_*` variables set, without editing them.

It refuses when `.glight/` already exists beside the old folder. It is one-shot and idempotent: run again on a migrated project, it succeeds and reports nothing to do. It needs no workspace to be discovered first, since its job is to make one discoverable. A session daemon left running from a 1.x install is not something 2.0 can identify under the new names; the hint tells the user to end the old session before upgrading, and the mechanics are left to the builder.

**Host files.** `init` generates `glight-<topic>` skills, rules and slash commands that call `glight`. `doctor` reports leftover `mobile-automator-<topic>` files as stale.

**Telemetry.** The product identifier in events becomes `glight`.

**Docs and prose.** README, the MkDocs site, `TROUBLESHOOTING.md`, `SECURITY.md`, `ROADMAP.md`, every CLAUDE.md, guide content under `src/guide/content/`, schema descriptions, and the sample and showcase apps' instructions move to the new names. The changelog's 2.0 entry lists every removed name with its replacement and the one-line upgrade path: install `glight`, run `glight migrate`, rename your environment variables. Historical documents (`docs/plans/`, earlier changelog entries, references to closed issues) are left as written.

**Stability page.** Rewritten for 2.0 with the new names, and it records that the 1.x names were removed without the deprecation step, and why.

**Guards.** The baselines in `tests/fixtures/` are re-cut as the 2.0 surface and the frozen-surface guards point at them. New tests cover discovery of an old-named workspace (fails, names `migrate`), `migrate` (rename, refusal, idempotence, consent copy, host-file cleanup) and the `doctor` reports. One new lint guard fails the build when an old name appears in shipped code or current docs outside an explicit allowlist (the migration code, the changelog, historical plans). Each new guard is mutated and seen red before it is trusted (CLAUDE.md step 8).

## Open items the owner must close before work starts

1. **Brand overlap.** The command clash is resolved by `glight`, but the product still shares the name Greenlight with Revyl's mobile-developer tool. The owner accepted this on 2026-12-05. One smaller overlap: `aroffringa/glight` (62 stars) is stage-lighting control software for Linux, a different audience.
2. **Handles and domains.** Checked 2026-12-05: `glight` is unclaimed on PyPI, crates.io and Homebrew, and `glight-cli` is unpublished on npm (the name is not secured until the placeholder publish succeeds; fallback `@sh3lan93/glight`); `glight.dev`, `glight.sh` and `glight.com` have no DNS records (not confirmed with a registrar); `glight.io` and `glight.app` are registered; the GitHub handle `glight` is taken. Decided by the owner 2026-12-05: the repository is renamed to `sh3lan93/glight`, so the docs move to `https://sh3lan93.github.io/glight/`. Registering `glight.dev` as a custom docs domain is optional and still open.
3. **Trademark.** No search has been run for Greenlight. It is a widely used name, including in software for the same audience; a lawyer's search is needed.
4. **First publish.** Claim the npm name by hand, then configure trusted publishing for it.

Items 1 to 3 can still change the name. No rename slice should merge to `main` until they are closed, because the name is spread across about 500 files.

## Left to the builder

- The slice ladder and PR order. The milestone workflow in CLAUDE.md applies: a PRD issue, slices, a branch prefix for the milestone, `-rc.N` releases.
- How to make each name single-sourced before changing it, so the rename itself is a small diff per surface.
- Handling of a 1.x session daemon still running at upgrade time.
- Whether `migrate` should also be reachable when both folders exist, beyond refusing.
- Redirects for the docs site when the repository moves: GitHub redirects a renamed repository but not its Pages site.
- The release-pipeline changes for publishing under a new package name.
