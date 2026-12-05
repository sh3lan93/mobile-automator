# #372 — 1.0 criteria and stability promise: plan

Refs #267 (1.0 readiness gate, Tier 0). Branch `docs/372-stability-promise`.

## Inventory: which frozen surfaces already have a guard

| Surface | Existing guard | Covers | Gap |
|---|---|---|---|
| Envelope `{ok,data,error,hint,schema_version}` | `tests/unit/output/envelope.test.js` (`toEqual` on success and error envelopes) | builder shape | none for the shape. `error.kind` set is only `toContain`-checked (2 of 10 kinds) |
| Exit codes | `envelope.test.js` pins `EXIT` with `toEqual`; `tests/integration/cli-exit-codes.test.js` | the code table | `KIND_TO_CODE` (which kind maps to which code) is not pinned |
| Verb set | none. Only sub-groups (`telemetry`, `crash`) are pinned in unit tests; `action-coverage.test.js` reads verbs but does not freeze them | — | **no guard**: a verb, subcommand or flag can be removed or renamed silently |
| Scenario schema 2.0/2.1 | `tests/lint/schema-additive.test.js` vs `tests/fixtures/scenario_schema_v2.0.json` | enum values only | type narrowing, a new `required` field, a dropped property all pass. Baseline is 2.0, so nothing added in 2.1 is frozen |
| Result schema | `tests/lint/result-schema-additive.test.js` vs `tests/fixtures/result_schema_v2.0.json` | types, `required`, enums, dropped nodes | baseline predates later additions, so fields added since are not frozen |
| Workspace layout | `workspace-dirname-single-source.test.js` | the directory name has one owner | **no guard** on the subdirectories (`SUBDIRS` in `src/setup/scaffold.js`), `config.json` name, or memory file names |
| `config.json` keys | `config-schema.test.js` | schema vs placeholders/scaffold/guides agree | **no additivity guard**: a key can be dropped or its type narrowed |
| Release "Latest" rule | none | — | **no guard**, and a latent bug: the `prerelease:` expression (`release.yml:170`) checks only `beta`/`alpha`/`0.`, so a `1.0.0-rc.1` release would be marked Latest |

## Work (after the decisions below are answered)

1. **Shared additive walker.** Extract the walker in `result-schema-additive.test.js` (types, `required`, enums, dropped nodes, `properties` bag handling) into `tests/lint/schema-additive-walker.js`. Run it from `schema-additive.test.js` (scenario), `result-schema-additive.test.js` (result) and a new config case. One walker, three baselines; the scenario guard keeps its enum check as a subset.
2. **1.0 baselines.** Add `tests/fixtures/scenario_schema_v2.1.json`, `result_schema_v1.json` (named for the 1.0 freeze point; the result schema itself stays `schema_version` 2.0), `config_schema_v1.json`: byte copies of today's schemas. The v2.0 fixtures stay (2.0 files must keep validating).
3. **CLI surface guard** `tests/lint/cli-surface-additive.test.js` + `tests/fixtures/cli_surface_v1.json`: every command path (including subcommands), its positional arguments and its long option names, read from `buildProgram()`. Fails when a baseline entry is missing or a positional becomes required where it was optional. New entries pass.
4. **Envelope/exit guard.** Extend `envelope.test.js`: pin `KIND_TO_CODE` and `ERROR_KINDS` with `toEqual` against a frozen table (adding a kind is allowed only by editing the table, which is the reviewable act).
5. **Workspace layout guard** `tests/lint/workspace-layout-frozen.test.js`: `SUBDIRS`, the config filename and the memory file names must contain the frozen list.
6. **Latest rule** in `release.yml` (per decision 4) plus a case in `tests/lint/release-gate.test.js` using `workflow-guard.js`'s `loadWorkflow`.
7. **Docs.** `docs/reference/stability.md` (new, in `mkdocs.yml` nav under Reference): the frozen surfaces, what breaks each, what may change in a minor, what is not covered, the deprecation path, and the guard behind each promise. A short "Stability" section in `README.md` linking to it. A pointer in `tests/lint/CLAUDE.md` and root `CLAUDE.md`.
8. **Mutation check.** Every new or extended guard, and each existing guard the promise cites, is mutated red and restored; results go in the PR body.

No `src/`, `bin/` or `package.json` change, so no version bump (the version gate does not fire).

## Decisions for the maintainer

1. **Which surfaces 1.0 freezes.** Recommend: the six in the issue, plus the `error.kind` set and its kind→exit-code map. Explicitly not frozen: guide prose, `--human` output, telemetry event fields, `.session/` and `.logs/`, MCP prompt text, generated host files (skills, rules), the engine choice.
2. **`data` payloads.** Recommend: documented `data` keys are additive-only by promise, but only `mauto run`'s keys are guarded (already, by `docs-run-contract.test.js`). Alternative: freeze and guard every verb's `data` keys (large; needs a per-verb baseline).
3. **What counts as breaking.** Recommend one rule for every surface: anything that makes valid existing input invalid, or makes a caller that branches on today's output branch wrong, is a major. That covers removing or renaming a verb, flag, key, field or enum value; narrowing a type; adding a `required` field; changing an exit code or the kind it maps to; removing a workspace path. Adding any of these is a minor.
4. **Deprecation path.** Recommend: deprecate in a minor (CHANGELOG `Deprecated` entry, docs note, and a `hint` in the envelope when the deprecated thing is used); it keeps working until the next major, and is removed only in a major.
5. **Release "Latest" rule.** Recommend: `prerelease` when the version has a `-` suffix or major is 0; `make_latest` only when not prerelease and the version is the highest release tag (via `scripts/version-order.js`), so a 1.0.x backport after 1.1.0 does not take Latest. Alternative: mark graduated 0.x releases Latest now (npm already serves them as `latest`).

## Decisions (answered by the maintainer, 2026-12-02)

1. Frozen: the issue's six surfaces plus the `error.kind` set and its kind→exit-code map; `data` payloads additive by promise, only `mauto run`'s guarded.
2. Breaking: the one additive rule above, for every surface.
3. Deprecation: deprecate in a minor (CHANGELOG, docs, envelope `hint`), keep until the next major, remove only in a major.
4. Latest: prerelease when `-` suffix or major 0; `make_latest` only when not prerelease and the version is the highest release tag.
