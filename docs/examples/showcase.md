---
title: "Showcase App: Reel Tracker"
description: "Reel Tracker, a Compose Multiplatform movie app in the repo: 13 platform-agnostic scenarios replayed on Android and iOS, plus a clone-to-recording walkthrough."
---

# Showcase App: Reel Tracker

Reel Tracker is a small Compose Multiplatform movie tracker for Android and iOS, built on live data from [TMDB](https://www.themoviedb.org). It lives in `showcase-app/` in the repository. It has no UI test code — no Espresso, XCUITest, or Compose UI tests — because every on-device check is a platform-agnostic JSON scenario, and one file runs unchanged on both platforms.

## What the scenarios cover

`showcase-app/scenarios/` ships 13 scenarios. Each targets visible text and accessibility labels, never an OS element id or test tag, which is why the same file works on both platforms:

| Scenario | Flow |
|---|---|
| `browse_popular.json` | The popular films list, then About and back |
| `search_open_details.json` | Search `Shawshank`, open The Shawshank Redemption, check its release year, go back to the results |
| `search_no_results.json` | Search for a title nothing matches and see the empty message |
| `filter_drama_1994.json` | Filter by Highest rated, 8+, 1994 and Drama; check the active-filters line, the count and The Shawshank Redemption |
| `filter_no_results.json` | Filter by 9+, 1931 and Animation, see the empty message, then clear the filters |
| `rate_and_remove.json` | Reset app data, rate The Shawshank Redemption 8/10, see the rating on its details and in My ratings, then remove it |
| `watchlist_add_remove.json` | Reset app data, add The Shawshank Redemption to the watchlist, restart the app and see it still listed, then remove it |
| `simulate_offline.json` | Reset app data, turn on Simulate offline, see No connection with Retry, then recover |
| `simulate_server_error.json` | Reset app data, turn on Simulate server error, see Something went wrong with Retry, then recover |
| `details_layout_classic.json` | Reset app data, choose the classic details layout, then check `Released 1994` and `142 min` |
| `details_layout_compact.json` | Reset app data, choose the compact details layout, then check `1994 · 2h 22m` and the Overview heading |
| `watchlist_remove_at_once.json` | Reset app data, choose Remove at once, add the film and remove it with one tap |
| `watchlist_remove_ask_first.json` | Reset app data, choose Ask first, add the film, keep it once from the confirmation, then confirm removal |

The four feature-flag scenarios each reset app data first, so a run never depends on what an earlier run left behind.

## Replay a shipped scenario

The app needs your own free TMDB key, and the walkthrough in `showcase-app/README.md` covers cloning, adding the key, and building for an emulator and simulator. Once the app is installed and `mauto setup --mode agnostic` has created the workspace:

```bash
cd showcase-app
mauto run scenarios/browse_popular.json --device <android-id>
mauto run scenarios/browse_popular.json --device <ios-simulator-id>
```

Both commands replay the same file with no agent involved. The exit code is `0` when the run passed, `6` when a check failed, and `7` when something still needs an agent's judgment. The shipped scenarios are hand-written fixtures, not recordings.

## Record and replay your own

Recording needs an agent: run `/mobile-automator-generate` in Claude Code, or have any other agent follow `mauto guide generate`. The agent drives the app through `mauto` verbs and writes a scenario under `.mobile-automator/scenarios/`. Validate it, then replay it on the other platform:

```bash
mauto validate --strict .mobile-automator/scenarios/<id>.json
mauto run .mobile-automator/scenarios/<id>.json --device <other-id>
```

The repository's `showcase-replay.yml` workflow replays every shipped scenario on an Android emulator and an iPhone simulator weekly and on demand. It is never a required check, so a TMDB outage cannot block a merge.

## Next Steps

- [Full Reel Tracker walkthrough](https://github.com/sh3lan93/mobile-automator/blob/main/showcase-app/README.md#walkthrough) — clone, key, build, replay, and record
- [Android Examples](android.md) — Android-specific scenario patterns
- [iOS Examples](ios.md) — iOS-specific scenario patterns
