# Reel Tracker (showcase app)

A small Compose Multiplatform movie tracker for Android and iOS, built on [TMDB](https://www.themoviedb.org). It sits beside the Sample Shop fixture in `sample-app/`: Sample Shop is the deterministic target the CI E2E drives, while this app shows Greenlight driving a real cross-platform app with live data, one scenario for both platforms. PRD: https://github.com/sh3lan93/glight/issues/304

The [walkthrough](#walkthrough) below goes from a fresh clone to replaying a shipped scenario on Android and iOS, then recording a flow of your own and replaying it on the other platform. The reference sections after it describe the scenarios and the app's test hooks.

## No UI test code

The app has no UI test code by design: no Espresso, no XCUITest, no Compose UI tests, and no UI test dependency or source set. Its on-device behaviour is checked only by the JSON scenarios in `scenarios/`, which target what a person sees (on-screen text and accessibility labels), never a test tag.

You can check it yourself. From `showcase-app/`, both of these print nothing:

```bash
grep -rniE 'espresso|androidx\.test|ui-test|uiTest|xcuitest|UITests' \
  --include='*.kts' --include='*.toml' --include='*.pbxproj' .
find . -type d \( -name androidTest -o -name androidInstrumentedTest -o -name '*UITests' \) -not -path '*/build/*'
```

`tests/lint/showcase-scenarios.test.js` fails the build if a UI test dependency or source set is added.

## Walkthrough

### 1. Clone and add your TMDB key

```bash
git clone https://github.com/sh3lan93/glight
cd glight/showcase-app
```

The app calls TMDB with your own free key; no key is committed.

1. Create a TMDB account and request a v3 API key at https://www.themoviedb.org/settings/api.
2. Copy `tmdb.properties.example` to `tmdb.properties` (git-ignored) and paste the key after `TMDB_API_KEY=`.

Without a key the app opens on an "Add your TMDB key" screen; a key TMDB rejects gets its own message.

### 2. Build and install on an emulator and a simulator

Requires JDK 17 and the Android SDK; the iOS build also needs Xcode. Run from `showcase-app/`.

Gradle needs to know where the Android SDK is. Either export `ANDROID_HOME`, or create `showcase-app/local.properties` (git-ignored) with one line:

```properties
sdk.dir=/path/to/Android/sdk
```

Without one of them the build fails with "SDK location not found".

Android (a booted emulator):

```bash
./gradlew :androidApp:installDebug
```

iOS (a booted simulator, Apple-silicon Mac):

```bash
xcodebuild -project iosApp/iosApp.xcodeproj -scheme iosApp -configuration Debug \
  -sdk iphonesimulator -derivedDataPath build/ios CODE_SIGNING_ALLOWED=NO build
xcrun simctl install booted "build/ios/Build/Products/Debug-iphonesimulator/Reel Tracker.app"
```

Unit tests (non-UI logic only):

```bash
./gradlew :shared:testAndroidHostTest :shared:iosSimulatorArm64Test
```

### 3. Install Greenlight and create a workspace

```bash
npm i -g glight-cli
```

Then, still in `showcase-app/`:

```bash
glight init --agent claude      # or: cursor | gemini | copilot | agents
glight setup --mode agnostic
glight devices
```

`glight init` installs the skills and commands your agent uses to record scenarios (step 6). `glight setup --mode agnostic` creates the workspace `showcase-app/.glight/`, which holds your config, recorded scenarios, results and screenshots. `showcase-app/.gitignore` keeps it out of git. `glight devices` lists the booted emulator and simulator with their ids; you pass an id to `--device` below.

The default device engine works for this app. Switch to the legacy engine only if `glight elements` on a screen shows a missing label or content from a screen that is not on display:

```bash
glight config set engine legacy
```

The setup guide may suggest legacy more often than this app needs it (#379).

### 4. Replay a shipped scenario on Android

```bash
glight run scenarios/browse_popular.json --device <android-id>
```

Use the emulator's id from `glight devices`, for example `Pixel_9_Pro` (an emulator is listed by its AVD name).

No agent is involved: `glight run` replays the scenario by itself and prints one JSON envelope. In it:

- `data.status` is `passed`, `failed`, `error` or `incomplete`.
- The exit code is 0 when the run passed, 6 when a check failed (`test_failed`), and 7 when the run is incomplete because a step needed an agent. The shipped scenarios never need one. It is 2 (`timeout`) when the device engine did not answer in time and nothing else failed: not a verdict, so run the scenario again.
- `data.result_path` is the result file, under `.glight/results/`.
- On a failing step the runner saves a screenshot of the screen as `step_<id>_failure.png` under `.glight/screenshots/<scenario_id>/<run_id>/`, and `data.failed_step` and `data.failures` say what broke.

A scenario that calls a subscenario needs the subscenarios in the workspace: copy them in once before you replay one, as [Subscenarios](#subscenarios) shows.

The shipped scenarios are curated fixtures, written by hand from the app's plans. They are not recordings made with Greenlight. Step 6 shows how to record one.

### 5. Replay the same file on iOS

```bash
glight run scenarios/browse_popular.json --device <ios-simulator-id>
```

The file is the same, unchanged. It works because the Android application id and the iOS bundle id are the same string, and the scenarios target visible text and accessibility labels, never an OS element id.

The first iOS launch after an install can report success without bringing the app to the front. If the first step times out, run the command again.

### 6. Record a flow of your own

Recording needs an AI agent today. The agent follows `glight guide generate`: in Claude Code run `/glight-generate`; in other hosts ask the agent to run `glight guide generate` and follow it. The agent drives the app through glight verbs and writes the scenario to `.glight/scenarios/<id>.json` in your workspace, here `showcase-app/.glight/scenarios/`.

Pick a flow that is not already shipped. To change a search field's text after typing in it, tap the field, use `clear_text`, then `type`. Two flows that work:

- Reset app data, search for `Shawshank`, open The Shawshank Redemption, add it to the watchlist and rate it 8/10, then check that Watchlist and My ratings both list it.
- Reset app data, add two films to the watchlist, open Watchlist, remove one from its details screen, then check the other is still listed.

Ask the agent to check facts that do not change, such as a title or a release year, never the order of the popular list or a vote average: TMDB's live data moves.

Begin the recording with Reset app data in Settings, so it starts from a known state. A scenario you then add to `scenarios/` calls the `reset_app_data` subscenario instead of tapping the button itself (see [Subscenarios](#subscenarios)).

Check the file your agent wrote:

```bash
glight validate --strict .glight/scenarios/<id>.json
```

### 7. Replay your recording on the other platform

If you recorded on Android, replay on the simulator, or the other way round:

```bash
glight run .glight/scenarios/<id>.json --device <other-id>
```

If it fails, read `data.failed_step` and `data.failures` in the envelope and look at the failure screenshot. To have an agent diagnose the run, ask it to follow `glight guide execute`.

### 8. Replay in CI

This repo replays every file in `scenarios/` on an Android emulator and an iOS simulator with [`showcase-replay.yml`](../.github/workflows/showcase-replay.yml), weekly and on demand. No agent is involved, and it is never a required check, so a TMDB outage cannot block a merge. It reads the TMDB key from a repository secret named `TMDB_API_KEY`. Without the secret, as in a fork, the device jobs are skipped and the run stays green.

To use it for your own app:

1. Copy the workflow to `.github/workflows/` in your repo, and the three generic scripts, [`ci/replay.sh`](ci/replay.sh), [`ci/device-id.sh`](ci/device-id.sh) and [`ci/settle-emulator.sh`](ci/settle-emulator.sh), to a `ci/` directory in your app's directory.
2. Edit the top-level `env:` block: your app's directory, the scenarios to replay, the subscenarios they call (`SUBSCENARIOS`; a glob that matches nothing copies nothing), the build outputs and the `glight-cli` version.
3. Replace the steps named "(app-specific)" with your own builds. Steps named "(generic)" work unchanged.
4. Replace the live-data check. The `tmdb` job and [`ci/tmdb-check.sh`](ci/tmdb-check.sh) tell a TMDB outage or changed TMDB data apart from a failing scenario. Put your own service's check there and in `REPLAY_PROBE`. If your app needs neither, delete the job, remove it from the `needs:` of the other jobs and leave `REPLAY_PROBE` empty.
5. Add your own secret under Settings > Secrets and variables > Actions, and rename `TMDB_API_KEY` in the workflow to match. If your app needs no secret, delete the `key` job, its `needs:` and `if:` lines, and the `env:` lines that pass the secret.
6. Commit your `.glight/` workspace and delete the "Create the glight workspace" and "Install the subscenarios" steps. To replay what you recorded, set `SCENARIOS` to `.glight/scenarios/*.json`; your subscenarios are then already in `.glight/subscenarios/`.

`ci/replay.sh` runs every scenario, even after one fails, and sorts each result by the exit code of `glight run`:

| Result | Exit code | Meaning |
|---|---|---|
| `passed` | 0 | The scenario passed |
| `flaky` | 0, on the second attempt | It failed, then passed when run once more; a warning, not a failure |
| `failed` | 6 | The app or the scenario is broken |
| `outage` | 6, and `REPLAY_PROBE` failed | A service the app depends on is down |
| `needs_agent` | 7 | A step or assertion needs an agent |
| `glight_error` | any other | glight, the engine or the device failed; an engine timeout (exit 2) is here |

Any exit code but 0 and 7 is run once more; set `REPLAY_RETRIES: '0'` to turn that off. The iOS replay also sets `GLIGHT_TIMEOUT_SCALE: '3'`, so glight waits longer on a slow hosted runner before it reports a timeout. Before the Android replay, `ci/settle-emulator.sh` waits out a boot-time "isn't responding" dialog from System UI or the launcher, which would otherwise cover every screen and fail every scenario at its first wait; an emulator that never settles fails the job before any scenario runs. The iOS job has no such step: a simulator raises no ANR dialog, and its warm-up launch covers its own first-run delay. The results are a table in the run's summary, and the JUnit reports, logs and failure screenshots are uploaded as artifacts.

### When something gets stuck

After a session on the default engine, the emulator's UI automation stays held by the engine, so other tools such as `uiautomator dump` or Appium fail until it is released. [TROUBLESHOOTING.md](../TROUBLESHOOTING.md#-uiautomator-dump-is-killed-appium-dies-or-elements-fails-with-reading-node) has the commands that release it; more fixes are in the rest of that file.

## Scenarios

Scenarios live in `scenarios/`. Each is platform-agnostic and runs unchanged on both platforms, because the Android application id and the iOS bundle id are the same string:

| Scenario | Flow |
|---|---|
| `browse_popular.json` | The popular films list, then About and back |
| `search_open_details.json` | Search `Shawshank`, open The Shawshank Redemption, check its release year, go back to the results |
| `search_no_results.json` | Search for a title nothing matches and see the empty message |
| `filter_drama_1994.json` | Reset app data, filter by Highest rated, 8+, 1994 and Drama; check the active-filters line, the count and The Shawshank Redemption |
| `filter_no_results.json` | Reset app data, filter by 9+, 1931 and Animation, see the empty message, then clear the filters |
| `rate_and_remove.json` | Reset app data, rate The Shawshank Redemption 8/10, see the rating on its details and in My ratings, then remove it and see both cleared |
| `watchlist_add_remove.json` | Reset app data, add The Shawshank Redemption to the watchlist, restart the app and see it still listed, then remove it and see the watchlist empty |
| `simulate_offline.json` | Reset app data, turn on "Simulate offline" in Settings, reload the list and see No connection with its Retry button, then turn the switch off and see Retry load the list again |
| `simulate_server_error.json` | Reset app data, turn on "Simulate server error" in Settings, reload the list and see Something went wrong with its Retry button, then turn the switch off and see Retry load the list again |
| `details_layout_classic.json` | Reset app data, choose the classic details layout in Settings, open The Shawshank Redemption and see `Released 1994` and `142 min` |
| `details_layout_compact.json` | Reset app data, choose the compact details layout in Settings, open The Shawshank Redemption and see the one-line `1994 · 2h 22m` facts and the Overview heading |
| `watchlist_remove_at_once.json` | Reset app data, choose "Remove at once" in Settings, add The Shawshank Redemption to the watchlist and remove it with one tap |
| `watchlist_remove_ask_first.json` | Reset app data, choose "Ask first" in Settings, add The Shawshank Redemption, keep it once from the confirmation, then confirm the removal |
| `filter_animation_2001.json` | Reset app data, filter by Highest rated, 2001 and Animation; check the active-filters line, the count and Spirited Away |
| `watchlist_from_search.json` | Reset app data, add Spirited Away through the nested `add_to_watchlist` subscenario, check the Watchlist screen lists the title it returned, then remove it and see the watchlist empty |
| `watchlist_two_films.json` | Reset app data, call `add_to_watchlist` twice (The Shawshank Redemption, Spirited Away), check the Watchlist screen counts and lists both, then reset app data again |

The filter scenarios check the active-filters line the app shows above the list (for example `Drama · 1994 · Rated 8+ · Highest rated`), not a chip's selected state, and pick combinations whose results have not changed in years.

The search scenarios check what typing caused (the result count, the film shown), never the search field's own text: Android exposes what was typed, iOS does not.

### Subscenarios

Every scenario that resets app data does it by calling the shared `reset_app_data` subscenario, and `watchlist_from_search.json` and `watchlist_two_films.json` are also built from the other two. All three live in `scenarios/subscenarios/`, each a block of steps a scenario calls with a `run_scenario` step:

- `reset_app_data.json` opens Settings, taps Reset app data and waits for the popular films list to load again. It is the only file that taps Reset app data: `tests/lint/showcase-scenarios.test.js` fails when a scenario taps it in its own steps.
- `open_film_from_search.json` searches for `query`, opens the film titled `title` from the results, and returns the title its details screen shows as `film_title`. The query must not contain the whole title (search `Spirited` to open Spirited Away): Android exposes the search field's text, so a query with the title in it would match the field instead of the result.
- `add_to_watchlist.json` calls `open_film_from_search` (a call inside a call), adds the film to the watchlist and goes back to the popular films list, passing `film_title` up. `watchlist_from_search.json` keeps it in a variable and checks the Watchlist screen lists the same title.

glight reads a subscenario only from the workspace's `.glight/subscenarios/`, never from a path. The replay workflow copies these files there in its "Install the subscenarios" step. To validate or replay a scenario that calls one locally, copy them once from `showcase-app/`:

```bash
mkdir -p .glight/subscenarios && cp scenarios/subscenarios/*.json .glight/subscenarios/
```

They are never replayed on their own: `scenarios/*.json` does not reach into `scenarios/subscenarios/`.

### Check and replay

Check one from `showcase-app/`:

```bash
glight validate --strict scenarios/browse_popular.json
```

Replay it from `showcase-app/` (needs a configured key, a booted emulator or simulator, and the workspace from step 3 of the walkthrough):

```bash
glight run scenarios/browse_popular.json --device <device-id>
```

## Settings

Greenlight cannot clear an app's saved data or turn a device's network off, so the app does both itself. Settings (on the popular films screen) has a "Reset app data" button, which clears everything the app saved on the device and returns to the start, and two switches, "Simulate offline" and "Simulate server error", which make every TMDB request fail with the matching message until you turn them off. Scenarios that depend on saved state start by calling the `reset_app_data` subscenario, which taps Reset app data and waits for the fresh list to load, so they begin from the first-launch state whatever ran before them: `simulate_offline.json`, `simulate_server_error.json`, the three filter scenarios, `rate_and_remove.json`, `watchlist_add_remove.json`, the four feature-flag scenarios, `watchlist_from_search.json` and `watchlist_two_films.json` do, and the simulation scenarios leave their switch off. `watchlist_two_films.json` calls it again at the end, so it leaves the watchlist empty.

## Ratings

Rating a film needs no TMDB account: the app rates through a TMDB guest session, which it creates the first time you rate a film. TMDB stores the rating, and "My ratings" (the star on the popular films screen) lists the films the session has rated, read back from TMDB. The session id is the only part of a rating the app keeps on the device, and Reset app data clears it, so the next rating starts a new session with no ratings. `rate_and_remove.json` starts with Reset app data and removes the rating it adds.

## Watchlist

The watchlist is kept on the device, not on TMDB. TMDB's own watchlist needs a signed-in account, and a guest session cannot use it (checked on #304). Add or remove a film on its details screen, which says whether the film is in your watchlist. "Watchlist", beside "Filters" on the popular films screen, lists the films you saved. The list survives an app restart, and Reset app data empties it. `watchlist_add_remove.json` starts with Reset app data, restarts the app to show the film is still saved, and leaves the watchlist empty.

## Feature flags

One flow often turns into several through feature flags, and each variant needs testing on both platforms. Settings has a "Feature flags" section, below Reset app data, with two flags:

- **Details screen:** "Classic layout" shows the release year, runtime and genres on separate lines (`Released 1994`, `142 min`). "Compact layout" puts them on one line (`1994 · 2h 22m · Drama, Crime`) with an Overview heading above the overview.
- **Removing from the watchlist:** "Remove at once" removes a film with one tap on its details screen. "Ask first" adds a step: a confirmation asks before removing, with "Yes, remove" and "Keep it".

Each flag has two options instead of an on/off switch, and Settings states the setting in words under each flag. Both default to the first option, and Reset app data puts them back. The values are stored on the device and survive a restart.

Each setting has its own scenario, so four scenarios cover the two flags. Each one resets app data and then picks its setting in Settings before the flow starts, so a run never depends on what an earlier run left behind. All four are meant to pass: they show variant coverage, one file per variant, not a failure.

## Attribution

This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB. The About screen shows this notice with the TMDB logo.

## Credits

The project structure starts from [Kotlin/KMP-App-Template](https://github.com/Kotlin/KMP-App-Template), Apache-2.0 (see `LICENSE-template`).
