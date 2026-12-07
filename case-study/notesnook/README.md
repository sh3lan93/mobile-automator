# Notesnook case study (#374)

This directory holds the real-app case study for issue
[#374](https://github.com/sh3lan93/glight/issues/374): agent-free
`mauto run` replaying a suite of scenarios against an Android app we did not
write and do not control, measuring pass rate, flakiness and time on both
device engines.

The study was run before the 2.0 rename, on release 0.43.6, when Greenlight was
published as `mobile-automator` and its command was `mauto`. The workflow still
installs that release, so this directory keeps those names.

The app is [Notesnook](https://github.com/streetwriters/notesnook)
(`streetwriters/notesnook`, GPL-3.0), an open-source notes app built with
React Native. We drive its published release APK, downloaded from its GitHub
releases and checked against a pinned SHA-256. We never modify, rebuild or
redistribute it: this repo holds only the release URL, the checksum and the
package id, in [`app.env`](app.env), which the workflow, `ci/fetch-apk.sh` and
the lint guards all read.

| File | What it is |
|---|---|
| [`app.env`](app.env) | The pinned release, the APK URL and SHA-256 per ABI, the package id |
| [`scenarios/`](scenarios/) | The scenarios, schema 2.1, platform-agnostic |
| [`ci/fetch-apk.sh`](ci/fetch-apk.sh) | Downloads the APK for one ABI and fails closed on a checksum mismatch |
| [`ci/aggregate.js`](ci/aggregate.js) | Folds the replay runs into pass, flake and timing tables |
| [`ci/settle-emulator.sh`](ci/settle-emulator.sh) | Waits out boot-time "isn't responding" dialogs before a CI replay |
| [`authoring-log.md`](authoring-log.md) | How each scenario was written and every correction it needed |
| [`results/`](results/) | The recorded dispatches' tables |

## Scenarios

One row per file in `scenarios/`. Each scenario creates what it needs and
removes it again, so the suite runs one scenario after another on one
install.

| Scenario | What it checks |
|---|---|
| `create_note.json` | A new note with a title is listed on the notes home |
| `edit_note_title.json` | Renaming a note from the editor leaves only the new title in the list |
| `first_run_offline_home.json` | Onboarding (when the install is fresh) ends on the notes home in offline mode, with the not-logged-in banner |
| `notebook_create_delete.json` | A notebook can be created from the side menu, is listed, and is gone after deleting it |
| `pin_note.json` | Pinning a note adds a PINNED section to the list |
| `search_finds_note.json` | Searching for part of a note's title reports one result naming the note |
| `search_no_results.json` | A search no note matches shows the no-results message |
| `settings_font_size.json` | The editor's default font size can be raised from 16 to 17 in Settings (and is set back) |
| `sort_by_title.json` | Switching the list sort to Title marks Title as selected (and is switched back) |
| `tag_note.json` | A tag assigned from the note actions sheet shows on the note's row |
| `trash_and_restore.json` | A note moved to trash can be restored from Trash and is back in Notes |

The scenarios are guarded by `tests/lint/case-study-scenarios.test.js`: strict
validation, mechanical assertions only (so `mauto run` never ends
`incomplete`), no OS element ids, the package from `app.env`, and this table
one-to-one with the directory.

## Reproduce locally

You need `mauto` installed (`npm i -g mobile-automator`), `adb`, and one
Android emulator running. Commands run from this directory
(`case-study/notesnook/`).

1. Fetch the pinned APK for your emulator's ABI: `arm64-v8a` for an AVD on
   Apple silicon, `x86_64` on an Intel host (and in CI). The script checks the
   SHA-256 and deletes the file on a mismatch.

   ```bash
   bash ci/fetch-apk.sh arm64-v8a /tmp/notesnook.apk
   adb install /tmp/notesnook.apk
   ```

2. Create the mauto workspace here (it is git-ignored) and pick the engine to
   measure:

   ```bash
   mauto setup --mode agnostic
   mauto config set engine mobilecli   # or: legacy
   mauto session end
   ```

   After switching from mobilecli to legacy on Android, the device can stay
   held by mobilecli's on-device server; see the root `CLAUDE.md`'s known
   rough edges for the release command.

3. Replay every scenario with retries off, through the showcase's generic
   replay script (the device id is the one `mauto devices` lists). The script
   calls the 2.0 command unless `GLIGHT` names another binary, so point it at
   `mauto`:

   ```bash
   GLIGHT=mauto REPLAY_RETRIES=0 ../../showcase-app/ci/replay.sh <device-id> /tmp/cs/run1 scenarios/*.json
   ```

   It writes `summary.tsv`, `junit/` and `logs/` into the output directory and
   exits 1 when a scenario failed.

4. Aggregate. `ci/aggregate.js` reads a parent directory with one
   subdirectory per run, each holding replay.sh's output plus a `meta.json`
   that the workflow writes and you write by hand locally (the contract is in
   the script's header):

   ```bash
   printf '{"engine":"mobilecli","run":1,"suite_seconds":0}\n' > /tmp/cs/run1/meta.json
   node ci/aggregate.js /tmp/cs /tmp/cs-results
   ```

   The tables land in `/tmp/cs-results/summary.md` and `summary.json`.

## Reproduce in CI

The workflow is
[`.github/workflows/case-study-notesnook.yml`](../../.github/workflows/case-study-notesnook.yml).
It is dispatch only: it never runs on a pull request, a push or a schedule,
and it is never a required check. Start it from the Actions tab ("Case Study
(Notesnook)" → Run workflow) or with:

```bash
gh workflow run case-study-notesnook.yml
```

One dispatch runs the whole suite 5 times on each engine, each run on a fresh
x86_64 API 36 emulator with retries off, then an `aggregate` job uploads the
`case-study-results` artifact with the pass, flake and timing tables. The
mauto release it measures is pinned in the workflow's `MAUTO_VERSION`. Its
wiring is guarded by `tests/lint/case-study-workflow.test.js`.

## Recorded results

Each dispatch's aggregated tables are committed under
[`results/<run-id>/`](results/), with an index in
[`results/README.md`](results/README.md) saying which run is the published
one and why the others are not. The write-up is the docs site's
[Notesnook case study](../../docs/case-studies/notesnook.md).

## Known limits

The full list, with the evidence for each, is in
[`authoring-log.md`](authoring-log.md#limits-found). In short:

- The scenarios run in sequence on one install, and each cleans up after
  itself (notes trashed, notebook and tag deleted, settings set back), so a
  later scenario does not depend on an earlier one.
- Onboarding is part of a conditional prelude every scenario carries. It runs
  only in whichever scenario runs first on a fresh install; on an install
  that is already set up it is skipped.
- On the legacy engine, `clear_text` is unavailable on Android, which blocks
  every scenario that names a note.
- Android only; iOS was not run.

The suspected tool defects the authoring found, and the issues they were filed
as, are at the end of [`authoring-log.md`](authoring-log.md#suspected-tool-defects).
