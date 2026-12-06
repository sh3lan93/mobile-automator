---
title: "Upgrade to 2.0"
description: "Move a mobile-automator 1.x project to Greenlight 2.0 in three steps: install glight-cli, run glight migrate in each project, and rename your environment variables."
---

# Upgrade to 2.0

2.0 renames the tool from `mobile-automator` to Greenlight. The command is `glight`, the npm package is `glight-cli`, the workspace folder is `.glight/` and the environment variables start with `GLIGHT_`. Nothing else changed: every verb, option, exit code and schema of 1.x is in 2.0, and your scenarios, results and `config.json` are valid as they are.

The 1.x names do not work in 2.0. There is no alias and no fallback, and the [Stability Promise](../reference/stability.md#the-1x-names-were-removed-in-20) says why. Upgrading takes three steps.

## The three steps

### 1. Install `glight-cli`

Stop a session daemon that 1.x left running, then install the new package:

```bash
pkill -f mauto-session-daemon     # 2.0 cannot find or stop a 1.x daemon
npm i -g glight-cli
glight --version
```

The two packages share no command name, so they can be installed side by side. When every project is migrated, remove the old one with `npm uninstall -g mobile-automator`.

### 2. Run `glight migrate` in each project

```bash
cd path/to/your-app
glight migrate
```

Run it once per project, from the project root or any directory below it. It takes no flags, prints one JSON envelope and is safe to run again. Until a project is migrated, every verb that needs its workspace fails with `error.kind: "environment"` (exit `5`) and a hint that names `glight migrate`.

### 3. Rename your environment variables

Change `MAUTO_` to `GLIGHT_` wherever you set one: your shell profile, CI workflows, Dockerfiles and scripts. The suffixes and the values are the same.

| 1.x | 2.0 |
|---|---|
| `MAUTO_LOG_DIR` | `GLIGHT_LOG_DIR` |
| `MAUTO_LOG_LEVEL` | `GLIGHT_LOG_LEVEL` |
| `MAUTO_RUN_ID` | `GLIGHT_RUN_ID` |
| `MAUTO_TELEMETRY` | `GLIGHT_TELEMETRY` |
| `MAUTO_TELEMETRY_HOST` | `GLIGHT_TELEMETRY_HOST` |
| `MAUTO_TELEMETRY_TOKEN` | `GLIGHT_TELEMETRY_TOKEN` |
| `MAUTO_TIMEOUT_SCALE` | `GLIGHT_TIMEOUT_SCALE` |
| `MAUTO_TRUST_WORKSPACE_OWNER` | `GLIGHT_TRUST_WORKSPACE_OWNER` |

A variable set under its old name is ignored, with one exception, described under [Telemetry opt-out](#telemetry-opt-out). A running session daemon keeps the `GLIGHT_TIMEOUT_SCALE` it started with, so run `glight session end` after setting that one.

Then check the result:

```bash
glight doctor
```

## What `glight migrate` does

| What | Action | Detail |
|---|---|---|
| The workspace folder | **Moves** | Renames `.mobile-automator/` to `.glight/`. Nothing inside is rewritten: scenarios, results, memory and `config.json` are the same bytes |
| Telemetry consent | **Copies** | Copies this project's entry from the 1.x per-user record (`mauto/telemetry-consent.json` in your config directory) to the 2.0 one (`glight/telemetry-consent.json`). Other projects' entries are not copied, an entry already in the 2.0 record is not overwritten, and the 1.x file is left as it is |
| Agent files | **Replaces** | For each agent that still has files 1.x `init` generated (the `mobile-automator-<topic>` skills and commands, the Cursor rule `mobile-automator.mdc`) or the 1.x `mauto` MCP server entry: writes what `glight init` writes for that agent, then removes the 1.x files and the skill folders they leave empty |
| An edited `mauto` MCP entry | **Leaves** | The `mauto` entry is removed from `.mcp.json` or `.cursor/mcp.json` only when it is exactly the one 1.x wrote. An entry you edited stays, and the hint says so: remove it by hand |
| `.gitignore` | **Only reports** | Lists the lines that name `.mobile-automator` in `data.leftovers.gitignore`. Change them to `.glight` yourself |
| Environment variables | **Only reports** | Lists the `MAUTO_*` variables that are set in `data.leftovers.env`, by name. The hint gives each new name |

It does not stop a daemon, rename the old log file `.logs/mauto.ndjson` (2.0 writes `.logs/glight.ndjson` beside it), or handle the older visible `mobile-automator/` folder from before the workspace was hidden, which keeps its own hint.

It refuses with `error.kind: "environment"`, before touching anything, when:

- both `.mobile-automator/` and `.glight/` exist in the project. Keep one and run it again;
- there is no `.mobile-automator/` workspace at or above the current directory, up to the repository root;
- `.mobile-automator` is a symbolic link, is not a directory, belongs to another user or is writable by every user.

The folder is renamed first. If a later step fails, such as a malformed `.mcp.json`, the message says the folder is already moved and `data.failed[]` names the step. Fix the cause and run `glight migrate` again to finish. The [CLI Verbs reference](../reference/cli-verbs.md#migrating-a-1x-workspace) has the full `data` payload.

## What `glight doctor` checks

`glight doctor` reports what a 1.x install left behind. It only reports: it changes nothing, and a leftover never changes `ok` or the exit code. `data.checks[]` always holds these four checks, each with a `status` of `pass` or `warn`, and every `warn` is also written out in the hint.

| Check | Warns when | Fix |
|---|---|---|
| `previous_workspace` | The project's workspace is still `.mobile-automator/` | `glight migrate` |
| `previous_host_files` | An agent file 1.x `init` generated still exists, or `.mcp.json` / `.cursor/mcp.json` still has the 1.x `mauto` server entry | `glight migrate`; remove an edited entry by hand |
| `previous_gitignore` | The project `.gitignore` has lines that name `.mobile-automator` | Change them to `.glight` |
| `previous_env_vars` | A `MAUTO_*` variable is set. It is listed by name with its new name; a value is never printed | Rename the variable |

## A 1.x daemon still running

2.0 identifies its session daemon by the new name, so it neither reuses nor stops a daemon that 1.x started. Stop it yourself:

```bash
pkill -f mauto-session-daemon
```

Do this before the first 2.0 device verb, so that two daemons are not driving the same device.

## Telemetry opt-out

`MAUTO_TELEMETRY=0` still turns telemetry off in 2.0, for the CLI and for the device engine, so an opt-out made before the rename keeps holding. It is the only 1.x name 2.0 reads. Any other value under that name has no effect, and it never turns telemetry on. `glight doctor` marks it `still_read: true`. Rename it to `GLIGHT_TELEMETRY=0` when you rename the others.

Telemetry is off by default. If you had opted a project in under 1.x, `glight migrate` copies that consent across; a project you do not migrate with the verb stays off until you run `glight telemetry enable` in it.

## Old name, new name

| | 1.x | 2.0 |
|---|---|---|
| Product | mobile-automator | Greenlight |
| npm package | `mobile-automator` | `glight-cli` |
| Command | `mauto` (also `mobile-automator`) | `glight` (also `glight-cli`, for `npx glight-cli <verb>`) |
| Session daemon | `mauto-session-daemon` | `glight-session-daemon` |
| Workspace folder | `.mobile-automator/` | `.glight/` |
| Environment variables | `MAUTO_*` | `GLIGHT_*` |
| Skills and slash commands | `mobile-automator-generate`, `-execute`, `-setup` | `glight-generate`, `-execute`, `-setup` |
| Cursor rule | `mobile-automator.mdc` | `glight.mdc` |
| MCP server entry | `mauto` | `glight` |
| Telemetry consent record | `mauto/telemetry-consent.json` | `glight/telemetry-consent.json` |
| CLI event log | `.logs/mauto.ndjson` | `.logs/glight.ndjson` |

Two 1.x names remain in result files, because the result schema is frozen: the verdict source `judge.by: "mauto"` and the field `executor.mauto_version`.

## Related

- [CLI Verbs: migrating a 1.x workspace](../reference/cli-verbs.md#migrating-a-1x-workspace)
- [Stability Promise](../reference/stability.md)
- [Changelog](../changelog.md)
