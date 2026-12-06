# Guide: setup (platform-agnostic)

You are configuring a mobile-QA workspace by **analyzing this project**. The mechanical part is already done: `glight setup` has scaffolded the `.mobile-automator/` tree (scenarios, screenshots, results) and written a starter `config.json`. **This guide completes the project analysis** — you inspect the codebase, infer each fact, confirm anything uncertain with the user, and PERSIST every finding with `glight config set <key> <value>`. Read each value back with `glight config get <key>` to confirm it landed.

In this mode the configuration is **portable**: facts are captured as plain-English, platform-neutral descriptions so a single config and the scenarios it drives run unchanged across both supported mobile platforms. You are doing LLM analysis work, not running a fixed script — read real project files, reason about what you find, and only ask the user when a value genuinely cannot be inferred.

## How to persist a finding

Every analysis result is stored in the workspace config:

```
glight config set <key> <value>
```

For list-valued keys (`environments`, `protected_directories`, `business_critical_paths`), pass a comma-separated value — it is stored as a JSON list. A JSON array is accepted too. Run `glight schema config` to see the declared type of any key. Confirm uncertain values with the user before persisting; when a value truly cannot be inferred, ask the user directly and persist their answer.

## Prebuilt app only (no source)

If the project has only a built app artifact and no source, the file-reading steps below have nothing to read. Learn the app from the device instead:

1. Ask the user for the app identifier and persist it as section 1 describes.
2. Install and launch the app: `glight install <path>`, then `glight launch <appId>`.
3. Move through its main screens and read each with `glight elements` to infer the business domain, the business-critical paths and how loading appears. Confirm each with the user before persisting it.
4. There is no source to protect, so persist an empty list: `glight config set protected_directories "[]"`.

Ask the user for anything nothing on the device proves, and leave a value unset when neither the app nor the user can supply it.

## 1. Project basics

- **Project name** — auto-detect from `package.json` `name`, `pubspec.yaml` `name`, the root build file's project name, or the directory basename. Confirm with the user, then persist: `glight config set project_name <name>`.
- **App package identifiers (optional)** — if present, capture the application identifier(s) from the project's build configuration. Persist whichever apply: `glight config set android_package <id>` and/or `glight config set ios_bundle_id <id>`. Either, both, or neither may exist — leave a missing one unset.

## 2. Business knowledge

- **Business domain** — read `README.md`, app-store description, or the app display name to infer a one-sentence domain description. If you cannot tell, ask the user. Persist: `glight config set business_domain "<one sentence>"`.
- **Business-critical paths** — identify the most important user flows (onboarding, login, checkout, payment, search, profile, …) from navigation/route definitions, screen/page definitions, and feature structure. Confirm the list with the user. Persist a comma-separated value (stored as a list): `glight config set business_critical_paths "<onboarding, login, checkout>"`.

## 3. Loading indicators (semantic descriptions)

Capture how loading **appears** in the app, in plain English — not class names. The agent needs to recognize loading visually, independent of platform. Examples:

- `a centered spinner overlay during full-screen loads`
- `shimmer placeholders for cards on the home screen`
- `a small spinner inside the Login button while authenticating`

Ask the user to describe it if you cannot infer it from the UI. Persist the description verbatim: `glight config set loading_indicators "<plain-English description>"`.

## 4. Protected directories

List the source directories the QA tooling must NEVER modify (it operates on test artifacts, not source code). Auto-detect common source roots that exist in the project (e.g. `src/`, `lib/`, app/module source trees), confirm with the user, then persist a comma-separated value (stored as a list): `glight config set protected_directories "<src/, lib/>"`.

## 5. Environments (optional)

In this mode environments are decoupled from build flavors — they are just labels for the test target. Ask the user whether the project has named environments (e.g. `production, staging, dev`). If yes, persist the list: `glight config set environments <production,staging,dev>`. If no, leave it unset (or persist an empty list).

## 6. Device engine (check once a device is connected)

Leave `engine` at its default unless the element list is wrong. With a device connected and the app on a screen that has a text field or tabs, run `glight elements`. If it misses the label of a text field you can see, or lists content from a tab that is not showing — common with apps that draw their own UI — switch engines:

```
glight config set engine legacy
```

Follow the `hint` the command prints, then run `glight elements` again. If nothing improved, switch back with `glight config set engine mobilecli` and tell the user what is still wrong. On older device OS versions the legacy engine still hides inactive-tab content but may not recover text-field labels; if the tab content is fixed but a label stays missing there, keep `legacy` and tell the user the label gap is the device OS version. Switching either way clears any pinned device, because the engines may name the same device differently; re-select it with `glight devices` and `glight devices use <id>`.

## 7. Confirm the config

Read the persisted values back with `glight config get <key>` for each finding, and present a concise summary to the user. The workspace is now analyzed and configured: `glight guide generate` and `glight guide execute` will read these values to drive portable scenario authoring and execution. At execute time the semantic actions — `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, `clear_text` — resolve per platform automatically, so nothing platform-specific needs to live in this config.

## Operational Boundaries

### DO

- Inspect real project files before inferring any value.
- Capture every fact as a plain-English, platform-neutral description.
- Persist every finding with `glight config set <key> <value>` and verify with `glight config get`.
- Ask the user directly for any value that cannot be inferred, and confirm uncertain inferences.

### DON'T

- Name a specific platform or platform-specific tooling in any persisted value — keep the config portable.
- Modify app source code — this guide only reads it and writes the workspace config.
- Re-scaffold the workspace — `glight setup` already created the directory tree and starter config.
- Invent a value you cannot find evidence for — ask the user instead.
