---
title: "Changelog & Release Notes"
description: "Release history for Greenlight: new features, breaking changes, and migration notes for every version."
---

# Changelog

Every release of Greenlight, newest first (releases before 2.0 were published
as `mobile-automator`). This page is generated from
[CHANGELOG.md](https://github.com/sh3lan93/glight/blob/main/CHANGELOG.md) on each docs build, so it cannot fall
behind the package.

## [2.0.1]

### 🐛 Fixed

- **The HTML report labels the executor version `executor glight version`.**
  It read `executor mauto version`: the label was built from the result field
  `executor.mauto_version`, so the report showed the 1.x command name. Only
  the label changed. The field keeps its name in the result file, because the
  result schema is frozen ([Upgrade to 2.0](https://github.com/sh3lan93/glight/blob/main/docs/guides/upgrade-to-2.md)), and
  the JUnit report is unchanged.

## [2.0.0]

### 🎉 mobile-automator is now Greenlight

- **2.0 renames the tool, and changes nothing else** (Greenlight rename PRD
  [#483](https://github.com/sh3lan93/glight/issues/483), slices
  [#484](https://github.com/sh3lan93/glight/issues/484)–[#491](https://github.com/sh3lan93/glight/issues/491)).
  The product is Greenlight, the command is `glight` and the npm package is
  `glight-cli`. Every verb, option, exit code, `error.kind` and schema of 1.x
  is in 2.0 unchanged, and so is the layout inside the workspace folder: a
  1.x scenario, result or `config.json` is valid as it is.
- **This is a breaking change with no deprecation step.** Every 1.x name in
  the table under Removed is gone, with no alias, shim or fallback. The
  [stability promise](https://github.com/sh3lan93/glight/blob/main/docs/reference/stability.md) says a frozen surface is
  removed only after a minor release deprecates it; that step was skipped
  here, once, because on 2026-12-05 the maintainer was the tool's only user
  and a deprecation period would have protected nobody. The promise applies
  in full from 2.0.
- **To upgrade, three steps** ([Upgrade to 2.0](https://github.com/sh3lan93/glight/blob/main/docs/guides/upgrade-to-2.md)):
  1. Install the new package: `npm i -g glight-cli`. First stop a session
     daemon that 1.x left running, `pkill -f mauto-session-daemon`: 2.0
     cannot identify it, so it neither reuses nor stops it.
  2. Run `glight migrate` in each project.
  3. Rename each `MAUTO_*` environment variable you set to `GLIGHT_*`.

  Then run `glight doctor`, which lists anything left over.

### 🗑️ Removed

- **Every 1.x name.** None of these is read, written or recognised by 2.0,
  except where the last column says so.

  | Surface | 1.x (removed) | 2.0 | Slice |
  |---|---|---|---|
  | npm package | `mobile-automator` | `glight-cli` | [#486](https://github.com/sh3lan93/glight/issues/486) |
  | Commands | `mauto`, `mobile-automator` | `glight`, `glight-cli` | [#486](https://github.com/sh3lan93/glight/issues/486), [#487](https://github.com/sh3lan93/glight/issues/487) |
  | Session daemon command | `mauto-session-daemon` | `glight-session-daemon` | [#485](https://github.com/sh3lan93/glight/issues/485) |
  | Workspace folder | `.mobile-automator/` | `.glight/` | [#487](https://github.com/sh3lan93/glight/issues/487) |
  | Environment variables | `MAUTO_LOG_DIR`, `MAUTO_LOG_LEVEL`, `MAUTO_RUN_ID`, `MAUTO_TELEMETRY`, `MAUTO_TELEMETRY_HOST`, `MAUTO_TELEMETRY_TOKEN`, `MAUTO_TIMEOUT_SCALE`, `MAUTO_TRUST_WORKSPACE_OWNER` | `GLIGHT_*`, same suffixes and values | [#484](https://github.com/sh3lan93/glight/issues/484) |
  | Variables the CLI passes to its own daemon | `MAUTO_SESSION_*` | `GLIGHT_SESSION_*` | [#484](https://github.com/sh3lan93/glight/issues/484) |
  | Skills and slash commands `init` writes | `mobile-automator-generate`, `mobile-automator-execute`, `mobile-automator-setup` | `glight-generate`, `glight-execute`, `glight-setup` | [#486](https://github.com/sh3lan93/glight/issues/486) |
  | Cursor rule | `mobile-automator.mdc` | `glight.mdc` | [#486](https://github.com/sh3lan93/glight/issues/486) |
  | MCP server entry and server name | `mauto` (running `mauto mcp`) | `glight` (running `glight mcp`) | [#486](https://github.com/sh3lan93/glight/issues/486) |
  | Session socket | `.session/mauto.sock`, or `<tmpdir>/mauto-<uid>/<key>.sock` | `.session/glight.sock`, or `<tmpdir>/glight-<uid>/<key>.sock` | [#485](https://github.com/sh3lan93/glight/issues/485) |
  | Session handshake tag | `mauto-session-proof:v1` | `glight-session-proof:v1` | [#485](https://github.com/sh3lan93/glight/issues/485) |
  | Telemetry consent record | `$XDG_CONFIG_HOME/mauto/telemetry-consent.json`, else `~/.config/mauto/telemetry-consent.json` | the same path under `glight/` | [#485](https://github.com/sh3lan93/glight/issues/485) |
  | Telemetry event id | `mauto-anonymous` | `glight-anonymous` | [#485](https://github.com/sh3lan93/glight/issues/485) |
  | CLI event log | `.logs/mauto.ndjson` | `.logs/glight.ndjson` | [#487](https://github.com/sh3lan93/glight/issues/487) |
  | JUnit `<testsuites name>` | `mauto` | `glight` | [#486](https://github.com/sh3lan93/glight/issues/486) |
  | HTML report title | `mauto report` | `glight report` | [#486](https://github.com/sh3lan93/glight/issues/486) |

- **One 1.x name is still honoured: `MAUTO_TELEMETRY=0` turns telemetry
  off**, for the CLI and for the device engine, so an opt-out made before the
  rename keeps holding
  ([#484](https://github.com/sh3lan93/glight/issues/484)). Any
  other value under that name has no effect, and it never turns telemetry on.
  `glight telemetry enable` names whichever of the two variables is set when
  it reports the override. Every other variable set under its old name is
  ignored.
- **Two 1.x names are not renamed, because they are frozen result-schema
  values:** the verdict source `judge.by: "mauto"` and the field
  `executor.mauto_version`.
- **What 2.0 does not do for you.** A 1.x session daemon still running is
  not recognised: stop it with `pkill -f mauto-session-daemon`. Telemetry
  consent recorded by 1.x is not read, so a project stays opted out until
  `glight migrate` copies its entry or you run `glight telemetry enable`
  again. Host files 1.x `init` generated stay on disk, calling a command
  2.0 does not install, until `glight migrate` replaces them. A
  `mauto.ndjson` that came across with a migrated workspace is left where it
  is and no longer appended to.

### 🔄 Changed

- **The command is `glight` and the package is `glight-cli`**
  ([#486](https://github.com/sh3lan93/glight/issues/486)). Install
  with `npm i -g glight-cli`. Every hint, error message, help text and guide
  (`glight guide <topic>`) names the command as `glight` and the product as
  Greenlight. `glight init` writes the `glight-<topic>` skills and slash
  commands and the Cursor rule `glight.mdc`, and registers the MCP server as
  `glight`, which is also the name the server reports. A workspace
  `.gitignore` that `setup` wrote and you never edited is rewritten once so
  its first line names `glight setup`; the rules in it are the same.
- **The workspace folder is `.glight/`**
  ([#487](https://github.com/sh3lan93/glight/issues/487)).
  `glight setup` creates `.glight/`, every verb reads and writes there, and
  a 1.x `.mobile-automator/` workspace is never adopted and never read. The
  layout inside is unchanged (`config.json`, `scenarios/`, `subscenarios/`,
  `screenshots/`, `results/`, `memory/`). In a project that still has
  `.mobile-automator/`, every verb that needs a workspace, and
  `glight setup`, fail with `error.kind: "environment"` (exit 5) and a hint
  that names the folder, `glight migrate` and the old daemon; `setup`
  refuses rather than create a second, empty workspace beside yours. The
  folder is found from a subdirectory too, up to the repository root, and
  when both folders sit in one directory `.glight/` is used. The older
  visible `mobile-automator/` folder is still only reported, and its hint
  now says `mv mobile-automator .glight`.
- **Environment variables are `GLIGHT_*`**
  ([#484](https://github.com/sh3lan93/glight/issues/484)), with
  the suffixes and values they had: `GLIGHT_LOG_DIR`, `GLIGHT_LOG_LEVEL`,
  `GLIGHT_RUN_ID`, `GLIGHT_TELEMETRY`, `GLIGHT_TELEMETRY_HOST`,
  `GLIGHT_TELEMETRY_TOKEN`, `GLIGHT_TIMEOUT_SCALE` and
  `GLIGHT_TRUST_WORKSPACE_OWNER`.
- **The daemon, the session socket, the handshake and the consent path
  carry the new name**
  ([#485](https://github.com/sh3lan93/glight/issues/485)). The
  session daemon is `glight-session-daemon`
  (`bin/glight-session-daemon.js`, and the prefix of its lines in
  `.session/daemon.log`); `session end` and stale-file cleanup treat a
  process as the daemon only when its command line names it. Telemetry
  events carry the constant id `glight-anonymous`, still with no person
  profile, and the CLI introduces itself to the device engine as `glight`.
- **The CLI's own event log is `.logs/glight.ndjson`**
  ([#487](https://github.com/sh3lan93/glight/issues/487)).
  `.logs/` is outside the stability promise. `daemon.ndjson`, the
  `run-<run_id>.ndjson` traces and `telemetry.spool` keep their names.
- **Internals.** Every brand-derived name is built in one module,
  `src/brand.js`; the workspace folder's name, and the previous one, are
  spelled once in `src/workspace/layout.js`. Two lint guards fail the build
  when another file spells one out:
  `tests/lint/brand-single-source.test.js` and
  `tests/lint/workspace-dirname-single-source.test.js`. The frozen
  command-line baseline is re-cut as `tests/fixtures/cli_surface_v2.json`,
  which differs from v1 in the program name alone. The sample-app E2E
  harness reads `GLIGHT_BIN` (was `MAUTO_BIN`) and
  `scripts/install-packed-glight.sh` (was `install-packed-mauto.sh`) installs
  the packed tarball.
- **The repository is `sh3lan93/glight` and the docs are at
  <https://sh3lan93.github.io/glight/>**
  ([#491](https://github.com/sh3lan93/glight/issues/491)). `package.json`
  `repository`, `homepage` and `bugs`, the docs site's own address and every
  link in the README, the docs and the policy pages use the new addresses.
  GitHub redirects the old repository address, for links and for git
  remotes. It does not redirect the old docs address
  (`sh3lan93.github.io/mobile-automator`), which stops answering: update
  bookmarks to the new one. `LICENSE` now names "Greenlight contributors", and
  `SECURITY.md` says security fixes go to the 2.x line only. The title of the config schema
  (`glight schema config`) is now "Greenlight Workspace Config"; no key or
  type changed.
- **A lint guard keeps the 1.x names out**
  ([#491](https://github.com/sh3lan93/glight/issues/491)).
  `tests/lint/no-previous-brand.test.js` reads every text file in the
  repository and fails, listing each `file:line`, when one names the old
  command, package, environment prefix or product outside an allowlist in
  which every entry gives its reason; a second rule fails on a link to the
  old repository or docs address outside the historical records. An
  allowlist entry that no longer matches anything fails too.

### ✨ Added

- **A third command, `glight-cli`, so that `npx glight-cli <verb>` works**
  ([#487](https://github.com/sh3lan93/glight/issues/487)). `npx`
  picks a command by itself only when one is named after the package, so the
  package installs `glight-cli` beside `glight` and `glight-session-daemon`.
  It runs the same CLI as `glight`, and help text prints `glight` whichever
  name ran it. `npx glight-cli <verb>` is the way to run without installing.
- **`glight migrate` moves a 1.x project to the 2.0 names**
  ([#488](https://github.com/sh3lan93/glight/issues/488)). This is
  the verb the `.mobile-automator/` failure hint names. Run it once in each
  project, from the project root or any directory below it; it takes no
  flags, prints one envelope and is safe to run again. **It moves** the
  workspace: `.mobile-automator/` is renamed to `.glight/`, and nothing
  inside is rewritten (scenarios, results, memory and `config.json` are the
  same bytes). **It copies** this project's telemetry consent entry from the
  1.x per-user record (`mauto/telemetry-consent.json` in your config
  directory) to the 2.0 one; other projects' entries are not copied, an
  entry already in the 2.0 record is never overwritten, and the 1.x file is
  left as it is. **It replaces host files:** for each host that still has
  what 1.x `init` generated (the `mobile-automator-<topic>` skills and
  commands, `mobile-automator.mdc`, the `mauto` MCP server entry), it writes
  what `glight init` writes for that host, then removes those 1.x files and
  the skill folders they leave empty. The `mauto` entry is removed from
  `.mcp.json` / `.cursor/mcp.json` only when it is exactly the one 1.x wrote;
  an entry you edited is left in place and the hint says so. A host with
  nothing from 1.x is not touched. **It only reports**, and never edits, the
  lines in the project `.gitignore` that name `.mobile-automator`
  (`data.leftovers.gitignore`) and the `MAUTO_*` variables that are set
  (`data.leftovers.env`, by name; the hint gives each new name). The hint
  also names the 1.x daemon to stop. `data` is `{status, root, renamed,
  consent, host_files: {written, removed}, leftovers: {gitignore, env}}`; on
  a migrated project `renamed` is `null`, and `status` is `nothing_to_do`
  when the run changed nothing. **It refuses** with `error.kind:
  "environment"` (exit 5), before touching anything, when both
  `.mobile-automator/` and `.glight/` exist (the message names both), when
  there is no 1.x workspace at or above the current directory up to the
  repository root, and when `.mobile-automator` is a symbolic link, is not a
  directory, belongs to another user or is writable by every user. The
  folder is renamed first; if a later step fails (a malformed `.mcp.json`, a
  host path that is a link), the verb fails with that step's kind, the
  message says the folder is already moved, `data.failed[]` names the step,
  and running it again finishes the rest. It does not rename the old log
  file in `.logs/`, stop a daemon, or handle the older visible
  `mobile-automator/` folder. The verb is a pure addition to the CLI surface
  baseline and to the telemetry verb vocabulary (`migrate`); no `error.kind`
  or exit code is new.
- **`glight doctor` reports what a 1.x install left behind**
  ([#489](https://github.com/sh3lan93/glight/issues/489)). `data`
  gains `checks[]`: four entries, always present and in this order, each
  `{name, status, message, found, fix}` with `status` `pass` or `warn`
  (`found` is empty and `fix` is `null` on `pass`). `previous_workspace`
  warns when the project's workspace is still `.mobile-automator/`; fix:
  `glight migrate`. `previous_host_files` lists, as project-relative paths,
  every host file 1.x `init` generated that still exists and the 1.x `mauto`
  MCP server entry in `.mcp.json` / `.cursor/mcp.json`, with `edited: true`
  when it is not the entry 1.x wrote; fix: `glight migrate`, plus removing
  an edited entry by hand, since `migrate` leaves it in place. In a project
  with no workspace `migrate` refuses, so there the fix given is to delete
  the files and run `glight init`. `previous_gitignore` lists the project
  `.gitignore` lines that name `.mobile-automator`; fix: change them to
  `.glight`. `previous_env_vars` lists each `MAUTO_*` variable that is set
  with its `GLIGHT_*` name, by name only (a value is never printed); fix:
  rename it. `MAUTO_TELEMETRY=0` is marked `still_read: true` and the message
  says it still disables telemetry. `doctor` only reports: it edits, removes
  and renames nothing, a leftover never changes `ok` or the exit code, and
  every `warn` is also written out in the hint. With no leftover the hint is
  unchanged. In a 1.x project `doctor` inspects the directory that holds
  `.mobile-automator/` from any directory below it, and its hint names
  `glight migrate` instead of `glight init`; the same goes for a project
  that has 1.x host files and no current ones, because `migrate` writes the
  current files itself. `data.checks` is additive; no flag, `error.kind` or
  exit code is new.

### 📝 Docs

- **The docs and prose use the new names**
  ([#490](https://github.com/sh3lan93/glight/issues/490)): the
  README, the docs site, `TROUBLESHOOTING.md`, `SECURITY.md`, `PRIVACY.md`,
  `ROADMAP.md`, the contributing guides and every `CLAUDE.md`. New page:
  [Upgrade to 2.0](https://github.com/sh3lan93/glight/blob/main/docs/guides/upgrade-to-2.md), with the three steps, what
  `migrate` moves, copies, replaces and only reports, the `doctor` checks
  and a table of old and new names. The
  [stability promise](https://github.com/sh3lan93/glight/blob/main/docs/reference/stability.md) is rewritten for 2.0 and
  records, under its own heading, that the 1.x names were removed without
  the deprecation step, and why. The repository and docs-site addresses
  moved with [#491](https://github.com/sh3lan93/glight/issues/491).

---

## [1.2.0]

### 🎉 Subscenarios graduate

- **Subscenarios are released** (subscenarios PRD
  [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice S11,
  [#455](https://github.com/sh3lan93/mobile-automator/issues/455)). The
  entries below, slices S1–S10, ship together here. Scenario schema 2.2, the
  subscenario schema, the optional `subscenarios/` directory and the result
  field `executor.subscenarios` are now frozen under the
  [stability promise](https://github.com/sh3lan93/glight/blob/main/docs/reference/stability.md), each with its guard: a
  new byte-copied baseline `tests/fixtures/subscenario_schema_v1.json`, the
  2.2 and 1.0 result baselines refreshed so `run_scenario`'s `with` and
  `outputs` and `executor.subscenarios` are frozen too (the refresh also
  freezes `diff_screenshot` and root `tags` from the reporting milestone,
  which the 1.0 result baseline had not caught up with), and a
  workspace-layout check that an id resolves to `subscenarios/<id>.json`.
  The sample app gains a nested fixture, `subscenario_tabs` calling
  `visit_tab` calling `open_tab`, which passes the tab name in two levels and
  returns the captured header two levels out; the real-device E2E copies the
  sample app's `subscenarios/` into its workspace and replays the fixture on
  both Android engines and the iOS simulator, alone and through `mauto
  suite`. `mauto suite` is tested never to pick up a subscenario from a
  `subscenarios/` directory. `./scripts/pack-smoke.sh` lists and expands a
  subscenario call from the packed tarball. New docs: a
  [Subscenarios reference](https://github.com/sh3lan93/glight/blob/main/docs/reference/subscenarios.md), a
  [how-to](https://github.com/sh3lan93/glight/blob/main/docs/examples/subscenarios.md), a README line and a FAQ entry.
  The `generate` guides' example assertion named its element with `target`,
  which `mauto run` never reads on a scenario assertion; it now uses
  `element_description`, and a lint guard keeps it that way.

### ✨ Added

- **Subscenario files: a schema, an optional `subscenarios/` directory and
  standalone validation** (subscenarios PRD
  [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice S1,
  [#445](https://github.com/sh3lan93/mobile-automator/issues/445)). A
  subscenario is a reusable block of steps and assertions with typed `inputs`
  (a `default` must match its type), internal `variables` and typed
  `outputs`; it has no platform, app package, metadata or preconditions. Its
  steps and assertions are the scenario schema's own. `mauto schema
  subscenario` prints its schema. `mauto validate` checks a file that has a
  `subscenario_id` and no `scenario_id` as a subscenario: the schema, a file
  name equal to `<subscenario_id>.json`, the scenario's reference warnings
  over its steps and assertions, and three blocking codes of its own
  (`uncaptured_output`, `name_clash`, `capture_into_input`). Blocking
  findings fail `invalid_input` (exit 3) without `--strict`; a valid file
  answers `{"valid": true, "kind": "subscenario"}`. Subscenarios live in
  `.mobile-automator/subscenarios/<id>.json`, read by id through the same
  link-refusing reader as scenarios; `mauto setup` does not create the
  directory, and a workspace without it behaves as before. Nothing calls a
  subscenario yet. Scenario `validate` envelopes are unchanged.

- **A scenario can call a subscenario: `run_scenario`, scenario schema 2.2
  and load-time expansion** (subscenarios PRD
  [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice S2,
  [#446](https://github.com/sh3lan93/mobile-automator/issues/446)). Schema
  2.2 is additive over 2.1: the `run_scenario` step action and its
  `subscenario` field (a subscenario id; a call has no `target`,
  `target_pattern` or `sub_steps`). When a scenario is loaded, each call is
  replaced by the subscenario's steps, as the call step's `sub_steps`, and
  its assertions are appended to the scenario's, every id prefixed
  `<call step id>.`, so calling the same subscenario twice works. `mauto
  validate` checks the expanded tree: an unknown subscenario id, an invalid
  subscenario file or a linked one fails validation naming the call step
  and the file, and a call outside a workspace cannot be resolved. A caller
  may anchor an assertion or a `previous_step_skipped` condition to the call
  step, not to a step inside it (new blocking warning
  `cross_scope_reference`), and a step inside a call reads only the
  subscenario's declared names. No inputs, outputs or nesting yet: a call
  inside a subscenario is refused. `run_scenario` is not executable by
  `mauto run` yet (the action catalog marks it unsupported), so `validate`
  warns `unsupported_action` (`--strict` fails) and `mauto run` refuses a
  scenario with a call, `invalid_input`, before any device work. 2.0 and
  2.1 scenarios load exactly as before.

- **`mauto run` replays a subscenario call, recorded nested** (subscenarios
  PRD [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice
  S3, [#447](https://github.com/sh3lan93/mobile-automator/issues/447)). The
  action catalog now marks `run_scenario` composed, so `validate` no longer
  warns `unsupported_action` on a call and `mauto run` (and `mauto suite`)
  accept a scenario with one. A call's action is running the subscenario's
  expanded steps: its `condition`, `retry_policy` and `optional` cover the
  whole subscenario (a retry runs every inner step again), and an inner step
  that fails, times out or needs an agent ends the call the same way, so a
  run exits as the same flow written inline would. The message names the
  call step, the subscenario and the inner step (`step sign_in
  (run_scenario): subscenario "login", sub-step sign_in.tap_submit: …`). The
  result records the call as one step whose `sub_steps_executed` holds the
  inner steps under their expanded ids, with inner failure screenshots named
  for those ids; the subscenario's assertions are recorded under their
  expanded ids, once each even when the call is retried. No new result
  field.

- **Typed inputs: a call passes values into a subscenario with `with`**
  (subscenarios PRD
  [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice S4,
  [#448](https://github.com/sh3lan93/mobile-automator/issues/448)). The
  `run_scenario` step gains `with`, a map from input name to a string,
  number or boolean (additive to scenario schema 2.2). A value is a literal
  of the input's declared type, or a string reading the caller's variables
  with `${name}`: exactly `"${name}"` passes that variable's value and type,
  any other string is a string. An input left out takes its `default`.
  `mauto validate` reports, before any device work, three new blocking
  warnings: `missing_input` (a required input left out), `unknown_input` (a
  name the subscenario does not declare) and `input_type_mismatch`, plus
  `undeclared_capture_variable` for a `${name}` in `with` the caller does
  not declare and for a `${name}` inside a subscenario (a call, or a
  subscenario file on its own) that names neither an input nor one of its
  own variables or outputs. A top-level scenario's `${name}` reads get no
  new warning. `mauto run` runs each call in a scope of its own: its bound
  inputs and its own captures, never the caller's variables, fresh on each
  attempt, so two calls of one subscenario do not affect each other and the
  caller never sees a call's captures. A value captured inside a call is
  recorded in `captured_variables` as `<call step id>.<name>`. A `with` that
  reads a caller variable nothing captured fails the call; on a skipped call
  that input is left without a value.

- **Typed outputs: a call returns values to its caller with `outputs`**
  (subscenarios PRD
  [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice S5,
  [#449](https://github.com/sh3lan93/mobile-automator/issues/449)). The
  `run_scenario` step gains `outputs`, a map from the subscenario's output
  name to a variable declared in the caller's `variables` (additive to
  scenario schema 2.2). When the call passes, each mapped output the
  subscenario captured is written to that variable, which later steps and
  assertions read with `${name}`, and `captured_variables` records it under
  the variable's name as well as `<call step id>.<output>`. A skipped call,
  an optional call that failed, or an output whose capture step was skipped
  writes nothing; a retried call returns its last attempt's outputs.
  `mauto validate` reports, before any device work, two new blocking
  warnings: `unknown_output` (a mapped name the subscenario does not
  declare) and `output_type_mismatch` (an output whose type does not fit
  the variable's; an integer output fits a number variable), plus
  `undeclared_capture_variable` at `outputs.<output>` for a variable the
  caller does not declare.

- **Nesting: a subscenario can call another subscenario** (subscenarios PRD
  [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice S6,
  [#450](https://github.com/sh3lan93/mobile-automator/issues/450)). A
  `run_scenario` step inside a subscenario is now expanded like one in a
  scenario, through the same loader, so ids are prefixed at every level
  (`sign_in.verify.type_code`) and inputs and outputs pass level by level:
  a nested call's `with` reads, and its `outputs` write, the names of the
  subscenario that makes it. A chain holds at most 5 subscenarios (counted from the outermost: one
  validated on its own counts as the first, so it is valid when a scenario
  calls it directly, and each subscenario calling it uses one more level); a cycle, a self-call included, or a deeper chain fails
  `mauto validate` with `invalid_input`, the message naming every call on
  the way down and the chain (`login -> otp -> login`). In a subscenario
  that calls another, an output a nested call returns through `outputs`
  counts as captured, a call mapping an output into an input is
  `capture_into_input` (the message names the `outputs.<output>` field),
  and the called subscenario's own captures no longer count for or against
  the caller. `mauto run` records a nested call's captures under every
  enclosing call's id (`sign_in.verify.<name>`); the reports already listed
  a call inside a call.

- **The JUnit and HTML reports show a subscenario call's inner steps**
  (subscenarios PRD
  [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice
  S10, [#454](https://github.com/sh3lan93/mobile-automator/issues/454)). A
  step is read as a call when its `sub_steps_executed` hold ids under its
  own (`sign_in.…`), whether it is a top-level step or sits in a step's
  inline `sub_steps` at any depth; no result field is added. In JUnit, a
  step that failed or is pending inside a call is followed by one more test
  case, for the inner step it stopped at: `step: sign_in.tap_submit`, a
  `call` property naming the innermost call, the step's own `<failure>` or
  `<skipped>`, and the inner step's error and screenshot attachment. A
  passed or skipped step adds none, so an inner step never turns a green
  run red. The HTML report lists each call's inner steps in its top-level
  step's row as a collapsible group, open when the run stopped inside that
  call, each with its status, error and embedded screenshot. The
  extra test case counts in both reports' `tests`, `failures` and
  `skipped`, so their totals can exceed the `mauto run` envelope's (which
  is unchanged and counts the call as one step) by one per such call. The
  subscenario's assertions were already test cases under their expanded
  ids. Inline `sub_steps` are still not listed, and a result with no call
  renders byte for byte as before.

- **`mauto subscenario list`, and the `generate` guide reuses subscenarios**
  (subscenarios PRD
  [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice S9,
  [#453](https://github.com/sh3lan93/mobile-automator/issues/453)). A new
  read-only verb lists every `*.json` in the workspace's `subscenarios/`
  directory, sorted, each read through the same loader `mauto validate`
  uses: a valid file gives its `id`, `file`, `description`, `inputs` (type
  and any default) and `outputs` (type); a file that does not load is
  listed with `valid: false` and its `error` (`message`, `hint`) instead of
  failing the verb. A workspace with no `subscenarios/` lists none; a linked
  `subscenarios/` directory is refused `environment`. Both `generate` guide
  variants now list subscenarios before recording, call a matching valid
  one with `run_scenario` instead of regenerating its steps, and extract a
  flow into a new subscenario when it is shared or already appears in
  another scenario; a lint test validates the guides' examples with
  `mauto validate --strict`. The frozen CLI surface baseline gains the new
  command paths (and `result add-assertion --diff-screenshot`, which it had
  missed).

- **A result records which subscenarios its scenario reached** (subscenarios
  PRD [#443](https://github.com/sh3lan93/mobile-automator/issues/443), slice
  S7, [#451](https://github.com/sh3lan93/mobile-automator/issues/451)). The
  hash `mauto run` and `result finalize --scenario` record as
  `executor.scenario_sha256` now covers every subscenario the scenario
  reaches, so editing one changes the hash and finalizing an earlier run
  against the edited files is refused; editing a subscenario it does not
  reach changes nothing. A scenario with no call hashes as its file's bytes,
  exactly as before. The new optional `executor.subscenarios` lists each
  reached subscenario once, `{ subscenario_id, sha256 }`, and is absent when
  the scenario calls none, so such a result is shaped as before. The
  refusal names what changed: `the scenario changed since the run:
  subscenario "login" changed` (or `added`, `removed`, or `the scenario file
  changed`), with the same in `data.changed`. The HTML report shows the list
  as an `executor subscenarios` row; JUnit leaves it out, as it does the
  scenario hash.

- **Agents execute the expanded scenario: `mauto validate --expanded`**
  (subscenarios PRD [#443](https://github.com/sh3lan93/mobile-automator/issues/443),
  slice S8, [#452](https://github.com/sh3lan93/mobile-automator/issues/452)).
  With `--expanded`, a successful `validate` also returns the document the
  loader produced, under `data.scenario` (`data.subscenario` for a
  subscenario file): each `run_scenario` call carries the subscenario's steps
  as `sub_steps` under expanded ids `<call_id>.<inner_id>` (a nested call
  prefixes again) and an `expansion` block, and the subscenario's assertions
  are appended to the root `assertions` under expanded ids. These are the
  ids `mauto run` records. Without the flag the envelope is unchanged.
  `result add-step` and `add-assertion` take expanded ids, and `result
  finalize --scenario` accepts a run recorded by hand that way. When `mauto
  run` stops inside a nested call, the pending hint and the handover
  observation now name the deepest stopped step and every sub-step already
  run, at every level. The `execute` guides (both variants) run from
  `data.scenario`, not the raw file, and say how to record a call's inner
  steps, assertions and captures; the `generate` guides read a subscenario's
  steps through the same view.

### 📝 Docs

- **The docs site is discoverable by AI agents and crawlers.** `llms.txt` and
  `llms-full.txt` now publish absolute URLs; the homepage entry was
  root-relative (`/`), which on a GitHub Pages project site resolves to the
  host root and 404s. Every page links both files from its `<head>` and its
  footer, and the sitemap is linked from `<head>` too: the `Sitemap:` line in
  `/mobile-automator/robots.txt` is never read, because crawlers fetch the host
  root (`sh3lan93.github.io/robots.txt`), which a project page does not
  control. `dateModified` in the `TechArticle` JSON-LD and
  `article:modified_time` are ISO 8601 instead of the rendered `<span>` the
  date plugin emits. The `llms.txt` index also drops the changelog and
  contributing pages and follows its documented priority order: stripping the
  base path left paths without a leading slash, so `SKIP_SUFFIXES` and
  `PRIORITY` never matched and the index silently fell back to alphabetical
  with navigation chrome still in it. No CLI, schema or runtime change.
- **Google Search Console ownership is verified by file.** A github.io project
  page cannot use DNS verification, so `docs/google2ed9cdb33900f756.html` is
  published verbatim at the property root. Google matches the file's name and
  bytes, so it must not be renamed, reformatted or given a trailing newline.
  No CLI, schema or runtime change.

## [1.1.0]

### 🔄 Changed

- **`mauto run`'s counts now agree with the JUnit and HTML reports**
  ([#470](https://github.com/sh3lan93/mobile-automator/issues/470)). The
  envelope's `data.steps` and `data.assertions` read each entry the way the
  reports do, so every step and assertion object is classified the same way
  in both. An entry that is not an object is the one difference: the
  envelope counts it (see below), the reports drop it.
  - `data.assertions` gains a `skipped` key: it is now
    `{total, passed, failed, skipped, needs_agent}` (an additive change to
    `mauto run`'s `data`). `--human` prints it on the assertions line.
  - A step or an assertion whose status mauto does not recognise counts as
    skipped, as in the reports; it counted as `error` (a step) or `failed`
    (an assertion) before. Such a status only occurs in a hand-edited or
    older result file.
  - A step recorded `failed` or `error` that also carries `needs_agent: true`
    counts as `failed` / `error`, as in the reports, not as `needs_agent`.
  - An entry that is not an object (`null`, a string) still counts in
    `total` and fails closed: `error` for a step, `failed` for an assertion.

## [1.0.0]

### 🎉 Stable release

- **mobile-automator 1.0**
  ([#267](https://github.com/sh3lan93/mobile-automator/issues/267)). The 1.0
  readiness gate is closed: the stability promise is written down
  ([#372](https://github.com/sh3lan93/mobile-automator/issues/372)), the
  default engine is decided
  ([#373](https://github.com/sh3lan93/mobile-automator/issues/373)), iOS is
  verified by a weekly simulator leg and a manual checklist
  ([#404](https://github.com/sh3lan93/mobile-automator/issues/404)), tracked
  upstream issues are watched
  ([#405](https://github.com/sh3lan93/mobile-automator/issues/405)), and a
  real-app case study is published
  ([#374](https://github.com/sh3lan93/mobile-automator/issues/374)).
  - From this release `mauto` follows semantic versioning over the surfaces
    listed in [`docs/reference/stability.md`](https://github.com/sh3lan93/glight/blob/main/docs/reference/stability.md):
    the verb set and envelope, error kinds and exit codes, scenario schema
    2.0/2.1, the result schema, `config.json` keys and the workspace layout.
    Within 1.x they only grow; a removal or narrowing is a major release.
  - This is the first GitHub Release not marked a prerelease, and it is
    marked Latest.
  - No code change: the CLI is the same as 0.48.0.

## [0.48.0]

### ✨ Added

- **A `screenshot_match` result records its diff image**
  ([#458](https://github.com/sh3lan93/mobile-automator/issues/458)). The
  comparison wrote a diff image beside the actual screenshot, but the result
  file named only the reference and the actual, so a reader had to guess the
  diff's path from a naming rule.
  - `assertion_results[]` gains an optional `diff_screenshot` (an additive
    result-schema change). `mauto run` writes it whenever the comparison wrote
    a diff image; it is absent otherwise.
  - `mauto result add-assertion --diff-screenshot <path>` records it, and the
    hint of `mauto assert screenshot_match` adds that flag to the command it
    prints when a diff image exists.
  - The JUnit report attaches a failed assertion's diff image after the
    actual and the reference, and the HTML report shows it beside them.
    Result files written earlier carry no `diff_screenshot`, so their reports
    are unchanged.

## [0.47.1]

### 🐛 Fixed

- **An assertion with an unrecognised status is now `<skipped>` in JUnit**
  ([#464](https://github.com/sh3lan93/mobile-automator/issues/464)). It
  rendered as a passing test case; it now carries a `<skipped>` whose message
  names the status, and both the JUnit and the HTML report count it skipped,
  as they already did for a step. Such a status only occurs in a hand-edited
  or older result file. The `skipped` count of a report, and of
  `result export`'s `data`, is therefore higher for those files.

## [0.47.0]

### ✨ Added

- **`mauto suite <path...>` runs several scenarios in one invocation**
  ([#438](https://github.com/sh3lan93/mobile-automator/issues/438)), one
  after another on one device, with one merged report per format.
  - Each path is a scenario file or a directory; a directory contributes its
    top-level `*.json` files, sorted by name. A file named twice runs once.
    `--include-tags` and `--exclude-tags` filter by the scenarios' tags, and
    exclude wins. Every scenario is loaded strict before any device work; one
    refusal, or an empty selection, refuses the whole suite
    (`invalid_input`, exit `3`).
  - Each scenario is a plain `mauto run` under its own run id, minted when it
    starts and moved forward a second when that id is taken. There is no
    `--run-id`, and nothing resets the app between scenarios (`launch_app` is
    already a cold start).
  - It goes on after a failed scenario unless `--fail-fast` is given, and
    stops after a scenario with no verdict (an engine timeout); the
    scenarios it never started are `not_run`.
  - It exits `6` if any scenario failed, else `2` if any timed out, else `7`
    if any is incomplete, else `0`. `data` is frozen as
    `{status, duration_seconds, totals, scenarios, junit_path, html_path}`
    and guarded by tests, as `mauto run`'s is.
  - `--junit` and `--html` write one report covering every scenario that
    ran, the same one `mauto result export` renders for those runs.
    `--human` prints a one-line summary and a row per scenario.

## [0.46.0]

### ✨ Added

- **A self-contained HTML report of a run**
  ([#437](https://github.com/sh3lan93/mobile-automator/issues/437)), for a
  person to open from a CI artifact. `mauto run --html <path>` writes it for
  the run, beside or instead of `--junit`, and
  `mauto result export --format html` renders it for one or more finalized
  runs (in `data.html` when `--out` is omitted). Per run it shows the header
  (scenario, run id, status, duration, tags, metadata, executor), every step
  with its screenshot, every assertion (for a `screenshot_match`, the
  reference and actual screenshots and the score), and the crashes and
  observations; several runs get a summary table on top.
  - Screenshots are embedded as PNG data, read through the same checks as
    every other project file: an image that is missing, not a PNG or refused
    shows as unavailable with its reason, and the report still renders.
  - A `needs_agent` step or assertion shows as pending, never passed or
    failed, and a red run never renders green. The counts match the JUnit
    report's.
  - The page has no script and no external URL, and its
    Content-Security-Policy allows neither.
  - No diff image yet: the result file records no path for it
    ([#458](https://github.com/sh3lan93/mobile-automator/issues/458)).
- **`mauto run`'s `data` has `html_path`**
  ([#437](https://github.com/sh3lan93/mobile-automator/issues/437)), right
  after `junit_path`: the HTML report's path, `null` when `--html` is not
  given or the report could not be written. An `--html` path is refused
  before the run as a `--junit` one is (`invalid_input`, exit `3`), and a
  failed write ends the run `environment` (exit `5`) with its `data`.

### 🔄 Changed

- **`mauto run` renders a report before it tries to write it**
  ([#437](https://github.com/sh3lan93/mobile-automator/issues/437)). Only the
  write is caught as an `environment` failure now, so a bug in a report
  renderer surfaces as one instead of reading as an unwritable report path.

## [0.45.0]

### ✨ Added

- **The JUnit report carries what the result file records**
  ([#436](https://github.com/sh3lan93/mobile-automator/issues/436)). In
  `mauto run --junit` and `mauto result export --format junit`:
  - a step test case has `time` (from `step_duration_ms`), and every test
    case and the suite have `file` (from `executor.scenario_path`);
  - step test cases carry `retried` and `retry_count` as `<properties>`, and
    assertion test cases carry `step_id`, `type` and `similarity_score`;
  - a failed or errored step's screenshot, and a failed assertion's actual
    and reference screenshots, are attached as `[[ATTACHMENT|path]]` lines in
    the test case's `<system-out>`;
  - crashes and observations are text in the `<system-out>` of the step they
    name, or of the suite when they name no recorded step;
  - the scenario's tags are a suite `<property name="tags">`.
- **Result files record the scenario's `tags`**
  ([#436](https://github.com/sh3lan93/mobile-automator/issues/436)): an
  optional `tags` array, written by `mauto run` and by
  `mauto result finalize --scenario`. The first tags recorded for a run are
  kept. A run with no scenario, or a scenario with no tags, has no `tags` key.

### 🔄 Changed

- **Every step is now a JUnit test case**
  ([#436](https://github.com/sh3lan93/mobile-automator/issues/436)). A passed
  step is a plain `step: <step_id>` test case, and a skipped step, or one
  with an unrecognised status, is `<skipped>`. Before, only failed, errored
  and `needs_agent` steps were rendered. The `tests` and `skipped` counts of
  a report, and of `result export`'s `data`, are therefore higher for the
  same run; `failures` is unchanged.

## [0.44.2]

### 🐛 Fixed

- **`dismiss_keyboard` on iOS reported success with the keyboard still up**
  ([#439](https://github.com/sh3lan93/mobile-automator/issues/439)).
  It now presses ENTER, and the result's mechanism is `button:ENTER`. It used
  to tap any element labelled like a return key, which could be a control of
  the app (the "Search" button in Settings), and otherwise swiped down, which
  closes nothing; neither is done any more. When the keyboard's keys are in
  the element list before the press (a native app), the list is read again:
  keys that remain fail the verb after 3 seconds, and the `mauto run` step
  after its own wait budget, with a `device` error (exit 2). This happens in
  a multi-line field, where ENTER is a new line.
- **Every semantic `mauto press` now reports `resolved.verified`**
  ([#439](https://github.com/sh3lan93/mobile-automator/issues/439)), which
  says whether the CLI saw the action take effect on screen. It is `true` for
  `clear_text`, and for iOS `dismiss_keyboard` when the listed keys were seen
  to leave. It is `false`, meaning "not checked", for iOS `dismiss_keyboard`
  when no keys were listed (a Flutter app, or no keyboard up) and for
  `press_back`, `grant_permission`, `deny_permission` and Android
  `dismiss_keyboard`, whose behaviour is unchanged. The field is additive.

## [0.44.1]

### 🐛 Fixed

- **Generate and setup guide fixes from the Notesnook case study**
  ([#424](https://github.com/sh3lan93/mobile-automator/issues/424)).
  A config value that already ends a sentence no longer renders a doubled
  period (`editor..`), and a list key set to an empty list (such as
  `protected_directories: []`) renders `none` instead of "not configured";
  the generate guide's DON'T line no longer drops that slot mid-sentence.
  The Auto-Assertion Rule now auto-adds only mechanical assertions
  (`element_exists`, `pattern_match`, …): `visual_state` is added only on
  request, because `mauto run` cannot decide it and ends `incomplete`
  (exit 7). A new "Scenarios that replay unattended" section covers
  first-launch screens via `condition` + `sub_steps`, cleanup, waiting before
  `type` after a navigating tap, and substring / first-match targets. The
  setup guide gains a "Prebuilt app only (no source)" path.

## [0.44.0]

### ✨ Added

- **`mauto config unset <key>`**
  ([#426](https://github.com/sh3lan93/mobile-automator/issues/426)). Removes
  a dotted-path key from `.mobile-automator/config.json`, so it reads as its
  schema default again; until now the only way back was editing the file by
  hand. `data` is `{key, removed, declared, default}`: an absent key is still
  `ok` with `removed: false` and the file untouched, `declared` says whether
  the config schema knows the key, and `default` is its schema default (or
  `null`), which the hint names. `config unset engine` is a switch to the
  default engine and shares `config set engine`'s path: when the engine
  changes it clears the pinned device and gives the same hints.
  `config unset telemetry.enabled` (or its parent, `telemetry`) changes only
  the project config, like `config set`, and records or withdraws no consent;
  `config set telemetry <json>` now goes through the same path as
  `config set telemetry.enabled`. The config schema now
  declares `mode`'s default (`platform-aware`), the one source for what a
  workspace without a mode reads as.

## [0.43.10]

### 🐛 Fixed

- **`mauto elements --human` lists the elements instead of a count**
  ([#425](https://github.com/sh3lan93/mobile-automator/issues/425);
  refs [#374](https://github.com/sh3lan93/mobile-automator/issues/374)). The
  generic `--human` render collapses any array to a count, so the verb whose
  whole job is showing what is on screen printed only `ok: 31 item(s)`. It now
  prints one line per element: index, type (`-` when unknown), quoted text,
  `label="…"`, bounds and center, omitting text and label when the element has
  none. Device strings are quoted with escapes, so a newline in a label cannot
  split an element across lines, and control characters (C1 included) are
  neutralised as in every other human-facing output
  ([#349](https://github.com/sh3lan93/mobile-automator/issues/349)). The JSON
  envelope is unchanged, and a failing `elements` keeps the generic render.

## [0.43.9]

### 🐛 Fixed

- **The legacy engine no longer warns `crash.probe_failed` on every failing
  verb** ([#423](https://github.com/sh3lan93/mobile-automator/issues/423);
  refs [#374](https://github.com/sh3lan93/mobile-automator/issues/374)). With
  `engine: legacy` on an Android emulator, the engine's crash tools are looked
  up by the adb serial (`emulator-5554`), which the crash-report helper does
  not know (it names the emulator by AVD name), so each failed verb printed
  `[warn] crash.probe_failed … device not found: emulator-5554` to stderr and
  buried the real failure. That answer now means "crash reports unavailable":
  the failure probe records it at info as `crash.probe_unavailable` and leaves
  `crashes` absent ("could not check"), and `mauto crash list` / `crash get`
  fail `device` with a hint to switch to `engine: mobilecli` (and unset
  `MOBILEMCP_LEGACY_ROBOT`) for crash reports. Only a bridge known to run the
  legacy engine reads it that way: on mobilecli the same answer means the
  device went away, and it still warns like every other crash-probe failure.
  The iOS-simulator empty-list guard is unchanged.

## [0.43.8]

### 🐛 Fixed

- **`elements` failing with "reading 'node'" now says how to release the
  device** ([#422](https://github.com/sh3lan93/mobile-automator/issues/422)).
  After a session on the default engine, switching an Android workspace to
  the legacy engine made `mauto elements` fail with `Cannot read properties
  of undefined (reading 'node')` and the generic "Ensure a device or simulator
  is connected" hint. The cause is a leftover mobilecli DeviceServer holding
  Android's UiAutomation (upstream
  [mobilecli#470](https://github.com/mobile-next/mobilecli/issues/470)). The
  error hint now names the release: stop the host daemon with
  `pkill -f 'mobilecli.* daemon'`, or run
  `adb shell pkill -f com.mobilenext.mobilecli.DeviceServer`, or wait 30
  minutes. `mauto config set engine legacy` gives the same text, which now
  also names the host-daemon release.

## [0.43.7]

### 🐛 Fixed

- **`element_visible` and `mauto run` targets now ignore elements listed
  off-screen** ([#421](https://github.com/sh3lan93/mobile-automator/issues/421);
  refs [#374](https://github.com/sh3lan93/mobile-automator/issues/374)). The
  default engine keeps elements outside the screen in the element list: in
  Notesnook the closed editor sits at `[1328,561,2513,621]` on a 1280x2856
  screen. `element_visible --target "Start writing your note"` passed for it,
  and on a search screen a run `tap` resolved to an off-screen copy listed
  before the visible one and tapped at x≈1920. An element is now visible when
  its bounds intersect the screen (a partly clipped element still counts; one
  without usable bounds counts as visible). This rule applies to the
  `element_visible` assertion, the `element_visible` step condition, and the
  targets `mauto run` resolves for `tap`, `long_press`, `double_tap`,
  `wait_for_element`, `wait_for_element_gone`, `scroll_to_element` and
  `capture_value`. A target whose only matches are off-screen is not found,
  and the message says how many off-screen matches were ignored.
  `element_fully_visible` now checks the first on-screen match, so an
  off-screen copy listed first no longer fails it; when every match is
  off-screen it fails with `No element matching '…' on the WxH screen`,
  saying how many off-screen matches it ignored. These checks
  now read the screen size and fail, like `element_fully_visible`, when the
  device cannot report it. `element_exists`, `element_not_exists`,
  `element_count` and the text assertions are unchanged.

## [0.43.6]

### 🔧 Changed

- **The device engine is now `@mobilenext/mobile-mcp@1.0.21`** (was 1.0.15),
  which brings mobilecli 1.0.25 (was 1.0.21)
  ([#419](https://github.com/sh3lan93/mobile-automator/issues/419)). The
  engine contract test passes unchanged: every primitive `mauto` calls is still
  registered and accepts the same arguments. What changes on a device:
  - On Android, `elements` leaves out some System UI elements (mobilecli#556).
    The navigation bar's buttons (`Back`, `Home`, `Recents`) are still listed
    on an emulator with three-button navigation.
  - Flutter element lists leave out offstage subtrees (mobilecli#580). In one
    check on an API 36 emulator, the default engine's list for the sample
    app's More tab no longer included the hidden Home tab's content; this is
    not yet verified across apps or tabs, so the docs still describe the
    hidden-tab leak in
    [#251](https://github.com/sh3lan93/mobile-automator/issues/251) until
    [#418](https://github.com/sh3lan93/mobile-automator/issues/418)
    re-measures it. Flutter TextField labels are still missing on the default
    engine until a released mobilecli includes the mobilecli#534 fix, so
    `engine: legacy` and the `golden_search_empty` known failure stay.
  - Double tap sends one native double tap instead of two taps.
  - Android screen size and orientation follow the display's rotation, and on
    iOS the screen size, screenshots and element tree follow the foreground
    app's orientation.

  The iOS-simulator crash-list guard (mobilecli#539) and the Android
  DeviceServer release hint (mobilecli#470) stay: both upstream behaviours are
  unchanged in mobilecli 1.0.25.

---

## [0.43.5]

### ✨ Added

- **The 1.0 stability promise**
  ([#372](https://github.com/sh3lan93/mobile-automator/issues/372)).
  [`docs/reference/stability.md`](https://sh3lan93.github.io/mobile-automator/reference/stability/)
  lists what 1.0 freezes under semver (the command line with each option's
  value arity, the envelope, the `error.kind` set and its exit codes, scenario
  schema 2.0/2.1, the result schema, the workspace layout and `config.json`
  keys), the one rule that makes a change breaking, the deprecation path, and
  what is not covered. Each frozen surface now has a guard that fails the build
  when a change removes, renames or narrows something: new 1.0 baselines for the
  scenario, result and config schemas behind one shared additive walker, and
  new guards for the CLI surface, the workspace layout and the error-kind map.

### 🐛 Fixed

- **A release candidate would have been marked Latest on GitHub**
  ([#372](https://github.com/sh3lan93/mobile-automator/issues/372)). The
  Release's prerelease check matched only `beta`, `alpha` and `0.`, so
  `1.0.0-rc.1` would have shown as Latest, and Latest was otherwise picked by
  date. Any `-` suffix or a 0.x version is now a prerelease, and a release is
  Latest only when it is the highest release tag, so a 1.0.x fix cut after
  1.1.0 does not take Latest.

### 📝 Docs

- **The default engine stays `mobilecli` for 1.0, and the docs give the
  measured `legacy` floor**
  ([#373](https://github.com/sh3lan93/mobile-automator/issues/373)). Nothing
  changes in behaviour. On Android emulators with the sample app, `engine:
  legacy` recovers Flutter text-field labels from Android 16 / API 36 only; on
  API 33, 34 and 35 the labels are missing on both engines. It hides hidden-tab
  content on all four. The README, setup guide, FAQ, troubleshooting entry,
  `mauto guide setup` and the `engine` key's description in the config schema
  now say so, and the README has a short known-limits note. The default stays
  affected until the pinned mobilecli fixes
  [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534).
- **Every E2E known failure names its exit condition.** Entries in
  `sample-app/scenarios/golden/known-failures.json` carry an `exit`, and a lint
  guard requires it; `golden_search_empty` goes when the pinned mobilecli fixes
  mobilecli#534.

## [0.43.4]

### 🐛 Fixed

- **Prototype keys are no longer valid input**
  ([#342](https://github.com/sh3lan93/mobile-automator/issues/342)). Verbs looked
  user input up in plain objects, so `constructor`, `toString` and `__proto__`
  found inherited members: `mauto setup --mode constructor` deleted the stored
  mode, `mauto guide constructor` printed a junk guide with exit 0, `mauto init
  --agent constructor` reported success, and `mauto result add-step --status
  constructor` failed `internal`. Each now fails `invalid_input`. `mauto config
  set __proto__.mode …` also polluted `Object.prototype` and then failed
  `internal`; `config get` and `config set` now refuse a `__proto__`,
  `constructor` or `prototype` key segment as `invalid_input` before anything is
  read or written, and `config get toString` (or any other inherited name)
  reads like a key that was never set instead of returning ok with an inherited
  member. A lint guard keeps new lookups and dotted-path walks on the shared
  own-key helpers.

## [0.43.3]

### 🔒 Security

- **`mauto crash get` refuses an id that is not a single report name**
  ([#371](https://github.com/sh3lan93/mobile-automator/issues/371)). The id went to
  the engine unchecked, and on an iOS simulator the engine reads the report by that
  name from `~/Library/Logs/DiagnosticReports`. An id with a path separator, `.` or
  `..`, a control character, a leading dash, or more than 255 UTF-8 bytes now fails
  `invalid_input` (exit 3) before any device call or `--out` write, with a hint to
  pass the id as `mauto crash list` reports it. For a valid id, the message kind
  and exit code are unchanged.

## [0.43.2]

### 🐛 Fixed

- **The joined-flag hint tells a literal after `--` by its position**
  ([#401](https://github.com/sh3lan93/mobile-automator/issues/401)). It searched
  for the same text before `--`, so `mauto tap --device "--at 1,2" -- "--at 1,2"`
  wrongly said the literal was a joined flag. It now gets only the usage line. And
  `mauto tap --device -- "--at 1,2"`, where `--` is the value of `--device`, now
  gets the sentence it missed. The message, kind and exit code are unchanged.

## [0.43.1]

### 🐛 Fixed

- **The joined-flag hint also finds a joined flag that follows another unknown
  flag** ([#400](https://github.com/sh3lan93/mobile-automator/issues/400)).
  `mauto tap --bogus "--at 1,2"` got only the usage line, because the hint looked
  at the first leftover flag alone. It now names the first one that is a registered
  flag. The message, kind and exit code are unchanged.

## [0.43.0]

### 🔧 Changed

- **An unpinned session serves a verb that names a device**
  ([#396](https://github.com/sh3lan93/mobile-automator/issues/396)). `mauto devices`
  starts a session with no device pin, and every later verb that named a device,
  with `--device` or through `devices use`, ignored it and started its own engine.
  Such a verb now uses the session: each call carries the device, and the session
  stays unpinned. What that changes for those verbs:
  - One device call is bounded at 25 s instead of 60 s (both scale with
    `MAUTO_TIMEOUT_SCALE`).
  - The engine's environment is the session's, so `MOBILEMCP_*` changes need
    `mauto session end`.
  - Verbs driving two devices at once share one engine, whose calls wait for each
    other. For independent engines, use a workspace per device.
  - A session on a stale `engine` is restarted, still unpinned, instead of bypassed.

  Not changed: a session pinned to one device never serves another,
  `session start --device` against a running unpinned session still fails, a verb
  that names no device behaves as before, and a session started by an older mauto
  keeps the one-shot until it ends.
- `devices clear` and `session start --device` no longer call an unpinned session
  "pinned to auto". Only the text changed.

### 🐛 Fixed

- **Two verbs starting at once could drive one device**
  ([#396](https://github.com/sh3lan93/mobile-automator/issues/396)). When another
  verb's session, on another device, came up first, the second verb used it and drove
  that device. It now checks the pin again once connected and runs one-shot on its
  own device, and a pinned session refuses a call that names another device.

## [0.42.0]

### 🔧 Changed

- **A `mauto run` the device engine timed out on exits 2 (`timeout`), not 6
  (`test_failed`)** ([#387](https://github.com/sh3lan93/mobile-automator/issues/387)).
  A timeout is not a verdict about the app. It applies only when every failure in
  the result is an engine call timeout; with any other failure the run stays
  `test_failed`. The envelope keeps the same `data`, the result file is finalized
  and the JUnit report is written. A step that timed out is now recorded `error`;
  a timed-out assertion is still recorded `failed`, so read `error.kind`, not
  `data.status`. A timeout while reading the device before the first step, which
  was `internal` (exit 1), is `timeout` (exit 2) too: nothing ran, so it is an
  ordinary device failure with the crash check and the failure screenshot, and
  without the run's `data`. **This changes exit codes
  CI may key on:**
  - CI that fails on any non-zero exit: no change.
  - CI that treats 6 as "the app is broken" and other codes as infrastructure: an
    engine timeout moves from 6 to 2.
  - CI that retries or alerts only on 6: it misses engine timeouts until it also
    handles 2.
  - Code that expects no `data` on exit 2: a run that timed out has `data`. A
    failure to connect still has none.
  - Result files: no schema change. The timed-out step, and the run, read `error`
    instead of `failed`.
  - JUnit: still one `<failure>` for the step; its type is `step_error`.
  - `result finalize` on such a run: still exit 6.
  - One-shot verbs (`mauto tap`, …) on a one-shot connection: still exit 2;
    `error.kind` is `timeout` instead of `device`.
  - Copies of `showcase-app/ci/replay.sh`: such a scenario is classed
    `mauto_error` instead of `failed`, and is still re-run once.

  Not changed: `optional` and `on_failure: skip` still skip, `retry_policy` still
  retries, and a wait step that lapses or an engine that dies during a call is
  still exit 6.

### ✨ Added

- **`MAUTO_TIMEOUT_SCALE` makes `mauto` wait longer on a slow host**
  ([#387](https://github.com/sh3lan93/mobile-automator/issues/387)). A number from
  1 to 10 that multiplies how long `mauto` waits for the device engine to start
  and to answer. Absent or invalid means 1. A running session keeps the scale it
  started with until `mauto session end`; `session status` reports `timeout_scale`
  and `resolved_timeout_scale`. The showcase replay workflow sets it to 3 for iOS.

### 🐛 Fixed

- **A device call that times out reads the same on every connection**
  ([#387](https://github.com/sh3lan93/mobile-automator/issues/387)). On a one-shot
  connection it was a plain `device` error; it is now `error.kind: "timeout"` with
  the "may have partially executed" hint, as through the session daemon. A timeout
  while connecting names `MAUTO_TIMEOUT_SCALE` in its hint.

## [0.41.2]

### 🐛 Fixed

- **The device engine's log no longer appears on a verb's stderr**
  ([#385](https://github.com/sh3lan93/mobile-automator/issues/385)). A verb that
  connected one-shot, for example because `--device` was not the one the running
  session is pinned to, printed the engine's log lines on its own stderr. They
  now go to `.mobile-automator/.session/daemon.log` under a
  `=== mauto one-shot … ===` banner. Without a workspace they are discarded. When
  the engine fails to connect, the hint names that log.

## [0.41.1]

### 🐛 Fixed

- **The platform-aware setup guide checks before it switches the device
  engine** ([#379](https://github.com/sh3lan93/mobile-automator/issues/379)). It
  told the agent to set `engine: legacy` for any Flutter or Compose
  Multiplatform app on Android. It now gives the platform-agnostic guide's
  check: keep the default unless `mauto elements` misses a visible text-field
  label or lists content from a hidden tab. Both variants now also switch back
  when the legacy engine does not help. `docs/guides/setup.md` and
  `TROUBLESHOOTING.md` say the same.

## [0.41.0]

### ✨ Added

- **`clear_text`, a semantic action that empties the focused text field**
  ([#378](https://github.com/sh3lan93/mobile-automator/issues/378)). Tap the
  field, run `mauto press clear_text` (or a scenario step with that action, in
  either mode), then `type`. Before this a scenario could not clear a field on
  iOS. It reports ok only after seeing the field empty, and fails with a
  `device` error, sending nothing, when no focused text field is visible.
  That includes Flutter fields on Android on the default engine, seen with a
  debug build; the legacy engine on Android has no delete key, so it fails
  there too. It also fails when several text fields report focus, and
  on iOS for 512 characters or more. Flutter on
  iOS, Flutter release builds, secure and multi-line fields outside iOS web
  pages, and real iOS devices are not verified. The scenario schema stays 2.1; earlier mauto
  versions reject a scenario that uses the action.

## [0.40.21]

### 🐛 Fixed

- **A parse error says when a flag and its value arrived as one argument**
  ([#390](https://github.com/sh3lan93/mobile-automator/issues/390)). zsh does
  not split an unquoted variable, so `mauto tap --at 1,2 $DEV` with
  `DEV="--device Pixel_9_Pro"` passes one argument, and the only hint was the
  usage line. The hint now names the flag and how to pass it, before the usage
  line, for an unknown option and for a missing required one. The message, kind
  and exit code are unchanged.

## [0.40.20]

### 🐛 Fixed

- **`mauto run` records the device it drove in the result's `metadata`**
  ([#389](https://github.com/sh3lan93/mobile-automator/issues/389)). Every
  field was `unknown`. `device_model` and `api_level` now come from the device
  (one the engine reports as real gives its model, never its name, which is
  often its owner's; the legacy engine reports a physical Android phone as an
  emulator, and its name there is the product model), and the new
  `--app-version` and `--environment` flags supply the other two.
  Android's `api_level` is mapped from the release the engine reports; 12
  (API 31 or 32) and releases outside the table stay `unknown`. The JUnit
  report carries the same values.
- **Finalizing a run again keeps its metadata.** A `mauto result finalize`
  without the metadata flags, such as the one that completes an `incomplete`
  run, reset every field to `unknown`. A field left out now keeps the recorded
  value; a supplied one, `unknown` included, replaces it.

## [0.40.19]

### 🔒 Security

- **Scenario files, reference screenshots, run captures and the run trace are
  read through the same checked walk as other workspace files**
  ([#363](https://github.com/sh3lan93/mobile-automator/issues/363)). That
  covers the scenario that `mauto validate`, `mauto run` and
  `mauto result finalize --scenario` read, every PNG a `screenshot_match`
  compares or records, and the trace `result finalize` measures. A committed
  link inside the checkout, at the file or at a directory on the way (a
  `flows -> /outside` directory link, a linked baseline), is refused with an
  `environment` error that names the path, and none of the link's target is
  printed. In `mauto run` such a refusal ends the run `environment` instead
  of failing the assertion. A path outside the project is your own choice
  and is read as before, links followed; it is only size-capped. So is
  every scenario `mauto validate` reads where no workspace is found: with no
  checkout there is nothing to walk. The scenario hash is unchanged for
  normal files. The run trace is read under the same rule the log sink
  writes it with: checked in `.mobile-automator/.logs/`, and in a
  `MAUTO_LOG_DIR` anywhere else (the project included) used as given, its
  file still opened without following a link and required to be yours.
- **`MAUTO_TRUST_WORKSPACE_OWNER=1` now applies only inside the checkout.** It
  still lets workspace and project files owned by another uid be used (a CI
  container running as root), but never a file outside the project: an
  `--out` or `--junit` target, a `MAUTO_LOG_DIR` outside the workspace, or
  the per-user telemetry consent file. A refusal there no longer suggests
  the override.

## [0.40.18]

### ⚠️ Upgrade note

- **Run `mauto session end` once after upgrading if a device session is
  running.** A daemon started by an older mauto does not answer the new
  handshake below, so it reads as "no daemon": each device verb waits about
  15 s for a new one, then runs one-shot, until the old daemon idles out
  (5 minutes) or is ended.

### 🔒 Security

- **The device-session client talks only to this workspace's daemon**
  ([#361](https://github.com/sh3lan93/mobile-automator/issues/361)).
  The client checked `.mobile-automator/.session/` and the socket by path and
  then connected by path, and `.mobile-automator/` may be group-writable, so
  the directory it checked was not necessarily the one it connected through.
  Now:
  - the client connects only through the session directory it checked: it
    enters that directory, checks it, and reads the session secret, checks the
    socket and connects by relative names, all in one synchronous step;
  - every connection starts with a handshake: the daemon must prove it holds
    the workspace's session secret (`.session/marker.salt`) for this project
    root and a fresh nonce before the client sends anything else. Anything
    less reads as "no daemon".

## [0.40.17]

### 🔒 Security

- **Report writers and `mauto screenshot <path>` no longer write through a
  link in the project** ([#362](https://github.com/sh3lan93/mobile-automator/issues/362)).
  A path inside the project but outside `.mobile-automator/` was treated as
  the user's own call, so `result export --out reports/r.xml`,
  `run --junit reports/r.xml`, `crash get --out reports/c.txt` and
  `mauto screenshot reports/a.png` wrote wherever a committed `reports` link
  pointed. These paths now get the same checks as the files `mauto init`
  writes: every directory below the project root must be a real directory,
  owned by you and not world-writable, or the verb fails `environment`
  (exit `5`). `run --junit` and `crash get --out` refuse before any device
  work. Paths outside the project (for example `/tmp/r.xml`) are unchanged.
  A project directory owned by root or writable by everyone (for example a
  `build/` made by a Docker container) is now refused too;
  `MAUTO_TRUST_WORKSPACE_OWNER=1` covers the owner case.

## [0.40.16]

### ⚠️ Upgrade note

- **If you opted in to telemetry, run `mauto telemetry enable` once more in
  each project.** Consent is now recorded per user, outside the repository
  (below), and an opt-in made before this release left no such record. Until
  you re-run it, `mauto telemetry status` reports `enabled: false` with
  reason `not_consented_locally` and nothing is sent.

### 🔒 Security

- **A committed opt-in no longer turns telemetry on for everyone who clones
  the repository** ([#348](https://github.com/sh3lan93/mobile-automator/issues/348)).
  The on-switch was `telemetry.enabled: true` in
  `.mobile-automator/config.json`, a file that is routinely committed.
  `mauto telemetry enable` now also records your consent in
  `$XDG_CONFIG_HOME/mauto/telemetry-consent.json` (else
  `~/.config/mauto/telemetry-consent.json`), keyed by the project's real
  path, and telemetry is on only when both say so. `mauto telemetry disable`
  removes the record. `mauto config set telemetry.enabled true` changes only
  the project config and now says so in its hint.
- **`mauto telemetry disable` reaches a device session that is already
  running.** The daemon decided once, when it started, and kept spooling and
  uploading after a disable. It now re-reads the decision before every upload
  and at most once a second before it spools. A daemon started by an older
  mauto still keeps its old decision until it ends, so the disable hint names
  `mauto session end`.
- **The telemetry spool is read as untrusted input.** A spool committed to
  the repository, or a link at its path, was uploaded field for field. Every
  spool line now passes the field catalog again when it is read and again at
  the wire, so a field outside the published list never reaches the network.
  The spool is never read, appended to, renamed or deleted through a symlink,
  a hard link, a `.logs/` directory that is a link or that another user owns,
  and a batch over 1 MiB is ignored.
- **`mauto setup` reports the real telemetry decision.** It printed
  `enabled: false` whatever the config said. It now reports `enabled` and
  `reason` as `mauto telemetry status` does.

## [0.40.15]

### 🔒 Security

- **The device-session socket is reachable only by you**
  ([#346](https://github.com/sh3lan93/mobile-automator/issues/346)).
  The daemon socket used to sit in a shared temp directory or in a `.session/`
  folder anyone could enter, so another local user could connect to it and
  drive your device. Now:
  - `.session/` is mode 0700 and the socket is mode 0600. A 0755 `.session/`
    left by an older version is tightened, then checked again.
  - A project root too deep for the socket path limit (about 100 bytes) uses
    `<tmpdir>/mauto-<uid>/`, where `<tmpdir>` follows `TMPDIR`. That directory
    must be a real 0700 directory owned by you. A loose or foreign one is refused (`not_private`,
    `foreign_owner`) and never chmodded.
  - The client checks the socket and its directory before every connect: the
    directory is private, and the socket is a real socket owned by you. A
    failed check reads as "no daemon", so the verb starts its own and
    `session end` falls back to the pid check.
  - The daemon writes its handle, pid file, lock and `daemon.log` only through
    the safe-fs helper from #345.
  - A daemon that fails to start on a refused directory writes the refusal and
    its hint to `.mobile-automator/.session/daemon.log`.
- **A planted `.mobile-automator/` is refused at discovery.** Discovery now
  rejects a `.mobile-automator/` that is a symlink, owned by another user
  (unless `MAUTO_TRUST_WORKSPACE_OWNER=1`) or world-writable, and a
  `config.json` that is a symlink. The walk stops there rather than adopting a
  parent workspace. Verbs that need a workspace fail `environment` (exit 5).
- `foreign_owner` refusals now name both uids, for example `owned by uid 1001;
  you are uid 0`.
- The memory lock retries when a concurrent process already removed a planted
  entry, instead of failing `not_regular`.

**Upgrading:** a daemon started by an older version is not reused once its
socket fails the new checks.
- Socket in `.session/` (the usual case): the first device verb tightens
  `.session/` to 0700 and then finds the old daemon again, so nothing to do.
- Socket in the old `<tmpdir>/mauto-<key>.sock` (a deep project path): the
  client no longer looks there. Each device verb waits out the 15 s readiness
  window, because the old daemon still holds the lock, then runs one-shot.
  This lasts until the old daemon exits on its idle timeout (5 minutes) or you
  run `mauto session end` once.

---

## [0.40.14]

### 🔒 Security

- **`mauto init`, `setup`, logs, screenshots and crash reports never write
  through a symlink**
  ([#347](https://github.com/sh3lan93/mobile-automator/issues/347)). Follow-up
  to #345, which confined the stores. A cloned checkout could ship
  `.claude/skills`, `.mcp.json`, `.mobile-automator/screenshots/` or `.logs/`
  as a link, and these writers followed it out of the project.
  - **`mauto init`** reads and writes its host files (`.claude/`, `.cursor/`,
    `.gemini/`, `.github/`, `.agents/`, `.mcp.json`) under the same rules as
    the workspace, bounded by the project directory. A link anywhere below the
    project root, a dangling one at the file itself included, fails that
    agent with `environment` (exit 5): "Refusing to use path …". `--agent
    all` still tries every agent and reports the refused one as
    `unsafe_path`.
  - **`mauto setup`** creates `.mobile-automator/` and its directories, and
    writes `.gitignore` and `config.json`, only through those rules.
  - **Logs:** an event is dropped rather than appended through a link,
    rotation renames only a regular file, and trace pruning never lists or
    deletes through a symlinked `.logs/`. A `MAUTO_LOG_DIR` outside the
    workspace is written as before.
  - **Screenshots:** a `mauto screenshot` destination inside the workspace
    (also when reached through a symlinked project directory, such as macOS
    `/tmp`), failure screenshots, `mauto run` step screenshots, reference
    captures, diffs and `--update-references` baselines are all checked before
    the engine writes them. Any other path, such as `mauto screenshot
    /tmp/x.png`, reaches the engine unchanged.
  - **`result export --out` and `run --junit`** go through the same checks
    when they land in the workspace. A link planted at the report file itself
    is replaced, never written through. Elsewhere they write as before.
- **`mauto crash get --out` stays in the project or a temp directory.** The
  path resolves against the current directory and must land in the project,
  the OS temp directory or, on macOS, `/tmp`: the directories the device
  engine allows for screenshots. As with the engine, the project does not
  count when it is your home directory or contains it. Anything else fails
  `invalid_input` before the device is asked. The file is opened without
  following a link, and a hard-linked target is refused before it is
  truncated.

---

## [0.40.12]

### 🔒 Security

- **Workspace files are never read or written through a symlink**
  ([#345](https://github.com/sh3lan93/mobile-automator/issues/345)).
  `.mobile-automator/` is checked into repos, so a cloned workspace could ship
  `memory/`, `results/`, `.session/` or `config.json` as a link to a file
  outside it, and `memory show` printed that file's content or `result
  add-step` wrote into it. Every read and write of the memory, config,
  result, device-selection, session-handle and marker-salt files now goes
  through one helper (`src/workspace/safe-fs.js`). It refuses:
  - a symlink anywhere from `.mobile-automator/` down;
  - a file or directory owned by another user;
  - a world-writable directory (group-writable is fine);
  - a non-regular file, a hard-linked write target, or a path that resolves
    outside the workspace.

  The verb fails `environment` (exit 5). The envelope names the refused path
  and the reason, never the file's content or where a link points. A project
  root reached through a symlinked parent (macOS `/tmp`) still works.
- **`MAUTO_TRUST_WORKSPACE_OWNER=1`** skips the owner check, and only that
  check, for a CI container running as root over a checkout owned by another
  uid. The symlink and containment checks always apply. It works like git's
  `safe.directory`.
- **The advisory lock always gives up after 5 s.** A dangling symlink at a
  lock path made the acquire retry forever. A symlink or FIFO at the lock
  path is now removed (the link itself, never its target), and every retry
  path is bounded. An entry that is not a regular file and cannot be
  removed, such as a directory, is refused at once as `environment`.
- **`devices clear` no longer deletes through a symlinked `.session/`.**
- Atomic writes create their temp file with `O_EXCL|O_NOFOLLOW` under a random
  name, so a planted temp path cannot redirect the write. `config set` now
  writes atomically too.

## [0.40.11]

### 🔒 Security

- **Raw output and crash traces can no longer drive a human's terminal**
  (#353). Follow-up to #349: `emitRaw`, the stdout path for `mauto guide`,
  `schema`, `bootstrap` and `memory show`, printed workspace-controlled text
  (hand-edited memory markdown, config values filled into guide
  placeholders) with control characters intact, and `diagnose` wrote the
  `internal` stack trace, whose message can carry device text, to stderr the
  same way. Both now pass through `neutraliseControls`: C0 and DEL become
  `\xHH`, C1 becomes `\u00HH`, newlines and tabs are kept. Clean output is
  byte-identical.
- **CRLF line endings print as CRLF in multi-line human output.**
  `neutraliseControls` (#349) escaped every CR, so `memory show` on a memory
  file saved with CRLF would have printed `\x0D` on every line. A CR that ends
  a line is now kept wherever newlines are (raw output, `--human`, the
  `mauto run` report, the `internal` stack trace); a lone CR, which can forge
  a line, is still escaped. One-line log output (the stderr sink) still
  escapes both.

## [0.40.10]

### 🐛 Fixed

- **Re-running `mauto setup` without `--mode` keeps the workspace's mode**
  (#333). `handleSetup` filled in `aware` before knowing whether a workspace
  existed, and `scaffold` wrote it over the existing config, so the documented
  `.gitignore` migration (#328) silently flipped an agnostic workspace to
  platform-aware with `ok: true`. The platform-aware default (now
  `DEFAULT_MODE` in `src/config/manager.js`, shared with `resolveMode`)
  applies only when `config.json` is created; an existing workspace changes
  mode only on an explicit `--mode`.
- **`mauto setup` reports a mode switch.** `data.mode_changed` is
  `{from, to}` when an explicit `--mode` changes the workspace's effective
  mode, and `null` otherwise.

## [0.40.9]

### 🔒 Security

- **Device text can no longer drive a human's terminal** (#349). Element
  labels come from the app under test, and they reached `--human` output and
  the stderr log sink with control characters intact. With the legacy engine,
  `decodeEntities` would even decode `&#27;` into a raw ESC. Now:
  - `decodeEntities` leaves a numeric reference to a control character (C0
    other than tab and newline, DEL, C1) exactly as received. `&#10;` still
    decodes to a newline (#251).
  - A new `neutraliseControls` (`src/output/neutralise.js`) escapes control
    characters as `\xHH` / `\u00HH` in the `--human` render, in
    `mauto run --human`, and in the stderr sink. The stderr sink escapes
    newlines as well, so one event always stays on one line.
  - JSON output now also escapes C1 (U+0080–U+009F), which `JSON.stringify`
    leaves raw. The escape is lossless: the parsed value is unchanged.

## [0.40.8]

### 🔒 Security

- **`mauto session end` never signals a daemon whose command line names no
  workspace** ([#344](https://github.com/sh3lan93/mobile-automator/issues/344)).
  A daemon started by mauto 0.27 or earlier carries no workspace marker, and
  it used to be group-killed when it answered the shutdown and the workspace
  lock named its pid. Both are workspace files and sockets that a checked-in
  or planted workspace can forge. Such a daemon is now reported as a failure
  naming its `pid`, even when it answered the shutdown. The hint says to stop
  it with `kill <pid>`, then `kill -9 -- -<pid>` (its process group, engine
  included) if it is still alive.
- **The pid and lock files are read without following symlinks, and only when
  they are regular files.** A FIFO or a symlink in their place reads as
  absent, so it can neither point the read outside the workspace nor block
  the verb.

## [0.40.7]

### 🐛 Fixed

- **`mauto long-press` without `--duration` now triggers a Flutter
  `onLongPress`** (#324). The bridge sent no duration, so mobile-mcp's 500 ms
  default applied, which sits exactly on Flutter's 500 ms long-press timeout
  (iOS's recognizer also defaults to 500 ms). The press raced the recognizer
  and was dropped about one time in three, while the envelope said `ok`.
  `DeviceBridge#longPress` now always sends a duration, `DEFAULT_LONG_PRESS_MS`
  (1000 ms) when none is given. That covers both `mauto long-press` and a
  `mauto run` `long_press` step with no numeric `value`. On the sample app's
  cart row, 500 ms opened the dialog intermittently on Android (mobilecli and
  legacy engines) and on an iOS simulator; 600 ms and up never missed.
- **`mauto long-press` reports the duration it used.** `data.duration` is now
  always present (previously only with an explicit `--duration`).
- **The generate guides map "long press" and "double tap" to their own
  verbs**, `mauto long-press` and `mauto double-tap`, not to nonexistent
  "variants" of `mauto tap`.

### 🔧 Internal

- **`tests/lint/long-press-default-docs.test.js`** fails when a shipping doc
  states a long-press default other than `DEFAULT_LONG_PRESS_MS`, or when no
  doc states it. `mauto long-press --help` derives the default from the same
  constant, and the guides no longer restate it.

## [0.40.6]

### 🐛 Fixed

- **`mauto result finalize --status <s>` is checked against what the run
  holds when it is written** (#337). The guard that lets an explicit status
  only equal the derived one or make the run worse read the run before the
  result store's lock, and the store then wrote the explicit status without
  checking it again. So a `mauto result add-step --status fail` landing in
  between let `--status incomplete` (exit `7`) or `--status passed` (exit
  `0`) be written over a run whose own records derive `failed`. The check
  now runs inside the store's lock, against the entries re-read there, with
  or without `--scenario`; a refused status is `invalid_input` (exit `3`) and
  nothing is written. The rule and its messages are unchanged. Calling
  `ResultStore#finalize` with a status greener than the recorded entries
  derive now throws `StatusRefusedError` instead of writing it.

## [0.40.5]

### 🐛 Fixed

- **`mauto result finalize --scenario` no longer passes a run that never
  recorded part of its scenario** (#335). The status was derived from the
  recorded entries only: `--scenario` checked that every recorded id belonged
  to the scenario, but not that every declared step and assertion had a
  record. So a run where an agent finished the step `mauto run` left
  `needs_agent` and then stopped finalized `passed`, exit `0`, though the
  steps and assertions after it never ran. Now a run whose records would
  derive `passed` but that has no record of a declared precondition, step or
  assertion finalizes `incomplete` (exit `7`): `data.unrecorded` lists the
  missing step ids and, for each missing assertion, its id, the step it
  follows and its type, and the hint prints the
  `mauto result add-step` / `add-assertion` line for each. A step counts as
  recorded through its own record, its parent's or a sub-step's, which is how
  `mauto run` records sub-steps; a step that did not apply is recorded
  `skipped`, and its assertions still apply. An explicit `--status passed`
  over such a run is refused with `invalid_input`; `--status incomplete` is
  allowed. A `failed` or `error` run is unchanged, since the steps after a
  failure legitimately never ran. A test proves a passing `mauto run` leaves
  nothing unrecorded, and the result file schema is unchanged.

## [0.40.4]

### 🐛 Fixed

- **A step `mauto run` left `needs_agent` can now be finished in the same
  run** (#329). When the runner reached a step it cannot perform (an
  `install_app` with no build path, a `device_property` condition it cannot
  evaluate), it recorded the step `needs_agent`, stopped, and exited `7`, and
  that record kept the run `incomplete` for good: `mauto result add-step` only
  appended, so a second record for the step left the pending one in place.
  `add-step` now replaces a `needs_agent` record for its `--step-id` in place,
  the same way `add-assertion --assertion-id` replaces a pending assertion; a
  record for a decided step still appends. Steps and assertions now share one
  rule for pending entries, so a step can't go from decided back to pending
  either: `mauto run` recording a pending step over one already decided in
  the same run fails with `invalid_input` instead of making the run
  `incomplete` again. The replacement adds a `state_context` observation
  saying what the runner left to the agent (and, for a parent a sub-step
  stopped, which sub-steps had already run), so a completed run still shows
  it was not unattended. The `incomplete` hint prints the
  `mauto result add-step --run-id <id> --step-id <step> --status <pass|fail|skipped>`
  line (`skipped` for a step whose condition the runner could not evaluate and
  that does not apply). For a parent step, it also names the sub-step that
  stopped it and the ones that already ran. The execute guide now tells the
  agent to record the step (the parent, never the sub-step), perform the later
  steps with one-shot verbs, and re-finalize with `--scenario`, instead of
  replaying the whole scenario under a new run id.

## [0.40.3]

### 🐛 Fixed

- **`mauto setup` now keeps reference screenshots tracked** (#328). The
  `.mobile-automator/.gitignore` it writes ignored all of `screenshots/`,
  including the `screenshots/reference/` baselines that `screenshot_match`
  compares against and that the docs tell you to commit. A plain `git add .`
  skipped them, so in CI every `screenshot_match` had no baseline and the run
  ended `incomplete` (exit `7`). The file now ignores `screenshots/*` and
  re-includes `!screenshots/reference/`, so run actuals and diffs stay
  ignored. An existing workspace whose `.gitignore` was never edited gets the
  new body by re-running `mauto setup --mode <aware|agnostic>` with the mode
  it already uses; the envelope lists the file under `data.upgraded`. An
  edited `.gitignore` is left alone; the FAQ shows the two-line fix.

## [0.40.2]

### 🐛 Fixed

- **The `incomplete` hint no longer asks the agent to judge a pending
  `screenshot_match` by eye** (#327). A `screenshot_match` is pending only
  when its reference screenshot does not exist yet, and a missing baseline is
  never judged by eye. But the hint that `mauto run` and `result finalize`
  print on exit `7` gave it the same
  `--pass <true|false> --judge agent` line as every agent-judged type. It now
  lists the capture of each pending `screenshot_match` to show the user. It
  then names `mauto run <scenario> --update-references`, which records the
  baselines under a new run id once the user confirms the screen is correct
  (it re-records every `screenshot_match` in the scenario), and says that
  otherwise the assertion stays pending. It prints no `result add-assertion`
  line for it. The assertion is already pending, so the only thing such a
  line could do is replace the runner's entry and drop its screenshot paths.
  The error message counts these apart too:
  `1 assertion(s) need a reference screenshot`, not `need agent judgment`.
  Other pending types keep their line and their count.

## [0.40.1]

### 🐛 Fixed

- **A launch on an iOS simulator no longer leaves the app in the background
  when the engine's device agent is not running** (#326). The engine starts
  its on-device agent on the first call that needs it, and starting it sends
  the simulator to the home screen. A launch does not need the agent; the
  element list right after it does. So on a new simulator, and on any
  simulator after a reboot, `mauto run` recorded `launch_app` as passed and
  then failed the next step against the home screen (exit `6`), and
  `mauto launch` followed by `mauto elements` returned the home screen. This
  is the usual state of a simulator on a fresh CI runner. Two changes:
  - `mauto launch` and `launch_app` first make one cheap call that needs the
    agent (the screen size) on iOS simulators, so the agent is already
    running when the app comes up. It adds about 0.1 s to a simulator launch.
    Android and real iOS devices get no such call.
  - `launch_app` in `mauto run` now asks the engine which app is in front
    after the launch and, when it is another one, brings the scenario's app
    back without restarting it. It does not fail the step on that: a system
    permission dialog also reports another app in front of a launch that
    worked. The legacy engine cannot report the foreground app, so the step
    is unchanged there.

---

## [0.40.0]

### ✨ Added

- **`mauto run <scenario>` is generally available: unattended, agent-free
  replay** (replay PRD #271, graduation). The `MAUTO_REPLAY=1` opt-in is gone:
  the verb is listed in `--help` and in `mauto bootstrap`, and needs no
  environment variable. One invocation replays the scenario, decides every
  assertion the CLI can decide, finalizes the result file and exits with the
  verdict: `0` passed, `6` `test_failed`, `7` `incomplete` (an assertion
  still needs an agent's verdict, or a `screenshot_match` has no baseline).
  The entries below were written slice by slice while the verb was gated;
  wherever one says "hidden" or "gated by `MAUTO_REPLAY=1`", that condition no
  longer applies. The variable is now ignored, and
  `tests/lint/retired-gates.test.js` keeps it out of the code, the workflows
  and the docs.
  Refs #284
- **The execute guides start with `mauto run`.** `mauto guide execute` (both
  modes) now tells the agent to replay with `mauto run` first, then to finish
  only what the run left `needs_agent`; the per-step recipe is kept as the
  manual fallback. The execute skill invariants and the Cursor rule point at
  it, so installed hosts read as out of date in `mauto doctor` until
  `mauto init` is re-run.
  Refs #284
- **`mauto run` reports for CI: `--junit`, `--judge none`, `--human`, and a
  frozen `data` shape** (replay PRD #271, slice R6; still gated by
  `MAUTO_REPLAY=1`). `--junit <path>` writes the run's JUnit XML report — the
  same bytes `mauto result export --format junit` renders — once the run is
  finalized, and names it in `data.junit_path`; a path whose directory does
  not exist is `invalid_input` (exit 3) before any device work, and a write
  that fails afterwards is `environment` (exit 5) with the full `data`,
  overriding the run's own exit so a CI job never uploads a missing report.
  `--judge <who>` accepts only `none` (the default): the runner has no judge,
  so an assertion only an agent can judge stays `needs_agent`; any other value
  is `invalid_input`. `--human` renders the run as a summary (status and
  duration, step and assertion counts, failed step, failures, pending
  assertions, result and JUnit paths, hint). `data` is now exactly `run_id`,
  `scenario_id`, `status`, `result_path`, `duration_seconds`, `steps`
  (`total`, `passed`, `failed`, `error`, `skipped`, `needs_agent`),
  `assertions` (`total`, `passed`, `failed`, `needs_agent`), `failed_step`,
  `failures`, `pending`, `junit_path`, `executor`, on every exit; the counts
  partition the result file's entries, and a `needs_agent` step counts only
  as `needs_agent`. `data.measurements` is removed from `mauto run`'s
  envelope (it is still in the result file). `scripts/pack-smoke.sh` gains a
  step proving the hidden verb ships in the tarball: a schema-invalid
  scenario exits 3 with `invalid_input`, no device needed.
  Refs #282
- **`element_fully_visible`, `screen_title` and `permission_dialog_shown` are
  decided mechanically** (replay PRD #271, slice R5a). `mauto assert` and
  `mauto run` now decide them over the element list instead of returning
  `needs_agent`, so 18 of the 27 assertion types are mechanical, 1
  (`screenshot_match`) is compared against a reference screenshot, and 8 stay
  agent-judged. `element_fully_visible` passes when the element's bounds lie
  inside the screen (the device's screen size is read for it); it checks the
  screen edges only and cannot see one element overlapping another.
  `screen_title` passes when an element whose text or accessibility label
  equals `expected_text` (ignoring case and surrounding whitespace) starts in
  the top quarter of the screen. `permission_dialog_shown` passes when an
  allow button and a deny button are both on screen (the same labels
  `grant_permission` / `deny_permission` look for, either platform), and, when
  `permission_name` is set, some element mentions it; `mauto assert` takes it
  as the new `--permission <name>` flag. The screen size is read only for the
  two types that need it; a device that cannot report it is a `device` error
  on `mauto assert` and a failed assertion in a run. `alert_present` and
  `alert_text` stay agent-judged: the element list carries no
  platform-agnostic sign that a dialog is up, and there is no dialog fixture
  to verify a rule against yet. The shipped corpus's agent-free floor rises
  to 63 of 68 assertions and 8 of 12 scenarios.
  Refs #276
- **`screenshot_match` is decided deterministically against a reference
  screenshot** (replay PRD #271, slice R5b). `mauto assert screenshot_match`
  and `mauto run` (gated by `MAUTO_REPLAY=1`) capture a stable screenshot (two
  identical consecutive frames) and pixel-diff it against the assertion's
  reference screenshot: `similarity = 1 − differing pixels / compared pixels`,
  passing when `similarity >= tolerance` (default `0.9`). The baseline is
  `reference_screenshot` (relative to `.mobile-automator/`) or, when unset,
  `.mobile-automator/screenshots/reference/<scenario_id>/<assertion_id>.png`.
  A missing baseline is `needs_agent`, not a failure, with a hint to re-run
  with `--update-references`, which records the current screen as the
  baseline (on `mauto assert` and on `mauto run`). Images are never
  resampled: a dimension mismatch fails naming both sizes, and element-list
  coordinates are scaled to screenshot pixels (PNG width ÷ screen width) so
  points-based devices line up. A diff image is written on every pixel
  mismatch. Scenario assertions accept an optional `masks` array of
  `{ "element_description" }` or `{ "x", "y", "width", "height" }` regions to
  ignore (additive; no schema-version bump). New flags:
  `mauto assert --reference --tolerance --mask --update-references` (`data`
  adds `reference_screenshot`, `actual_screenshot`, `similarity_score`,
  `diff_screenshot`; outside a workspace it fails `environment`) and
  `mauto result add-assertion --reference-screenshot --actual-screenshot
  --similarity-score`. Result `assertion_results[].judge.by` gains
  `reference_screenshot`. New dependencies `pixelmatch@5.3.0` (the last
  CommonJS release) and `pngjs@^6`, both pure JavaScript. The docs and the
  execute/generate guides no longer promise AI-vision comparison for
  `screenshot_match`; `docs/reference/assertions.md` splits the types three
  ways (mechanical, reference screenshot, agent), pinned to
  `REFERENCE_SCREENSHOT_TYPES` by `tests/lint/assertion-split-docs.test.js`.
  A new `tests/unit/run/corpus-floor.test.js` pins the corpus's measured
  agent-free share (59 of 68 assertions, 5 of 12 scenarios); the PRD's 96%
  floor is unreachable on this corpus, which has no `screenshot_match`.
  `--update-references` refuses a screen that never settles: the assertion
  fails and no baseline is written.
  Refs #281
- **`mauto run` follows a scenario's control flow, and reads captured
  variables** (replay PRD #271, slice R4; gated by `MAUTO_REPLAY=1`).
  A step's `condition` is evaluated before it runs: `device_property`
  (`platform` and `orientation`; any other property is `needs_agent` and the run
  ends `incomplete`), `previous_step_skipped`, `variable_value` (numeric when
  `value` is a number) and `element_visible`. A false condition records the step
  `skipped` with `condition_evaluated: false` and skips its `sub_steps`. `optional`
  and `on_failure: skip` turn a step's failure into `skipped` and the run
  continues (an error in the scenario itself still fails). `on_failure: retry`
  retries per `retry_policy`, two attempts one second apart when none is given.
  `sub_steps` run after their parent passes, are listed in its
  `sub_steps_executed`, and may carry `after_step` assertions; a failing
  sub-step fails the parent. Every step records `step_duration_ms`. `${name}` in
  a step's `value` / `target` and in an assertion's string fields is replaced by
  a captured variable; one nothing captured fails the step (or assertion) rather
  than passing as text. `text_changed` compares against the screen before the
  step. New `DeviceBridge#getOrientation` (the existing `mobile_get_orientation`
  primitive). `docs/reference/schema.md` documents `${name}` and these
  behaviors, and no longer says the scenario has a `mode` field (the mode is the
  workspace's).

- **`mauto run` performs every action the action catalog can execute, and
  hands back the rest** (replay PRD #271, slice R3). Added handlers:
  `long_press` (a numeric `value` is the duration), `double_tap`, `swipe`
  (`value` is the direction), `press_button`, `open_url`, `scroll_to_element`
  (swipes between looks, up to `run.scroll_max_swipes`), `wait_for_element_gone`,
  `wait_for_loading_complete` (done after two consecutive looks without a
  configured loading label), and `capture_value` (into the run's variables, so
  `value_matches_variable` is now decided mechanically). `target_pattern`
  resolves a label by regex. Preconditions run before step 1, each recorded as
  step `precondition_<n>`: `install_app` (needs a build path in `value`),
  `uninstall_app` and `set_orientation`. `clear_app_data`, `enable_wifi`,
  `disable_wifi` (and `install_app` with no `value`) no longer abort the run as
  unsupported: the step is recorded `skipped` with `needs_agent: true`, the run
  stops there and finalizes `incomplete` (exit 7), and the hint says what to do
  by hand. `result finalize --scenario` accepts the `precondition_<n>` ids.
  New optional config block `run { poll_ms, default_timeout_ms,
  scroll_max_swipes, loading_indicator_labels }` (absent keys keep their
  defaults; the scaffold does not write it) and `mauto run --timeout-ms <ms>`,
  a cap on every per-step wait (never a lengthening); a non-positive or
  non-integer value is `invalid_input` before any device work. A new guard,
  `tests/lint/run-action-coverage.test.js`, derives from the action catalog
  and the scenario schema that nothing is left without a handler.
  Review fixes (rc.4): one positive-integer parser shared with
  `long-press --duration` (which now rejects forms like `1e3`), a single
  candidate pipeline for target resolution, one outcome kind per step (a step
  that needs an agent is no longer stamped as a failure in the run trace), one
  poll entry point for the waiting handlers, and `wait_for_loading_complete`
  looks only at `run.loading_indicator_labels`.
  Refs #279
- **A hidden `mauto run <scenario>` replays a scenario unattended, behind
  `MAUTO_REPLAY=1`** (replay PRD #271, slice R1). Without the variable set to
  exactly `1` it refuses with `environment` (exit 5) before touching a device,
  and it is absent from `--help` until replay graduates. With it, the scenario
  is loaded strictly (`invalid_input`, exit 3, on a read, schema or blocking
  replayability failure, or a `--run-id` that cannot name a result file), then
  replayed in-process on one held-open device connection: `launch_app` (cold
  start, or `cold: false` to resume, with the zero-elements drift gate),
  `tap`, `type`, the four semantic presses and `wait_for_element`, each under
  its `retry_policy`, stopping at the first failed step and capturing
  `step_<id>_failure.png`. Mechanical assertions are evaluated after their
  step. Every step and verdict goes through the same result store as the
  `mauto result` verbs, and the run is finalized through the same path as
  `mauto result finalize`, with the status derived and the duration measured
  from the run's trace. The envelope carries `run_id`, `scenario_id`,
  `status`, `result_path`, `failed_step`, `failures` and `measurements`; a
  failed run is `test_failed` (exit 6). The run id comes from `--run-id`,
  then `MAUTO_RUN_ID`, else a minted `run_YYYYMMDD_HHMMSS`. Assertions that
  need agent judgment (Tier 2) are recorded as **failed** in this slice; R2
  changes them to `needs_agent`. Other actions fail the step loudly. The
  real-device E2E harness now shares the assertion field mapping and the
  run-id format with the install under test.
  Refs #278
- **Result files record who decided what, and a run still waiting on an
  agent finalizes `incomplete` (exit 7)** (replay PRD #271, slice R2). All
  schema additions are optional, so existing result files stay valid and
  `schema_version` stays `2.0`. The run `status` gains `incomplete` and an
  assertion's `status` gains `needs_agent`. Assertions may carry `type`,
  `step_id`, `mechanical` and `judge {by: mauto | agent | none, name?,
  version?}`, and a root `executor` records `kind` (`runner` or `agent`),
  `mauto_version`, `engine`, `mode`, `platform`, `device_id`, and the
  scenario's path and SHA-256. The derived status is `error`, then `failed`,
  then `incomplete` when an assertion is still `needs_agent`, then `passed`.
  `mauto result add-assertion --pass` accepts `pending` (recorded
  `needs_agent`), and `--judge agent|none` records the provenance. A verdict
  for a pending id replaces it in place, and a `pending` for an id already
  decided is refused. `mauto result finalize --scenario <path>` checks
  every recorded id against that scenario and hashes the file into
  `executor`. A mismatch, or a scenario changed since the run, is
  `invalid_input` and writes nothing. A re-finalize keeps the first executor.
  An `incomplete` finalize exits `7`, and its hint gives the exact
  `add-assertion … --judge agent` command for each pending assertion,
  followed by the re-finalize. The JUnit export reports `needs_agent` as
  `<skipped>`. `mauto assert` now hints `--pass <true|false> --judge agent`
  for a verdict it cannot decide.
- **`mauto run` records a Tier-2 assertion as pending instead of failed**
  (slice R2). A mechanical verdict is recorded `judge {by: mauto}`. A Tier-2
  one is left `needs_agent` (`judge {by: none}`), which is not a failure.
  A run with nothing failed then exits `7` (`incomplete`), with
  `data.pending` and the commands that complete it in the hint. The result
  records `executor.kind: runner` with the device, platform and scenario
  SHA-256, and an agent's later finalize keeps that executor. `mauto run`
  still requires `MAUTO_REPLAY=1`.
  Refs #275
- **`result finalize --status` can no longer make a run greener than what was
  recorded.** An explicit `passed` over a derived `incomplete`, `failed` or
  `error`, or over a run with no steps and no assertions (unless `--scenario`
  names a scenario that declares none), and an explicit `incomplete` with
  nothing pending, are refused with `invalid_input` and nothing written.
  `failed` and `error` stay allowed. Previously an explicit status always won.
  Refs #275

### 🔧 Changed

- **The FAQ's CI recipe and GitHub Actions example run a test** (#277). The
  recipe used to stop at a comment where the run belonged, and the workflow
  pinned `@v3` actions, started no device and executed no scenario. Both now
  run `mauto run <scenario> --junit <path>` and explain the exit codes; the
  workflow boots an Android emulator and uploads the reports with
  `if: always()`. `tests/lint/docs-ci-recipe.test.js` fails when a workflow
  example in the docs pins an action version other than the one this
  repository's own workflows use. `mauto run` is also documented in the CLI
  reference, the execute and setup guides, the architecture page, the quick
  start and the README.
  Refs #284
- **The real-device E2E runs every scenario through `mauto run`** (replay PRD
  #271, slice R7). `sample-app/scripts/run-e2e.mjs` no longer executes steps
  or resolves targets itself: each scenario is one `mauto run <file> --run-id
  <id> --junit <path>` against the shipped binary (with `MAUTO_REPLAY=1` until
  the graduation slice), a failed or incomplete run is read as an answer, and
  the outcome — pass, first failed step, failure lines — is read off the
  run data in the envelope, the same frozen contract a CI job parses. A run
  that is `incomplete` is not a pass. Each scenario's JUnit report lands in
  the E2E artifacts under `junit/`, and a run that answers without one is a
  harness error. CI therefore proves the shipped runner, and its CI contract,
  on both engines. The harness executor,
  its resolver copy and the temporary guard holding that copy byte-identical
  to `src/run/resolve.js` are deleted; the golden normalization now also keeps
  each assertion's `step_id`, `type`, `mechanical` and `judge` (`by`, `name`)
  and a step's `needs_agent`, never the `executor` block, `judge.version`,
  screenshot paths or the similarity score. No CLI behaviour changes.
  Refs #283

---

## [0.39.0]

### ⚠️ Breaking

- **The `mauto result` write verbs refuse a `--run-id` that is not a single
  path segment** (#295). `add-step`, `add-assertion`, `add-crash` and
  `finalize` built `results/<run-id>.json` (and its `.lock`) straight from the
  flag, and the atomic write creates parent directories, so
  `--run-id ../../x` wrote outside `.mobile-automator/results/` and
  `--run-id nightly/42` silently created `results/nightly/`. They now apply
  the rule `result export` already used: a non-empty id with no path separator
  and no NUL, or `invalid_input` (exit 3) with the same hint, before anything
  is read or written. The check lives in one place, the `ResultStore`
  constructor, which every writer goes through, and it shares the reader's
  rule, so writers and the reader can't disagree about which ids are valid.
  Ids outside the `run_YYYYMMDD_HHMMSS` pattern that contain no separator
  (`ci-build-42`) are still accepted. **Migration:** a CI script that nests
  runs with `/` in the id should use another character (`nightly-42`).

---

## [0.38.4]

### 🐛 Fixed

- **Breaking: `mauto result finalize` without `--status` now counts failed steps** (#296).
  It derived the run status from assertions only, so a run whose step failed (or errored)
  with no failed assertion finalized as `passed`, exited `0` and was harvested into
  run-history as a pass, while `result export --format junit` reported the same run red.
  The derived status is now `error` if any step errored, else `failed` if any step or
  assertion failed, else `passed`; skipped steps do not count. An explicit `--status`
  still wins. **This changes behaviour:** such runs now return `ok: false`,
  `test_failed`, exit `6`, and are recorded as failures in run-history. A run with no
  steps and no assertions still finalizes `passed` (tracked by #275). To keep the old
  verdict, pass `--status passed` explicitly.
- **`mauto result finalize`'s default summary names failing steps** (#296). A run that a
  step turned red now reads e.g. `failed: 0/0 assertion(s) passed across 1 step(s), 1 failed.`
  (or `, 1 errored`) instead of a bare assertion count; runs with no failed or errored step
  keep the previous text. An explicit `--summary` still wins.

---

## [0.38.3]

### ✨ Added

- **`mauto result export --format junit`** turns finalized result files into
  JUnit XML for a CI test reporter (#274):
  `mauto result export --run-id <id> [--run-id <id>…] --format junit [--out <path>]`.
  Each run becomes a `<testsuite>`, each assertion a `<testcase>`, and each
  failed or errored step a `step: <step_id>` testcase with a `<failure>`;
  run id, status and metadata are `<properties>`. A run finalized without
  `--scenario-id` gets a suite named by its run id. Any status other than
  `passed` reads red: a run with such a status and nothing failing recorded
  gets a `run status` failure, so it never reads green. The envelope is
  `{format, path, suites, tests, failures}`, with the XML in
  `data.xml` when `--out` is omitted. The export is read-only, refuses
  anything that is not a file `result finalize` wrote for that run id, and
  exits 0 whatever the runs' outcome. The FAQ's CI recipe now ends with it,
  replacing a `results/latest.json` file that never existed.

---

## [0.38.2]

### ✨ Added

- **`mauto validate` checks references, not just shape** (#272). A scenario
  whose ids, targets and variables do not line up used to validate as
  `{"valid": true}`, and the agent found out mid-run on a device. `validate`
  now reports six more codes in `data.warnings`, each with the `path` of the
  step (`sub_steps` included) or assertion (`assertions[N]`, with
  `assertion_id`):
  - `duplicate_step_id` — a step id declared twice;
  - `dangling_after_step` — an assertion runs after a step that does not exist;
  - `missing_target` — a `tap`, `long_press`, `double_tap`, `wait_for_element`,
    `wait_for_element_gone`, `scroll_to_element` or `capture_value` step with
    neither `target` nor `target_pattern`;
  - `undeclared_capture_variable` — `capture_to`, `condition.variable_name` or
    an assertion's `variable_name` missing from root `variables`;
  - `dangling_condition_step` — a `previous_step_skipped` condition whose
    `step_id` is missing or not an earlier step;
  - `missing_wait_config` — a wait step with no `wait_config` (advisory).

  `undeclared_capture_variable` also covers a `variable_value` condition or a
  `value_matches_variable` assertion that has no `variable_name` at all.

  The first five are blocking. The scenarios in `docs/examples/` and
  `sample-app/scenarios/` have no blocking findings.

  **This changes behaviour for existing scenarios:**
  - `mauto validate` without `--strict` still exits 0 and only warns.
  - `validate --strict` now exits 3 (`invalid_input`) on scenarios that used to
    pass, if they have a blocking finding.
  - The execute guides now stop on a blocking reference finding (the five codes
    above, not `unsupported_action`) even without
    `--strict`, including a schema-valid `tap` with no `target`. An agent that
    ran such a scenario before now refuses it.
  - To upgrade, run `mauto validate` on your existing scenarios and fix what it
    reports. Plain `validate` exits 0, so read `data.warnings` or use
    `--strict` to get a non-zero exit.

### 🔧 Changed

- `validate --strict` now fails with the message `scenario cannot replay
  unattended; see data.warnings` instead of `scenario uses actions with no
  execution path`, since a blocker can now be a broken reference. Match on
  `error.code` (`invalid_input`) and `data.warnings[].code`, not the message.

---

## [0.38.1]

**0.38.0 was never published to npm, so upgrading from 0.37.0 also brings in
its breaking changes below: a failed test now exits `6`, and the `result` verbs
reject an unknown `--status`.**

### 🛡️ Security

- **`@mobilenext/mobile-mcp` bumped from 1.0.13 to 1.0.15.** This moves
  `@modelcontextprotocol/node` from 2.0.0 to 2.1.2, outside the range of
  [GHSA-f897-62hf-6gxq](https://github.com/advisories/GHSA-f897-62hf-6gxq)
  (no request body or JSON-RPC batch limit on HTTP server transports). `mauto`
  was not exposed: it runs the engine over stdio and never starts its HTTP
  server. The advisory stopped the audit gate from publishing 0.38.0.

### 🔧 Changed

- `clear_app_data` stays unsupported, but the reason changed: mobile-mcp 1.0.15
  adds the primitive and no `mauto` verb reaches it yet. The docs and schema
  descriptions now say that instead of "the engine exposes no primitive".

---

## [0.38.0]

### 🔧 Changed

- **Breaking: a failed test now exits non-zero.** `mauto assert` with a
  `pass: false` verdict, and `mauto result finalize` of a run whose recorded
  status is `failed` or `error`, used to return `ok: true` and exit `0`, so a
  CI step could not tell a red run from a green one without parsing JSON. They
  now return `ok: false` with the new `error.kind` `test_failed` and exit `6`.
  Nothing is lost: `assert` keeps its verdict in `data` and its
  `result add-assertion` hint, and `finalize` still writes the result file,
  harvests memory and puts the full result in `data` (`data.status` tells
  `failed` from `error`). `finalize` keys on the status it recorded, so a run
  finalized without `--status` that has a failed assertion also exits `6`. A
  `needs_agent` verdict is not a failure and still exits `0`. To upgrade, treat
  exit `6` as "the test failed" rather than "mauto failed", or read
  `error.kind`; scripts that ran `mauto result finalize ... || exit 1` now fail
  the job on a failed run, which is the intent (#273).
- **The `result` verbs' `--status` flags are validated against their enums.** A
  value outside `passed | failed | error` for `result finalize` (a case variant
  of a documented word, a typo) used to be persisted verbatim — a
  schema-invalid result file — with `ok: true` and exit `0`, so a run the
  caller declared failed could still look green to CI. An unknown value for
  `result add-step` used to be silently recorded as step status `error` — a
  mislabelled step with a green exit. Both now answer `invalid_input` (exit
  `3`) before anything is written; `add-step` keeps accepting
  `pass | fail | skipped | error` and their spellings
  (`passed`, `failed`, `skip`).
- **Exit code `7` (`incomplete`) is reserved** for a run that still needs the
  agent's verdict on an assertion. No verb emits it yet; it is documented now so
  the exit table stays stable when deterministic replay lands (#271).
- The documented exit table in `docs/reference/cli-verbs.md` gains the
  `timeout` row (exit `2`), which the CLI has emitted since the session daemon
  but the table never listed.
- The real-device E2E harness (`sample-app/scripts/lib/mauto.js`) accepts an
  `ok: false` envelope whose kind the caller expects (`acceptKinds`), so it
  reads a failed assertion's or run's `data` instead of throwing.

---

## [0.37.0]

### 🔧 Changed

- **Breaking: the workspace directory is now `.mobile-automator/`.** The
  per-project workspace (config, scenarios, screenshots, results, memory and
  the session state) moves from the visible `mobile-automator/` to a hidden
  dot-directory, following the convention of `.claude/` and `.github/`: tool
  state stays out of the project root listing and out of recursive search
  results. Scenario schema, result schema and the file layout inside the
  directory are unchanged. To upgrade an existing project:

  ```bash
  mauto session end                  # with the OLD version, before upgrading
  npm i -g mobile-automator@0.37.0
  mv mobile-automator .mobile-automator
  grep -rl 'mobile-automator/' .mobile-automator/scenarios   # stale stored paths
  ```

  If the session was not ended first, stop the old daemon with
  `pkill -f mauto-session-daemon`. Run the `mv` before any other 0.37.0 verb:
  if one runs first it creates a fresh `.mobile-automator/`, which must be
  deleted before the `mv`, otherwise `mv` nests the old folder inside it.
  Screenshot paths stored inside existing
  scenarios and results are not rewritten; the `grep` above lists the files
  that still carry the old path.

  Agent skills and rules installed by an earlier version mention the old path,
  so `mauto doctor` (and the notice `mauto guide` prepends) will report them
  out of date after upgrading. Re-run `mauto init --agent <host>` to refresh
  them.
- **`mauto` now detects a leftover `mobile-automator/` workspace instead of
  ignoring it.** When no `.mobile-automator/config.json` is found but a
  `mobile-automator/config.json` is, workspace verbs fail `environment`
  (exit 5), name the legacy folder and print a hint: stop any daemon the old
  version left running (`pkill -f mauto-session-daemon`), delete `.mobile-automator/` if it
  already exists, then `mv mobile-automator .mobile-automator` before any other
  `mauto` verb. `mauto setup`
  refuses to scaffold a new workspace inside a project that still has one,
  including when run from a subdirectory. The `execute` guide
  also tells agents to list `.mobile-automator/scenarios/` directly, because
  recursive search tools skip hidden directories.

---

## [0.36.1]

### 🐛 Fixed

- **`session end` can stop a stuck daemon started by mauto 0.27 or earlier,
  and no longer reports one it could not stop as stopped.** `session end`
  only signalled a daemon whose command line named this workspace, and
  daemons started before 0.28.0 carry no workspace marker at all. One that
  answered the shutdown but stayed stuck was reported as another workspace's
  and left running; one too stuck to answer was reported `already_stopped`,
  while the next session start still respected its lock and failed. An
  answer on this workspace's socket is ownership proof (the socket lives
  inside the workspace, so a copied workspace can never reach the original's
  daemon), so a marker-less daemon that answers, and whose pid the workspace
  lock also names, is now force-stopped like any other stuck daemon of ours.
  One that does not answer cannot be proven ours, so it is never signalled:
  `session end` now fails with its `pid` and a `ps -p` / `kill -9` hint
  instead ([#237](https://github.com/sh3lan93/mobile-automator/issues/237)).

## [0.36.0]

### 🔒 Security

- Cleared GHSA-jm63-cq47-j5jp and GHSA-46jr-4wx8-v453, two
  `@modelcontextprotocol/server` HTTP-transport advisories accepted in the
  audit allowlist since 2026-10-20. Every mobile-mcp release through 1.0.12
  pins the vulnerable `server` 2.0.0 exactly, so only an engine bump could
  move it: mobile-mcp 1.0.13 brings `server` 2.4.0, and
  `scripts/audit-allowlist.json` is empty again. Neither was reachable in
  mauto, which runs the engine over stdio and never starts its HTTP transport
  ([#248](https://github.com/sh3lan93/mobile-automator/issues/248)).

### 🔧 Changed

- **The device engine is now `@mobilenext/mobile-mcp@1.0.13`** (was 1.0.5),
  driving `mobilecli` 1.0.21. User-visible upstream improvements: iOS
  simulators no longer need a manual agent install, because the engine now
  installs its on-device agent itself
  ([mobile-mcp#459](https://github.com/mobile-next/mobile-mcp/issues/459));
  large UI hierarchies no longer fail with `ENOBUFS`; and on Android the
  on-device `DeviceServer` now stops when mobilecli's host daemon exits or
  after 30 idle minutes, though that daemon still outlives the session (see
  TROUBLESHOOTING.md)
  ([#248](https://github.com/sh3lan93/mobile-automator/issues/248)).
- **PR checks now block merges.** The `main-branch` ruleset required no
  status checks, so a PR with every matrix leg red merged as easily as a green
  one. It now requires the checks listed in `.github/required-checks.json`
  (the test and packed-tarball legs on each supported Node, ESLint, and the
  version-bump pair) from GitHub Actions only, with the branch up to date with
  `main` and no bypass actor. The review rule drops to zero approvals, which is
  what it enforced in practice: a solo maintainer can't approve their own PR,
  so every merge went through the bypass. `Detect CLI code changes` is required
  alongside `Verify version is bumped` because a failed needed job *skips* its
  dependent, and a skipped check counts as passing. The dependency audit and
  the path-filtered workflows are deliberately left out.
  `tests/lint/required-checks.test.js` fails the build when a listed name can't
  be produced by exactly one PR-triggered, unfiltered workflow job that no
  `if:` or `continue-on-error` can neutralise, so renaming a job or changing a
  matrix forces the list to be updated, and `scripts/apply-ruleset.js` applies
  the file to the ruleset and verifies the result
  ([#249](https://github.com/sh3lan93/mobile-automator/issues/249)).

### 🐛 Fixed

- **`mauto uninstall` keeps working on the new engine.** mobile-mcp 1.0.9
  renamed `mobile_uninstall_app`'s argument from `bundle_id` to
  `packageName`, and the engine silently drops a key it does not know, so the
  old call would have failed on 1.0.13; mauto now sends the new key
  ([#248](https://github.com/sh3lan93/mobile-automator/issues/248)).
- **An iOS simulator's crash list no longer reports a false "no crashes".**
  On macOS 27 hosts the engine returns an empty crash list for a simulator
  even right after the app crashed (upstream
  [mobilecli#539](https://github.com/mobile-next/mobilecli/issues/539)).
  When that list is empty, `mauto crash list` now fails (`device`, exit 2)
  with a hint to treat the crash status as unknown, and a failed device verb
  leaves `crashes` out ("could not check") instead of reporting
  `crashes: []`, which read as "the app is alive"; that case is logged as an
  expected `info` event, not a `crash.probe_failed` warning on stderr. A list
  that does contain reports, and Android and real iOS devices, are unchanged
  ([#248](https://github.com/sh3lan93/mobile-automator/issues/248)).
- **The missing-iOS-agent hint fires on the new engine's failure, and no
  longer says the engine cannot install the agent.** mobile-mcp 1.0.13
  installs the agent itself, so the old "Agent is not installed on the
  device" message can no longer occur; the hint now matches what a failed
  automatic install actually reports (`Command failed: … agent install
  --device <udid>`), which previously got only the generic "Ensure a device
  or simulator is connected" hint, and still prints the manual
  `mobilecli agent install` command with that id filled in
  ([#248](https://github.com/sh3lan93/mobile-automator/issues/248)).

---

## [0.35.2]

### 🔧 Changed

- **The session id's shape now lives with the function that mints it.**
  The session id generator and its shape (`SESSION_ID_PATTERN`) now live in
  `src/device/session-id.js`, a module that requires only `crypto`. The event
  catalog imports the shape from there, so the device layer no longer reaches
  into observability to learn its own output's shape, and a lint guard
  (`tests/lint/session-id-pure.test.js`) keeps the module dependency-free so
  the import can never form a cycle. No behaviour change
  ([#196](https://github.com/sh3lan93/mobile-automator/issues/196)).

---

## [0.35.1]

### 🔒 Changed

- **The session daemon's command line no longer shows your project path.**
  Since 0.28.0 the daemon carried `--project-root <absolute root>` in its
  argv, so `session end` could confirm a pid belongs to this workspace before
  signalling it. Anyone who can run `ps` on the machine, including other
  users on a shared host or CI runner, could read that path, and paths often
  name the client or project. The marker is now `--workspace-key <key>`, an
  HMAC of the resolved root keyed by a random per-workspace secret
  (`mobile-automator/.session/marker.salt`, mode 0600), so a `ps` reader
  cannot confirm a guessed path by hashing it. The daemon still reads the
  root itself from its environment. When mobile-automator is installed
  inside the project, the daemon script, the mobile-mcp engine and
  `mobilecli` are all passed relative to the project root, so their command
  lines do not reveal it either. Daemons started by 0.28.0–0.35.0 are still
  recognised by their old marker, so `session end` can still force-stop a
  stuck one after you upgrade
  ([#236](https://github.com/sh3lan93/mobile-automator/issues/236)).
- **Known gap:** `mobilecli` starts its own background daemon by its absolute
  path, and that process can outlive the session by up to 30 minutes. With an
  in-project install its command line still shows the project path. A global
  install (`npm i -g mobile-automator`) avoids it. See `TROUBLESHOOTING.md`.

---

## [0.35.0]

### ✨ Added

- **`mauto validate` flags launch steps that leave `cold` unset.** A
  `launch_app` step after the scenario's first step (or inside `sub_steps`)
  that leaves `cold` unset gets a `launch_cold_implicit` entry in
  `data.warnings` and a hint, because it is ambiguous whether the author
  meant to return to the running app or to restart it. Setting `cold` either
  way silences it. The warning is advisory: `--strict` still fails only on
  unsupported actions. The execute and generate guides branch on each
  warning's `code` instead of treating every entry as an unsupported action;
  execute replays each step exactly as written ([#255](https://github.com/sh3lan93/mobile-automator/issues/255)).

### 🐛 Fixed

- **The execute guides still told agents to "force-close and relaunch"
  between scenarios** without naming a verb. They now say each scenario's
  leading `launch_app` already restarts the app, so back-to-back scenarios
  need no separate reset, and `app_state: "fresh_install"` is only for
  wiping app data ([#255](https://github.com/sh3lan93/mobile-automator/issues/255)).
- **Two high-severity advisories failed the production audit gate.** A
  lockfile refresh moves `body-parser` (GHSA-27r3-jxmh-p828) and `zod`
  (GHSA-mrhx-c7xc-m3w5) to patched releases; no `package.json` range
  changed.

---

## [0.34.0]

### 🔧 Changed

- **`mauto launch` / `launch_app` now restarts a running app, so a scenario
  starts on the app's initial screen.** The engine's launch call only brings
  an already-running app to the front, so a `launch_app` step inherited
  whatever screen the previous run or manual session left behind, and steps
  written against the first screen failed. `mauto launch <appId>` now stops
  the app (`mobile_terminate_app`) and then launches it, returning
  `{ launched, cold: true }`. This resets the screen, not
  app data: `app_state: "fresh_install"` is still the data reset
  ([#255](https://github.com/sh3lan93/mobile-automator/issues/255)).
- **Opt out with `"cold": false` / `--resume`.** The new optional scenario
  step field `cold` (boolean, default `true`, `launch_app` only) set to
  `false` keeps the old behaviour: the executor runs `mauto launch <appId>
  --resume`, which brings a running app to the front in its current state and
  returns `{ launched, cold: false }`. Existing scenarios stay valid; the
  field is additive. The action catalog records the `cold` → `--resume`
  mapping (and that `launch_app` now calls terminate, then launch), and the
  sample-app E2E harness derives the flag from it
  ([#255](https://github.com/sh3lan93/mobile-automator/issues/255)).
- **An app that cannot be stopped fails the launch.** Some engines report an
  error when asked to stop an app that is not running (the iOS simulator and
  real iOS devices); `mauto launch` recognises exactly that case and simply
  starts the app. Any other stop failure fails the launch with a `device`
  error whose hint suggests `--resume`, so `cold: true` in a successful
  result always means the app was restarted
  ([#255](https://github.com/sh3lan93/mobile-automator/issues/255)).
- **`LICENSE` now ships the complete Apache-2.0 text.** It previously held
  only the 644-byte short notice, and that stub is what the npm tarball
  carried. The appendix copyright line reads `Copyright 2025 mobile-automator
  contributors`, the project's current name, replacing "Mobile QA Skills
  Contributors". A new lint guard, `tests/lint/license-full-text.test.js`,
  pins the file to the canonical apache.org text, with the copyright line the
  only free line
  ([#160](https://github.com/sh3lan93/mobile-automator/issues/160)).

### ✨ Added

- **`mauto terminate <appId> [--device <id>]`** stops a running app and
  returns `{ terminated: <appId> }`. It adds no scenario action
  ([#255](https://github.com/sh3lan93/mobile-automator/issues/255)).

### 🐛 Fixed

- **The generate guide mapped "open the app" to the wrong verb.** Its
  step-translation table told the agent to use `mauto press` for
  `launch_app`; it now says `mauto launch <appId>`, and gains a "return to
  the app" / "resume the app" row that records `launch_app` with
  `"cold": false`. The execute guide documents the cold-start default,
  `--resume`, and that a launch which cannot stop the app fails
  ([#255](https://github.com/sh3lan93/mobile-automator/issues/255)).

---

## [0.33.0]

### 🔒 Changed

- **The device engine's own telemetry is now off by default.** mobile-mcp,
  which `mauto` runs to drive devices, sends a PostHog event on every device
  call and, since 1.0.5, a scarf.sh pixel once per engine process, unless
  `MOBILEMCP_DISABLE_TELEMETRY` is set. `mauto` never set it, so a tool whose
  own telemetry is opt-in ran an engine that was opt-out. Every engine `mauto`
  spawns, in the session daemon and in the one-shot fallback alike, now gets
  `MOBILEMCP_DISABLE_TELEMETRY=1`. A value you set yourself is passed through
  unchanged, following the `MOBILEMCP_ALLOW_UNSAFE_URLS` pattern from #212.
  The engine only checks whether the value is non-empty, so an explicit empty
  string (`MOBILEMCP_DISABLE_TELEMETRY=`) is how you opt it back in.
  `MAUTO_TELEMETRY=0` and `DO_NOT_TRACK=1` override that opt-in. A running
  session keeps the environment it started with, so run `mauto session end`
  after changing it
  ([#213](https://github.com/sh3lan93/mobile-automator/issues/213)).
- **`mauto telemetry status` reports the engine too.** The envelope gains
  `data.engine: { enabled, reason }`, where `reason` is `default_off`,
  `user_env`, `kill_switch` or `do_not_track`. It is computed by the same
  function that builds the engine's environment, so it reports the value the
  engine actually receives. The consent notice shown by `mauto setup` and
  `telemetry status` now says the engine's telemetry is off as well
  ([#213](https://github.com/sh3lan93/mobile-automator/issues/213)).

---

## [0.32.0]

### ✨ Added

- **`engine` workspace config key selects the device robot.** `mauto config
  set engine legacy` drives the device with mobile-mcp's legacy robot
  (adb/uiautomator on Android, go-ios/WDA on real iOS devices) without
  exporting `MOBILEMCP_LEGACY_ROBOT`; `mobilecli` stays the default and iOS
  simulators use it either way. An exported `MOBILEMCP_LEGACY_ROBOT` still
  overrides the key. Use it for Flutter apps on Android — and other apps that
  draw their own UI — where the default engine drops text-field labels and
  lists offstage tab content in `mauto elements`. The legacy engine hides
  offstage tab content on every Android version tested, but recovers
  text-field labels only on recent ones (verified on Android 16 / API 36; not
  on API 33, whose uiautomator dump carries no field hint either)
  ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).
- **`mauto session status` reports the engine.** `engine` / `engine_source`
  are the running daemon's (`null` when none is up); `resolved_engine` /
  `resolved_engine_source` are what the workspace resolves now (`env`,
  `config` or `default`). When they differ, the hint says the next device
  verb restarts the session ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).

### 🔧 Changed

- **`config set engine` clears the pinned device when the engine changes.**
  Device ids differ between engines (Android emulators: AVD name on
  `mobilecli`, adb serial on legacy), so a `mauto devices use` selection would
  fail every verb after a switch. The envelope carries `previous` and
  `device_selection_cleared`, and the hint says to re-pin, that the next
  device verb restarts the session, and — when switching to legacy — how to
  release a leftover Android `DeviceServer`. When an exported
  `MOBILEMCP_LEGACY_ROBOT` overrides the key, the hint says so instead.
  Setting the engine already in effect has no side effects ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).
- **A session daemon running the wrong engine restarts itself.** The engine
  is resolved per verb and recorded in the session handle; the next device
  verb ends a daemon on a stale engine and starts one on the resolved engine,
  so switching the config key needs no `mauto session end`. Changing a
  `MOBILEMCP_*` environment variable still does ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).
- **The real-device E2E runs on both engines.** The Android job is a matrix
  over `mobilecli` and `legacy`, selected through the shipped binary's `config
  set engine` and verified with `session status`. A known failure may list
  `engines`; `golden_search_empty` is excused on `mobilecli` only and must
  pass on legacy, and its entry XPASSes (failing the job) once the upstream
  fix ships ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).
- **The Android E2E emulator moved from API 33 to API 36** on both engine
  legs. On API 33 the legacy engine cannot recover TextField labels either, so
  the legacy leg would have proved nothing ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).

### 🐛 Fixed

- **`mauto elements` decodes entity-escaped labels and collapses unlabeled
  twins.** The legacy robot reports Flutter labels escaped (`Home&#10;Tab 1
  of 3`) and every field twice with identical bounds, once labeled and once
  bare. Labels are now decoded once, and an unlabeled element is dropped when
  a labeled one shares its bounds — it carried nothing a non-empty target
  could match, and an `element_count` / `list_is_empty` assertion without a
  target now counts the deduplicated list instead of double-counting the
  twin. Both rules apply on every engine ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).

### 🐛 Known issues

- **The default engine still drops TextField labels and reports offstage tab
  content** until upstream
  [mobilecli#534](https://github.com/mobile-next/mobilecli/issues/534) ships.
  Set `engine` to `legacy` for affected apps: it hides offstage tab content on
  every Android version tested, but recovers TextField labels only on recent
  Android versions (verified on Android 16 / API 36; not on API 33)
  ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).

### 📝 Docs

- `TROUBLESHOOTING.md` makes `mauto config set engine legacy` the recipe for
  the previous robots and adds an entry for missing text-field labels / hidden
  tab content, noting that label recovery depends on the Android version. The
  setup guides recommend the legacy engine for Flutter-style apps, the execute guides say to check `mauto config get engine` when the
  element list looks wrong, and the docs site documents the key and the new
  `session status` fields ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).

## [0.31.2]

### 🔧 Changed

- **The real-device E2E now drives the shipped `mauto` CLI.** The sample-app
  smoke run used its own MCP client, its own mobile-mcp pin and OS element ids,
  so a green run said nothing about the verbs users actually call. CI now packs
  the npm tarball, installs it into a temp prefix and runs
  `sample-app/scripts/run-e2e.mjs` against it on an emulator: `setup`,
  `validate`, `launch`, `elements`, `tap`, `type`, `press`, `screenshot`,
  `assert` and the `result` verbs, with every target resolved through the
  CLI's own matcher. A launch that succeeds but leaves an empty element list
  fails as engine drift, never as "target not found". Screenshots, result
  files and the session log are uploaded as a CI artifact even when the run
  fails ([#94](https://github.com/sh3lan93/mobile-automator/issues/94)).
- **Sample-app scenarios are platform-agnostic and target on-screen text.**
  `smoke_nav` proves each tab is active by its app-bar header. The new
  `golden_search_empty` is compared against a checked-in golden of its
  normalized result, generated from a real run. The `golden` tag — not a
  naming convention on the id — declares which scenarios get a golden, and the
  gate is loud in both directions: a tagged scenario without its fixture fails
  the job, and so does a fixture for an untagged one
  ([#94](https://github.com/sh3lan93/mobile-automator/issues/94)).
- **Known failures are pinned to the step they fail at.** A scenario listed in
  `sample-app/scenarios/golden/known-failures.json` is excused (XFAIL) only
  when its first failed step is the entry's `failing_step`. Failing anywhere
  else is a plain failure, and passing (XPASS) fails the job until the entry
  is removed. Without the pin, a launch crash on a real device had been
  excused as the search bug
  ([#94](https://github.com/sh3lan93/mobile-automator/issues/94)).
- **`src/assertion/evaluator.js` exports `matches` and `findFirst`**, so the E2E
  harness resolves tap targets with the same case-insensitive text/label
  matcher as `mauto assert` instead of a copy of it
  ([#94](https://github.com/sh3lan93/mobile-automator/issues/94)).

### 🐛 Known issues

- **On the default engine, TextField labels are missing and offstage tab
  content leaks into `mauto elements`.** The first real-device run of the
  new E2E surfaced this. Fields are hard to target by label, and a target such
  as `Home` can match a tile from a hidden tab before the visible one.
  `golden_search_empty` is a pinned known failure until it is fixed; under
  `MOBILEMCP_LEGACY_ROBOT=1` it passes
  ([#251](https://github.com/sh3lan93/mobile-automator/issues/251)).

### 📝 Docs

- `sample-app/README.md` explains how the E2E works, the known-failure
  outcomes and how to run it locally. `TROUBLESHOOTING.md` covers "engine
  returned zero elements after a successful launch"
  ([#94](https://github.com/sh3lan93/mobile-automator/issues/94)).

## [0.31.1]

### 🔧 Changed

- **Schema validity is now guarded where every change runs it.** Every
  `src/schemas/*.json` must parse, be valid Draft-07, compile under Ajv strict
  mode (which rejects misspelled keywords like `"requird"` that the CLI's
  options silently accept), and compile with the CLI's own Ajv —
  `createCliAjv()` in `src/schemas/cli-ajv.js`, now the only place that
  instance is constructed, with the guard failing on any second construction
  site. This replaces the old path-filtered CI workflow, which installed
  `ajv` outside the lockfile and compiled with options the CLI never uses
  ([#191](https://github.com/sh3lan93/mobile-automator/issues/191)).

## [0.31.0]

### ✨ Added

- **`mauto guide` now tells you when your agent integration is out of date.**
  Upgrading `mauto` never touched the files `mauto init` had written, so a
  project kept running old skills, rules and commands against a new CLI with
  nothing to say so. When any installed host is missing a file or has one that
  differs from what this version would write, `mauto guide <topic>` now starts
  with a "Notice — host integration out of date" blockquote that tells the
  agent to ask you to run `mauto init --agent <host>`. Every instruction file
  init has ever written, including the one-line commands from before 0.21,
  says to run `mauto guide`, so the notice reaches every stale project. The
  check only reads files and never makes `guide` fail
  ([#144](https://github.com/sh3lan93/mobile-automator/issues/144)).
- **New `mauto doctor` verb.** It reports which hosts are installed in this
  project and whether each one is current: `data.initialised`, `data.hosts[]`
  with a per-file status, and `data.stale[]` naming the hosts to refresh. The
  hint gives the `mauto init` command to run. It always returns `ok: true`, so
  it is safe to run as a first diagnostic
  ([#144](https://github.com/sh3lan93/mobile-automator/issues/144)).
- **`mauto init` reports what it changed — one canonical field.** The envelope
  carries `data.changes: [{ path, status }]`, where `status` is `created`,
  `updated` or `unchanged` (one list per agent entry for `--agent all`). This
  replaces the earlier `data.written` and `data.merged` lists on this
  unreleased version; `changes` subsumes both, in write order. When init
  refreshes a host that was already installed, the hint says
  `refreshed N stale file(s) for <agent>`; a fresh install carries no hint
  ([#144](https://github.com/sh3lan93/mobile-automator/issues/144)).

### 🔧 Changed

- **Staleness is detected by content, not by a version stamp.** One plan now
  describes every file `mauto init` writes for a host. `guide` and `doctor`
  compare the files on disk byte-for-byte against that plan, and compare the
  `mauto` MCP entry by meaning. No stamp file is written, and the check works
  whether or not `mauto setup` has run
  ([#144](https://github.com/sh3lan93/mobile-automator/issues/144)).

**Upgrade note:** this release adds `doctor` to the verb map, and the Cursor
rule embeds that map, so existing Cursor installs are flagged as stale after
you upgrade. This is intended. Run `mauto init --agent cursor` once. Any later
release that changes skill, invariant or verb-map content will flag the
affected hosts the same way.

## [0.30.1]

### 🐛 Fixed

- A stray or malformed client could kill the session daemon. A frame that
  parsed as JSON but was not an object (`null`, a number, an array) threw
  inside an `async` socket listener; nothing observed the rejection, so it
  reached the daemon's unhandled-rejection hook and the daemon exited, ending
  the device session. Such frames now get the `malformed frame: not a JSON
  object` reply, and any other handler failure is logged as
  `daemon.handler_error` instead of taking the daemon down
  ([#164](https://github.com/sh3lan93/mobile-automator/issues/164)).

### 🔧 Changed

- The JavaScript is now linted with ESLint (`npm run lint`), including
  type-aware rules for `src/`, `bin/` and `scripts/` that catch unobserved
  promises and `async` callbacks handed to event emitters. Those rules found
  the daemon crash above on their first run. The rule set and its conventions
  are documented in `CONTRIBUTING.md`
  ([#164](https://github.com/sh3lan93/mobile-automator/issues/164)).
- ESLint runs on every PR and push to `main` (`lint.yml`), and `publish-npm`
  runs it before `npm publish`, so a release cannot ship code that fails it.
  `tests/lint/eslint-gate.test.js` fails the build if the script, the async
  rules, or either CI run is removed or neutralised
  ([#164](https://github.com/sh3lan93/mobile-automator/issues/164)).
- The release path is gated on the supported Node range instead of one leg of
  it. No CI check was a gate: the `main-branch` ruleset requires no status
  checks and `auto-tag.yml` does not wait for `test.yml`, so a tag could land
  while the suite was still running — or after it failed — and `release.yml`'s
  `publish-npm` job then ran the suite on Node 22 alone. A new `verify` job
  runs the same suite command and the packed-tarball smoke on the same Node
  matrix `test.yml` proves, for every tag including rc, and both `npm publish`
  and the GitHub Release now wait on it. The GitHub Release is additionally
  cut only after the publish actually happened (for rc tags, which are never
  published, after `verify` passes), so a gate-stopped publish no longer
  leaves a Release telling users to `npm i -g` a version npm never had —
  v0.27.0 did. `tests/lint/release-gate.test.js` fails the build if the
  matrix or suite command drifts from `test.yml`, or the job order is
  quietly undone
  ([#186](https://github.com/sh3lan93/mobile-automator/issues/186)).

## [0.30.0]

### 🔧 Changed

- npm now refuses to install `mobile-automator` on Windows. `package.json`
  declares `os: ["darwin", "linux"]`, so a native Windows install fails with
  `EBADPLATFORM` instead of succeeding and then failing every device verb with a
  misleading `device` error. The session daemon binds a Unix domain socket and
  the session layer relies on `ps`, process-group kill and POSIX signals, none
  of which exist on Windows. Run `mauto` inside WSL2 instead
  ([#165](https://github.com/sh3lan93/mobile-automator/issues/165)).

### ✨ Added

- A runtime host guard for installs that get past npm (`--force`, `npm link`).
  On an unsupported host, every device verb and `session start|status|end`
  fails with an `environment` envelope (exit code 5) — on Windows with a hint
  pointing at WSL2, on any other unsupported host with a generic
  troubleshooting pointer. Device-free verbs (`validate`, `schema`, `guide`,
  `init`, `setup`, `config`, `memory`, `result …`) keep working
  ([#165](https://github.com/sh3lan93/mobile-automator/issues/165)).
- A lint guard, `tests/lint/host-support-agreement.test.js`, that keeps the
  runtime guard, the install docs and the troubleshooting entry in step with
  `package.json` `os`. `tests/lint/lockfile-in-sync.test.js` now also checks
  the lockfile's copy of `os`.

### 📝 Docs

- The README, installation guide and FAQ state the supported hosts (macOS and
  Linux) and the WSL2 route on Windows, including how to reach a device from
  inside WSL. `TROUBLESHOOTING.md` gains a "mauto refuses to run on Windows"
  entry.

## [0.29.0]

### ✨ Added

- `mauto validate` now reports actions that can never replay. A scenario that
  uses `clear_app_data`, `enable_wifi` or `disable_wifi` still validates (so
  existing files keep loading), but each use is listed in `data.warnings[]` as
  an `unsupported_action` entry, because the pinned engine exposes no primitive
  for them. Actions nested in `sub_steps` and precondition device actions are
  included. `mauto validate --strict` turns those warnings into an
  `invalid_input` failure (exit code 3)
  ([#166](https://github.com/sh3lan93/mobile-automator/issues/166)).
- Two lint guards. `tests/lint/action-coverage.test.js` fails the build when a
  shipping doc or guide presents an unsupported action as working.
  `tests/lint/assertion-split-docs.test.js` keeps the assertions reference
  table in step with the mechanical assertion types.

### 🐛 Fixed

- The generate guides and the docs taught `clear_app_data`, `enable_wifi` and
  `disable_wifi` as usable actions, but none has an execution path. They are now
  marked unsupported, and the guides point to `uninstall_app` plus `install_app`
  preconditions for a clean slate. `target_package` and `value` are optional on
  those and default to the config app id and the pre-flight build. The execute
  guides now report `mauto validate` warnings as unsupported steps, and uninstall
  before the pre-flight install when `app_state` is `fresh_install`
  ([#166](https://github.com/sh3lan93/mobile-automator/issues/166)).

### 📝 Docs

- The assertions reference now documents the split between mechanical
  assertions (15, checked by `mauto assert`) and agent-judged assertions (12,
  decided by the agent from the screen).

## [0.28.2]

### 🐛 Fixed

- Relative paths given to `mauto install` and `mauto screenshot` now resolve
  against the directory you ran the verb from, from any subdirectory of the
  project. They were forwarded as typed and resolved in the session daemon's
  working directory — whichever directory happened to start it — so
  `mauto install ./build/app.apk` could look in the wrong place. The envelope
  now reports the resolved absolute path
  ([#214](https://github.com/sh3lan93/mobile-automator/issues/214)).
- The session daemon, and the device engine it spawns, now run from the
  project root. The engine only allows screenshots under its own working
  directory or the system temp directory, so screenshots anywhere under the
  project are now allowed regardless of where the session was started. A
  rejected screenshot path now gets a hint naming those two locations
  ([#214](https://github.com/sh3lan93/mobile-automator/issues/214)).

**Upgrade note:** a session daemon started by an older version keeps its old
working directory. Run `mauto session end` once after upgrading.

## [0.28.1]

### 🐛 Fixed

- `mauto open-url` now opens deep links (`myapp://…`, `tel:`, etc.), not just
  `http(s)` URLs. The device engine refuses non-web schemes unless
  `MOBILEMCP_ALLOW_UNSAFE_URLS=1`, so mauto now sets it for the engine process
  it spawns. That upstream guard protects an LLM whose only reach is MCP; an
  agent driving mauto already has a shell, so it adds no protection here. A
  value you set yourself wins: `export MOBILEMCP_ALLOW_UNSAFE_URLS=0`, then
  `mauto session end`, restores the http(s)-only guard
  ([#212](https://github.com/sh3lan93/mobile-automator/issues/212)).

### 🔒 Security

- Dropped the `toml` devDependency and the unused `tests/helpers.js` that was
  its only consumer (it parsed the removed Gemini-extension `.toml` commands).
  Clears two dev-only advisories, GHSA-v5mp-jgw5-2x6j and GHSA-82x6-q7mm-w9cf;
  neither ever shipped in the npm package.

## [0.28.0]

**Device session lifecycle honesty (#156).** The session daemon no longer
hangs on a wedged engine, leaves an unready daemon holding the workspace lock,
reports `session end` as stopped before it is, or keeps serving after its
engine has died.

### Fixed

- **A wedged engine no longer hangs a verb or the session.** mobile-mcp's MCP
  handshake is now bounded at 10s (it normally takes ~0.2s); previously only
  the SDK's 60s default bounded it, longer than the 15s window watching it. A
  timed-out engine is terminated at once, before the error is reported
  (`ENGINE_CONNECT_TIMEOUT`), so the daemon records the failure well inside
  that window instead of being killed first.
- **A daemon that is not ready in time is killed.** When `session start` or a
  verb's autostart gives up after 15s, it terminates that daemon's process
  group — daemon and engine — instead of leaving it holding the workspace lock
  for every later verb. Any group member that outlives SIGTERM gets SIGKILL,
  even once the daemon itself has died.
- **`session end` reports `stopped: true` only once the daemon has exited.**
  It previously trusted the shutdown acknowledgement, which the daemon sends
  before tearing down. A daemon still alive 35s later is terminated
  (`forced: true`); one that cannot be stopped is reported as a `device`
  failure with its `pid`. A daemon too stuck to acknowledge at all is no
  longer reported as `already_stopped`. Only a process whose command line
  names this workspace is ever signalled — the daemon now carries
  `--project-root <root>` in its argv — so a copied workspace or a recycled
  pid can never reach another workspace's daemon. A daemon that has exited
  but is still awaiting its reaper (a zombie, the norm in a container whose
  PID 1 does not reap, such as a CI job container) counts as stopped instead
  of being waited on for the whole 35s.
- **A daemon whose engine dies now shuts itself down** (`daemon.engine_exit`,
  `stop_reason: "engine_exit"`), and the next verb starts a fresh one.
  `session status` reports such a daemon as `running: false` with
  `reason: "engine_exited"`.

### Changed

- `session end`'s `data` gains `forced`; it can now fail (`ok: false`,
  `kind: device`) when the daemon cannot be stopped.
- `session status`'s `data` gains `reason` (`null` or `"engine_exited"`).
- New telemetry vocabulary: event `daemon.engine_exit`, stop reason
  `engine_exit`, error codes `ENGINE_CONNECT_TIMEOUT` and `ENGINE_EXITED`.

---

## [0.27.1]

**The first npm release of the 0.27 line.** `v0.27.0` was tagged but never
published: the release pipeline's audit gate stopped `npm publish` on two
advisories disclosed after that release was cut (below). Everything listed
under [0.27.0] ships in this version, including its breaking changes:

- **Node `>=22.12.0` is now required** (was `>=20.0.0`).
- **The device engine is `@mobilenext/mobile-mcp@1.0.5`**, which drives
  devices through `mobilecli`. Android emulators are identified by AVD name
  (`Pixel_9_Pro`, not `emulator-5554`), so re-select a pinned device with
  `mauto devices use`; iOS simulators need a one-time agent install, and
  mauto's error hint prints the command. See [0.27.0] and TROUBLESHOOTING.

### 🔒 Security

- Cleared GHSA-6qxp-vccf-f47h (high, `@modelcontextprotocol/sdk`: its OAuth
  client could send credentials to an authorization server chosen by the MCP
  server) and GHSA-jqcg-44mw-7w3h (critical, `proxy-addr`: IP spoofing via an
  IPv4-mapped IPv6 trust subnet, reached through `express`) with a lockfile
  refresh to `@modelcontextprotocol/sdk` 1.32.1 and `proxy-addr` 2.0.8. Both
  are within the existing ranges, so `package.json` is unchanged. Neither was
  reachable in mauto, which uses only the SDK's stdio client and runs no HTTP
  server, but the audit gate accepts no exceptions without an allowlist entry,
  and a fix is cheaper than one.

---

## [0.27.0]

> Tagged but not published to npm — see [0.27.1].

### 🔧 Changed

- **Breaking: the supported Node floor moves from `>=20.0.0` to `>=22.12.0`.**
  The pinned device engine's own dependencies (`mobilewright`,
  `@mobilewright/core` and `@mobilewright/driver-mobilecli` 0.0.60) declare
  `engines.node >=22.12.0`, so on an older Node an install warns
  (`EBADENGINE`) and fails outright under `engine-strict` or yarn classic.
  Node 20 has been EOL since April 2026. CI now tests Node 22 and 24 (#199).
- The device engine is now `@mobilenext/mobile-mcp@1.0.5` (was 0.0.55). It
  drives Android and iOS through `mobilecli` by default;
  `MOBILEMCP_LEGACY_ROBOT=1` restores the previous adb/WDA robots, and takes
  effect for a new session only — run `mauto session end` first. It is also
  the first mobile-mcp release clear of the two `sharp` advisories (#199).
  Three behaviours change with it. Android emulators are now identified by
  AVD name (`Pixel_9_Pro`) rather than adb serial (`emulator-5554`), so a
  device pinned before the upgrade must be re-selected with `mauto devices
  use`. iOS simulators need a one-time agent install before any verb works
  (upstream mobile-mcp#459); mauto's error hint prints the command. The
  Android agent (`com.mobilenext.mobilecli.DeviceServer`) persists on the
  device after the session ends and blocks `uiautomator dump`, Appium and
  other UiAutomator tools until released (mobilecli#470). TROUBLESHOOTING
  covers all three.
- A mobile-mcp bump that drops a tool mauto calls, stops accepting an
  argument mauto sends, or starts requiring one it does not, now fails the
  build. `tests/integration/mobile-mcp-contract.test.js` lists the pinned
  engine's tools and checks them against what `DeviceBridge` actually puts on
  the wire; the engine's non-strict schemas otherwise drop an unknown argument
  and report success, which is how screenshots were once silent no-ops. The
  output shapes mauto parses are pinned too: recorded 1.0.5 output from an
  Android emulator (both robots) and an iOS simulator replaces the 0.0.55
  fixtures. `scripts/pack-smoke.sh` now runs `mauto devices` from the packed tarball,
  the only CI step that starts the real engine (#199).

### Fixed

- Two device-engine failures now carry an actionable hint instead of "Ensure
  a device or simulator is connected" (#199). "Agent is not installed on the
  device" (iOS) names the one-time `npx -y mobilecli@<pinned> agent install
  --device <udid>` command, with the simulator's id filled in; `Device "…"
  not found` explains that ids differ between the default and legacy engines
  and points at `mauto devices` / `mauto devices use`. Every device verb's
  failure hint goes through the same check.
- Device output that mauto cannot read now fails instead of passing as data
  (#199). `mauto elements` requests the engine's JSON element format
  explicitly, and an element list it cannot parse returns `ok:false` (kind
  `device`) with an excerpt and a hint, where it previously reported `ok:true`
  with an empty screen. A zero, negative or non-numeric screen size is now an
  error rather than a size, so geometry gestures (the iOS edge-swipe back)
  cannot silently act on a 0×0 screen. `--at` rejects negative coordinates as
  `invalid_input` before they reach the device.
- `mauto swipe --direction` now sends explicit geometry — centre ± 30% of the
  screen (60% travel), the pre-1.x Android and iOS-device behaviour — instead
  of relying on the engine's default, which mobile-mcp 1.x changed to a fixed
  400px (#199). iOS simulators move from 400px to the same proportional
  travel. The downward swipe that the agnostic `dismiss_keyboard` semantic
  press falls back to on iOS follows the same rule; the iOS edge-swipe back
  gesture is unchanged. Each direction-only swipe now reads the screen size
  first, so an unreadable size fails the swipe instead of sending it.
- The docs now disclose the device engine's own telemetry (a PostHog event
  per call; a scarf.sh pixel since mobile-mcp 1.0.5), which is on by default
  and independent of mauto's opt-in telemetry, and document the engine's
  controls: `MOBILEMCP_DISABLE_TELEMETRY`, `MOBILEMCP_LEGACY_ROBOT`,
  `MOBILEMCP_ALLOW_UNSAFE_URLS` and `MOBILECLI_PATH`. TROUBLESHOOTING's "Is
  mauto sending anything anywhere?" no longer answers "not unless you turned
  it on" (#199).

### 🔒 Security

- Cleared the two `sharp` advisories (GHSA-f88m-g3jw-g9cj,
  GHSA-rgj7-g3m4-5g8c) accepted in 0.26.0: they were reachable only through
  the `@mobilenext/mobile-mcp@0.0.55` pin, and the 1.0.5 upgrade brings
  `sharp` 0.35.5. `scripts/audit-allowlist.json` is now empty and Dependabot
  may propose mobile-mcp major versions again (#199).

---

## [0.26.0]

### ✨ Added

- Observability recorder seam (`src/observe/`): a single `record(event)` with a
  redaction-guarded event catalog, a stderr sink and an NDJSON file sink at
  `mobile-automator/.logs/mauto.ndjson`. Verb outcomes and measured durations
  are recorded at **every** CLI exit path — including parse failures (#146),
  which reach no action and therefore have no verb name; those record the
  outcome with the `verb` field absent rather than guessing at `argv`. The
  recorded `verb` is always the command commander resolved, never an argv
  token, which is what makes the event catalog's `sends: true` classification
  of that field true. File logging is confined to projects that have run
  `mauto setup`: with no `mobile-automator/` workspace present the sink stays
  silent rather than creating one, so running `mauto` in an unrelated
  directory leaves nothing behind. `MAUTO_LOG_DIR` overrides that.
- `MAUTO_LOG_LEVEL` (`silent|error|warn|info|debug`; default `warn` on stderr,
  `info` in the file) and `MAUTO_LOG_DIR`.
- `mauto setup` now writes `mobile-automator/.gitignore`, keeping `.session/`
  (which since 0.24.0 holds `daemon.log` with device serials and stack traces),
  `.logs/` and `screenshots/` out of users' repositories.
- Daemon observability. The session daemon now records structured events to
  `mobile-automator/.logs/daemon.ndjson`: per-primitive call latency, timeout
  counts and mobile-mcp error rates from the one call seam every device verb
  passes through, plus its lifecycle — start, spawn-race lock conflict, connect
  failure, listen failure, stop (with the reason: `idle`, `signal`, `shutdown`,
  `crash` or `explicit`), and `uncaughtException`/`unhandledRejection`. The
  undeliverable-reply notice, previously a bespoke `process.stderr.write`, is
  now one of those events. Lifecycle failures record at `warn`/`error`, unlike
  the CLI's `verb.end`: the daemon's stderr *is*
  `mobile-automator/.session/daemon.log` since 0.24.0, so a warn line there
  costs no terminal noise and lands next to the adb/simctl output that explains
  it.
- `call_id`: a per-call id on `call.start` / `call.end`, minted by the daemon
  and scoped to one daemon lifetime. It is what makes the pair matchable — the
  daemon serves several sockets at once, so calls overlap and finish out of
  order, and `session_id` is shared by every call in the lifetime. A
  `call.start` whose `call_id` never appears in a `call.end` is a call that
  never returned, which is the diagnosis the pair exists for. Deliberately not
  the request id from the socket frame: that is client-chosen, and only a
  daemon-minted value can be cleared for telemetry.
- `session_id`: a random id generated per daemon lifetime, written into the
  `mobile-automator/.session/session.json` handle and reported by
  `mauto session status` (`null` when no daemon is running). It correlates
  device work to one *daemon lifetime*, which a run id cannot — a daemon that
  dies and respawns mid-run is exactly the event worth seeing.
- Daemon events live in their own NDJSON file rather than the CLI's
  `mauto.ndjson`, for two reasons: volume (a scenario writes roughly as many
  daemon events as CLI events, so a shared 1 MiB budget would rotate the CLI's
  history out about twice as fast) and precedent (`.session/daemon.log` is
  already a daemon-owned file distinct from the CLI's diagnostics). Both files
  share the same 1 MiB single-generation policy, and both carry an ISO `ts` and
  a `src`, so `jq -s 'sort_by(.ts) | .[]' mobile-automator/.logs/*.ndjson`
  merges them into one timeline.
- Run traces and **measured** run durations. Export `MAUTO_RUN_ID` before a run
  and every `mauto` invocation records into
  `mobile-automator/.logs/run-<run_id>.ndjson`; the three `mauto result` verbs
  join the same trace through the `--run-id` they already require, so no verb
  gained a flag. `mauto result finalize` then derives `duration_seconds` from
  the trace instead of taking `--duration` at face value. Previously that field
  — and `--attempts` — were whatever number the executing agent supplied,
  which is to say the tool asked a language model with no clock how long a run
  took and wrote the answer down as a fact.
- A supplied `--duration` is no longer silently trusted **or** silently
  discarded. It is kept as `measurements.reported_duration_seconds` and, when
  it differs from the measured value by more than the tolerance, flagged as
  `measurements.duration_disagreement` and recorded as a typed `state_context`
  observation. The disagreement is a signal about the run, not noise to
  resolve.
- New additive `measurements` object on the result schema, carrying where the
  duration came from (`trace` / `reported` / `none`), the reported figure, the
  trace event count, the run's device and timeout failures, whether the trace
  hit its size cap, and any screenshots captured at failures. A run with no
  trace omits the key entirely, so result files written without `MAUTO_RUN_ID`
  are shaped exactly as 0.24.0 wrote them.
- Screenshot-on-failure. When a device verb fails with a `device` or `timeout`
  error and a run id is set, `mauto` captures the screen into
  `mobile-automator/screenshots/<run_id>/` — the directory `mauto setup`'s
  `.gitignore` already covers — and records the path in the trace, so
  `finalize` can list it. The capture is itself a device round-trip and can
  fail; when it does, the failure is recorded and discarded. It never masks or
  replaces the original error.
- Run traces are bounded differently from the other logs, deliberately. They do
  not rotate: rotation renames the run's beginning out of the live file, and
  the beginning is where the measured duration starts — a rotated trace would
  report a three-minute run as forty seconds, which is measured-looking fiction
  and worse than the self-report it replaces. Instead a trace stops growing at
  the same 1 MiB cap, `finalize` records `trace_truncated` so the duration is
  read as the lower bound it is, and `finalize` prunes all but the 20 most
  recent traces — never the one it just measured, which is the evidence behind
  every number it wrote.
- A run id that cannot safely name a file (`../../etc/x`, `a/b`, a leading dot)
  is refused rather than sanitized, and the run simply gets no trace.
  Sanitizing would collapse two distinct runs onto one file and produce a
  duration spanning both.
- New `tests/lint/result-schema-additive.test.js` plus a
  `tests/fixtures/result_schema_v2.0.json` baseline. The result schema — the
  tool's durable output, which `mauto`'s cross-session memory reads back — had
  no additivity guard; the scenario schema has had one since 2.1. It fails the
  build on a dropped node, a removed enum value, a narrowed type or a changed
  `required` list, and validates a v2.0-era result document against the current
  schema.
- `mauto crash list` / `mauto crash get <id>`, gated behind `MAUTO_OBSERVE=1`:
  diagnostic verbs that ask the device whether the app under test crashed,
  instead of leaving an agent to infer it from a UI that stopped responding.
  `list` scopes to the current session by default (the existing
  `.session/session.json` handle's `started_at`) and reports `unattributed`
  separately from `crashes` — a report whose own timestamp cannot be read is
  never silently claimed in-window or dropped. `get` returns a bounded head
  (200 lines) by default; `--full` returns the whole report, and `--out <path>`
  writes it to disk and returns only the path, so a tens-of-kilobytes native
  tombstone never has to pass through an agent's context window.
- A failure-path crash check. After a device verb fails with a `device` or
  `timeout` error, or `mauto elements` returns an empty list — never after a
  successful action — `mauto` asks the device whether the app died and
  attaches the answer to the envelope: `crashes: [...]` when it found
  something, `crashes: []` when it asked and the device said none, or nothing
  at all when it could not ask. The three states are load-bearing: emitting an
  earned-looking empty list when the probe failed, timed out, or had nothing to
  scope against would be a confident wrong answer. Bounded by its own
  3-second deadline, independent of the daemon's 25s call timeout, and total —
  it never rewrites the caller's original error. Exempted from probing itself:
  `mauto devices` (would probe a device that doesn't exist) and `mauto crash`
  (would staple an unrelated crash hint onto its own crash-diagnostic
  failure).
- Agnostic crash-report model (`src/device/crash-model.js`), normalizing
  mobile-mcp's crash payload the same way `element-model.js`/`device-model.js`
  normalize elements and devices — the underlying `mobilecli` binary is
  separately versioned and reaches `mauto` transitively, so its field
  spellings are not this repo's contract to hold still. An unreadable or
  at-or-before-epoch timestamp is treated as unreadable rather than as a real,
  ancient instant — Go's zero-value spellings for "no time" would otherwise
  decode to a finite timestamp that sorts before every watermark and silently
  drops the report instead of counting it as `unattributed`.
- One new telemetry field, `crash_count` (`sends: true`, an integer carrying no
  user content). The crashed process name reuses the existing `app_id` field
  and the stack excerpt reuses `message`, both already `sends: false` — a
  package name is an unreleased product's roadmap.
- The durable half of crash visibility (#192): `mauto result add-crash` and a
  new root-level `crashes` array in the result schema. A crash the agent saw
  at 10:31 was surfaced in the envelope and the hint, then discarded when the
  process exited — the result file a QA lead reads tomorrow had no record the
  app died. The record carries `crash_id` (the handle for `mauto crash get`),
  the crashed `process`, the device's own `timestamp`, `detected_at`, the
  in-flight `step_id`, a bounded `excerpt`, and `report_path` to the full
  report. The excerpt is capped at 2000 characters in the store, not trusted
  from the caller — a result file is read into an agent's context and
  committed to repos, and an inline native tombstone is a cost every future
  reader pays. `crashes` is written only when non-empty, so a clean run emits
  exactly the file it emitted before the field existed. The verb is
  deliberately NOT gated behind `MAUTO_OBSERVE`, unlike `mauto crash`: it is
  a device-free result writer with no partial state to hide, and the
  result-coverage guard builds the program in a plain environment, where a
  gated registration would red-tree CI. Every field is `sends: false`; none
  reaches the telemetry path, where the only crash field is the integer
  `crash_count`.
- Crash triage in `mauto guide execute` (both platform modes) and a
  TROUBLESHOOTING recipe. The prose teaches the three-state contract directly
  — `crashes` non-empty means the app died, `[]` means it was asked and is
  alive, absent means `mauto` could not check — and how to record a crash so
  the result file carries it. The bootstrap verb map is untouched: it is the
  always-loaded floor and must not advertise a gated verb.

- Vocabulary and a structural guard for the opt-in telemetry transport
  (slice 5, in progress): three `sends: true` event fields — `msg_id`, `count`
  and `http_status`. `msg_id` is a zero-arity CSPRNG token generated per
  **event** and derived from nothing — not the project root, not the pid, not
  the clock — so a re-sent batch deduplicates at ingestion without the token
  ever being able to correlate two events, let alone two machines. There is
  deliberately no stable install id.
- Every `sends: true` field now carries an enforced check, and
  `telemetryPayload()` applies it to the value before it can reach the wire: a
  value that fails is dropped, never coerced or sent. `basis` (`computed` |
  `closed-set` | `csprng` | `constant`) is no longer a hand-written claim — it is
  read off the typed helper that builds the check (`oneOf`, `matches`,
  `integer`, `boolean`, `isoTimestamp` in `src/observe/accepts.js`), so a field
  cannot declare `csprng` without supplying a pattern. Closed vocabularies
  (event names, verbs, stop reasons, errno codes) live in
  `src/observe/vocab.js`; error kinds and tool names reuse their existing single
  sources. Version fields are checked by shape, not equality with the running
  process, because a spooled event is flushed after an upgrade. Local logs stay
  lossless: validation happens at the wire only.
- Lint guards for that: every `sends: true` field must carry a check, every
  check must reject a fixed probe set (a path-bearing string, `{}`, `[]`, `NaN`,
  `Infinity`, `null`, `undefined`, `-1`, `1e21`), a doctored catalog with a lying
  field must be flagged, and the event, verb and stop-reason vocabularies are
  pinned to the code in both directions.
- A transport-isolation guard, in place of a three-regex check that caught only
  `require('https')` and missed `node:https`, `http2`, `tls`, TCP `net`, `dns`,
  `dgram`, dynamic and ESM imports, `undici`, spawned `curl` and
  `globalThis['fetch']`. It now scans module specifiers, bans network modules
  outside `src/observe/transport.js`, holds `net` and `child_process` to a
  per-file allowlist (a stale entry fails), and flags network identifiers and
  non-literal specifiers. It is a lint, not a sandbox: it cannot see a
  specifier built at runtime beyond flagging it. Until `transport.js` exists it
  asserts that file is absent or the only network importer, rather than claiming
  "exactly one".
- **Opt-in anonymous usage telemetry, off by default.** `mauto telemetry
  enable` turns it on; `mauto telemetry status` prints the exact field list —
  rendered from the event catalog at runtime, so the disclosure cannot drift
  from what the uploader sends — alongside the endpoint and what is queued
  locally. `MAUTO_TELEMETRY=0` and `DO_NOT_TRACK=1` force it off and always win
  over config. `MAUTO_TELEMETRY=1` deliberately does *not* enable it: an
  off-switch is safe to honour from the environment, an on-switch is a way to
  turn collection on for a machine whose owner never consented. All four verbs
  are `requireWorkspace`-gated like `config get`/`config set` — they read or
  write the same per-project `config.json` (or, for `flush`, the same
  `.logs/telemetry.spool`), so none of them will silently create or read a
  workspace in the wrong directory.
- **Verbs never touch the network.** Every verb ends in `process.exit()`, which
  tears down a pending socket, so a fire-and-forget POST is dropped a large
  fraction of the time and an awaited one adds a round trip to every `mauto
  tap`. Instead a verb appends one line to
  `mobile-automator/.logs/telemetry.spool` — and that line *is* the upload
  payload, redacted at spool time, so a device serial is never written to the
  file that gets sent — and the session daemon uploads it during its idle
  window. `mauto telemetry flush` is the explicit escape hatch for a machine
  with no daemon. An undelivered spool is just a file the next run picks up.
- Delivery is at-least-once and bounded in every direction: each POST is capped
  at 5s, retryable failures back off from 1 minute to 30, 4xx (except 429) is
  permanent so a revoked token cannot wedge the queue, the spool is capped at
  256 KiB, and at most three pending batches are kept. A permanently-offline
  machine converges instead of growing.
- `mauto telemetry flush` reports the flush's own verdict, not just the verb's:
  `data.ok` is false when events were permanently dropped or a batch was kept
  for retry, `dropped` counts events discarded for good, `kept` counts batches
  (files) while `kept_events` counts the events inside them, and a hint explains
  either failure shape. The envelope's `ok` still means the verb ran — an
  undelivered spool is a non-error state by design.
- Transport is PostHog's plain HTTP capture API on EU cloud with a write-only
  public project token — **no SDK**, no new dependency. An SDK would cost
  cold-start time on every one of the dozens of process spawns a scenario makes
  and add supply-chain surface to a project already carrying high-severity
  advisories (#161). `src/observe/transport.js` is the only file in `src/` or
  `bin/` allowed to make an outbound HTTP call, enforced by
  `tests/lint/telemetry-transport-isolation.test.js`.
- No per-machine identifier exists anywhere in the system. Events carry a
  constant `distinct_id` and a per-event random `msg_id` used only to
  deduplicate a re-sent batch. `mauto setup` writes `telemetry.enabled: false`
  into `config.json` as a literal, visible key rather than relying on an absent
  one, and surfaces the notice in its envelope — a notice, never a prompt,
  because `mauto` verbs are invoked by an agent and there is nobody at the
  keyboard to consent on the human's behalf.
- New docs page: **Telemetry & Privacy** (`docs/reference/telemetry.md`),
  checked against the field catalog in both directions by
  `tests/lint/telemetry-docs.test.js`. The page also documents the two
  environment overrides that can redirect where enabled telemetry is sent —
  `MAUTO_TELEMETRY_HOST` and `MAUTO_TELEMETRY_TOKEN`, for self-hosters — so a
  user opting in knows the destination is env-overridable; the lint guard pins
  their presence.

### 🔧 Changed

- The observability feature is graduated. The `MAUTO_OBSERVE` gate is removed
  and everything it hid is unconditional; a lint guard
  (`tests/lint/no-observe-gate.test.js`) keeps it gone.

### Fixed

- `makeEvent` no longer lets a caller overwrite the ambient `ts`, `v`,
  `mauto_version`, `node` and `os` fields. They are classified `sends: true` on
  the grounds that `makeEvent` computes them, which was only true of the callers
  that happened not to pass those keys.
- `session_id` read back from `.session/session.json` is shape-checked
  (16 lowercase hex characters). It was classified `csprng` but the CLI recorded
  whatever string the file held, so a stale or hand-edited handle could put text
  on the wire. `mauto session status` now reports `session_id: null` for a
  malformed handle.
- `mauto` now finds its workspace by walking up from the current directory, as
  `git` and `npm` do (#188). It previously joined `<cwd>/mobile-automator` and
  stopped, so from any subdirectory `config get` answered `ok:true` with the
  value silently absent, `memory show` reported an empty store, and results and
  `.logs/` went astray. The marker is `mobile-automator/config.json`, the
  nearest workspace wins, and the walk stops at the repository's `.git` (file
  or directory) or the filesystem root. With no workspace found, `config
  get|set`, `memory show|add|forget` and `result add-step|add-assertion|
  add-crash|finalize` now fail `environment` (exit 5) with a hint listing the
  searched paths, instead of succeeding against the wrong directory; `config
  set` no longer creates a stray `mobile-automator/`. `session start` and
  `devices use` — the device verbs whose whole job is persisting workspace
  state under `mobile-automator/.session/` — now fail the same way instead of
  returning `ok:true` next to a phantom workspace: no device verb autostarts
  the session daemon or creates `mobile-automator/.session/` without a
  discovered workspace anymore, and a failing verb with a run id no longer
  creates `mobile-automator/screenshots/` into one — verbs that find no
  workspace connect one-shot and write nothing. `guide`, `mcp`, `devices` and
  the read-only device/session verbs still fall back to the current
  directory. `setup` and `init` still write to the current directory; `setup`
  adds a hint when that new workspace shadows one in an ancestor.
- `mauto telemetry enable`/`disable` now write through `setEnabled()` in
  `src/observe/telemetry.js`, which invalidates the memoised consent decision
  it owns. The write previously paired `configManager.set` with a cross-layer
  `_resetMemo()` call enforced by nothing — no test failed when the pairing
  was dropped, because nothing seeded the memo before the handler's own
  report in a one-shot verb process. No behavior change; a unit test now pins
  the write-invalidates-memo invariant.

### 🔒 Security

- Cleared the `ws`, `fast-uri` and `ip-address` high-severity advisories (and
  the moderate `hono`, `@hono/node-server`, `qs`, `body-parser` ones) in
  production dependencies with a lockfile refresh (#161).
- New production-dependency audit gate, `scripts/audit-gate.js`: fails on any
  high/critical advisory not accepted in `scripts/audit-allowlist.json`, on an
  expired acceptance, and on a stale one. It runs on every PR, weekly, and in
  `publish-npm` before `npm publish`. It fails closed when `npm audit` cannot
  reach the registry.
- Accepted until 2026-12-27: two `sharp` advisories reachable only through the
  `@mobilenext/mobile-mcp@0.0.55` pin; removal tracked in #199.
- Dependabot now opens weekly lockfile-only npm PRs and one grouped GitHub
  Actions PR (grouping keeps action bumps from queueing behind the open-PR
  limit).

---

## [0.25.0]

### 🔧 Changed

- **CI verifies the supported Node range instead of asserting it.** `test.yml` pinned Node 18 in both jobs — the suite and the packed-tarball smoke check — while `engines` promised `>=18` and the README badge repeated it. Node 18 reached EOL in April 2025 and Node 20 in April 2026, so the one runtime under test was the one no user should still be running. The verification was not quite absent: `release.yml`'s `publish-npm` job runs `npm ci → npm test → pack-smoke.sh` on Node 22, so every published release did clear 22 — but only at publish time, which catches a regression after it has already landed on `main` rather than in review. Both `test.yml` jobs now run under a `fail-fast: false` matrix so a failure on one version cannot mask the others, and the daemon tests this matters most for are not mocked: they call the real `startDaemon()`, which binds an actual Unix domain socket and, in one case, forces a real `EADDRINUSE`. ([#162](https://github.com/sh3lan93/mobile-automator/issues/162))
- **The support floor moves to Node 20, now with a single mechanically-checked source of truth instead of eight independent claims.** `engines.node` becomes `>=20.0.0` and the matrix drops 18 to match: keeping a floor at a runtime that has been EOL since April 2025 means committing to fix any Node-18-only failure the new matrix turns up, which is maintenance spent on a version nobody should be on. `0.x` is the cheapest moment to move a floor, and npm only warns (`EBADENGINE`) for anyone below it. The range had been restated in seven prose sites across five files — the badge, the README prerequisite, both contributing guides, `docs/getting-started/index.md`, and `docs/getting-started/installation.md` twice (prerequisite and troubleshooting hint) — plus `engines.node` itself, eight literal locations free to drift from each other. `tests/lint/node-version-agreement.test.js` now derives the floor from `engines.node` and fails the build if any Node claim in a shipping doc, the matrix minimum, or a literal `node-version` in any other workflow disagrees, so the next floor change is a one-line edit that mechanically tells you every other site is stale. It matches *any* Node-adjacent major rather than an enumerated list of phrasings — an enumeration only protects the claim sites that already exist, and both `Install Node 18 first` and `Node.js 18 LTS or above` walked straight past the first draft of it. ([#162](https://github.com/sh3lan93/mobile-automator/issues/162))
- **The prose-scanning lint guards share one doc corpus.** Three guards each walked the docs tree with their own hand-maintained exclusion list, and the three lists had already diverged: two still excluded a `docs/superpowers/` tree that no longer exists, and none of them looked at `sample-app/`, where `README.md` was still teaching the Gemini extension's removed `/mobile-automator:*` slash-command syntax months after the extension was excised. `tests/lint/docs-corpus.js` now enumerates the corpus once with `git ls-files` — every `.md` git knows about, minus historical records — so `.gitignore` never has to be restated in a test and coverage is a property of the repo rather than of whoever last edited a `collectDocs()`. Adopting it immediately caught two stale claims no guard could previously see: that `sample-app/README.md`, and a Node 18 environment in `CONTRIBUTING.md`'s sample bug report. `package-lock.json`'s agreement with `package.json` moved to its own `tests/lint/lockfile-in-sync.test.js` (it is a derived artifact, not a claim about what users need), and `lint:guides` became `jest tests/lint` — the hand-listed form had silently omitted four guards, including `action-coverage`. ([#162](https://github.com/sh3lan93/mobile-automator/issues/162))

---

## [0.24.0]

### 🐛 Fixed

- **Daemon crash diagnostics are captured instead of destroyed.** The session daemon was spawned with `stdio: 'ignore'`, so every diagnostic it wrote went to `/dev/null` as it was written — the missing-project-root and init-failure messages, the undeliverable-reply warning, and uncaught exceptions and unhandled rejections **with stack traces**. The loss ran a level deeper: `createCall` builds the mobile-mcp transport with no `stderr` option and the MCP SDK defaults that to `'inherit'`, so the *engine's* stderr inherited the daemon's fd 2 and was discarded too — taking the adb/simctl output that explains most field failures with it. A user whose daemon died got a 15s readiness timeout, a generic failure, and nothing else. `spawnDaemon` now opens `mobile-automator/.session/daemon.log` and hands that descriptor to the child as both stdout and stderr, which captures both layers at one spawn site. A spawn that fails to *exec* (EMFILE, EACCES, ENOENT on the bin) leaves the child with nothing to say, so the parent writes that error to the log itself rather than using it only to bail out of the readiness poll. The file is opened **append**, never truncated — lock-race losers exit `ELOCKED` through the same path and share it — and growth is bounded by rotating to `daemon.log.1` at 1 MiB, checked per spawn. Both the log open and the rotation are best-effort and degrade independently: a read-only workspace falls back to the previous `'ignore'` behavior, and a rotation that loses a race still yields a usable log, because an oversized log beats no log. `mauto session status` now reports `log_path`, computed locally from the workspace rather than from the daemon's `ping` reply, which returns its not-running shape precisely when the path is needed; `mauto session start` and the transparent-autostart path both name the log in their failure hints. ([#163](https://github.com/sh3lan93/mobile-automator/issues/163))

---

## [0.23.9]

### 🔒 Changed

- **npm publishing moved to trusted publishing (OIDC); the `NPM_TOKEN` secret is gone.** 0.23.8 published with a granular access token that had to be scoped to **All Packages**, because npm cannot scope a token to a package that does not exist yet — a broad, long-lived credential sitting in repository secrets purely to bootstrap the first release. That constraint is gone now that the package exists, so `publish-npm` authenticates with the workflow's own OIDC identity instead: npm exchanges the `id-token` for a short-lived publish grant via a trusted publisher configured on the package, naming this repository and this workflow file. Nothing long-lived remains, and there is nothing to rotate. The job moves from Node 18 to **Node 22**, and — because Node 22 LTS bundles npm 10.x while trusted publishing requires **npm >= 11.5.1** — npm is upgraded explicitly and the floor is asserted, so a future runner image change fails loudly at a named step rather than surfacing as an opaque authentication error at publish time. `--provenance` is kept deliberately: OIDC generates provenance regardless, but the explicit flag makes a failure to attest fail the publish rather than silently shipping an unattested tarball. Note the trust relationship names `release.yml` specifically — renaming that file, or moving the publish step into another workflow, breaks publishing until the trusted publisher is updated (`npm trust list mobile-automator`). ([#170](https://github.com/sh3lan93/mobile-automator/issues/170))

---

## [0.23.8]

### 🐛 Fixed

- **The release pipeline is reachable for the first time since v0.1.0.** `release.yml` had produced exactly one run in the repository's history — `v0.1.0` in February 2026, from a hand-pushed tag — so no tag from `v0.22.0` onward ever produced a GitHub Release or an npm publish, and nothing ever reported an error, because a workflow that is never triggered emits no failure. Two independent walls caused it. **(1)** `auto-tag.yml` pushed tags using the built-in `GITHUB_TOKEN`, and Actions deliberately does not start workflow runs from events raised with `GITHUB_TOKEN` (loop prevention) — the tag landed, the job printed `🏷️ Tag created and pushed`, and the push event reached nobody. Tags are now pushed with a **GitHub App installation token** (`actions/create-github-app-token`), a distinct identity whose pushes are not suppressed; it is preferred over a PAT because it is repo-scoped, lives about an hour, and needs no rotation. Missing App secrets hard-fail with an actionable message rather than falling back to `GITHUB_TOKEN`, since a fallback would recreate exactly the invisible breakage being fixed. **(2)** `release.yml` listened only for `push.tags`, so a Release created by hand from an existing tag — which pushes nothing, and therefore emits no tag-push event — could not trigger it either; `release: [published]` and `workflow_dispatch` are now accepted as entry points. The release job deliberately keeps `GITHUB_TOKEN`: that same suppression is what stops the Release it creates from re-triggering the workflow on `release: published`. A new `resolve` job validates that the ref is a `vX.Y.Z` tag and exports the version once for both jobs — `workflow_dispatch` can target a branch, which would otherwise resolve a version of `refs/heads/main` and publish it — and the release-candidate guard now reads that resolved version instead of `github.ref`, so a hyphen elsewhere in the ref cannot let an rc reach the registry. `actions/create-release@v1` (archived in 2021, `runs.using: node12`, a runtime current runners no longer provide, and hard-fails when the release already exists) is replaced by `softprops/action-gh-release@v2`, which updates in place so re-runs are safe. ([#170](https://github.com/sh3lan93/mobile-automator/issues/170))

---

## [0.23.7]

### 🐛 Fixed

- **Unset placeholders now render per slot kind, fixing doubled parens across the guides.** 0.23.4 addressed `{{build_command}}` by moving it out of its code span and making the fallback backtick-free, but the root cause was the fallback itself, not the code span: one context-blind string was substituted into 13 placeholder sites spanning five grammatical roles (label value, inline noun, parenthetical appositive, inline tail, whole section body), and no single string fits all of them. Because the fallback parenthesized itself while the surrounding prose also supplied parentheses, every appositive slot rendered doubled parens — `the app package ((not configured …))` — which affected the `{{app_package}}` and `{{loading_indicators}}` lines that 0.23.4 never touched, not just `{{build_command}}`. Unset placeholders now render per slot kind: **value** slots get a bare, unparenthesized note naming the key to set (`not configured — mauto config set build_command`, where the old text left `<key>` literal and never said which key was missing), and **optional** slots (`{{automation_extras}}`, `{{additional_resources}}`) render as nothing, so the automation line ends cleanly instead of having a note jammed onto the preceding word. The guard moved to the layer that owns the invariant: `tests/lint/guide-no-placeholder-leak.test.js` already emits every topic × mode with no config — precisely the unconfigured first-contact state — so it now also asserts no doubled parens, no fallback inside a code span, and no fallback jammed against the preceding word. The 0.23.4 guard that scanned raw content files could not see any of this, since every malformation exists only after interpolation; it is superseded and removed. ([#143](https://github.com/sh3lan93/mobile-automator/issues/143))

---

## [0.23.6]

### 🐛 Fixed

- **`mauto --version` is now owned by commander, so the POSIX `--` escape works again.** 0.23.4 introduced `--version` / `-V` as a hand-rolled `argv` pre-scan, duplicated in `bin/mauto.js` and `src/cli.js`. A scan such as `argv.some((a) => a === '--version')` is positionally blind, and in particular cannot honor `--`: that separator is a *state transition* in the parser — everything after it is an operand — not a token that can be matched. So the flag was hijacked even when supplied as a value: `mauto type -- --version` printed the version and exited 0 instead of typing the text, and **no** invocation could pass a literal `--version` / `-V` to `type`, `memory add`, `config set`, or `screenshot` — the value was unreachable through the CLI. It is now a single `.version(PKG_VERSION)` on the root program; `exitOverride` turns it into a `CommanderError` with code `commander.version`, which the denylist classification in 0.23.5 already treats as a display outcome. Commander tracks parser state, so `--` works again, and the flag now appears in `mauto --help`, where the hand-rolled version was invisible. ([#146](https://github.com/sh3lan93/mobile-automator/issues/146))

---

## [0.23.5]

### 🐛 Fixed

- **Commander failures are now classified by denylist, not allowlist — a truncated flag no longer fakes a crash.** 0.23.4 routed four commander error codes (`unknownOption`, `missingArgument`, `missingMandatoryOptionValue`, `unknownCommand`) to `invalid_input`. Commander v12 defines **13**, and the nine unlisted codes fell through to `internal` — which is not a neutral bucket: it maps to exit 1 and makes `diagnose()` dump a raw stack trace, the exact failure mode [#146](https://github.com/sh3lan93/mobile-automator/issues/146) exists to remove. One gap was live: `mauto result add-step --run-id` (flag supplied, value omitted — `optionMissingArgument`, a near-synonym of the handled `missingMandatoryOptionValue`) emitted `kind:"internal"`, exit 1, and a 10-frame stack trace, across all 60 value-taking options in the CLI. Three more were latent, reachable the moment the CLI adopts `.choices()`, `.conflicts()`, or `.error()`. `toEnvelope()` now classifies **any** `CommanderError` as `invalid_input` (exit 3) except the closed set of display outcomes (`help`, `helpDisplayed`, `version`), which `run()` short-circuits to commander's own exit code — the set of non-failures is closed and tiny, while the set of ways an invocation can be malformed grows with each commander release. A drift guard scans commander's own source for its error-code surface and fails the build if any code reaches `internal`, so a future commander upgrade cannot silently reopen the gap. ([#146](https://github.com/sh3lan93/mobile-automator/issues/146))

---

## [0.23.4]

### 🐛 Fixed

- **Commander parse errors now flow through the JSON envelope instead of bypassing it.** `mauto result add-step --run-id X --screenshot shot.png` used to print `error: unknown option '--screenshot'` as bare stderr text and exit 1 — commander detected the bad flag before any action callback ran, so the `{ok,data,error,hint,schema_version}` contract every host agent parses simply never emitted, and a malformed invocation was indistinguishable from a crashed device. `buildProgram()` now sets `exitOverride()` + `configureOutput({writeErr})` on the root program (inherited by every subcommand), and `toEnvelope()` classifies the four parse-failure codes (`unknownOption`, `missingArgument`, `missingMandatoryOptionValue`, `unknownCommand`) as `invalid_input` (exit 3) with commander's message preserved in `error` and the failing command's usage line in `hint`. `mauto --help` / `mauto --version` keep their human-readable output and exit 0, and `--human` renders parse failures readably. A guard suite asserts every parse-failure class produces JSON-parseable stdout. ([#146](https://github.com/sh3lan93/mobile-automator/issues/146))
- **Unset placeholders no longer interpolate inside code spans.** The not-configured fallback for `{{build_command}}` contained backticks of its own, and four guide lines placed the token inside a markdown code span — so on an unconfigured workspace (exactly a new user's first contact) the emitted guide rendered nested-backtick soup at the spot meant to show a command, and on two lines presented the fallback string itself as the command to run. Every `{{build_command}}` occurrence now sits outside the code span (the literal verb stays inside, the value outside, matching the `{{app_package}}` remedy), the fallback is backtick-free, and a new lint guard (`tests/lint/guide-no-placeholder-in-code-span.test.js`) fails if a placeholder is reintroduced inside a code span in any ported guide. ([#143](https://github.com/sh3lan93/mobile-automator/issues/143))
- **The platform-aware guides no longer pin `$schema_version` to `"2.0"`.** The aware `execute`/`generate` guides instructed agents to author scenarios at 2.0 while the shipped schema is 2.1 and the agnostic guides already said so — an agent following the aware guide produced files a strict 2.1 consumer rejects. Both pins now read `"2.1"`. ([#142](https://github.com/sh3lan93/mobile-automator/issues/142))

### ✨ Added

- **A real npm distribution pipeline.** The package has never been published (`npm view mobile-automator` → 404) even though the release workflow told users to `npm i -g mobile-automator`. `release.yml` gains a `publish-npm` job — guarded to graduated tags only (`vX.Y.Z`, never `-rc.N`) — that runs the full suite plus a packed-tarball smoke check before `npm publish --provenance --access public` (requires an `NPM_TOKEN` repo secret). A `prepublishOnly` script runs the test suite so a local publish can't skip it, and `scripts/pack-smoke.sh` (also a `test.yml` CI job) packs the tarball, installs it into a clean prefix, and verifies the installed `mauto` answers `--version`, emits parseable `schema scenario` JSON, and leaks no `{{placeholders}}` in `guide generate`.
- `mauto --version` / `-V` prints the installed package version and exits 0 (intercepted in `bin/mauto.js` so the commander program stays version-flag-free).
- **`tests/integration/` now exists** — `npm run test:integration` previously pointed at a missing directory and exited 1. The new `cli-smoke` suite spawns the real CLI in a temp workspace and covers `--version`, `validate` (ok envelope on a valid 2.1 scenario), `schema scenario`, `guide generate` (no surviving placeholders), and `config get` against a hand-written workspace config. Plain `npm test` picks it up, so the full suite stays one command.

---

## [0.23.3]

### 🐛 Fixed

- **The session daemon can no longer drop a device reply and silently double-execute.** The client's per-request timeout was 30s (`DEFAULT_TIMEOUT_MS`) while the daemon had NO per-call timeout at all, so a mobile-mcp call that hung past 30s was dropped by the client's own timeout — which reads as a false-failure and prompts the agent to retry, re-running an action that may already have hit the device (double tap / re-granted permission). The daemon now bounds every shared-connection call with `DAEMON_CALL_TIMEOUT_MS = 25000`, deliberately BELOW the client's 30s so the daemon's timeout error always wins the race and reaches the client as an honest `{ok:false, error:{kind:'timeout'}}` reply carrying a partial-execution hint ("the action may have partially executed on the device — verify state before retrying") instead of being dropped. The client now propagates `error.kind` and `error.hint` onto the thrown error, `deviceFail` respects a typed `err.kind` (defaulting to `device`), and `timeout` maps to exit 2 in the envelope (`KIND_TO_CODE`) so callers branching on 2 keep their contract while agents can still distinguish "no response" from a hard device error. A call that arrives after `stop()` began is rejected up front with `'session daemon is shutting down'` without incrementing `in_flight`, so it can never block the drain. `mauto session status` now reports `in_flight` (the outstanding-call count — the double-execution window is visible) alongside `running` and `device`. A structural drift guard (`tests/unit/device/timeout-invariant.test.js`) pins `CLIENT_TIMEOUT > DAEMON_CALL_TIMEOUT` so the mismatch cannot silently return. The underlying mobile-mcp call is not cancellable and continues in the background after a timeout — acceptable, because the agent now gets a bounded, honest error instead of a dropped reply.
  Closes #149

- **A recycled pid can no longer wedge the daemon path for the lifetime of an unrelated process.** `cleanStale` decided staleness from `pidAlive` alone — `process.kill(pid, 0)` proves liveness, not identity — so a lock/pidfile left by a crashed daemon whose pid was later reused by an unrelated process looked "live" and was respected, blocking every spawn for that workspace for up to ~75s/verb (the spawn readiness window plus the client timeout) until the unrelated process died. `cleanStale` now routes through a new `pidIdentity(pid)` that classifies each pid as `'dead' | 'ours' | 'other' | 'unknown'` by checking the process command line (`ps -p <pid> -o command=` via an injectable `execFile` seam): a recycled pid (`'other'`) is cleaned, a genuinely-live daemon (`'ours'`) is respected, and an unclassifiable pid (`'unknown'`, e.g. a host without `ps`) is treated as `'ours'` — never clean when unsure, and an `execFile` failure can never crash the daemon. `pidAlive` stays exported for back-compat. Two adjacent lifecycle holes are closed in the same pass: `session-spawn` now attaches an `'error'` listener to the spawned child so a synchronous spawn failure (EMFILE/EACCES) bails the readiness poll immediately instead of waiting out the full 15s window (no `'exit'` short-circuit — a loser exiting ELOCKED is expected and the winner may still come up), and the daemon entrypoint now registers an `unhandledRejection` handler mirroring its `uncaughtException` guard so a rejected promise tears the daemon down instead of leaking the mobile-mcp child and stale files.
  Closes #150

---

## [0.23.2]

### 🐛 Fixed

- **The envelope can no longer claim device B while every verb drives device A.** Two independent holes let the CLI lie about which device a session targets, and a third wedged the auto-resolve cache so the lie outlived the device. **(1) `session start --device B` against a running daemon** short-circuited on the "daemon alive" check and returned `already_running:true, device:B` — echoing back the *requested* device without ever reading the daemon's handle to compare the actual pin, so the agent proceeded believing the session targeted B while the daemon kept serving A. It now reads the handle pin (`readHandleDevice`, the same seam the connection resolver uses) and, when a specific `--device` is requested against a live daemon pinned to something else — including an unpinned/`auto` daemon, where B cannot be confirmed — fails with a `device` error whose hint says `Run \`mauto session end\` first, then \`mauto session start --device B\` to repin`; the agent stays in control, nothing is auto-restarted. Requesting no `--device`, or one that matches the pin, keeps the existing idempotent reuse. **(2) `mauto devices clear`** deleted only `selection.json`, but the daemon path resolves its target as `device || readHandleDevice(projectRoot)`, so the running daemon's handle still pinned A and verbs kept driving A after the "clear" — with no warning. The verb is now async and, when a daemon is alive, surfaces `daemon_still_pinned: <pin>` (or `null` for an unpinned/auto daemon) in the success envelope with a hint that `mauto session end` is required to actually switch; the handle file is deliberately left untouched, because the running daemon's in-memory pin is the truth and rewriting the file would create a lie between file and reality. **(3) `makeCall` cached the first auto-resolved device in `resolvedPromise` forever**, so when that device disconnected and a new one appeared every call failed `Device "X" not found` until the daemon restarted. A failed discovery no longer wedges the cache (the rejection clears it), and a `Device … not found` error on an **auto-resolved** (never user-pinned) device busts the cache and retries the call exactly once against a freshly re-resolved id — a pinned daemon never silently switches devices, and a retry that re-resolves to the same gone device rethrows instead of looping. ([#148](https://github.com/sh3lan93/mobile-automator/issues/148))
  Closes #148

---

## [0.23.1]

### 🐛 Fixed

- **The result store no longer loses steps when two `result` invocations race on the same run.** `src/result/store.js`'s mutators (`addStep`, `addObservation`, `addAssertion`, `captureVariable`, `finalize`) each did load → mutate → `atomicWrite`, and `atomicWrite` is atomic-rename — it protects readers from torn reads but is NOT a mutex, so two concurrent `result add-step` calls for one runId both loaded snapshot N, appended their own step, and the last rename won, silently dropping the other's step. The memory store next to it (`src/memory/store.js`) already solved this with an advisory lock (`src/memory/lock.js`, used via `_editUnderLock`); the result store never got the same treatment. The lock is now a shared util (`src/util/lock.js`, with `src/memory/lock.js` kept as a re-export shim so existing importers keep working), and every result mutator runs as a full read-modify-write under a **per-runId** advisory lock (`<runId>.lock` beside the result file). The load itself moved INSIDE the lock: the constructor still eager-loads for read-only paths and back-compat, but a mutator that trusted that snapshot would still clobber — two processes would cache the same stale state and serialize only their writes — so each mutator re-loads fresh-from-disk state under the lock before mutating and persisting. `selection.json` writes are atomic too (tmp + fsync + rename) instead of a bare `writeFileSync`. Corrupt-file detection still surfaces through the existing `warnings` channel whether it fires in the constructor or during an in-lock re-load.
  Closes #151

## [0.23.0]

### ✨ Added

- **The `result` verbs can now record every fact the result schema can hold.** `ResultStore` has always accepted a step screenshot, an error message, typed observations, assertion verdicts, captured variables, run metadata and a summary — but no CLI verb passed any of them through, and `addAssertion` / `captureVariable` had no caller at all, so `assertion_results` was empty and `total_assertions` was `0` in every result file the tool has ever produced. Worse, the missing flags did not degrade gracefully: commander rejected the unknown option before the handler ran, so a `result add-step` invocation written the way the guides describe lost the whole step. `mauto result add-step` now takes `--screenshot`, `--error-message`, a repeatable `--observation <type>:<message>` (validated against `regression | flakiness | state_context`, rejected with `invalid_input` otherwise) and a repeatable `--capture <name>=<value>`; a new `mauto result add-assertion` verb records verdicts; and `mauto result finalize` accepts `--app-version`, `--device-model`, `--api-level`, `--environment` and — a seventh gap of the same class, found during review rather than in the issue's original six — `--summary`, since `summary` is a required schema field with a `finalize()` override that no flag reached. Observations land in the **typed run-level array**, not the legacy per-step string, which is now marked deprecated in the schema. `mauto assert` returns a ready-to-run `result add-assertion` command in its envelope `hint`, so the agent copies the verdict rather than retyping it. A new capability catalog (`src/result/capability-catalog.js`) binds every schema fact to the store method that writes it and the flag that supplies it, and a structural guard (`tests/lint/result-coverage.test.js`, registered in `lint:guides`) derives its assertions from that catalog — including a completeness check that every top-level `result_schema.json` property is either claimed by a capability or sits on an explicitly justified allowlist, which is what caught the `summary` gap. Capabilities whose write site is a bare scalar indistinguishable from a destructured parameter (`screenshot`, `error_message`, `metadata`, `summary`) are proven `behavioral` — by driving a real `ResultStore` against a tmpdir — rather than by a source substring, which the catalog reserves for write sites unique enough to trust (`writeCheck: 'substring'`). The execute guides (aware and agnostic) now name `add-assertion --message/--expected/--actual` and the failure-path `--error-message`/`--screenshot`. This is the `result`-verb counterpart to the action-catalog guard added for [#117](https://github.com/sh3lan93/mobile-automator/issues/117). Result schema stays at `2.0`; existing result files keep validating. ([#140](https://github.com/sh3lan93/mobile-automator/issues/140))

## [0.22.1]

### 🐛 Fixed

- **The `.claude/commands/` fallback is no longer weaker than the skill it stands in for.** Claude Code merged custom commands into skills and gives a same-named skill precedence, so the three `mobile-automator-<topic>.md` files `mauto init --agent claude` writes are never read on a host with skills support — while `claudeCommandBody()` looked like the live instruction surface and invited edits that would silently do nothing (an early `argument-hint` proposal during [#137](https://github.com/sh3lan93/mobile-automator/issues/137) would have been exactly that no-op). The files are still written, because they *do* win in two cases — a Claude Code predating skills, and any workspace whose last `mauto init` predates 0.21.0, when skill installation was added — but on those paths they were carrying a single directive against the skill's four (no `mauto memory show`, no screenshot-backed assertions, no exact-scenario adherence) and no `description` frontmatter, so a host derived a description by truncating the body and got the mechanism ("Run `mauto guide execute` and follow it…") instead of the authored "use when…" trigger. The body is now *derived* from the same two sources the skill renders from — `SKILL_META` for the description and `<topic>.invariants.md` for the directives, via a new exported `readInvariants()` seam — so the two surfaces cannot drift and the fallback always carries the full directive set. A drift guard in `tests/unit/init/adapters.test.js` asserts the derivation rather than a substring, which is what makes it hold as the skill grows. Same seven files are written; no change to `mauto guide`. ([#139](https://github.com/sh3lan93/mobile-automator/issues/139))

## [0.22.0]

### ✨ Added

- **Reuse a prebuilt app artifact instead of rebuilding.** The `generate` and `execute` pre-flight told the agent to "Build and install the app using `{{build_command}}`" with no alternative, so a scenario run rebuilt the app even when a usable artifact already existed — typically one a previous run had just produced. The pre-flight in all four guide bodies (`generate`/`execute` × aware/agnostic) now prefers an artifact the user names, installing it with `mauto install <path>` and skipping the build. Building remains the fallback in platform-aware mode — and when no artifact is named there, the agent now checks whether the app is already installed and, if so, says so and asks whether to rebuild before proceeding, instead of rebuilding silently on the chance a previous run just built it; platform-agnostic mode (which never builds) now installs a supplied artifact instead of halting to ask the user to do it by hand. When the install fails because a different build is already on the device, the agent uninstalls, retries, and reports that app data was wiped. A new lint guard (`tests/lint/guide-artifact-reuse.test.js`, registered in `lint:guides`) asserts every emitted pre-flight offers the install branch and that the old unconditional phrasing cannot return. No new verb and no config key — `mauto install` and its `mauto bootstrap` entry already shipped in 0.21.0. ([#137](https://github.com/sh3lan93/mobile-automator/issues/137))

## [0.21.1]

### 🐛 Fixed

- **Workspace config values are now typed.** `mauto config set environments "a,b"` stored the literal string `"a,b"` instead of a list, because `config set` had no idea what shape any key held — it opportunistically `JSON.parse`d and fell back to the raw string, while the setup guide told the agent to pass a comma-separated value. The same defect hit `protected_directories` and `business_critical_paths`, and the same untyped handler retyped scalars (`config set project_name 12345` stored a number). A new `src/schemas/config_schema.json` declares the type of every known key; `config set` now coerces the raw argument to the declared type (comma-separated *or* JSON array → list; string keys stay strings) and validates it per-key before writing, returning a `hint` pointing at the new `mauto schema config` verb on a violation. Configs written by earlier versions are healed on read and rewritten in healed form by the next write. Unknown keys stay writable — the schema types keys, it does not gate them. A structural guard (`tests/lint/config-schema.test.js`) holds the schema, the placeholder table, the scaffold skeleton, the shipped fixtures, and the setup guide prose in agreement. ([#136](https://github.com/sh3lan93/mobile-automator/issues/136))

### ✨ Added

- `mauto schema config` prints the workspace config schema, so an agent can pull the config contract the same way it pulls `mauto schema scenario`. ([#136](https://github.com/sh3lan93/mobile-automator/issues/136))

## [0.21.0]

### ♻️ Changed

- **Device-session connection layer deepened behind one seam (no behavior change).** The daemon-vs-oneshot decision used to be threaded through `resolveDeviceConnection`'s six-concern body (four injected seams + a real handle-file write per test) and re-wired a second time by `cli.js`'s session handlers. It now has one owner: a new `src/device/connection.js` exposes a single verb-facing `acquireConnection({device, projectRoot}) -> {bridge, close}` that hides the decision entirely (the resolver's `source` stays private), plus `isSessionAlive`/`startSession`/`endSession` that `handleSessionStart/Status/End` delegate to. The pure `chooseConnectionStrategy({alive, handleDevice, requestedDevice, autostart}) -> 'daemon'|'oneshot'|'spawn-then-daemon'` is split out of the effectful resolver so the branching is tested value-in/value-out (no `tmpRoot`/`writeHandle`/fakes). `cli.js`'s `realDeviceBridge` is now a thin alias to `acquireConnection`, and the duplicated inline `try/finally` in the `elements`/`screenshot` actions collapses into `withBridge`. `session-protocol.js`'s four pass-through codecs fold into a single `FrameParser.encode()`. End-to-end request reading drops from ~7 session modules to ~3 (cli → connection → bridge). ([#123](https://github.com/sh3lan93/mobile-automator/issues/123), Refs [#116](https://github.com/sh3lan93/mobile-automator/issues/116))

### ✨ Added

- `mauto memory show` and auto-harvested per-scenario run-history: `result finalize` now rolls typed observations into `mobile-automator/memory/run-history.md` (bounded rolling aggregate, advisory-locked). Slice 1 of the memory feature.
- `mauto memory add`/`memory forget` for agent-authored app-knowledge & preferences
  (`[asserted]`, exact-match de-dupe, lock-guarded), plus a "when to remember"
  instruction in the `execute`/`generate` guides. Slice 2 completes the memory feature.
- **Faithful verbs for seven device actions the schema already advertised.** New one-shot verbs — `mauto long-press`, `mauto double-tap`, `mauto launch <appId>`, `mauto install <path>`, `mauto uninstall <appId>`, `mauto open-url <url>`, `mauto orientation <portrait|landscape>` — wire scenario actions that the execute guide previously mapped to a non-existent "`mauto tap` long-press variant" or hand-waved onto `mauto press`. The mobile-mcp primitives existed (`mobile_long_press_on_screen_at_coordinates`, `mobile_double_tap_on_screen`, `mobile_launch_app`, `mobile_install_app`, `mobile_uninstall_app`, `mobile_open_url`, `mobile_set_orientation`) but were never surfaced through `DeviceBridge`. A new `src/device/action-catalog.js` is the single source of truth binding each schema action to its execution contract (`verb` / `semantic` / `composed` / `unsupported`). The new verbs are listed in `mauto bootstrap` and mapped in both guide modes (aware + agnostic), enforced by the coverage guard. ([#117](https://github.com/sh3lan93/mobile-automator/issues/117), Refs [#116](https://github.com/sh3lan93/mobile-automator/issues/116))
- **`mauto init` installs native Agent Skills.** `mauto init --agent <claude|cursor|gemini|copilot|agents|all>` now installs an Agent Skill (open standard: `SKILL.md` + `name`/`description` frontmatter) per workflow into each host's skills directory (`.claude/skills/`, `.cursor/skills/`, `.gemini/skills/`, `.github/skills/`, `.agents/skills/`). Skills are always discovered by the host and, on activation, inline the non-negotiable QA disciplines (follow scenario exactly, device only via `mauto` verbs, screenshot-backed assertions) while deferring the full mode-aware workflow to `mauto guide <topic>`. Restores guaranteed behavior-forcing without context bloat (progressive disclosure). The existing thin slash-commands/rules and MCP-server entry are still written for claude/cursor. (Refs [#69](https://github.com/sh3lan93/mobile-automator/issues/69))

### 🐛 Fixed

- **Session daemon transport honesty + lifecycle hardening.** The persistent device session daemon reintroduced the "claims success, didn't happen" failure class at the transport layer (cf. #112/#113/#117), untested. Three clusters are fixed: **(A1) honest replies** — `reply()` no longer swallows write failures in `catch(_){}`; a successful device action whose reply cannot be delivered (peer gone / destroyed socket) is now recorded as undeliverable (surfaced on the daemon's `undeliverable` list / stderr) instead of hanging the client to a 30s false-failure that triggers a double tap; a non-serializable result becomes an explicit `ok:false` frame rather than a dropped reply; and `socket.write` backpressure is awaited via `'drain'` so large payloads (screenshots, element trees) actually reach the client. **(A2) drain-before-idle-stop** — an `inFlight` counter is incremented before `await call` and decremented after the reply; the idle timer is cleared while a frame is handled and re-armed only after the reply, and `stop()` defers teardown while a call is in flight, so the idle reaper can no longer destroy a socket mid-action. **(C2/B2) spawn lock** — `startDaemon` now acquires an exclusive per-workspace lock (`fs.openSync(lockPath,'wx')`) before building the mobile-mcp connection, so the loser of a double-spawn exits before it ever spawns a child; `listen` failure runs the connection's `close()` via try/finally (no orphaned mobile-mcp child) and releases the lock; `cleanStale` now reaps a stale lock; the daemon bin's `uncaughtException`/`exit` cleanup is **ownership-gated** — it removes the lock/socket/pid/handle only when the lock file still holds this process's pid, so a spawn-race loser (whose `startDaemon` threw `ELOCKED`) can never delete the winner's files (which would have unlinked the live socket path and freed the lock, re-spawning a second mobile-mcp child — the very orphan the lock prevents). New integration-style tests drive a stub mobile-mcp `createCall` (per-call delay / forced error / circular result / hang-on-init) through the real socket/idle/stop/lock paths, plus a bin-level test asserting the loser leaves the winner's files intact. ([#122](https://github.com/sh3lan93/mobile-automator/issues/122), Refs [#116](https://github.com/sh3lan93/mobile-automator/issues/116))
- **Uncaught exceptions can no longer escape the JSON envelope contract.** Several paths threw a raw `SyntaxError`/`Error` stack to stderr with a generic exit 1 — a corrupt `mobile-automator/config.json` (crashing `guide`/`config`/`setup`), a malformed existing `.mcp.json` on `mauto init`, a non-writable workspace during `setup`, and — worst — a device verb whose mobile-mcp connection rejected, which surfaced as exit 1 instead of the `device` exit 2 an agent maps on. The `{ok,error,...}` envelope is the one contract every host agent depends on, so a stack trace on stderr with empty stdout silently broke it. A single `withEnvelope(...)` boundary now wraps every verb's action: any escaped throw/rejection is classified by `toEnvelope(err)` (`SyntaxError` → `invalid_input` exit 3; fs `EACCES`/`ENOENT`/`EROFS`/`ENOSPC`/`EPERM` → `environment` exit 5 with a filesystem hint — a first-class kind distinct from a genuine `internal` CLI fault, so an agent/CI can tell "make the workspace writable and retry" from "file a bug"; anything else → `internal`) and emitted as exactly one envelope. An unexpected `internal` error additionally writes its stack to **stderr** so a crash stays debuggable without polluting the stdout envelope contract. The device-bridge connect is now made *inside* the try so connect failures land as `device` (exit 2), and a top-level guard in `run()` plus an `unhandledRejection` handler in `bin/mauto.js` cover the `ScenarioValidator` construction that throws before any action runs. ([#120](https://github.com/sh3lan93/mobile-automator/issues/120), Refs [#116](https://github.com/sh3lan93/mobile-automator/issues/116))
- **`mauto init --agent all` is now atomic-honest instead of failing silently mid-batch.** Previously the `all` path mapped over the five hosts with no `try/catch` and hardcoded an `ok` envelope — the first adapter to throw (permission-denied on `.github/`/`.cursor/`, a corrupt pre-existing `.mcp.json`, read-only FS) aborted the batch and escaped as a bare stack trace, leaving the project half-configured with no error envelope and no signal an agent could parse. `init --agent all` now continues on error and returns ONE envelope carrying a per-agent `data.agents[]` ok/failed map: `ok` only when all five succeed, otherwise a `partial_failure` fail-envelope (exit 1) that names which hosts failed and why (`data.agents[].error`). It leans on the existing content-addressed idempotency, so re-running converges the failed hosts without clobbering the succeeded ones. `mergeMcpConfig` now raises a typed `corrupt_mcp_config` error (never a bare `SyntaxError`) on a malformed existing host config and never overwrites the user's file. Single-agent `init` likewise turns a throwing apply into a fail envelope rather than a stack trace. Adapter failures are now classified honestly: an OS errno (`EACCES`, `ENOSPC`, …) keeps its code with a filesystem hint, a malformed host config reports `corrupt_mcp_config`, and any other throw (a code bug, a leaked-placeholder guard) is reported as `internal` — never mislabeled `io_error` with a "fix your filesystem" hint that would misdirect diagnosis. ([#121](https://github.com/sh3lan93/mobile-automator/issues/121), Refs [#116](https://github.com/sh3lan93/mobile-automator/issues/116))
- **`long_press`/`double_tap` no longer silently degrade to a plain tap.** The execute guide mapped them to a `mauto tap` "variant" that never existed, so an agent replaying a `long_press` step issued a single click and the step reported `passed` — the same "claims success, didn't happen" failure class as #112/#113. The guide now points each schema action at its real verb (or, for `clear_app_data`/`enable_wifi`/`disable_wifi` which mobile-mcp 0.0.55 cannot perform, marks them not-mechanically-executable so the agent reports them honestly instead of improvising). A new structural guard (`tests/lint/action-coverage.test.js`) fails the build if any `scenario_schema.json` action lacks a faithful execution path — and now also if a verb is missing from `mauto bootstrap` or a precondition action is documented in only one guide mode — so the schema, the verb surface, the bootstrap map, and both guides can no longer drift apart. ([#117](https://github.com/sh3lan93/mobile-automator/issues/117), Refs [#116](https://github.com/sh3lan93/mobile-automator/issues/116))
- **`mauto tap`/`long-press`/`double-tap` reject an empty coordinate part.** `--at 10,` previously resolved to `(10, 0)` with no error because `Number('')` is `0`; coordinate parsing now rejects empty/whitespace-only parts as `invalid_input`. ([#117](https://github.com/sh3lan93/mobile-automator/issues/117))
- **The result store is now crash-atomic and never silently discards a corrupt result.** For a QA tool the result file is the product, yet `src/result/store.js` wrote it with a plain `writeFileSync` (an `O_TRUNC` that zeroes the file before streaming) and, on read, swallowed any parse error as an empty run — so a crash mid-write left truncated JSON and the *next* `result add-step` clobbered every prior step with no warning. Both write sites (`_persistInProgress`, `finalize`) now write to a hidden same-dir temp file, `fsync`, then atomic `rename(2)` (a reader or crash sees old-complete or new-complete, never torn; the temp file is cleaned up on failure). `_load` now distinguishes `ENOENT` (legitimate first step → empty accumulator) from a `JSON.parse` failure (a crash artifact): the corrupt bytes are preserved as a `<runId>.json.corrupt.<ts>` sidecar and a structured warning is recorded on the store, which `mauto result add-step`/`finalize` thread into the success envelope's `hint` (the `ok()` envelope now carries an optional `hint`) — a single contract channel, so the model layer stays print-free and unit-testable (no `console` side-effect). The finalized object shape is unchanged, so files still validate against `result_schema.json`. ([#119](https://github.com/sh3lan93/mobile-automator/issues/119), Refs [#116](https://github.com/sh3lan93/mobile-automator/issues/116))
- `mauto press` now resolves the four platform-agnostic semantic actions (`press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`) to per-platform mechanics on Android and iOS instead of forwarding the raw token to mobile-mcp (which only understands hardware buttons). Android `press_back`/`dismiss_keyboard` map to the `BACK` button; iOS `press_back` is the left-edge interactive-pop swipe; permission actions tap the system dialog's Allow/Deny affordance by label; iOS keyboard dismissal taps a return key or swipes down. An action that cannot be resolved on the connected platform now fails honestly (`ok:false`, `device` error) rather than as a silent no-op or a bogus button press. Hardware buttons (`BACK`/`HOME`/`ENTER`) keep their existing passthrough. (#112)

### 📝 Docs

- Migrated the shipping docs off the removed Gemini-*extension* model to the host-agnostic `mauto` CLI: rewrote `TROUBLESHOOTING.md`, `CONTRIBUTING.md`, the `ROADMAP.md` "Last updated"/extension-era items, and the entire `docs/` MkDocs site (getting-started, index, faq, guides, concepts, reference/references). Replaced colon slash-commands (`/mobile-automator:*` → hyphen `/mobile-automator-*` or `mauto guide <topic>`), `gemini extensions install/link` → `npm install && npm link` + `mauto init/setup`, dropped the removed `setup_state.json` and `.gemini/skills/.archive` restore flow, added the missing `mauto devices` checkpoint to the quick-start, and reframed the `mobile_*` reference pages as the internal mobile-mcp engine that `mauto` verbs wrap. A new guard test (`tests/lint/docs-no-stale-extension.test.js`) fails on those stale tokens in shipping docs (excluding the changelog and `docs/plans/**`) so the docs can't drift back. ([#124](https://github.com/sh3lan93/mobile-automator/issues/124), Refs [#116](https://github.com/sh3lan93/mobile-automator/issues/116))

## [0.20.1]

### 🐛 Fixed

- Device verbs no longer report `ok:true` for failed mobile-mcp calls. `parseToolResult` now surfaces both MCP `isError` results and mobile-mcp's `ActionableError` failures (returned as plain text with the sentinel `". Please fix the issue and try again."` and no `isError` flag), so `tap`/`press`/`screenshot`/etc. fail honestly instead of laundering the error into a success envelope. This also fixes `mauto screenshot` silently writing no file (`bridge.js` passed `path` instead of mobile-mcp's `saveTo`).
- Content assertions (`text_contains`, `element_text`, `text_not_empty`, `pattern_match`, `value_matches_variable`, `text_changed`) now read an element's `accessibility_label` when it has no text node. Previously they inspected only `text`, so they silently failed on label-driven UIs (Flutter/RN and other agnostic targets) where visible content is exposed through accessibility labels.

## [0.20.0]

### Removed
- The recorder feature in full: `mauto record` / `mauto record-bundle` verbs, the `record` guide topic, the `tools/recorder/` sidecar + web GUI, the C3 instrumentation-protocol spec, and the `ws`/`pngjs` dependencies. The host-agnostic `mauto` CLI and all other verbs are unchanged. Recover the recorder from history at tag `v0.19.2` if needed.

## [0.19.2]

### 🐛 Fixed

- Recorder GUI WebSocket now connects to the served port instead of a hardcoded one ([#109](https://github.com/sh3lan93/mobile-automator/issues/109)).

## [0.19.1]

### 🐛 Fixed

- Recorder shares one clock between tap sources and the hierarchy poller so taps resolve to the right target ([#108](https://github.com/sh3lan93/mobile-automator/issues/108), [#107](https://github.com/sh3lan93/mobile-automator/issues/107)).

## [0.19.0]

### 🐛 Fixed

- Device layer matches the mobile-mcp 0.0.55 element/coordinate contract (single-device auto-resolve, coordinate→bounds mapping) ([#106](https://github.com/sh3lan93/mobile-automator/issues/106)).

## [0.18.0]

### ✨ Added

- Recorder live interaction capture (Android `getevent` + iOS screenshot polling) ([#104](https://github.com/sh3lan93/mobile-automator/issues/104)).

## [0.17.0]

> **The interactive recorder graduates to generally available.** `mauto record` now ships in the npm package and is no longer flagged experimental. (Refs [#21](https://github.com/sh3lan93/mobile-automator/issues/21))

### ✨ Added

- **Recorder ships in the npm package** (Refs [#21](https://github.com/sh3lan93/mobile-automator/issues/21)). `package.json`'s `files` allowlist now includes `tools/recorder/src/` and `tools/recorder/web/`, so `mauto record` works on a plain `npm i -g mobile-automator` install — previously the sidecar was excluded from the published tarball and the command only ran in linked local checkouts. A new packaging guard test (`tests/unit/packaging.test.js`) asserts the sidecar entrypoint and GUI assets are present in `npm pack` output, preventing silent re-exclusion.

### 🐛 Fixed

- **Recorder GUI now auto-opens (no more silent hang)** ([#65](https://github.com/sh3lan93/mobile-automator/issues/65), Refs [#21](https://github.com/sh3lan93/mobile-automator/issues/21)). `mauto record <name>` previously started the HTTP+WebSocket sidecar and the mobile-mcp device connection but never opened the browser GUI nor printed its URL, so the terminal hung on `mobile-mcp server running on stdio` waiting for a WebSocket message that could never arrive. `startLiveCapture` now prints `🌐 Recorder GUI: http://127.0.0.1:<port>/` to **stderr** (stdout stays reserved for the JSON envelope) and auto-launches the host's default browser (`open`/`xdg-open`/`start`) immediately after the HTTP server binds. The URL is always printed as a fallback when auto-open fails silently; `--no-gui` skips the launch for CI/headless runs. New `tools/recorder/src/server/browser-opener.js` helper, dependency-injected for tests.

### 🔧 Changed

- **Recorder is no longer experimental/gated.** The `MOBILE_AUTOMATOR_RECORDER=1` opt-in (already a no-op in the CLI — it was never enforced in code) and the "experimental" framing are removed from `README.md`, `tools/recorder/README.md`, and `CLAUDE.md`.

## [0.16.1]

### 🐛 Fixed

- Recorder GUI connects to the CLI-served port on auto-open ([#101](https://github.com/sh3lan93/mobile-automator/issues/101)).

## [0.16.0]

### ✨ Added

- **Device discovery + persisted selection** ([#92](https://github.com/sh3lan93/mobile-automator/issues/92), Refs [#69](https://github.com/sh3lan93/mobile-automator/issues/69)). `mauto devices` lists connected devices/simulators (`id`, `name`, `platform`, `state` only — no OS-specific identifiers) in the standard JSON envelope; an empty list is a valid `ok([])` result. `mauto devices use <id>` persists a selection (validated against the live device list) so subsequent one-shot verbs reuse it without re-passing `--device`; `mauto devices clear` removes it. The selection is stored alongside #91's session layout at `mobile-automator/.session/selection.json` (separate from `config.json` and the daemon handle). Precedence is explicit `--device` flag > persisted selection > none — `--device` is always a per-call override and never writes the store, and a verb with no selection still passes `null` so mobile-mcp auto-selects a single device. Selecting against zero or an unknown device fails clearly (`error.kind = "device"`, exit 2) with a `hint` listing the available ids.

## [0.15.0]

### ✨ Added

- **Persistent device session daemon** ([#91](https://github.com/sh3lan93/mobile-automator/issues/91), Refs [#69](https://github.com/sh3lan93/mobile-automator/issues/69)). The first device verb (or an explicit `mauto session start`) now spawns a long-lived background daemon that builds the mobile-mcp connection **once** and serves every subsequent one-shot verb over a per-workspace Unix domain socket (`mobile-automator/.session/`). A 40-step scenario pays the spawn+handshake tax once instead of 40 times. Verbs stay one-shot from the shell's perspective — this is not the rejected interactive `run` co-routine. `mauto session start|status|end` give explicit lifecycle control; an idle timeout reaps an abandoned daemon and stale socket/pidfiles are detected and replaced on next start. Graceful fallback: when no daemon is reachable, verbs fall back to today's one-shot spawn. **Device-pin safety:** if the daemon is pinned to device A and a verb passes `--device B`, the verb bypasses the daemon and uses a one-shot connection rather than silently driving the wrong device.

## [0.14.0]

> **The `mobile-automator` package is now npm-publishable and CI-reproducible.** ([#93](https://github.com/sh3lan93/mobile-automator/issues/93), Refs [#69](https://github.com/sh3lan93/mobile-automator/issues/69))

### ✨ Added

- **Publish metadata + `files` whitelist** — `package.json` is un-privatized (`"private": true` removed) and gains `description`, `repository`, `homepage`, `bugs`, `license` (`Apache-2.0`), and `author`. A `"files": ["bin/", "src/"]` allowlist ships only the runtime surface (no `tests/`, `sample-app/`, `tools/`, or `docs/`).
- **`mobile-automator` bin alias** — both `mauto` and `mobile-automator` now map to `bin/mauto.js`, so the documented `npx mobile-automator <verb>` resolves.

### ♻️ Changed

- **mobile-mcp is bundled, not fetched at runtime** — `@mobilenext/mobile-mcp` is now a declared dependency pinned at `0.0.55` (matching the CI smoke runner). `src/device/mobile-mcp-client.js` resolves the installed server entry via `require.resolve('@mobilenext/mobile-mcp/package.json')` and spawns it with the current Node binary instead of `npx -y @mobilenext/mobile-mcp@latest`. This removes the per-cold-start network version check and makes clean installs / CI runs reproducible.
- **Node ≥ 18 clarified** — README prerequisite corrected from "v16+" to "v18+", matching `engines.node`.

## [0.12.1] — 2026-05-23

### 🐛 Fixed

- **Recorder GUI — unified tap target quote-wrap contract** ([#40](https://github.com/sh3lan93/mobile-automator/issues/40)). The legacy generic branch in `renderStepRow` and its sibling `applyStepRenamed` now wrap `step.target` in literal `"` characters at render time, matching the `long_press` / `double_tap` branches (slice [#24](https://github.com/sh3lan93/mobile-automator/issues/24)) and the `type` branch (slice [#35](https://github.com/sh3lan93/mobile-automator/issues/35)). Aligns the user-visible rendering with what the live lifecycle producer at `tools/recorder/src/lifecycle.js` actually sends (unquoted `display_name`). Pre-baked-quote test fixtures across the recorder unit suite were corrected accordingly. Bug was latent — the live `step-added` broadcast producer is not yet wired in production.

## [0.12.0] — 2026-05-23

> **Soft-launch graduation of `/mobile-automator:record`** — the cross-platform interactive scenario recorder designed in [PRD #21](https://github.com/sh3lan93/mobile-automator/issues/21) and built across 13 slices. The recorder is feature-complete and stays gated behind `MOBILE_AUTOMATOR_RECORDER=1` so it can collect real-world mileage before the env-var gate is removed in a future release. With the gate off, behaviour is identical to v0.11.0.

### ✨ Added

- **`/mobile-automator:record <scenario_name>` command** — opt-in cross-platform recorder. Pre-flights config / device / app install / environment, then opens a browser GUI hosted by a local Node sidecar. Steps materialise in the GUI as the user interacts with the device; on **Save & Generate**, a recorder skill ingests the artifact bundle and emits a schema-conformant scenario JSON to `mobile-automator/scenarios/<scenario_id>.json`, identical in shape to scenarios produced by `/mobile-automator:generate`. ([PRD #21](https://github.com/sh3lan93/mobile-automator/issues/21))
- **Capture pipeline** — single-touch gestures (`tap`, `long_press` ≥ 500 ms, `double_tap` within 300 ms at same coords, `swipe` with direction), `type` events (keyboard coalescing per focused field — Enter / focus-out / 1500 ms silence / session-end flushes), Android hardware keys (`BACK`, `HOME`, `VOLUMEUP`, `VOLUMEDOWN`, `POWER`) via `adb shell getevent -lt`, and iOS Simulator parity (`xcrun simctl` screenshots, "Show Single Touches" indicator detection, `XCUIElementType*` element resolution). ([#22](https://github.com/sh3lan93/mobile-automator/issues/22), [#35](https://github.com/sh3lan93/mobile-automator/issues/35), [#24](https://github.com/sh3lan93/mobile-automator/issues/24), [#25](https://github.com/sh3lan93/mobile-automator/issues/25), [#26](https://github.com/sh3lan93/mobile-automator/issues/26))
- **Assertion modal + AI classification at Save** — **Add Assertion** button in the GUI header opens a modal with a fresh device screenshot; the user describes the assertion in natural language and the AI applies a two-pass classifier at Save to convert NL → schema-typed assertion (any of the 27 types). Visual-state assertions carry a `reference_screenshot` path. Assertions are anchored to the most-recent step at click time. ([#27](https://github.com/sh3lan93/mobile-automator/issues/27))
- **Edit affordances** — per-step `⋯` menu offering type-filtered actions: **Rename** (any step, regenerates `step_id` slug), **Delete** (with confirm + 3-option re-anchor/cascade/cancel for anchored assertions), **Edit value** (`type` rows only — for typo fixes or `${env.VAR}` substitution), **Edit text** (assertion rows only — refine NL before classification). Reorder, insert, and arbitrary action-type change are deliberately not surfaced. ([#28](https://github.com/sh3lan93/mobile-automator/issues/28))
- **Agnostic-mode semantic action detection** — in `platform-agnostic` projects, the recorder auto-detects `press_back` (Android BACK key release or iOS left-edge right-swipe), `grant_permission` and `deny_permission` (taps on system permission dialogs, identified by Android `permissioncontroller`/`systemui` resource-ids or iOS `_UIAlertController` with exact label match against `templates/references/platform-resolutions.md`). The fourth semantic action, `dismiss_keyboard`, is manual-only via a *Mark as dismiss_keyboard* item in the tap-row `⋯` menu. New `templates/mobile-automator-recorder/agnostic/SKILL.md` ships with the 6 agnostic placeholders and schema v2.1 conformance. ([#29](https://github.com/sh3lan93/mobile-automator/issues/29))
- **Sensitive-input caution markers + Save-time confirmation** — `type` events on Android `inputType=textPassword` / iOS `XCUIElementTypeSecureTextField` / `secureTextEntry: true` are flagged with `sensitive: true`. The GUI bullet-masks the value, renders a `⚠` caution marker, and at Save prompts inline if any flagged step still holds its captured literal. `${env.VAR}` substitution is a user-owned runtime convention enforced by the executor. `--allow-sensitive-input` suppresses the markers and Save-time prompt for projects with intentionally-hardcoded fixture credentials (bullet-mask still applies). ([#30](https://github.com/sh3lan93/mobile-automator/issues/30))
- **Failure modes** — three independent watchdogs wired through a single policy orchestrator:
  - **Device disconnect** — `DeviceWatchdog` trips after 3 capture failures within a 5 s rolling window; broadcasts a non-dismissible banner, cleans up, exits **code 2**.
  - **App crash** — `CrashWatchdog` polls `mobile_get_crash` every 5 s; dual-writes the crash log to `<artifacts>/crashes/<ts>.log` (in-bundle, included in save-partial) and `mobile-automator/crash-logs/<scenario_id>-<ts>.log` (persistent, survives discard). A sticky modal offers **Relaunch + resume**, **Save partial**, or **Discard**.
  - **Browser disconnect** — existing 60 s reconnect window; timeout falls through to cancel (exit **130**) with full cleanup. ([#31](https://github.com/sh3lan93/mobile-automator/issues/31))
- **`--overwrite` and `--verify` flags** — `--overwrite` is required when re-recording an existing scenario; on successful Save the prior `mobile-automator/screenshots/<id>/` is moved to `.archive/<id>-<timestamp>/`. `--verify` is opt-in (off by default — non-idempotent flows must not auto-replay); on successful Save, the executor skill replays the just-written scenario against the same device. Verify failure preserves the scenario JSON and never rolls back the Save. ([#32](https://github.com/sh3lan93/mobile-automator/issues/32))
- **C3 protocol v1.0** — TCP-over-loopback contract for future v1.1 instrumentation SDKs (iOS Swift Package, Android AAR). Spec at `templates/references/c3-protocol.md` covers transport, port-file + env-var discovery (`recorder-c3.port`, `MOBILE_AUTOMATOR_RECORDER_C3_PORT`), the versioned handshake, the six core event kinds (`tap`, `swipe`, `type`, `key`, `lifecycle`, `error`), the sidecar-to-SDK command vocabulary, and additive-fields versioning rules. Reference listener at `tools/recorder/src/c3/tcp-listener.js`. `--mode=c3` waits 10 s for an SDK to connect, then offers a Mode B fallback prompt to the operator. **No SDKs ship in v0.12.0** — they are v1.1 work. ([#33](https://github.com/sh3lan93/mobile-automator/issues/33))
- **System dependency: `ffmpeg`** — pre-flighted by `commands/mobile-automator/record.toml § 0.8` with platform-specific install hints on missing-binary halt, so the failure surfaces before the sidecar spawns.
- **README "Recording scenarios" section** — self-contained walkthrough covering opt-in, requirements, quick start, flags, capture vocabulary, mode awareness, sensitive-input handling, failure modes, verification, and current limitations. ([#34](https://github.com/sh3lan93/mobile-automator/issues/34))

### 🔄 Changed

- `scripts/install-skills.js` now installs the recorder skill in **both** `platform-aware` and `platform-agnostic` modes, alongside generator and executor.
- `commands/mobile-automator/setup.toml` § 6 install loop and § 7 scaffolding reflect the recorder skill in both modes.
- `.gitignore` adds `mobile-automator/.recorder/` (per-session working directory) and `mobile-automator/crash-logs/` (persistent crash logs that survive discard).

### 📝 Notes

- **Soft-launch gate.** The recorder remains hidden unless `MOBILE_AUTOMATOR_RECORDER=1` is set. The env-var gate stays so the feature can mature in real-world use before being removed in a future release; with the gate off, behaviour is identical to v0.11.0.
- **Not in v0.12.0** — iOS physical devices (out of scope per PRD); multi-touch gestures (pinch, rotate, two-finger pan — deferred); C3 instrumentation SDKs (protocol contract only — SDKs ship in v1.1); resume-from-draft after intentional cancel or browser-disconnect timeout (deliberately rejected during design); GUI localisation (English only).

---

## [0.11.0] — 2026-04-29

### ✨ Added

- **Platform-agnostic mode** — scenarios are portable across Android and iOS.
  - New `mode` field in `config.json` (`platform-aware` | `platform-agnostic`).
  - New § 1.5 (Mode Selection) in setup; new agnostic setup flow at §§ A.1–A.7.
  - New `templates/references/platform-resolutions.md` runtime contract for OS-shaped affordances.
  - Four new semantic actions: `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`.
  - Schema 2.1 (additive over 2.0 — adds `mode` metadata field and semantic actions; all 2.0 scenarios are valid 2.1 without changes).
  - Migration sub-flow (§ 1.6) with 3-phase atomicity, archive, and manual restore.

### 🔄 Changed

- `install-skills.js` is now mode-aware via `--mode=<mode>` flag.
- Aware-mode skill templates moved to `templates/mobile-automator-{role}/aware/`; agnostic templates added at `templates/mobile-automator-{role}/agnostic/`.

### 🔁 Migration

- v0.10 projects continue to work without change (config without `mode` field is treated as implicit `platform-aware`).
- To migrate to agnostic mode, re-run `/mobile-automator:setup` and select "Switch to platform-agnostic" at § 1.5.

---

## [0.10.0] - 2026-03-30

### 🗑️ Removed

- **Schema v1 Support** — Completely removed legacy v1 schema, migration tooling, and all dual-version routing logic.
  - Deleted `scenario_schema.json` (v1), `migrate.toml`, `MIGRATION.md`, `docs/guides/migrate.md`
  - Removed deprecation phase checks from `generate.toml` and `execute.toml`
  - Removed v1 detection/routing from executor skill template
  - Removed `/mobile-automator:migrate` command

### 🔄 Changed

- **Schema Rename** — Renamed `scenario_schema_v2.json` → `scenario_schema.json` and `docs/reference/schema-v2.md` → `docs/reference/schema.md` (the `_v2` suffix was vestigial with only one schema version).
- **Result Schema** — `step_id` and `assertion_id` are now `string`-only (previously accepted both `integer` and `string` for v1 backward compatibility). `schema_version` changed from `enum: ["1.0", "2.0"]` to `const: "2.0"`.
- **Install Script** — `scripts/install-skills.js` no longer copies the v1 schema to workspace.
- **CI Validation** — `.github/workflows/validate-schemas.js` updated to reference `scenario_schema.json` instead of `scenario_schema_v2.json`.
- **Documentation** — Removed all v1/v2/legacy/deprecated/migration references across 30+ files. All "v2" qualifiers dropped — the schema is now just "the schema".

### ✅ Kept

- `$schema_version: "2.0"` field preserved in all schemas for future extensibility.
- `CHANGELOG.md` historical entries unchanged — they are a record of what happened.

---

## [0.9.0] - 2026-03-28

### ✨ Added

- **Auto-Detect Business-Critical Paths** — Setup Section 5.0 now uses the `@codebase_investigator` subagent to automatically identify critical user paths from the codebase before asking the user.
  - Analyzes navigation graphs, route definitions, screen/Activity/Fragment definitions, feature modules, and README documentation
  - Presents detected paths for user confirmation (`yesno` prompt) instead of requiring manual input
  - Falls back to manual text input if auto-detection finds nothing or the user rejects the detected paths
  - Reduces setup friction — users confirm instead of typing

---

## [0.8.1] - 2026-03-28

### 🐛 Fixed

- **Deterministic Skill Installation** — Replaced the AI-mediated file copy/replace in setup Section 6.0 with a Node.js script (`scripts/install-skills.js`) that handles all template operations deterministically.
  - Fixes silent file corruption (truncation, missing sections, garbled schemas) during skill installation
  - Placeholder replacement now uses `split().join()` in Node.js instead of in-memory AI reproduction
  - Schema files copied byte-perfect with `fs.copyFileSync` instead of AI read/write
  - Runtime placeholders (`{{capture_to}}`, `{{variable_name}}`) in executor skill are now correctly preserved
  - Added `scenario_schema_v2.json` to template verification (was previously missing)
  - Verification now checks file existence, non-zero size, and setup-placeholder absence
  - Setup Section 6.0 reduced from ~100 lines to ~30 lines

---

## [0.8.0] - 2026-03-27

### 🗑️ Removed

- **TestRail Integration** — Removed all TestRail MCP server configuration, environment variables, and integration code.
  - Removed `testrail-mcp` MCP server from `gemini-extension.json`
  - Removed `TESTRAIL_API_KEY` and `TESTRAIL_DOMAIN` environment variables
  - Removed `testrail` metadata field from scenario schema
  - Removed TestRail result syncing from executor
  - Updated documentation to remove TestRail references
  - Migration path: scenarios without TestRail metadata continue to work unchanged

---

## [0.7.0] - 2026-03-27

### ✨ Added

- **Execute Command Enhancements** — Major UX and structural improvements to the `/mobile-automator:execute` command.
  - Added `--device="ID"` flag to bypass the interactive device selection menu and target a specific device.
  - Added `--all` flag to unconditionally execute all available scenarios without manual selection prompts.
  - Fully integrated structured `ask_user` tool calls natively for all interactive prompts (device selection, execution menu, confirmations).
  - Refined deprecation logic to evaluate v1 schema warnings early, *before* establishing device connections or running preconditions.

---

## [0.6.0] - 2026-03-20

### ✨ Added

- **Environment Persistence** — The generate command now remembers your last-used environment and skips the prompt on subsequent runs.
  - First run (or after clearing preferences): interactive prompt asks for environment and saves the selection to `mobile-automator/generate_preferences.json`
  - Subsequent runs: saved environment is used automatically with an `ℹ️` notice
  - `--set-environment="X"` — use environment X **and** save it as the new default preference
  - `--environment="X"` — one-time override, uses X for this run only without changing the saved preference
  - Stale preferences (environment removed from config) are detected automatically with a `⚠️` warning and the prompt re-appears
  - Single-environment projects skip the prompt entirely (always has, now also ignores flags cleanly)

---

## [0.5.0] - 2026-03-13

### ✨ Added

- **Test Report Command** — New `/mobile-automator:report` command generates aggregated test execution reports.
  - Supports multiple output formats: table (terminal), JSON, HTML
  - JUnit XML export for CI integration
  - Shows pass rate, failed scenarios, flaky steps, average duration
  - Filter by recent runs with `--last N` option (default: 10)

---

## [0.3.1] - 2026-02-25

### 🔄 Changed

- **Native Prompts** — Migrated user interaction prompts across `setup` and `generate` flows to use the structured `ask_user` tool natively.

---

## [0.3.0] - 2026-02-24


### ✨ Added

- **Tag-Based Filtering** — Organize, filter, and execute specific subsets of your scenarios using tags.
  - Added interactive prompt for tags during test scenario generation.
  - Added `--tag` filter to `execute` command with support for AND (`smoke,critical`), OR (`smoke|regression`), and NOT (`!flaky`).
  - Added new `/mobile-automator:list-tags` command to view the tag registry and counts across the testing suite.
  - Interactive execution menu now groups scenarios by primary tags when run without arguments.
  - Strict format validation enforcing lowercase alphanumeric + hyphens across schemas and commands.

---

## [0.2.0] - 2026-02-23

### ✨ Added

- **Expanded Assertion Types** — Supported assertion types increased to 27, organized with tiered categorization to handle simpler and complex edge cases.
- **New `!=` Comparison Operator** — Added support for the non-equality (`!=`) operator in assertion comparisons.
- **Two-Pass Semantic Intent Model** — Introduced a two-pass workflow for parsing test generation instructions to yield more reliable test assertions.
- **Schema Validation CI Workflow** — Added a GitHub Actions workflow that automatically validates the JSON syntax of all schemas, ensures Draft-07 conformance, and validates prototype scenarios against `scenario_schema_v2.json`.
- **TestRail Integration** — Bi-directional sync with TestRail test case management
  - Fetch test cases from TestRail via natural language step format with automation hints
  - Auto-convert TestRail steps to mobile-automator scenario JSON
  - Automatically sync test execution results back to TestRail
  - Includes device info, observations, and screenshots in TestRail test runs
- New MCP server: `testrail-mcp` for TestRail API access
- Optional `testrail` metadata field in scenario_schema_v2.json for 1:1 case mapping
- Environment variables `TESTRAIL_API_KEY` and `TESTRAIL_DOMAIN` for project-scoped configuration

### 🔄 Changed

- **Clarified Assertion Behaviors** — Improved documentation and instructions around `element_visible` and `list_item_count` assertions.
- **Skill Categories** — Reindexed skill categories within the project framework.
- **Documentation Updates** — Updated Gemini CLI installation source instructions in `CONTRIBUTING.md` and refreshed the "Last updated" date in `ROADMAP.md`.
- **Generator Skill Enhanced** — Detects and handles TestRail URLs for automated test case fetching
- **Executor Skill Enhanced** — Syncs results back to TestRail when scenario has testrail metadata

### ✅ Backward Compatible

- Manual test generation unchanged — TestRail is entirely optional
- Existing scenarios without `testrail` metadata work exactly as before

---

## [0.1.1] - 2026-02-18

### ✨ Added

#### Schema v2 — Smarter, More Reliable Test Scenarios
- **New default scenario format** — all generated scenarios now use schema v2 with `$schema_version: "2.0"` as a required root field
- **Named step IDs** — steps use descriptive snake_case string IDs (e.g., `"id": "tap_login"`) instead of integers; screenshots are now named accordingly (`step_tap_login.png` vs `step_3.png`)
- **Smart wait actions** — `wait_for_element`, `wait_for_element_gone`, `wait_for_loading_complete` replace fixed-time `wait`; eliminates the #1 source of test flakiness
- **Optional steps** — `optional: true` + `on_failure: "skip"` handles non-deterministic UI elements (promotional dialogs, permission prompts) without failing the test
- **Conditional steps** — `condition` field allows steps to be skipped based on device API level, runtime state, or whether a previous step was skipped
- **Retry logic** — `on_failure: "retry"` + `retry_policy: {max_attempts, backoff_ms}` distinguishes real bugs from transient failures
- **Variable capture** — `capture_value` action + `variables` root block captures dynamic values (prices, IDs, amounts) for cross-step verification
- **Nested conditional sub-flows** — `sub_steps` array expresses branching flows (e.g., "add address only if none exists") without requiring separate scenario files
- **New assertion types** — `pattern_match` (regex), `value_matches_variable`, `element_count` (with operators), `visual_state`, `text_changed` (state transitions like "Redeem" → "Redeemed")
- **Structured preconditions** — `preconditions` object with `app_state`, `device_actions`, `device_properties` enables automated pre-test setup
- **Clean metadata** — execution-time fields (`device_model`, `api_level`, `timestamp`) removed from scenario metadata; they belong in the result JSON

#### `/mobile-automator:migrate` — Interactive v1 → v2 Migration
- New command to upgrade existing v1 scenarios with a guided, human-supervised process
- Automatically converts: `$schema_version`, integer step IDs → named strings, assertion IDs, `after_step_id` references, metadata cleanup, preconditions restructuring
- Interactively handles ambiguous cases (fixed-time `wait` actions — asks what to wait *for*)
- Always creates a `.v1.bak` backup before writing any changes
- Lists what must be added manually after migration (intent the tool can't infer)

#### `MIGRATION.md` — Institutional Migration Guide
- 6 before/after JSON examples covering every major v1 → v2 change
- Clear breakdown of what the tool handles automatically vs. what requires human review
- Deprecation timeline table

#### `scenario_schema_v2.json` — Formal JSON Schema
- JSON Schema Draft-07 definition for all new scenario fields
- Validated against both prototype scenarios with zero errors

### 🔄 Changed

- **Generator SKILL.md** — updated to always produce v2 scenarios; expanded step translation guide (14 actions), pattern detection guide for smart waits, optional steps, conditional steps, retry, data capture, and nested sub-flows
- **Executor SKILL.md** — updated with full v2 execution path: condition evaluation, variable capture, sub-flow execution, retry logic, all 9 assertion types
- **Result schema** — extended additively with optional v2 fields (`schema_version`, `captured_variables`, step-level `retry_count`, `step_duration_ms`, `condition_evaluated`); `step_id` accepts both integer (v1) and string (v2)
- **`generate.toml`** — deprecation check when `--schema-version 1.0` flag is used
- **`execute.toml`** — deprecation check when a v1 scenario is detected
- **`setup.toml`** — copies `scenario_schema_v2.json` to workspace alongside v1 schema
- **`GEMINI.md`** — dual schema registry (v2 default + v1 legacy), expanded tool mapping table with all 14 action types
- **`README.md`** — updated schema section to describe v2, added `/mobile-automator:migrate` to commands table, updated project structure tree with named screenshot IDs and `scenario_schema_v2.json`
- **`CLAUDE.md`** — updated file structure, schema documentation, and namespace list to reflect all new files

### ⚠️ Deprecation Notice

Schema v1 is deprecated as of **2026-02-17**. The 12-month deprecation timeline:

| Phase | Period | Behavior |
|-------|--------|----------|
| Phase 1 | Now → 2026-08-17 | Non-blocking warning on v1 generate/execute |
| Phase 2 | 2026-08-17 → 2027-01-17 | New v1 generation blocked; execution requires acknowledgment |
| Phase 3 | 2027-01-17+ | Hard fail — v1 scenarios will not execute |

Migrate existing scenarios with `/mobile-automator:migrate <scenario_id>`. See MIGRATION.md for the full guide.

---

## [0.1.0] - 2025-02-13

### 🎉 First Beta Release

Mobile Automator's first beta release brings **intelligent mobile QA automation** to Gemini CLI. This isn't just another testing tool—it's an AI-powered extension that learns your app's architecture and generates customized testing skills specifically for your project.

**Note:** This is a pre-1.0 release. Breaking changes may occur in future updates as we refine the extension based on user feedback.

---

### ✨ Core Features

#### Intelligent Project Analysis
- **7-Section Setup Workflow**: Comprehensive project analysis that goes beyond basic configuration
  - Platform detection for Android, iOS, Flutter, React Native, Kotlin Multiplatform, and Compose Multiplatform
  - Environment discovery (production, staging, development, custom flavors)
  - **Environment-specific package ID inference**: Detects `applicationIdSuffix` for Android flavors and bundle ID overrides for iOS configurations
    - Android: Constructs full package IDs per flavor/buildType (e.g., `com.app.demo.staging`)
    - iOS: Detects configuration-specific bundle IDs from `.xcconfig` files and scheme settings
    - Stores mappings: `android_packages: {"demoStaging": "com.app.demo.staging", ...}`
  - **Architecture pattern detection**: Automatically recognizes MVVM, Clean Architecture, BLoC, Redux, MVP, VIPER
  - **Business domain extraction**: Understands what your app does by analyzing README, manifests, and store listings
  - **Loading indicator detection**: Greps source code for your specific progress indicators and shimmer effects
  - **Resume capability**: Interrupted setup can be resumed from the last successful step

#### Automatic Skill Generation
- **Project-specific skills**: Generated skills are customized with 13 placeholders populated from your codebase
- **Zero-configuration deployment**: Skills automatically installed to `.gemini/skills/` with no manual steps
- **Smart template path resolution**: Automatically detects extension installation method
  - Local development (linked): Reads `.gemini-extension-install.json` to find source path
  - GitHub installation: Uses templates directly from extension directory
  - Works seamlessly with both `gemini extensions link` and `gemini extensions install`
- **Placeholder replacement**: Template variables like `{{project_name}}`, `{{architecture}}`, `{{loading_indicators}}` are automatically replaced with detected values
- **Schema distribution**: Test scenario and result schemas automatically copied to workspace
- **Mobile-MCP tools reference**: Self-contained tool mapping documentation (`mobile-mcp-tools.md`) distributed with skills for offline reference

#### Natural Language Test Generation
- **Multi-format input support**: Accepts numbered lists, arrow notation, or conversational descriptions
- **Real device execution**: Tests run on actual devices/emulators, not simulations
- **Screenshot evidence**: Captures reference screenshots at every checkpoint
- **Structured JSON output**: Generates formal test scenarios following a production-grade schema

#### Intelligent Test Execution
- **Automatic precondition handling**: Reads scenario preconditions and handles them intelligently
  - `fresh_install`/`app_uninstalled`: Automatically uninstalls, builds, and reinstalls without prompting
  - `app_not_previously_installed`: Clears all app data before fresh install
  - State preconditions (`user_logged_out`, `dark_mode_enabled`): Configured during test setup
  - No more manual setup steps or redundant questions
- **Environment-aware package selection**: Uses correct package ID based on scenario's environment
  - Reads `metadata.environment` from scenario
  - Selects appropriate package from `android_packages` or `ios_bundle_ids` mapping
  - Ensures tests run against the correct flavor/configuration
- **Flakiness detection**: Automatically detects and flags timing-related test failures
  - Retries once on suspected timing issues
  - Distinguishes real bugs from loading delays
  - Suggests test improvements
- **Regression spotting**: Notices visual changes beyond explicit assertions
  - Detects missing elements that were present in reference
  - Flags new elements that weren't there before
- **State-aware failure analysis**: Provides diagnostic context for failures
  - Dark mode vs light mode mismatches
  - Device differences (Pixel 6 vs Pixel 8)
  - Network state, keyboard visibility, orientation
- **Semantic visual testing**: Uses AI vision for screenshot comparison instead of brittle pixel-matching
  - Focuses on screen purpose and key elements
  - Tolerates minor rendering differences
  - Catches functional regressions while ignoring cosmetic changes

---

### 🏗️ Architecture

#### 3-Tier Command Delegation
- **Tier 1 - Extension Commands**: Pre-flight checks, device detection, validation
  - `/mobile-automator:setup` - One-time project analysis and skill installation
  - `/mobile-automator:generate` - Test scenario generation wrapper
  - `/mobile-automator:execute` - Test execution wrapper
- **Tier 2 - Workspace Skills**: Project-specific testing logic
  - `mobile-automator-generator` - Customized test recorder
  - `mobile-automator-executor` - Intelligent test runner
- **Tier 3 - Automation Engine**: Device control primitives via `mobile-mcp`
  - Platform-agnostic device automation
  - Real device/emulator support
  - Cross-platform compatibility

#### Wrapper Pattern
- Commands handle infrastructure (device connection, app installation)
- Skills contain domain logic (test recording, execution, validation)
- Clean separation of concerns enables maintainability and extensibility

---

### 📱 Platform Support

| Platform | Detection | Build Support | Device Automation |
|----------|-----------|---------------|-------------------|
| **Android Native** | ✅ Gradle patterns | `./gradlew assemble*` | ✅ Emulator + Real Device |
| **iOS Native** | ✅ Xcode patterns | `xcodebuild` | ✅ Simulator + Real Device |
| **Flutter** | ✅ `pubspec.yaml` | `flutter build` | ✅ All platforms |
| **React Native** | ✅ Metro bundler | `npx react-native run-*` | ✅ All platforms |
| **Kotlin Multiplatform** | ✅ KMP structure | Gradle + Xcode | ✅ Android + iOS |
| **Compose Multiplatform** | ✅ CMP structure | Gradle + Xcode | ✅ Android + iOS |

---

### 🎯 Commands

#### `/mobile-automator:setup`
One-time setup command that analyzes your project and installs customized testing skills.

**What it does:**
- Detects platform and build configuration
- Discovers environments (staging, production, etc.)
- Infers app package IDs from build files
- Analyzes architecture patterns and business domain
- Detects project-specific loading indicators
- Generates customized skills with populated placeholders
- Creates test artifact directory structure

**Features:**
- Interactive with smart defaults
- Resume capability if interrupted
- State management for reliability

#### `/mobile-automator:generate`
Generates test scenarios from natural language descriptions.

**Features:**
- Device/emulator auto-detection
- Multi-device selection support
- Optional build and install
- Natural language step parsing (numbered lists, arrows, conversational)
- Real-time device execution with recording
- Reference screenshot capture
- JSON scenario file generation
- Schema validation

#### `/mobile-automator:execute`
Executes saved test scenarios and produces intelligent reports.

**Features:**
- Single scenario, multiple scenarios, or tag-based execution
- Run all scenarios via interactive option (select "All scenarios" when prompted)
- Device/emulator auto-detection
- Step-by-step replay with validation
- Screenshot comparison
- Flakiness detection with automatic retry
- Regression spotting
- State-aware failure diagnostics
- Detailed JSON result reports

---

### 📋 Test Scenario Schema

Production-grade JSON schema for test scenarios:

**Key Fields:**
- `scenario_id` - Unique snake_case identifier
- `platform` - android | ios | cross-platform
- `app_package` - Bundle ID or package name
- `preconditions` - Required state before execution (e.g., "fresh_install")
- `tags` - Categorization (e.g., "smoke", "regression", "authentication")
- `metadata` - Version, device, API level, environment, timestamp
- `steps` - Action sequence with checkpoints and expected states
- `assertions` - Validation rules with types and tolerances

**Supported Actions:**
- `launch_app`, `tap`, `type`, `swipe`, `press_button`, `wait`, `open_url`

**Supported Assertions:**
- `screenshot_match` - Semantic visual comparison
- `element_exists` - UI element presence validation
- `element_text` - Text content verification
- `element_not_exists` - UI element absence validation

---

### 📊 Test Result Schema

Comprehensive result schema with diagnostic data:

**Key Fields:**
- `run_id` - Unique run identifier (format: `run_YYYYMMDD_HHMMSS`)
- `status` - passed | failed | error
- `steps_executed` - Per-step results with retry flags
- `assertion_results` - Detailed pass/fail with context
- `observations` - Structured diagnostic insights
- `duration_seconds` - Execution time
- `metadata` - Execution environment details

**Observation Types:**
- `regression` - Visual changes beyond explicit assertions
- `flakiness` - Timing-related failures with retry behavior
- `state_context` - Device/environment context for failures

---

### 🧠 Advanced Features

#### Architecture Pattern Detection
Automatically recognizes common mobile architecture patterns:
- **MVVM** - ViewModel, LiveData patterns
- **Clean Architecture** - Domain, data, presentation layers
- **BLoC** - Business Logic Component (Flutter)
- **Redux/MVI** - Reducer, store, actions
- **MVP/VIPER** - Presenter, interactor patterns

Skills are customized to understand your specific architecture's naming conventions and structure.

#### Loading Indicator Auto-Detection
Greps source code for platform-specific loading patterns:
- **Android**: CircularProgressIndicator, LinearProgressIndicator, ProgressBar, ShimmerEffect, ContentLoadingProgressBar
- **iOS**: UIActivityIndicatorView, ProgressView, SkeletonView
- **Flutter**: CircularProgressIndicator, LinearProgressIndicator, Shimmer
- **React Native**: ActivityIndicator, SkeletonPlaceholder
- **Custom**: Pattern matching for `*Loading*`, `*Spinner*`, `*Shimmer*`, `*Skeleton*`

Test executor automatically waits for your specific loading indicators during test execution.

#### Flakiness Detection
Intelligent analysis to distinguish bugs from timing issues:
- Automatic retry on suspected timing failures
- Retry behavior flagged in results
- Root cause analysis (loading delay, animation, network dependency)
- Test improvement suggestions

#### Semantic Visual Testing
AI-powered screenshot comparison that focuses on functionality:
- Screen identity verification
- Key element presence/absence checking
- Text content validation
- Layout structure comparison
- Tolerant to minor rendering differences (anti-aliasing, font smoothing)
- Resilient to cosmetic changes while catching functional regressions

---

### 📂 Project Structure

Generated workspace structure after setup:

```
your-mobile-project/
├── mobile-automator/               # Test artifacts
│   ├── config.json                # Auto-generated project config
│   ├── index.md                   # Documentation
│   ├── scenarios/                 # Test scenario JSON files
│   ├── screenshots/               # Reference screenshots
│   └── results/                   # Test execution reports
│
└── .gemini/
    └── skills/                    # Generated testing skills
        ├── mobile-automator-generator/
        │   ├── SKILL.md          # Customized for YOUR project
        │   └── references/
        │       └── scenario_schema.json
        └── mobile-automator-executor/
            ├── SKILL.md          # Customized for YOUR project
            └── references/
                └── result_schema.json
```

---

### 🔧 Technical Details

#### Integration with mobile-mcp
- Automation engine: `@mobilenext/mobile-mcp@latest`
- Delivered via `npx` for zero-install friction
- Provides cross-platform device automation primitives:
  - `mobile_launch_app`, `mobile_click_on_screen_at_coordinates`
  - `mobile_take_screenshot`, `mobile_save_screenshot`
  - `mobile_type_keys`, `mobile_swipe_on_screen`
  - `mobile_list_elements_on_screen`, `mobile_press_button`
  - `mobile_open_url`, `mobile_list_available_devices`

#### Template System
- 13 customizable placeholders for project-specific skills
- Automatic population from codebase analysis
- Verification that no placeholders remain after installation
- Schema files automatically distributed to workspace

#### State Management
- `mobile-automator/setup_state.json` tracks setup progress
- Resume capability at any section
- Rollback protection for safe interruption
- **No automatic git commits**: User maintains full control over version control
  - Setup creates files but doesn't commit them
  - Users can review changes before committing
  - Supports custom commit message conventions and workflows

---

### 📚 Documentation

#### User Documentation
- **README.md**: Comprehensive user guide with quick start, examples, and troubleshooting
- **mobile-automator/index.md**: Generated project-specific documentation

#### Developer Documentation
- **CLAUDE.md**: Architecture, workflows, and development guide
- **GEMINI.md**: AI context with schema registry and tool mappings

#### Schema Documentation
- **scenario_schema.json**: Formal JSON schema for test scenarios
- **result_schema.json**: Formal JSON schema for execution results

---

### 🎨 User Experience

#### Interactive Setup
- Smart defaults based on project detection
- Confirmation prompts for all detected values
- User correction capability for any auto-detected value
- **Sequential question flow**: Questions asked one at a time with explicit wait steps
  - No more simultaneous questions causing confusion
  - Clear "WAIT for response" instructions prevent AI from jumping ahead
  - Two-step process: confirm auto-detected values → then ask for business-critical paths
- Clear progress indicators
- Resumable workflow

#### Multi-Format Input
Test generation accepts various natural language formats:
- **Numbered lists**: `1. open app 2. tap login 3. enter email`
- **Arrow notation**: `fresh install -> open -> validate UI`
- **Conversational**: Full sentences describing the flow

#### Rich Reporting
Execution reports include:
- Pass/fail summary with counts
- Per-step execution details
- Screenshot evidence for every checkpoint
- Flakiness flags with retry information
- Regression observations
- State context for failures
- Suggestions for test improvements

---

### 🔐 Best Practices Built-In

#### Security
- Protected directories detection prevents source code modification
- Read-only operations during test generation
- No credentials or secrets in generated files

#### Reliability
- Automatic retry logic for flaky steps
- State management for resumable operations
- Validation at every stage
- Schema enforcement for data integrity

#### Maintainability
- Clean 3-tier architecture
- Separation of concerns (infrastructure vs domain logic)
- Template-based skill generation for consistency
- Git integration for change tracking

---

### 🚀 Getting Started

```bash
# Install extension
gemini extensions install https://github.com/sh3lan93/mobile-automator

# Navigate to mobile project
cd your-mobile-project

# Run setup (one time)
gemini
> /mobile-automator:setup

# Generate test
> /mobile-automator:generate

# Execute test
> /mobile-automator:execute scenario_name
```

---

### 📦 What's Included

- Extension manifest with MCP server integration
- Three command files (setup, generate, execute)
- Two skill templates with 13 customizable placeholders
- Two JSON schemas (scenario, result)
- Comprehensive documentation (README, CLAUDE.md, GEMINI.md)
- Example scenarios and usage patterns
- Troubleshooting guides

---

### 🙏 Acknowledgments

- **mobile-mcp**: Device automation engine
- **Gemini CLI**: AI-powered CLI platform

---

### 📄 License

Apache License 2.0

---

### 🔗 Links

- **Repository**: https://github.com/sh3lan93/mobile-automator
- **Issues**: https://github.com/sh3lan93/mobile-automator/issues
- **Documentation**: https://github.com/sh3lan93/mobile-automator#readme

---

**Mobile Automator 0.9.0** - Built with ❤️ for mobile QA engineers
