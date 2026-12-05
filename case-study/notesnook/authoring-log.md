# Notesnook case study: authoring log (#374)

How the scenarios in `scenarios/` were written, and every manual correction
they needed between the first draft and the committed file. The replays
recorded here are authoring checks on one local emulator. They are **not** the
published case-study numbers; those come from the CI workflow.

## Setup

| | |
|---|---|
| App | Notesnook `3.4.18` (`com.streetwriters.notesnook`), release APK, arm64-v8a |
| Device | Android emulator, API 36, Pixel 9 Pro AVD (1280 × 2856), macOS 27 host |
| mauto | `bin/mauto.js` from this branch at `fdd047a9`, engine `mobilecli` (default), on the engine pin from before #419. After #419 merged, the 11 scenarios were replayed once more on the new pin (mobilecli, retries off): 11/11 passed, suite 2:58 |
| Workspace | `case-study/notesnook/.mobile-automator/` (git-ignored), `mauto setup --mode agnostic` |
| Date | 2026-12-03, about 22:09 to 22:55 local (+04) |

## Path followed

1. `mauto setup --mode agnostic`, then `mauto guide setup` (platform-agnostic
   variant). There is no app source in this repo, only the release APK, so the
   setup guide's "inspect the project files" steps had nothing to read. Values
   were persisted from the app itself: `project_name`, `android_package`,
   `business_domain`, `business_critical_paths`, `loading_indicators`,
   `protected_directories` (empty list). `ios_bundle_id` was set, then removed
   by editing `config.json`, because nothing proved its value and there is no
   `mauto config unset` (filed as [#426](https://github.com/sh3lan93/mobile-automator/issues/426)).
2. `mauto guide generate`, followed as an agent user: `mauto memory show`
   (empty), `mauto devices`, app already installed, then each flow driven step
   by step with `mauto elements` before every interaction, `mauto tap --at`
   with coordinates read from the element list, `mauto type`,
   `mauto press press_back | dismiss_keyboard | clear_text`, and
   `mauto screenshot` at the points where the element list alone did not say
   what was on screen.
3. Each scenario was assembled against `mauto schema scenario`, checked with
   `mauto validate --strict`, and replayed with `mauto run` until the suite
   passed. The suite then ran three times in a row, in file-name order, on one
   install that was `pm clear`-ed only before the first run.

The recording session was one exploration pass across all flows (about 25
minutes, onboarding to settings), not one session per scenario. The "generated"
column below is the first assembled draft from that pass; everything after it
is a correction.

## Results (local, authoring checks only)

| Scenario | Steps (top-level / with sub-steps) | mobilecli: passes in a row (of runs) | legacy: one run |
|---|---|---|---|
| `create_note` | 17 / 21 | 4/4 | fail: `clear_text` |
| `edit_note_title` | 25 / 29 | 4/4 | fail: `clear_text` |
| `first_run_offline_home` | 4 / 8 | 4/4 | pass |
| `notebook_create_delete` | 19 / 23 | 4/4 | pass |
| `pin_note` | 23 / 27 | 4/4 | fail: `clear_text` |
| `search_finds_note` | 24 / 28 | 4/4 | fail: `clear_text` |
| `search_no_results` | 8 / 12 | 4/4 | pass |
| `settings_font_size` | 15 / 19 | 4/4 | pass |
| `sort_by_title` | 25 / 29 | 4/4 | fail: `clear_text` |
| `tag_note` | 44 / 51 | 4/4 | fail: `clear_text` |
| `trash_and_restore` | 33 / 37 | 4/4 | fail: `clear_text` |

A suite pass on mobilecli takes about 3 minutes
(per scenario 4 to 34 s). Runs 1–3 followed each other on one install that
was `pm clear`-ed before run 1, so run 1 walked the onboarding. Run 4 came
after the legacy run and started with seven half-made notes (default titles)
that the failed legacy scenarios left behind; it passed too, so the scenarios
do not depend on an empty list.

**Legacy engine.** After `mauto config set engine legacy` and
`mauto session end`, the first `mauto elements` failed with
`{"kind":"device","message":"Error: Cannot read properties of undefined (reading 'node')"}`,
the known mobilecli#470 hold on UiAutomation. `pkill -f 'mobilecli.* daemon'`
released it. Then 4/11 passed. The other 7 all fail at their first
`clear_text` step with `Button "BACKSPACE" is not supported`: the legacy robot
has no delete key on Android. This is the known limit closed in [#378](https://github.com/sh3lan93/mobile-automator/issues/378), not a
new defect: the generate guide already warns about it and the failure carries
that hint.
Every scenario that names a note needs `clear_text`, because the editor
pre-fills the title with `Note <date> <time>` (see "Shared corrections").
Legacy did hide the off-screen editor (see below), which mobilecli does not.

## Shared corrections (apply to every scenario)

These were found once and fixed in the shared building blocks, so each
scenario below lists only its own changes.

1. **Onboarding prelude made conditional** (scenario fault). The first draft
   assumed a fresh install. Scenarios run in sequence on one install, so after
   the first one the welcome screen is gone. The committed prelude waits for
   `target_pattern ^(Get started|Search in Notes)$`, then runs the onboarding
   as `sub_steps` of a `tap "Get started"` whose `condition` is
   `element_visible "Get started"`. On a fresh install `create_note` (first in
   file-name order) walks the onboarding; every later scenario skips it.
2. **Note title needs focus, clear, type** (app quirk). Typing into a new note
   goes to the body. Once the body has text, the title field shows a generated
   `Note 03-12-2026 10:17 PM`, which is real text, not a placeholder: tapping
   it and typing gave `Note 03-12-202Zeta title6 10:11 PM`. The committed flow
   taps `target_pattern ^Note \d{2}-\d{2}-\d{4}`, runs `clear_text`, then
   types. Before the body has text the title field has no label at all, so it
   cannot be targeted.
3. **List rows targeted by "title, body", not the title** (upstream engine bug
   + tool gap). On mobilecli the closed editor stays in the element list,
   off screen to the right (`bounds [1280,426,2560,549]` on a 1280-wide
   screen). Every note title therefore matches twice, and on the search
   screen the off-screen copy comes **first** in list order. A target or an
   `element_exists` on the title alone passes or taps on the hidden editor.
   The draft's `wait_for_element "CS Create Note"` was replaced by
   `"CS Create Note, Created by the case study"`, which only the list row's
   accessibility label contains. See suspected tool defect 1 below
   ([#421](https://github.com/sh3lan93/mobile-automator/issues/421)).
4. **Exact-title assertion added** (scenario fault). `"CS Create Note, …"`
   still matches as a substring if the title was not cleared
   (`Note …CS Create Note, …`), so `create_note` and `edit_note_title` gained
   a `pattern_match` on `^CS Create Note$` / `^CS Edit After$`.
5. **Cleanup by trashing the top row** (scenario fault). The draft left notes
   behind. Each note scenario now ends by opening the top row's actions
   (`󰇘`) and moving it to trash. The note just edited is the top row because
   the list sorts by date edited and every scenario unpins what it pins.
6. **Trash button is the icon, not its label** (app quirk). In the note
   actions sheet, tapping the `Move to trash` text does nothing; the pressable
   is the icon `󰧧` above it. Draft used `target: "Move to trash"`; committed
   uses `target: "󰧧"` and waits for `Note moved to trash`.
7. **Icon-font glyph targets** (app quirk). Notesnook draws icons with an icon
   font and gives most of them no accessibility label, so the side menu
   button, its section tabs, the add button, the sort button and the row menu
   are only reachable by their glyph text (`󰍜`, `󰚡`, `󰭤`, `󰐣`, `󰐕`, `󰒽`,
   `󰇘`, `󰢻`). They are on-screen text, not OS ids, so they stay within the
   invariant, but they are opaque to a reader and change if the icon font
   changes. Each step's `description` says what the glyph is.
8. **Auto-assertion rule not followed** (guide gap). The generate guide says
   to add a `visual_state: "loaded"` assertion after every major action.
   `visual_state` is not a mechanical type, so `mauto run` would end every
   scenario `incomplete` (exit 7). The drafts used `element_exists` /
   `element_not_exists` / `pattern_match` instead (filed in [#424](https://github.com/sh3lan93/mobile-automator/issues/424)).
9. **Wait for the generated title before tapping it** (scenario fault, found
   by the first CI dispatch, after this log's local runs). The tap on
   `^Note \d{2}-\d{2}-\d{4}` came straight after typing the body. Locally
   the title was always set by then; on the slower CI emulator the editor
   had not yet saved, the title field was still the unlabelled `Note title`
   placeholder, and 7 of 11 scenarios failed on mobilecli in every run that
   got that far. Each of those taps now follows a `wait_for_element` on the
   same pattern (15 s). Replayed locally afterwards: 11/11, suite 3:33.

## Per scenario

Times are rough wall-clock for authoring plus fixing, not counting the shared
exploration pass and the shared corrections above.

### `first_run_offline_home` (about 5 min)
- Generated: launch, tap Get started, tap Use offline, tap I understand, wait
  for home; assertions on the search bar and banner.
- Corrections: shared 1 only (the onboarding became the conditional prelude).
  On an install that is already set up the scenario still passes but no longer
  exercises onboarding; it does so only when it is the first to run on a fresh
  install, which in file-name order it is not (`create_note` is). Noted as a
  limit of running without `pm clear`.
- Legacy: pass.

### `create_note` (about 10 min)
- Generated: open editor with `tap "Create a new note"`, type title, back,
  assert the title is listed.
- Corrections: shared 2–6. Plus: the empty-list button `Create a new note`
  only exists when the list is empty; with notes it is a floating `󰐕`. The
  committed step uses `target_pattern ^(Create a new note|󰐕)$` (app quirk).
  An extra `element_not_exists "Bold"` (editor toolbar gone) was added and
  then removed: it failed because the off-screen editor still lists `Bold`
  (`Element matching 'Bold' is present but expected to be absent.`; upstream
  engine bug, shared 3).
- Legacy: fail at `create_clear_title`.

### `edit_note_title` (about 5 min)
- Generated: create note, tap its title in the list, tap title in editor,
  type new title, back, assert new title listed and old not.
- Corrections: shared 2–6; opening the note targets the row
  (`"CS Edit Before, Note to rename"`), not the title, so the tap cannot land
  on the off-screen copy.
- Legacy: fail at `setup_clear_title`.

### `search_finds_note` (about 10 min)
- Generated: create note, tap the search bar, type the query, assert
  `1 result` and the body preview.
- Corrections: (a) the body-preview assertion was weak because the off-screen
  editor holds the body too; replaced by `pattern_match ^CS Search Target$`
  plus `1 result` (upstream engine bug). The first replacement,
  `element_exists "CS Search Target, 1"`, failed (`No element matching 'CS
  Search Target, 1' found on screen.`): the result group's label is the bare
  title when the match is in the title, and `<title>, <count>` only when the
  body matched (scenario fault). (b) Added `wait_for_element "󰁍"` (the search
  screen's back arrow) before typing; see `search_no_results`.
- Legacy: fail at `setup_clear_title`.

### `search_no_results` (about 5 min)
- Generated: tap search bar, type `qxzvbnmkw`, wait for
  `No results found for qxzvbnmkw`.
- Corrections: in the first full suite run it failed: the field read
  `xzvbnmkw` because the first character was typed before the search screen
  took focus (`timed out after 15000ms: no element matches target "No results
  found for qxzvbnmkw"`). Added a wait for the search screen before `type`
  (scenario fault; the search field itself has no label on mobilecli, so the
  wait is on the back arrow).
- Legacy: pass.

### `notebook_create_delete` (about 5 min)
- Generated: open side menu, notebooks tab, add, type name, Add, assert
  listed; long-press, Move to trash, Delete, assert gone.
- Corrections: `tap "Add"` became `target_pattern ^Add$` (the off-screen
  editor has an `Add tag` button that a substring match could pick); the
  confirm `Delete` likewise `^Delete$`. Side-menu section handling from
  `tag_note` (tap the home section first, wait for `Favorites`) was applied
  here too. The notebook title field has no label on mobilecli (its
  placeholder `Enter notebook title` is dropped), but it has focus when the
  dialog opens, so `type` works without a tap.
- Legacy: pass.

### `tag_note` (about 25 min, the most corrections)
- Generated: create note, actions sheet, Add tag, type `cstag` into the tag
  manager, tap `Add "#cstag"`, back, assert the row shows `#cstag`.
- Corrections:
  1. The tag manager's search field has no label on mobilecli (placeholder
     dropped) and, unlike the notebook dialog, no focus when it opens: `type`
     went nowhere (`no element matches target pattern /^(Add "#cstag"|#cstag)$/`).
     Tapping the neighbouring `󰍉` icon does not focus it. Workaround: create
     the tag from the side menu's tags section, whose dialog does focus its
     field, then pick the existing tag in the tag manager (upstream engine bug
     for the dropped placeholder, app quirk for the focus).
  2. The side menu remembers its last section. Tapping the tags tab `󰐣` while
     the tags section was already showing hit the first `󰐣` on screen, which
     was the icon of the `cstag` row, and opened the tag's notes
     (`Search in #cstag`). Fix: tap the home-section icon `󰚡` first, then wait
     for `Favorites` (scenario fault).
  3. The `󰚡` tap still failed after the cleanup trash: the
     `Note moved to trash` bar covers the side menu's bottom bar for a few
     seconds. Added `wait_for_element_gone "Note moved to trash"` before
     opening the side menu, and a second guarded `󰚡` tap
     (`condition element_visible Favorites == false`) (app quirk).
  4. Cleanup deletes the tag, and the add-tag step is skipped by a condition
     when an earlier failed run left the tag behind.
  5. A duplicated step id (`cleanup_open_menu`) was caught by `mauto run`
     before any device work: `scenario cannot replay unattended; see
     data.warnings` (exit 3); `mauto validate --strict` reports the same
     `duplicate_step_id` (scenario fault, caught by the tool).
- Legacy: fail at `setup_clear_title`.

### `pin_note` (about 5 min)
- Generated: create note, actions, Pin, back, assert `PINNED` header.
- Corrections: shared 2–6. `Pin` is matched as `^Pin$` because the target
  matcher is a case-insensitive substring and `Unpin` contains `pin`.
  Cleanup unpins before trashing, so later scenarios' "top row" is their own
  note.
- Legacy: fail at `setup_clear_title`.

### `trash_and_restore` (about 5 min)
- Generated: create, trash, side menu, Trash, row menu, Restore, Notes,
  assert listed.
- Corrections: side-menu section handling and the trash-bar wait from
  `tag_note`; `Trash` and `Notes` matched as `^Trash$` / `^Notes$` (the trash
  screen's search bar reads `Search in Trash`).
- Legacy: fail at `setup_clear_title`.

### `sort_by_title` (about 5 min)
- Generated: create note, open sort, pick Title, assert Title selected.
- Corrections: the sort button `󰒽` exists only when the list has a note, so
  the scenario creates one. Selection is read from the row label
  (`Title, 󰄬`, the check glyph); no switch or checked state is exposed.
  The scenario switches back to `Date edited` so it leaves the default order
  that `trashTop` relies on.
- Legacy: fail at `setup_clear_title`.

### `settings_font_size` (about 5 min)
- Generated: side menu, gear, Editor, plus, assert 17.
- Corrections: the gear opens a small menu, not Settings: added
  `tap ^Settings$` (`timed out … no element matches target "CUSTOMIZATION"`,
  scenario fault). Settings toggles (e.g. *Double spaced lines*) expose no
  checked state in `mauto elements` on mobilecli (legacy not checked), so a stepper
  (default font size 16 → 17 → 16) was used instead of a toggle. The
  `pattern_match` first had `element_description: "Default font size"`, which
  scopes the regex to elements whose text contains that phrase and so could
  never see the `17` field; removed.
- Legacy: pass.

## Limits found

- **Note editor (WebView).** Reachable for plain text: the body is an
  `EditText` whose text is the note body, and the title is readable once
  set. Formatting is not observable (Bold/Italic are toolbar buttons with no
  state), so no scenario asserts rich text.
- **Text-field placeholders** are dropped by mobilecli on this React Native
  app as on Flutter (#251): `Email`, `Enter notebook title`, the search field,
  the tag field all list with `text: null`. Fields that get focus on open are
  usable; the tag manager field is not.
- **No focus information** in `mauto elements`, so a scenario cannot check
  which field `type` will go to; every `type` relies on a preceding wait.
- **Toggles** expose no on/off state.
- **Onboarding** is exercised only on a fresh install (first scenario after
  `pm clear`).
- **Legacy engine:** `clear_text` is unavailable on Android, which blocks 7
  of 11 scenarios (the known limit of [#378](https://github.com/sh3lan93/mobile-automator/issues/378)).
- **iOS** not run (Android-only study, see the plan).

## Generate-guide friction

The placeholder rendering, the auto-assertion rule and the gaps below are
filed as [#424](https://github.com/sh3lan93/mobile-automator/issues/424).

- The guide is built for "the user dictates steps, the agent records". For a
  suite of independent scenarios the hard parts were state, not steps: making
  a scenario pass on a fresh install and on an already-used one, cleaning up,
  and ordering. The guide has nothing on `condition` / `sub_steps` for
  optional screens, on idempotent setup, or on cleanup.
- It says to wait for stability by polling `mauto elements`, but not that a
  `type` straight after a navigating `tap` can lose characters; every `type`
  here needed a preceding `wait_for_element`.
- The Auto-Assertion Rule (`visual_state: "loaded"`) produces scenarios that
  `mauto run` cannot finish unattended (shared correction 8).
- "Capture a screenshot after every step" was not followed literally; at about
  25 steps per scenario it would have been ~250 screenshots, and the element
  list carried the needed information except in four places.
- Nothing warns that the element list can contain off-screen content, or
  that a target is a case-insensitive substring with first-match wins
  (`Pin`/`Unpin`, `Add`/`Add tag`, the `󰐣` row icon vs the `󰐣` tab). Both
  cost replays here.
- Rendering nits in the emitted guide: `business_domain` ending in a period
  renders as `…rich-text editor..`; an empty `protected_directories` renders
  mid-sentence as `Modify app source code in not configured — mauto config set
  protected_directories.`
- `mauto setup`'s guide assumes app source is present; for a binary-only app
  most steps do not apply, and there is no `mauto config unset` to take back a
  guessed value ([#426](https://github.com/sh3lan93/mobile-automator/issues/426)).

## Suspected tool defects

Each is filed; the issue is linked at the end of its entry.

1. **Off-screen elements count as visible and as tap targets.** On mobilecli
   the element list keeps the closed editor at `x >= 1280` on a 1280-wide
   screen. `mauto assert element_visible --target "Start writing your note"`
   on the notes home returns `pass: true`; `element_exists` and run target
   resolution (`src/run/resolve.js`, first match in list order) treat it the
   same, while `element_fully_visible` already uses the screen size.
   Suspected: `src/assertion/evaluator.js` (`element_visible` is
   `findFirst`), `src/run/resolve.js`. Filed: [#421](https://github.com/sh3lan93/mobile-automator/issues/421).
2. **Generic hint for the mobilecli#470 legacy failure.** After switching to
   `engine: legacy`, `mauto elements` fails `device` with `Cannot read
   properties of undefined (reading 'node')` and the hint `Ensure a device or
   simulator is connected and the app is running.`; the #470 remedy is only
   in the `config set` hint. Suspected: `src/device/engine-hints.js`.
   Filed: [#422](https://github.com/sh3lan93/mobile-automator/issues/422).
3. **Crash probe warns on every legacy failure.** On legacy the failure probe
   logs `[warn] crash.probe_failed … mobilecli … device crashes list --device
   emulator-5554 … device not found` (mobile-mcp's crash tool goes through
   mobilecli, which does not know the adb serial). Suspected:
   `src/device/failure-probe.js` / `DeviceBridge#listCrashes`. Filed:
   [#423](https://github.com/sh3lan93/mobile-automator/issues/423).
4. **Guide placeholder rendering** (`…editor..`, `in not configured — mauto
   config set protected_directories.`). Suspected: `src/guide/placeholders.js`
   and `src/guide/content/generate.agnostic.md`. Filed, with the
   auto-assertion rule and the guide gaps above: [#424](https://github.com/sh3lan93/mobile-automator/issues/424).
5. **`mauto elements --human` prints only `ok: 33 item(s)`**, none of the
   elements. Filed: [#425](https://github.com/sh3lan93/mobile-automator/issues/425).
6. **No `mauto config unset`** to take back a guessed config value (setup step
   1 above). Filed: [#426](https://github.com/sh3lan93/mobile-automator/issues/426).
