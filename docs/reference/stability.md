---
title: "Stability Promise"
description: "What Greenlight 2.0 freezes under semantic versioning, what counts as a breaking change, how a surface is deprecated, and which test enforces it."
---

# Stability Promise

Greenlight follows [semantic versioning](https://semver.org/), and has since 1.0. This page lists the surfaces that version number makes promises about, the rule that decides whether a change to one of them is breaking, and the test that fails the build when a change breaks that rule.

2.0 is the release that renamed the tool from `mobile-automator` to Greenlight. It changed names and nothing else: every verb, option, exit code and schema of 1.x is in 2.0. [The 1.x names were removed in 2.0](#the-1x-names-were-removed-in-20) says how that rename was made and what it means for this promise.

Before 1.0, any release could break any surface, and every release is marked as a GitHub prerelease.

## What 2.0 freezes

These surfaces only grow within a major version. Anything they accept or produce in 2.0 keeps working in every later 2.x release.

| Surface | What is frozen |
|---|---|
| **Installed commands** | The package `glight-cli` installs three commands: `glight`, `glight-cli` (the same CLI under the package's name, so that `npx glight-cli <verb>` works) and `glight-session-daemon`, which the CLI starts itself. |
| **Command line** | Every command and subcommand, its positional arguments (order, and whether each is required or variadic), and its long options together with the value each takes: none (a flag), optional, required, or several. `glight <command> --help` lists them. |
| **The envelope** | Every verb prints one `{ok, data, error, hint, schema_version}` envelope on stdout. The [raw-output verbs](cli-verbs.md#the-uniform-json-envelope) print raw text on success and the envelope on failure. The five keys are frozen; the `schema_version` value is not, and may rise in a minor when a schema gains additions, so do not test it for equality. |
| **Error kinds and exit codes** | The set of `error.kind` values and the exit code each one maps to, as listed in [Error kinds and exit codes](cli-verbs.md#error-kinds-and-exit-codes). |
| **Scenario schema** | `$schema_version` `"2.0"`, `"2.1"` and `"2.2"` scenarios, against [the scenario schema](schema.md) (`glight schema scenario`). `"2.2"` adds the `run_scenario` step that calls a subscenario. |
| **Subscenario schema** | `$schema_version` `"2.2"` subscenario files, against [the subscenario schema](subscenarios.md) (`glight schema subscenario`). |
| **Result schema** | Result files, against [the result schema](result-schema.md) (`glight schema result`), including `executor.subscenarios`, the subscenarios a run reached. |
| **Workspace layout** | `.glight/` with `config.json` at its root, the `scenarios/`, `screenshots/`, `results/` and `memory/` subdirectories, and the memory files `run-history.md`, `app-knowledge.md` and `preferences.md` under `memory/`. The optional `subscenarios/` subdirectory, where a subscenario is read from `subscenarios/<subscenario_id>.json`: `glight setup` does not create it, and a workspace without it has no subscenarios. |
| **`config.json` keys** | Every key `glight schema config` defines, with its type and its allowed values. Unknown keys are still accepted. |

### `data` payloads

The keys a verb documents in `data` on the [CLI Verbs](cli-verbs.md) page are additive only: a 2.x release may add a key, never remove or rename one. Only the keys of `glight run`'s and `glight suite`'s `data` are checked by a test. The other verbs keep this promise by review, `glight subscenario list`, `glight validate --expanded`, `glight migrate` and the `checks[]` of `glight doctor` among them.

## What counts as a breaking change

One rule covers every surface:

> A change is breaking when it makes input that is valid today invalid, or when it makes a caller that branches on today's output take the wrong branch.

A breaking change needs a new major version. Some examples, per surface:

| Surface | Breaking (major) | Not breaking (minor) |
|---|---|---|
| Installed commands | Removing or renaming one of the three commands | Adding a command |
| Command line | Removing or renaming a command, subcommand, option or positional; making an optional positional required; adding a required positional; making a flag or an optional value require a value; making an option that takes a value into a flag; making a variadic option take one value | Adding a command, an option or an optional positional; making a required value optional |
| Envelope | Removing or renaming one of the five keys | Adding a `hint` where there was none |
| Error kinds and exit codes | Removing a kind; mapping a kind to a different exit code; changing an exit code's meaning | Adding a kind |
| Scenario and subscenario schemas | Removing an action, assertion type or enum value; narrowing a field's type; adding a `required` field; rejecting keys that were accepted | Adding an action, assertion type, optional field or enum value; dropping a `required` field |
| Result schema | Removing or renaming a field or enum value; narrowing a type; a field becoming optional or required where it was not | Adding an optional field or an enum value |
| Workspace layout | Moving, renaming or removing a subdirectory, `config.json` or a memory file | Adding a subdirectory or file |
| `config.json` | Removing a key or one of its allowed values; narrowing a type; adding a `required` key; rejecting unknown keys | Adding an optional key or an allowed value |
| `data` payloads | Removing or renaming a documented key, or changing its type | Adding a key |

Scenario files, subscenario files and `config.json` are input, so a field may stop being required. Result files are output that readers rely on, so a required field stays required and an optional one does not become required.

## Minor and patch releases

A **minor** release (2.x.0) may add to any frozen surface: new verbs, options, error kinds, schema fields, enum values, `data` keys, workspace paths and config keys. It may also deprecate something (see [Deprecation](#deprecation)).

A **patch** release (2.x.y) fixes bugs without adding to a frozen surface. A fix may change behaviour that contradicted the documentation, such as a verb that exited `0` where the docs say `6`.

## What is not covered

These can change in any release:

- The guide prose `glight guide` prints, and the text of the MCP prompts `glight mcp` serves.
- `--human` output.
- Telemetry event fields (see [Telemetry & Privacy](telemetry.md)).
- `.glight/.session/` and `.glight/.logs/`, which hold runtime state and logs.
- Files `glight init` generates for a host: skills, rules and slash commands. Re-run `glight init` after an upgrade, and `glight doctor` reports when they are out of date.
- Which device engine is the default.
- Error and hint messages. Branch on `error.kind` and the exit code, not on message text.

## Deprecation

Removing something frozen goes through a deprecation first:

1. A minor release deprecates it. The CHANGELOG lists it under `Deprecated`, the docs page that describes it says so, and an envelope that uses it carries a `hint` that names the replacement.
2. It keeps working for the rest of that major version.
3. The next major release may remove it.

This rule applies in full from 2.0. The one time it was not followed is described next.

## The 1.x names were removed in 2.0

2.0 removed every 1.x name without the deprecation step above. No 1.x release deprecated them, and 2.0 has no alias, shim or fallback for any of them.

The reason: on 2026-12-05, when the rename was decided, the maintainer was the tool's only user, so a deprecation period would have protected nobody. Keeping the promise to the letter would have meant a 1.x release that accepted both sets of names, two published packages and tests for both, with no one to benefit. The promise was broken once, knowingly, and it is stated here so that nobody has to find it out from a failing command.

What was removed, and what replaced it:

| Surface | 1.x | 2.0 |
|---|---|---|
| npm package | `mobile-automator` | `glight-cli` |
| Commands | `mauto`, `mobile-automator`, `mauto-session-daemon` | `glight`, `glight-cli`, `glight-session-daemon` |
| Workspace folder | `.mobile-automator/` | `.glight/` |
| Environment variables | `MAUTO_*` | `GLIGHT_*`, with the same suffixes and values |

Nothing else on a frozen surface changed. The layout inside the workspace folder, the envelope, the error kinds and exit codes, the scenario, subscenario, result and config schemas and every `data` key are as they were in 1.x, so a 1.x scenario, result or `config.json` is valid in 2.0 unchanged. Two names from 1.x stay because they are result-schema values: the verdict source `judge.by: "mauto"` and the field `executor.mauto_version`.

What 2.0 does about a 1.x project:

- A `.mobile-automator/` workspace is never read. Every verb that needs a workspace fails with `error.kind: "environment"` (exit `5`) and a hint that names the fix.
- [`glight migrate`](cli-verbs.md#migrating-a-1x-workspace) moves the project to the 2.0 names in one step.
- `glight doctor` reports what a 1.x install left behind in `data.checks[]`, and stays `ok`.
- One 1.x variable is still honoured: `MAUTO_TELEMETRY=0` keeps telemetry off, so an opt-out made before the rename keeps holding. No other 1.x name is read.

[Upgrade to 2.0](../guides/upgrade-to-2.md) has the steps.

## Releases

- Before 1.0, every GitHub Release is a prerelease.
- From 1.0, a release with a `-` suffix (`2.1.0-rc.1`) is a prerelease. A release is marked **Latest** only when it has no suffix and is the highest release tag, so a 2.0.x fix cut after a 2.1 release does not take Latest.
- npm's `latest` tag only ever gets a version with no suffix. Prereleases are tagged in git and are not published to npm.

## How this is enforced

Each promise has a test that fails the build when a change breaks it. The baselines under `tests/fixtures/` are copies of the surface at the release that froze it; a later release may add to them, never take from them. The schema baselines are the 1.x ones, carried into 2.0 unchanged. The command-line baseline was cut again for 2.0 as `cli_surface_v2.json`, and differs from the 1.x one in the program name alone.

| Surface | Guard |
|---|---|
| Installed commands | [`tests/unit/brand.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/unit/brand.test.js), which fails when `package.json` `bin` is not exactly the three commands |
| Command line | [`tests/lint/cli-surface-additive.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/cli-surface-additive.test.js) against `tests/fixtures/cli_surface_v2.json`, regenerated by [`scripts/cli-surface-baseline.js`](https://github.com/sh3lan93/mobile-automator/blob/main/scripts/cli-surface-baseline.js), which refuses to drop an entry |
| Envelope shape | [`tests/unit/output/envelope.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/unit/output/envelope.test.js) |
| Error kinds and exit codes | [`tests/unit/output/envelope.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/unit/output/envelope.test.js) (the frozen kind-to-code table) |
| Scenario schema | [`tests/lint/schema-additive.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/schema-additive.test.js) against `scenario_schema_v2.0.json`, `scenario_schema_v2.1.json` and `scenario_schema_v2.2.json` |
| Subscenario schema | [`tests/lint/schema-additive.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/schema-additive.test.js) against `subscenario_schema_v1.json` |
| Result schema | [`tests/lint/result-schema-additive.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/result-schema-additive.test.js) against `result_schema_v2.0.json` and `result_schema_v1.json` |
| `config.json` keys | [`tests/lint/config-schema-additive.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/config-schema-additive.test.js) against `config_schema_v1.json` |
| Workspace layout | [`tests/lint/workspace-layout-frozen.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/workspace-layout-frozen.test.js), which also reads a subscenario from `subscenarios/<id>.json` |
| `glight run` `data` keys | [`tests/unit/run/summary.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/unit/run/summary.test.js) and [`tests/lint/docs-run-contract.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/docs-run-contract.test.js) |
| `glight suite` `data` keys | [`tests/unit/run/suite-summary.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/unit/run/suite-summary.test.js) and [`tests/lint/docs-run-contract.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/docs-run-contract.test.js) |
| Latest and prerelease flags | [`tests/lint/release-gate.test.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/release-gate.test.js), over [`scripts/release-flags.js`](https://github.com/sh3lan93/mobile-automator/blob/main/scripts/release-flags.js) |

The schema guards (scenario and subscenario, result, config) share one walker, [`tests/lint/schema-additive-walker.js`](https://github.com/sh3lan93/mobile-automator/blob/main/tests/lint/schema-additive-walker.js). It compares the two schemas node by node at the same path, walks `oneOf`/`anyOf`/`allOf` branches by position (so reordering a combinator's branches also reports as a change), and does not resolve `$ref`. A field narrowed inside a definition is caught, but a field whose `$ref` is pointed at a different definition is not. That case is left to review. The subscenario schema takes its steps, assertions and variables from the scenario schema by `$ref`, so those parts are frozen by the scenario baselines.

## Related references

- [CLI Verbs](cli-verbs.md): every verb, its options, and the error-kind table
- [Upgrade to 2.0](../guides/upgrade-to-2.md): moving a 1.x project to the 2.0 names
- [Test Scenario Schema](schema.md), [Subscenarios](subscenarios.md) and [Test Result Schema](result-schema.md)
- [Changelog](../changelog.md)
