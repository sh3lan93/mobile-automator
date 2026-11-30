# Plan: clear a text field from a platform-agnostic scenario (#378)

Refs #304. One PR, next free graduated minor (0.41.0 today).

## Device evidence (2026-11-29, mobile-mcp 1.0.15 / mobilecli 1.0.21)

iPhone 17 Pro simulator, iOS 26.5; Pixel 9 Pro emulator, API 36.

| Probe | Result |
|---|---|
| iOS: `type` with `\b` (also `\x7f`) | Deletes one character before the caret each. Extra ones are harmless. 190 in one call took 8.3 s. Works on Compose (showcase), UIKit SearchField and UIKit TextField |
| iOS: End / arrow / forward-delete key characters (U+F72B, U+F703, U+F728) | Inserted as literal text (End inferred: `End \b \b` removed one real character, not two). Never use |
| iOS: caret mid-text, then `\b` | Text after the caret stays. A tap at the field's right edge put the caret at the end (Compose) |
| iOS: no focused field | `type "\b"` reports ok and does nothing |
| Android: `type` with `\b` / `\x7f` | Engine error, nothing deleted |
| Android: `press BACKSPACE` | Deletes one before the caret (Compose, native, Flutter). About 25 ms in mobilecli |
| Android: caret mid-text, `DPAD_RIGHT` | Moves the caret right |
| Android: no focused field | `BACKSPACE` reports ok. The launcher reports a *focused ViewGroup*, so `focused` alone does not mean a text field |
| Raw element list, both platforms, Compose and native | Focused field carries `focused: true` and `value` (absent when empty). `mauto elements` drops both |
| Raw list, Flutter debug build, Android | No `focused`, no `value`: length and result cannot be seen |
| Legacy engine, Android | `BACKSPACE` "is not supported"; `type "\b"` fails. No mechanism |
| `mobilecli io fill ""` run directly | Clears Compose (both platforms) and Flutter (Android) in one step. mobile-mcp exposes no tool for it, in 1.0.15 through 1.0.20 |

Not verified: Flutter on iOS, Flutter release builds, secure fields, multi-line fields, real iOS devices.

## Mechanism

New semantic action `clear_text`, in the existing `semantic-press` resolvers:

1. Read the focused text field with a new `DeviceBridge#getFocusedField()`: raw list, `focused: true`, and a text-input type. Returns `{ value, bounds }`. `mauto elements` output is unchanged.
2. No such field: `SemanticResolutionError`, no input sent. Empty: succeed, mechanism `already_empty`.
3. Delete `value.length` times. Android: `BACKSPACE` presses. iOS: one `type` of that many `\b`.
4. Read again. Text left means the caret was not at the end. Move it: Android `DPAD_RIGHT` x the remaining length, which is exact because the caret is now at the start, so it cannot leave the field. iOS: tap just inside the field's bottom-right corner. Delete again.
5. Read a third time. Still text, or focus lost: `SemanticResolutionError`. It never reports ok without seeing an empty field.

## Changes

- `src/device/bridge.js`, `src/device/element-model.js`: focused-field read, reusing `parseElements` / `resolveBounds`.
- `src/device/semantic-press/{index,resolver}.js`: `clear_text` -> `clearText` on both resolvers.
- `src/device/action-catalog.js`: `semantic`, `requiresTarget: false`.
- `src/schemas/scenario_schema.json`: enum value added to `step.action`. `$schema_version` stays 2.1; older mauto versions reject the action.
- Runner: `SEMANTIC_HANDLERS` derives the handler; only its comment changes.
- `src/guide/emitter.js`: its hard-coded `SEMANTIC_ACTIONS` is a second copy; derive it from `semantic-press`.
- Guides: `generate` and `execute`, aware and agnostic. The aware guides get it too, since there is no iOS alternative.
- Docs: every "four semantic actions" list and count, `cli-verbs.md`, `schema.md`, `platform-resolutions.md`, CLAUDE.md, README, TROUBLESHOOTING.md (Flutter and legacy limits), CHANGELOG.

## Tests and guards (TDD; each seen red by mutation)

- Resolver, both platforms: empty, caret at end, caret mid, still not empty, focus lost, no field, focused non-text element. Assert no input is sent on the refusals.
- Bridge: fixtures captured from the probes above (Compose, native, Flutter, launcher).
- `pressSemantic` / `mauto press clear_text` envelope, and the `mauto run` handler.
- Lint: extend `schema-additive` to step actions (today it only compares enums at a `.type` path, so it never sees `step.action`); emitter list equals the catalog's semantic set; each semantic action appears in both agnostic guides; `docs-counts`.
- `npm test`, `npm run lint`, `npm run lint:guides`, `./scripts/pack-smoke.sh`.
- Device: one throwaway agnostic scenario (type, clear, type again, assert the second result) through `mauto run` on both platforms, plus a caret-mid case.

## Order of commits

schema + catalog + resolver + bridge; emitter derivation + lint guards; guides; docs; version bump.

## Found while implementing (2026-11-30)

- iOS Safari with no field focused: every element in the page reports `focused: true`. More than one focused text field is now refused, not guessed between.
- iOS web: a secure field and a multi-line field both cleared, the second through the caret fallback.
- iOS: 800 `\b` in one call failed in the engine after 11 s, so deletion goes in chunks of 100 with a look between them.
- iOS: the engine reports at most 512 characters of a field's text (Android reported all 800), so longer fields are refused.
- Android Chrome: page fields are not in the element list, so `clear_text` refuses.
- Android `DPAD_RIGHT` is counted in graphemes.
- After every pass and caret move, on both platforms, the focused field must still overlap the one it started with, or the action fails. Checking after every key press would cost a screen read per character, so an Android pass already under way can still delete in a field the app moves focus to; that fails and is documented.

## Decisions (user, 2026-11-30)

- Name: `clear_text`.
- Scope: the focused field, like `type`. No target.
- When no focused text field is visible (Flutter on Android, legacy engine without a delete key): fail with a hint. No blind delete, no direct mobilecli call.
- Plan approved. No showcase scenario; device proof comes from a throwaway scenario.
