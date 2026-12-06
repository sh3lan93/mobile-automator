'use strict';

const path = require('path');
const { Command } = require('commander');

const { version: PKG_VERSION } = require('../package.json');

const { ok, fail, render, exitCodeFor } = require('./output/envelope');
const selectionStore = require('./device/selection');
const { deviceHint, deviceFail } = require('./output/device-fail');
const { FS_ERROR_CODES, isFsError } = require('./output/fs-error');
const { typedFail } = require('./output/typed-fail');
const { isTypedRefusal } = require('./output/typed-refusal');
const { ScenarioValidator, createSubscenarioValidator } = require('./scenario/validator');
const { loadValidatable } = require('./scenario/load');
const { listSubscenarios } = require('./scenario/subscenario-list');
const { evaluate, MECHANICAL_TYPES, REFERENCE_SCREENSHOT_TYPES } = require('./assertion/evaluator');
const { observe } = require('./assertion/observe');
const { fromCliFlags } = require('./assertion/fields');
const { ResultStore, readFinalizedResult } = require('./result/store');
const {
  OBSERVATION_TYPES, parseObservation, parseCapture, parseAssertionVerdict, parseSimilarityScore, RUN_STATUSES,
  parseRunStatus, parseStepStatus,
} = require('./result/flags');
const { finalizeAgainstScenario } = require('./result/finalize-against-scenario');
const { REPORT_FORMATS, reportFor } = require('./result/reports');
const { atomicOutputWrite } = require('./util/atomic');
const { MemoryStore } = require('./memory/store');
const { FILES: MEMORY_FILES, AGENT_KINDS } = require('./memory/paths');
const { validateEntryText, MAX_ENTRY_LEN } = require('./memory/entries');
const configManager = require('./config/manager');
const { coerceValue } = require('./config/coerce');
const { validateAt, subschemaAt, defaultAt } = require('./config/schema');
const { scaffold } = require('./setup/scaffold');
const guideEmitter = require('./guide/emitter');
const { ADAPTERS } = require('./init/adapters');
const { inspectHosts, ADVISORY_FS_CODES } = require('./init/host-plan');
const { renderStaleNotice, installedBefore, refreshHint } = require('./init/stale-notice');
const { doctorReport } = require('./init/doctor');
const { MIGRATE_DESCRIPTION, migrateWorkspace } = require('./migrate/migrate');
const { isSemanticAction, pressSemantic, oneShotWait } = require('./device/semantic-press');
const connection = require('./device/connection');
const { isSupportedHost, unsupportedHostError } = require('./device/host-support');
const { record } = require('./observe/recorder');
const { resolveRunId } = require('./observe/settings');
const { runTracePath } = require('./observe/paths');
const { readTrace, deriveRun, pruneRunTraces } = require('./observe/trace');
const { readSessionId } = require('./device/session-handle');
const { CLI_NAME } = require('./brand');
const { captureOnFailure } = require('./observe/failure-capture');
const { crashTimestampMs, crashIdRefusal } = require('./device/crash-model');
const { probeCrashes } = require('./device/failure-probe');
const { UIAUTOMATION_HELD_HINT } = require('./device/engine-hints');
const { DEFAULT_LONG_PRESS_MS } = require('./device/bridge');
const observeTelemetry = require('./observe/telemetry');
const observeSpool = require('./observe/spool');
const observeTransport = require('./observe/transport');
const { makeFlusher } = require('./observe/flush');
const { prepareRun, prepareRunOptions } = require('./run/prepare');
const { addReportOptions, reportValues } = require('./run/report-options');
const { handleRun } = require('./run/handle');
const { lookUpDevice } = require('./run/device');
const { renderRunHuman } = require('./output/run-human');
const { renderSuiteHuman } = require('./output/suite-human');
const { selectScenarios } = require('./run/suite/select');
const { handleSuite } = require('./run/suite/handle');
const { renderElementsHuman } = require('./output/elements-human');
const { neutraliseControls } = require('./output/neutralise');
const { realClock } = require('./util/clock');
const { handleAssertReference } = require('./run/assert-reference');
const { makeRunTrace } = require('./run/trace');
const { parsePositiveInt } = require('./util/parse-positive-int');
const { findWorkspaceRoot, foundRoot: foundRootOf, workspaceFailure } = require('./workspace/discover');
const { UnsafePathError, userDest } = require('./workspace/safe-fs');
const { ownValue, ForbiddenSegmentError } = require('./util/own-key');
const { crashOutTarget, writeCrashReport } = require('./workspace/output-roots');

// Commander throws (via exitOverride) for two very different reasons, and the
// split below is the ONLY thing that tells them apart.
//
// The set of commander outcomes that are NOT failures is closed and tiny: help
// and version already wrote their human-readable text and computed an exit
// code. The set of ways an invocation can be malformed is open — it grows with
// every commander release. So enumerate the closed set and let everything else
// default to a parse failure (#146).
//
// An allowlist of failure codes inverts that, and anything it forgets falls
// through to `internal` — which is the panic bucket, not a neutral default:
// `diagnose()` dumps a stack trace for `internal` and it maps to exit 1, so a
// missed code turns a user typo into a fake crash. That is exactly what
// happened with `commander.optionMissingArgument` (`--run-id` with no value).
//
// `commander.executeSubCommandAsync` is unreachable here by construction: it
// fires only for standalone executable subcommands (`.command('x', 'desc')`),
// and every command in this CLI is declared with an inline `.action()`.
const COMMANDER_NON_FAILURES = new Set([
  'commander.helpDisplayed', // the --help flag
  'commander.help', // an explicit .help() call
  'commander.version', // the --version flag
]);

// True for ANY commander parse failure: bad flag, missing option value, missing
// argument, unknown subcommand, invalid choice, conflicting options, excess
// arguments — and whatever commander adds in a future release.
function isCommanderParseFailure(err) {
  return Boolean(
    err && err.name === 'CommanderError' && !COMMANDER_NON_FAILURES.has(err.code)
  );
}

// Map the user-facing --mode flag onto the stored config mode values.
const MODE_ALIASES = {
  aware: 'platform-aware',
  agnostic: 'platform-agnostic',
  'platform-aware': 'platform-aware',
  'platform-agnostic': 'platform-agnostic',
};

const KNOWN_ASSERTION_TYPES = new Set([
  ...MECHANICAL_TYPES,
  // Decided by comparing a stable screenshot against a reference image (#281).
  ...REFERENCE_SCREENSHOT_TYPES,
  // Tier-2 visual types the agent must judge.
  'visual_state',
  'color_style',
  'alert_present',
  'alert_text',
  'toast_visible',
  'keyboard_visible',
  'dark_mode_active',
  'element_state',
]);

const SWIPE_DIRECTIONS = new Set(['up', 'down', 'left', 'right']);
const ORIENTATIONS = new Set(['portrait', 'landscape']);

// Build a human-readable usage line for a commander command, e.g.
// "Usage: glight result add-step [options]". Walks the parent chain so a
// subcommand's hint names the full invocation path.
function usageLine(cmd) {
  const names = [];
  for (let c = cmd; c; c = c.parent) names.unshift(c.name());
  const usage = (cmd.usage && cmd.usage()) || '';
  return `Usage: ${names.join(' ')} ${usage}`.trim();
}

// A Command that remembers what its parse left over as unknown. Commander merges
// that list with the operands in `cmd.args` and drops a `--` that comes before
// any unknown flag, so `cmd.args` cannot tell a flag from a literal; the two
// lists can (#401). A dash-prefixed token is an operand only after a dropped
// `--`, and once a flag is unknown, commander keeps the literal `--` in `unknown`.
// `parseOptions` is public in commander's typings; what this relies on is that
// commander's own parser calls it.
class LeftoverCommand extends Command {
  createCommand(name) {
    return new LeftoverCommand(name);
  }

  parseOptions(argv) {
    const parsed = super.parseOptions(argv);
    this.unknownLeftovers = parsed.unknown;
    return parsed;
  }
}

// A sentence for the first registered flag that arrived in one argument with
// the text after it (`"--device Pixel_9_Pro"`), or null (#390). Commander leaves
// such a token over and reports it as unknown, or reports the required option it
// should have been as missing. Other leftovers, such as an unrelated unknown
// flag, can come before it (#400). Text after `--` is never a flag (#401).
function joinedFlagHint(cmd) {
  const leftovers = cmd.unknownLeftovers || [];
  const separator = leftovers.indexOf('--');
  const flags = separator === -1 ? leftovers : leftovers.slice(0, separator);

  for (const token of flags) {
    const [, flag] = token.match(/^(-\S*)\s/) || [];
    if (!flag) continue;

    let option;
    for (let c = cmd; c && !option; c = c.parent) option = c.options.find((o) => o.is(flag));
    if (!option) continue;

    const remedy = option.required || option.optional
      ? `pass \`${flag}\` and its value separately`
      : `\`${flag}\` takes no value, so pass each word as its own argument`;
    return `\`${token}\` arrived as one argument; ${remedy} (zsh does not split unquoted variables).`;
  }
  return null;
}

// The only two commander codes a joined flag causes. Any other failure has
// another cause, even with a joined token among the leftovers.
const JOINED_FLAG_CODES = new Set(['commander.unknownOption', 'commander.missingMandatoryOptionValue']);

// Classify an UNEXPECTED thrown/rejected error — one a handler did NOT already
// convert into a `{envelope, exitKind}` — into the uniform fail envelope. This
// is the single boundary that guarantees a calling agent always receives one
// JSON line + a meaningful exit code instead of a raw stack trace on stderr.
//   CommanderError (parse failure) -> invalid_input, with the usage line as hint,
//                                   after a sentence for a joined flag (#390)
//   TypedRefusal (any subclass)  -> its own kind, message and hint
//   SyntaxError                  -> invalid_input (a malformed JSON file)
//   fs EACCES/ENOENT/EROFS/...    -> environment, with a filesystem hint
//   anything else                -> internal
function toEnvelope(err) {
  if (isCommanderParseFailure(err)) {
    return {
      envelope: fail(
        'invalid_input',
        err.message || String(err),
        err.hint || null
      ),
      exitKind: 'invalid_input',
    };
  }
  // Typed refusals (src/output/typed-refusal.js) carry their own kind, message
  // and hint; the layer that throws owns the rule and the wording, so every
  // verb reports it identically. Today:
  //   - ResultStoreRefusal (src/result/refusal.js): a --run-id the ResultStore
  //     refuses (#295), a pending verdict over a decided one (#275), a
  //     finalize --status greener than the run derives (#337).
  //   - UnsafePathError (src/workspace/safe-fs.js): a workspace path refused
  //     as a symlink, foreign-owned, escaping, ... (#345). Its message names
  //     the path and reason, never file content or a link target. It must
  //     come before the FS_ERROR_CODES branch, which would lose the hint.
  //   - OutputPathRefusal (src/workspace/output-roots.js): a crash get --out
  //     outside the roots a crash report may be written to (#347).
  if (isTypedRefusal(err)) return typedFail(err);
  if (err instanceof SyntaxError) {
    return {
      envelope: fail(
        'invalid_input',
        err.message || String(err),
        'A JSON file in the workspace (config.json or a host MCP config) is malformed. Fix its syntax and retry.'
      ),
      exitKind: 'invalid_input',
    };
  }
  if (err && FS_ERROR_CODES.has(err.code)) {
    return {
      envelope: fail(
        'environment',
        err.message || String(err),
        'A filesystem operation failed (permissions, a missing path, a read-only filesystem, or no disk space). Check the workspace is writable and retry.'
      ),
      exitKind: 'environment',
    };
  }
  return {
    envelope: fail('internal', (err && err.message) || String(err), null),
    exitKind: 'internal',
  };
}

// ---------------------------------------------------------------------------
// Handlers — pure-ish: accept injected deps, return { envelope, exitKind }.
// No process.exit / printing here so they are trivially unit-testable.
// ---------------------------------------------------------------------------

async function handleElements({ deviceBridge }) {
  try {
    const elements = await deviceBridge.listElements();
    return { envelope: ok(elements), exitKind: 'ok', renderHuman: renderElementsHuman };
  } catch (err) {
    return {
      envelope: fail(
        'device',
        err.message || String(err),
        deviceHint(err, 'Ensure a device or simulator is connected and the app is running.')
      ),
      exitKind: 'device',
    };
  }
}

// Relative paths resolve against the caller's cwd HERE, not in the daemon: the
// daemon runs from the project root, which is not where a verb run from a
// subdirectory meant `./shot.png` (#214).
//
// The engine writes the file, so the destination is checked before it is
// handed over (#347). One inside .glight/ (through a symlinked alias
// of the project root too) gets the workspace rules: its directories are
// walked and created, a planted link refused. One elsewhere in the project
// gets the same walk in the path scope, creating nothing (#362). One outside
// the project is the user's own choice and reaches the bridge exactly as
// resolved; the engine applies its own allowed-directories rule there. A
// refusal is thrown, before the bridge is asked and outside the device catch
// below, so the envelope boundary reports it environment with its own hint,
// as for every other verb.
async function handleScreenshot({ deviceBridge, projectRoot, cwd = process.cwd() }, destPath) {
  const dest = userDest(projectRoot, path.resolve(cwd, destPath));
  try {
    const savedPath = await deviceBridge.screenshot(dest);
    return { envelope: ok({ path: savedPath }), exitKind: 'ok' };
  } catch (err) {
    return {
      envelope: fail(
        'device',
        err.message || String(err),
        deviceHint(err, 'Ensure a device or simulator is connected.')
      ),
      exitKind: 'device',
    };
  }
}

// `projectRoot` is the DISCOVERED workspace root, or null when none was found
// (never the cwd fallback): validate runs without a workspace, and then there
// is no checkout to bound the read, so the scenario is the user's own file and
// is read as named (#363). Inside a found workspace it is read through the
// checked walk, a committed link refused.
//
// The file is read and parsed once and checked as the kind it declares
// (loadValidatable): a scenario's envelopes are exactly what they were, and a
// subscenario's (#445) success names its kind. `--strict` is a no-op on a
// subscenario: its blocking findings already fail. `validators` is the
// `{ scenario, subscenario }` pair: the subscenario validator checks a
// subscenario file, and each subscenario a scenario's calls reach (#446).
//
// `opts.expanded` (#452) adds the loaded document under its kind's key on
// success: `loaded[loaded.kind]`, the very object the loader expanded (each
// call's steps under `sub_steps` with ids `<call_id>.<inner_id>`), so the
// agent reads the ids `glight run` and finalize use. Without it the envelope
// is unchanged.
function handleValidate({ validators, projectRoot }, file, opts = {}) {
  const loaded = loadValidatable(validators, file, { strict: opts.strict, projectRoot });
  if (loaded.failure) return loaded.failure;
  const data = loaded.kind === 'subscenario' ? { valid: true, kind: 'subscenario' } : { valid: true };
  if (loaded.warnings.length > 0) data.warnings = loaded.warnings;
  if (opts.expanded) data[loaded.kind] = loaded[loaded.kind];
  return { envelope: ok(data, loaded.hint), exitKind: 'ok' };
}

// `glight subscenario list` (#453): the workspace's subscenarios, read-only
// (src/scenario/subscenario-list.js). A file that cannot be called is listed
// as invalid, not failed: the verb exits 0 whatever the entries say, and
// fails only when `subscenarios/` itself is refused (a linked directory,
// environment).
function handleSubscenarioList({ validators, projectRoot }) {
  const listed = listSubscenarios(validators.subscenario, projectRoot);
  if (listed.failure) return listed.failure;
  return { envelope: ok({ subscenarios: listed.subscenarios }), exitKind: 'ok' };
}

// The unsupported-host gate (#165), shared by every site that reaches the
// session layer: connectBridge (all device verbs) and the `session` verbs,
// which talk to connection.* directly. Null on a supported host; otherwise an
// `environment` failure (exit 5). Deliberately NOT routed through deviceFail —
// a `device` kind is exactly the misdiagnosis this exists to prevent: on
// Windows the session layer's Unix socket, `ps` and process-group kill fail in
// ways that read as "no device connected".
function hostGate(platform) {
  if (isSupportedHost(platform)) return null;
  const err = unsupportedHostError(platform);
  return { envelope: fail(err.kind, err.message, err.hint), exitKind: err.kind };
}

// Parse a "x,y" coordinate string shared by tap / long-press / double-tap.
// Returns { x, y } (rounded ints) on success, or { error } carrying the
// invalid_input fail envelope so callers can short-circuit uniformly.
function parseCoordinates(raw) {
  const parts = String(raw == null ? '' : raw).split(',');
  if (parts.length !== 2) {
    return {
      error: fail('invalid_input', `expected coordinates as "x,y", got "${raw}"`, 'Pass --at <x,y>, e.g. --at 100,250.'),
    };
  }
  // Reject empty/whitespace-only parts BEFORE Number(): Number('') is 0 (a
  // finite number), so `--at 10,` would otherwise silently resolve to (10, 0).
  const rawX = parts[0].trim();
  const rawY = parts[1].trim();
  if (rawX === '' || rawY === '') {
    return {
      error: fail('invalid_input', `expected coordinates as "x,y", got "${raw}"`, 'Pass --at <x,y>, e.g. --at 100,250.'),
    };
  }
  const x = Number(rawX);
  const y = Number(rawY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return {
      error: fail('invalid_input', `coordinates must be numbers, got "${raw}"`, 'Pass --at <x,y>, e.g. --at 100,250.'),
    };
  }
  // Check AFTER rounding: the device receives the rounded ints, so -0.4 (-> 0)
  // is a valid on-screen point while -0.6 (-> -1) is not. `+ 0` normalizes -0
  // to 0 so neither the envelope nor the engine sees a signed zero. Negatives
  // must be caught here because mobile-mcp 1.0.5 declares coordinates .min(0)
  // and would reject them device-side, misclassified as a device failure that
  // triggers the crash probe (#199).
  const rx = Math.round(x) + 0;
  const ry = Math.round(y) + 0;
  if (rx < 0 || ry < 0) {
    return {
      error: fail('invalid_input', `coordinates must be non-negative, got "${raw}"`, 'Coordinates must be >= 0 (screen pixels from the top-left), e.g. --at 100,250.'),
    };
  }
  return { x: rx, y: ry };
}

async function handleTap({ deviceBridge }, raw) {
  const coords = parseCoordinates(raw);
  if (coords.error) {
    return { envelope: coords.error, exitKind: 'invalid_input' };
  }
  const { x, y } = coords;
  try {
    await deviceBridge.tap({ x, y });
    return { envelope: ok({ tapped: [x, y] }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handleLongPress({ deviceBridge }, raw, { duration } = {}) {
  const coords = parseCoordinates(raw);
  if (coords.error) {
    return { envelope: coords.error, exitKind: 'invalid_input' };
  }
  const { x, y } = coords;
  let ms;
  if (duration !== undefined) {
    ms = parsePositiveInt(duration);
    if (ms === null) {
      return {
        envelope: fail('invalid_input', `duration must be a positive integer in ms, got "${duration}"`, 'Pass --duration <ms>, e.g. --duration 800.'),
        exitKind: 'invalid_input',
      };
    }
  }
  // Always send and report the duration actually used, so the envelope never
  // hides which default applied (#324).
  const pressMs = ms === undefined ? DEFAULT_LONG_PRESS_MS : ms;
  try {
    await deviceBridge.longPress({ x, y, duration: pressMs });
    return { envelope: ok({ long_pressed: [x, y], duration: pressMs }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handleDoubleTap({ deviceBridge }, raw) {
  const coords = parseCoordinates(raw);
  if (coords.error) {
    return { envelope: coords.error, exitKind: 'invalid_input' };
  }
  const { x, y } = coords;
  try {
    await deviceBridge.doubleTap({ x, y });
    return { envelope: ok({ double_tapped: [x, y] }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

// Cold start by default (#255; the why lives in DeviceBridge#restartApp).
// `resume` opts out and keeps the old bring-to-front behaviour.
async function handleLaunch({ deviceBridge }, appId, { resume } = {}) {
  const id = String(appId == null ? '' : appId);
  if (!id) {
    return {
      envelope: fail('invalid_input', 'an app id is required', 'e.g. glight launch com.example.app'),
      exitKind: 'invalid_input',
    };
  }
  try {
    const cold = !resume;
    await (cold ? deviceBridge.restartApp(id) : deviceBridge.launchApp(id));
    return { envelope: ok({ launched: id, cold }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handleTerminate({ deviceBridge }, appId) {
  const id = String(appId == null ? '' : appId);
  if (!id) {
    return {
      envelope: fail('invalid_input', 'an app id is required', 'e.g. glight terminate com.example.app'),
      exitKind: 'invalid_input',
    };
  }
  try {
    await deviceBridge.terminateApp(id);
    return { envelope: ok({ terminated: id }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

// Resolved against the caller's cwd for the same reason as handleScreenshot
// (#214). The empty-path guard runs first: path.resolve(cwd, '') is the cwd
// itself, which would turn a missing argument into a bogus install attempt.
async function handleInstall({ deviceBridge, cwd = process.cwd() }, appPath) {
  const p = String(appPath == null ? '' : appPath);
  if (!p) {
    return {
      envelope: fail('invalid_input', 'an app path is required', 'e.g. glight install ./app.apk'),
      exitKind: 'invalid_input',
    };
  }
  const abs = path.resolve(cwd, p);
  try {
    await deviceBridge.installApp(abs);
    return { envelope: ok({ installed: abs }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handleUninstall({ deviceBridge }, appId) {
  const id = String(appId == null ? '' : appId);
  if (!id) {
    return {
      envelope: fail('invalid_input', 'an app id is required', 'e.g. glight uninstall com.example.app'),
      exitKind: 'invalid_input',
    };
  }
  try {
    await deviceBridge.uninstallApp(id);
    return { envelope: ok({ uninstalled: id }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handleOpenUrl({ deviceBridge }, url) {
  const u = String(url == null ? '' : url);
  if (!u) {
    return {
      envelope: fail('invalid_input', 'a url is required', 'e.g. glight open-url https://example.com'),
      exitKind: 'invalid_input',
    };
  }
  try {
    await deviceBridge.openUrl(u);
    return { envelope: ok({ opened: u }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handleOrientation({ deviceBridge }, orientation) {
  const o = String(orientation || '').toLowerCase();
  if (!ORIENTATIONS.has(o)) {
    return {
      envelope: fail('invalid_input', `invalid orientation "${orientation}"`, 'Use one of: portrait, landscape.'),
      exitKind: 'invalid_input',
    };
  }
  try {
    await deviceBridge.setOrientation(o);
    return { envelope: ok({ orientation: o }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handleType({ deviceBridge }, text) {
  const str = text == null ? '' : String(text);
  try {
    await deviceBridge.type(str);
    return { envelope: ok({ typed: str.length }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handleSwipe({ deviceBridge }, direction) {
  const dir = String(direction || '').toLowerCase();
  if (!SWIPE_DIRECTIONS.has(dir)) {
    return {
      envelope: fail('invalid_input', `invalid swipe direction "${direction}"`, 'Use one of: up, down, left, right.'),
      exitKind: 'invalid_input',
    };
  }
  try {
    await deviceBridge.swipe({ direction: dir });
    return { envelope: ok({ swiped: dir }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

async function handlePress({ deviceBridge, clock }, button) {
  const b = String(button || '');
  if (!b) {
    return {
      envelope: fail('invalid_input', 'a button name is required', 'e.g. glight press BACK'),
      exitKind: 'invalid_input',
    };
  }

  // Semantic actions are resolved to per-platform mechanics; a missing
  // resolution is a hard error, never a bogus token forwarded to mobile-mcp.
  if (isSemanticAction(b)) {
    try {
      // `resolved` is { platform, mechanism, verified }: `verified` says
      // whether the action saw its effect on screen (#439).
      const resolved = await pressSemantic(deviceBridge, b, { wait: oneShotWait(clock) });
      return {
        envelope: ok({ pressed: b, resolved }),
        exitKind: 'ok',
      };
    } catch (err) {
      return deviceFail(err);
    }
  }

  // Hardware/system button passthrough (BACK/HOME/ENTER…) — unchanged.
  try {
    await deviceBridge.pressButton(b);
    return { envelope: ok({ pressed: b }), exitKind: 'ok' };
  } catch (err) {
    return deviceFail(err);
  }
}

// Build an assertion object from CLI flags, fetch the current element list,
// and run the pure evaluator. A decided failure is a test outcome, not a tool
// fault: it exits 6 (`test_failed`, #273) so CI sees red without parsing JSON,
// with the verdict still in `data`. A pass and an undecided Tier-2 verdict
// (`needs_agent`) stay ok / exit 0. Only an unknown assertion type is a
// structural (invalid_input) error.
async function handleAssert(deps, type, flags = {}) {
  const { deviceBridge } = deps;
  if (!KNOWN_ASSERTION_TYPES.has(type)) {
    return {
      envelope: fail('invalid_input', `unknown assertion type "${type}"`, 'Run `glight schema scenario` for the supported assertion types.'),
      exitKind: 'invalid_input',
    };
  }
  if (REFERENCE_SCREENSHOT_TYPES.has(type)) return handleAssertReference(deps, type, flags);

  let observed;
  try {
    observed = await observe(deviceBridge, type);
  } catch (err) {
    return deviceFail(err);
  }
  const { elements, screenSize } = observed;

  const assertion = fromCliFlags(type, flags);

  const r = evaluate(assertion, { elements, screenSize });
  // The verdict has to be transcribed into `result add-assertion` by the agent
  // (assert has no run context, and Tier-2 types are not decided here at all).
  // Emitting the exact command turns transcription into copying (#140 D1).
  // A Tier-2 verdict is the agent's, so it is recorded `--judge agent` (#275);
  // a mechanical one is the CLI's and claims no judge.
  const verdict = r.needs_agent ? '<true|false> --judge agent' : String(r.pass);
  const hint =
    `Record it: glight result add-assertion --run-id <run_id> --step-id <step_id> ` +
    `--type ${r.type} --pass ${verdict} --message "<why>"`;

  const verdictData = {
    type: r.type,
    mechanical: r.mechanical,
    pass: r.pass,
    needs_agent: r.needs_agent,
    message: r.message,
  };

  // Same data, same hint on both paths: an agent that reads `data` and copies
  // the hint keeps working; only the exit code and `ok` change on a failure.
  if (!r.needs_agent && r.pass === false) {
    return {
      envelope: fail('test_failed', `assertion failed: ${r.message}`, hint, verdictData),
      exitKind: 'test_failed',
    };
  }

  return { envelope: ok(verdictData, hint), exitKind: 'ok' };
}

// Collect a repeatable flag's values into an array (commander's collector).
const collect = (value, previous) => previous.concat([value]);

function handleResultAddStep({ resultStoreFactory, projectRoot }, opts) {
  const { runId, scenarioId, stepId, status, attempts, screenshot, errorMessage } = opts;
  if (!runId || !stepId || !status) {
    return {
      envelope: fail('invalid_input', '--run-id, --step-id and --status are required', null),
      exitKind: 'invalid_input',
    };
  }

  // The status flag is a schema enum, not free text: an unknown value used to
  // be silently recorded as 'error' — a mislabelled step with a green exit —
  // because 'error' was the catch-all of the normalizer rather than an explicit
  // acceptance (#286 review). Same all-or-nothing rule as the composite flags
  // below: reject BEFORE the store is touched, so nothing is half-recorded.
  const parsedStatus = parseStepStatus(status);
  if (parsedStatus.error) {
    return {
      envelope: fail('invalid_input', parsedStatus.error, 'Valid values: pass | fail | skipped | error.'),
      exitKind: 'invalid_input',
    };
  }

  // Parse every composite flag BEFORE touching the store: a half-recorded step
  // (screenshot persisted, observation rejected) leaves the agent unable to
  // tell which half landed, so validation is all-or-nothing.
  const observations = [];
  for (const spec of opts.observation || []) {
    const parsed = parseObservation(spec);
    if (parsed.error) {
      return {
        envelope: fail('invalid_input', parsed.error, `Valid types: ${OBSERVATION_TYPES.join(' | ')}.`),
        exitKind: 'invalid_input',
      };
    }
    observations.push({ ...parsed.value, step_id: stepId });
  }

  const captures = [];
  for (const spec of opts.capture || []) {
    const parsed = parseCapture(spec);
    if (parsed.error) {
      return {
        envelope: fail('invalid_input', parsed.error, 'Use --capture <name>=<value>.'),
        exitKind: 'invalid_input',
      };
    }
    captures.push(parsed.value);
  }

  const store = resultStoreFactory({ runId, scenarioId, projectRoot });
  const step = store.addStep({
    step_id: stepId,
    // The VALIDATED status: validated AND normalized at the boundary, so the
    // store only ever records schema values.
    status: parsedStatus.value,
    attempts: attempts === undefined ? 1 : Number(attempts),
    screenshot: screenshot === undefined ? null : screenshot,
    error_message: errorMessage === undefined ? null : errorMessage,
  });
  // Echo what the STORE recorded, not the parsed request: if the store ever
  // normalizes an observation (e.g. trims/derives a field), the envelope must
  // reflect that rather than silently lying about what actually landed.
  const recordedObservations = observations.map((obs) => store.addObservation(obs));
  for (const cap of captures) store.captureVariable(cap.name, cap.value);

  return {
    envelope: ok(
      {
        run_id: runId,
        step,
        observations: recordedObservations,
        captured_variables: Object.fromEntries(captures.map((c) => [c.name, c.value])),
      },
      storeHint(store)
    ),
    exitKind: 'ok',
  };
}

// Persist an assertion verdict. Deliberately a separate verb rather than a
// side effect of `glight assert`: 12 of the 27 assertion types are Tier 2
// (`needs_agent`, `pass: null`), so `assert` has no verdict to record at
// return time, and a side effect would re-record on every retry — inflating
// total_assertions past the scenario's actual assertion count (#140 D1).
function handleResultAddAssertion({ resultStoreFactory, projectRoot }, opts) {
  const { runId, scenarioId, stepId, type, pass, assertionId, message, expected, actual } = opts;
  if (!runId || !stepId || !type || pass === undefined) {
    return {
      envelope: fail('invalid_input', '--run-id, --step-id, --type and --pass are required', null),
      exitKind: 'invalid_input',
    };
  }
  if (!KNOWN_ASSERTION_TYPES.has(type)) {
    return {
      envelope: fail(
        'invalid_input',
        `unknown assertion type "${type}"`,
        'Run `glight schema scenario` for the supported assertion types.'
      ),
      exitKind: 'invalid_input',
    };
  }
  const verdict = parseAssertionVerdict(pass, opts.judge);
  if (verdict.error) {
    return { envelope: fail('invalid_input', verdict.error, null), exitKind: 'invalid_input' };
  }
  // A screenshot_match's comparison (#281), as `glight assert` reports it.
  const similarity = parseSimilarityScore(opts.similarityScore);
  if (similarity.error) {
    return { envelope: fail('invalid_input', similarity.error, null), exitKind: 'invalid_input' };
  }

  const store = resultStoreFactory({ runId, scenarioId, projectRoot });
  const entry = store.addAssertion({
    step_id: stepId,
    assertion_id: assertionId,
    type,
    mechanical: MECHANICAL_TYPES.has(type),
    status: verdict.value.status,
    judge: verdict.value.judge,
    message,
    expected: expected === undefined ? null : expected,
    actual: actual === undefined ? null : actual,
    // The store records these only when supplied (it skips null/undefined).
    reference_screenshot: opts.referenceScreenshot,
    actual_screenshot: opts.actualScreenshot,
    diff_screenshot: opts.diffScreenshot,
    similarity_score: similarity.value,
  });
  return { envelope: ok({ run_id: runId, assertion: entry }, storeHint(store)), exitKind: 'ok' };
}

// Record an observed app crash.
function handleResultAddCrash({ resultStoreFactory, projectRoot }, opts = {}) {
  const store = resultStoreFactory({
    runId: opts.runId,
    scenarioId: opts.scenarioId,
    projectRoot,
  });
  const entry = store.addCrash({
    crash_id: opts.crashId,
    process: opts.process,
    timestamp: opts.crashTimestamp,
    step_id: opts.stepId,
    excerpt: opts.excerpt,
    report_path: opts.reportPath,
  });
  return { envelope: ok({ crash: entry }, storeHint(store)), exitKind: 'ok' };
}

// Tolerance for calling a reported duration wrong.
//
// The measured value is a wall-clock span between two recorded events, so
// sub-second differences are rounding rather than disagreement, and 10% absorbs
// the honest gap between "the run" and "the part of the run glight saw" —
// setup before the first verb, and finalize's own execution after the last.
//
// Symmetric on purpose. An UNDER-claim means the agent lost track of its own
// retries; an OVER-claim means it counted its planning as run time. Both are
// worth a human seeing, and one rule is two tests instead of four.
const DURATION_TOLERANCE_SECONDS = 1;
const DURATION_TOLERANCE_RATIO = 0.1;

// Turn the run's trace into the duration to record and the measurement block to
// record beside it. An unreadable, absent or unmeasurable trace yields the
// reported value and a `measurements` block that says so, never an error; a
// refused one (a committed link, #363) throws, so finalize fails environment.
function measureRun({ projectRoot, runId, reported }) {
  const derived = deriveRun(readTrace(runTracePath(projectRoot, runId), { projectRoot }));
  const reportedSeconds = reported === undefined ? null : Number(reported);
  const hasReported = reportedSeconds !== null && Number.isFinite(reportedSeconds);

  const base = {
    reported_duration_seconds: hasReported ? reportedSeconds : null,
    trace_events: derived ? derived.trace_events : 0,
    device_failures: derived ? derived.device_failures : 0,
    trace_truncated: derived ? derived.trace_truncated : false,
    failure_screenshots: derived ? derived.failure_screenshots : [],
  };

  // No trace, or a trace too short to span any time. Falling back to the flag
  // is 0.24.0's behaviour, and `source` records that it IS a fallback rather
  // than dressing a self-report as a measurement.
  if (!derived || derived.duration_seconds === null) {
    return {
      durationSeconds: hasReported ? reportedSeconds : 0,
      measurements: { source: hasReported ? 'reported' : 'none', duration_disagreement: false, ...base },
    };
  }

  const measured = derived.duration_seconds;
  const tolerance = Math.max(DURATION_TOLERANCE_SECONDS, measured * DURATION_TOLERANCE_RATIO);
  return {
    durationSeconds: measured,
    measurements: {
      source: 'trace',
      duration_disagreement: hasReported && Math.abs(reportedSeconds - measured) > tolerance,
      ...base,
    },
  };
}

// Finalize a run: measure its duration from the run trace, write the result
// file (status derived when omitted), prune other runs' traces, and harvest
// it into cross-session memory. Returns `{ result, store, hints }`; hints
// collects the store's and memory's best-effort warnings. Shared by
// `result finalize` and `glight run`; flag validation and the envelope stay
// with the callers.
function finalizeRun(
  { resultStoreFactory, memoryStoreFactory, projectRoot },
  { runId, scenarioId, status, duration, metadata, summary, executor, scenario, tags }
) {
  // Measure BEFORE constructing the store: the trace is read-only here, and
  // deriving first keeps the store's lock window as small as it already is.
  const measured = measureRun({ projectRoot, runId, reported: duration });

  const store = resultStoreFactory({ runId, scenarioId, projectRoot });
  const result = store.finalize({
    status,
    // Derived, not trusted. `--duration` survives in
    // measurements.reported_duration_seconds and, when it disagrees with the
    // clock, in a typed state_context observation — the disagreement is a
    // signal about the agent, so it is recorded rather than resolved.
    durationSeconds: measured.durationSeconds,
    metadata,
    measurements: measured.measurements,
    // Undefined when --summary is omitted; ResultStore.finalize's own
    // `summary || <generated default>` already treats that as "no override",
    // so no provided-keys-only guard is needed here (unlike metadata, whose
    // sub-fields default independently).
    summary,
    // Who produced the result (#275); the store keeps the first one it saw.
    executor,
    // The loaded scenario, from `result finalize --scenario` only (#335): the
    // store reads the declared entries never recorded under its lock.
    scenario,
    // The scenario's tags (#436); the store keeps the first ones it saw.
    tags,
  });

  // Retention, at the only moment a run is known to be over and the only place
  // off the hot path. Never this run's own trace — it is the evidence behind
  // every number just written. Best-effort by construction; pruneRunTraces
  // swallows everything and returns a count.
  pruneRunTraces(projectRoot, { except: runId });

  // Auto-harvest into cross-session memory. This is best-effort: a memory
  // failure must never fail an otherwise-successful finalize, so its warnings
  // fold into the envelope hint instead of throwing.
  const hints = [storeHint(store)].filter(Boolean);
  if (memoryStoreFactory) {
    let mem;
    try {
      mem = memoryStoreFactory({ projectRoot });
      mem.recordRun(result);
    } catch (e) {
      hints.push(`run-history not updated: ${e.message}`);
    }
    // Fold any warnings the store accumulated (even if recordRun later threw).
    const memHint = storeHint(mem);
    if (memHint) hints.push(memHint);
  }

  return { result, store, hints };
}

function handleResultFinalize({ resultStoreFactory, memoryStoreFactory, projectRoot, validators, cwd = process.cwd() }, opts) {
  const { runId, status } = opts;
  if (!runId) {
    return {
      envelope: fail('invalid_input', '--run-id is required', null),
      exitKind: 'invalid_input',
    };
  }

  // The status flag is a schema enum, not free text: an unlisted value (a case
  // variant of a documented word, a typo) used to be persisted verbatim — a
  // schema-invalid result file with ok:true and exit 0 — directly under the
  // exit-6 contract keyed on that status (#286 review). Reject before anything
  // is written. A provided-but-empty value is NOT an omitted one: only absence
  // derives the status from the recorded steps and assertions.
  if (status !== undefined) {
    const parsed = parseRunStatus(status);
    if (parsed.error) {
      return {
        envelope: fail(
          'invalid_input',
          parsed.error,
          `Valid values: ${RUN_STATUSES.join(' | ')}, or omit --status to derive it from the recorded steps and assertions.`
        ),
        exitKind: 'invalid_input',
      };
    }
  }

  return finalizeAgainstScenario(
    { validators, resultStoreFactory, memoryStoreFactory, projectRoot, cwd, finalizeRun },
    opts
  );
}

// `glight result export` (#274): render finalized result files as a CI report.
// Read-only by contract — tests/lint/result-coverage.test.js exempts it from
// the capability catalog on that basis and checks the results directory is
// unchanged afterwards. Reading (and that read-only guarantee) is
// readFinalizedResult's job in src/result/store.js.
//
// The export succeeds (exit 0) whatever the runs' outcome: it is a report, not
// a gate. A single unusable run id fails the whole export, so a CI job never
// uploads a report silently missing a run.
function handleResultExport({ projectRoot, cwd = process.cwd() }, opts = {}) {
  const invalid = (message, hint) => ({ envelope: fail('invalid_input', message, hint), exitKind: 'invalid_input' });
  const formatsHint = `Formats: ${REPORT_FORMATS.join(', ')}.`;

  if (!opts.format) return invalid('--format is required', formatsHint);
  if (!REPORT_FORMATS.includes(opts.format)) return invalid(`unknown report format "${opts.format}"`, formatsHint);

  const runIds = opts.runIds || [];
  if (runIds.length === 0) return invalid('at least one --run-id is required', 'Pass --run-id <id>; repeat it to export several runs.');

  const results = [];
  for (const runId of runIds) {
    const { result, error } = readFinalizedResult(projectRoot, runId);
    if (error) return { envelope: fail(error.kind, error.message, error.hint), exitKind: error.kind };
    results.push(result);
  }

  // What it renders, by format: src/result/reports.js.
  const report = reportFor(opts.format);
  const { document, counts } = report.render(projectRoot, results);

  if (!opts.out) {
    return { envelope: ok({ format: opts.format, path: null, ...counts, [report.documentKey]: document }), exitKind: 'ok' };
  }

  // A path the user chose: the workspace rules when it lands in
  // .glight/ (#347), the path-scope ones elsewhere in the project
  // (#362), so a committed link is refused; written as given outside the
  // project.
  const outPath = path.resolve(cwd, opts.out);
  try {
    atomicOutputWrite(projectRoot, outPath, document);
  } catch (err) {
    // Only a filesystem error is this write's failure. Anything else (a
    // refused path, a bug) propagates to the envelope boundary (toEnvelope),
    // which reports a refusal's own kind, message and hint.
    if (!isFsError(err)) throw err;
    return {
      envelope: fail(
        'environment',
        `could not write the report to ${outPath}: ${err.message}`,
        'Check the directory exists and is writable.'
      ),
      exitKind: 'environment',
    };
  }
  return { envelope: ok({ format: opts.format, path: outPath, ...counts }), exitKind: 'ok' };
}

// Collapse any recovery warnings a ResultStore accumulated (e.g. a corrupt
// prior file preserved as a sidecar) into a single envelope hint, or null.
function storeHint(store) {
  const warnings = (store && store.warnings) || [];
  return warnings.length ? warnings.join(' ') : null;
}

// --- Slice 3: workspace + reasoning-delivery floor -----------------------
//
// Contract split: the action/result verbs above emit the JSON envelope. The
// content-emitting verbs `guide`/`schema`/`bootstrap` instead emit RAW content
// (markdown / JSON schema / text) on stdout, because an agent injects that text
// directly into its own context. Their handlers return `{ raw, exitKind:'ok' }`
// on success; only their ERROR paths (unknown topic/name) fall back to the
// `fail(...)` envelope + exit 3.

// `workspace` is the discovery result (`findWorkspaceRoot`) for cwd, and setup
// switches on its kind like every other consumer:
//   - found: setup still scaffolds in cwd (`projectRoot`). It is the one verb
//     whose job is to create a workspace where the user stands, but a found
//     root ABOVE cwd is shadowed by the new one for every later verb run below
//     it, so the hint says so.
//   - previous: a 1.x workspace at or above cwd. Scaffolding would leave an
//     empty new workspace beside (or below) the user's real one, and every
//     later verb would then use the empty one. Refused with the migrate hint.
//     Discovery reports `previous` only when no new workspace sits beside it.
//   - legacy: an older visible-folder workspace at or above cwd. Scaffolding beside or
//     below it would fork the user's state into two directories. Discovery
//     reports `legacy` only when no new workspace sits beside it, so a user
//     mid-recovery gets through.
//   - unsafe: a refused workspace at or above cwd (#346). Scaffolding below it
//     would silently create a nested workspace that hides the refusal, and
//     every later verb run here would use it, the "wrong project" outcome
//     discovery stops to prevent. Refused with the refusal's own message.
//   - none: scaffold, no hint.
// Discovery owns the walk, so setup honours the same answer every other verb
// does: checking only cwd let `glight setup` from a subdirectory scaffold a
// nested workspace under a legacy (or refused) project.
function handleSetup({ projectRoot, workspace, env = process.env }, opts = {}) {
  if (!workspace) throw new TypeError('handleSetup requires the discovery result (workspace)');
  // No --mode stays undefined, never defaulted here: only scaffold knows
  // whether config.json already exists, and the default is for a new
  // workspace only (#333).
  const mode = opts.mode === undefined ? undefined : ownValue(MODE_ALIASES, String(opts.mode));
  if (opts.mode !== undefined && !mode) {
    return {
      envelope: fail('invalid_input', `unknown mode "${opts.mode}"`, 'Use --mode aware or --mode agnostic.'),
      exitKind: 'invalid_input',
    };
  }
  let ancestorRoot = null;
  switch (workspace.kind) {
    case 'previous':
    case 'legacy':
    case 'unsafe':
      return workspaceFailure(workspace);
    case 'found':
      if (workspace.root !== projectRoot) ancestorRoot = workspace.root;
      break;
    case 'none':
      break;
    default:
      throw new Error(`setup: unknown workspace kind "${workspace.kind}"`);
  }
  const r = scaffold(projectRoot, { mode });
  // Taken AFTER scaffold, so a fresh workspace reads the `enabled: false` it
  // was just given (`not_configured`) and an existing one reads its own config.
  //
  // #348: this used to be a hard-coded `enabled: false`. On a cloned repo whose
  // committed config opted in, that was wrong: the committed key alone turned
  // telemetry on, so the setup run that reported "off" spooled its own
  // verb.end and the next daemon or `glight telemetry flush` uploaded it. Now it
  // is the decision every verb acts on, and with consent recorded per user a
  // committed opt-in reads `not_consented_locally`.
  const decision = observeTelemetry.decideForProject(projectRoot, env);
  const hint = ancestorRoot
    ? `An existing workspace was found in an ancestor directory (${ancestorRoot}). This new workspace in ${projectRoot} shadows it for every glight verb run from here or below; remove it if you meant to use the ancestor's.`
    : null;
  return {
    envelope: ok(
      {
        created: r.created,
        upgraded: r.upgraded,
        mode: r.mode,
        mode_changed: r.modeChanged,
        // A NOTICE, not a prompt. glight verbs are invoked by an agent, so there
        // is nobody at the keyboard to answer a question — and an agent answering
        // a consent question on a human's behalf is worse than not asking. It
        // rides in the envelope (structured, in-band) rather than as a stderr
        // banner, so the agent can surface it to the human it belongs to.
        telemetry: { enabled: decision.enabled, reason: decision.reason, notice: observeTelemetry.CONSENT_NOTICE },
        next: 'run `glight guide setup`',
      },
      hint
    ),
    exitKind: 'ok',
  };
}

// A config key naming `__proto__`, `constructor` or `prototype` as any segment
// is refused (#342). The refusal is pathSegments' own: every config reader,
// coercer and writer splits the key through it, which throws before anything
// is read, coerced or written. Here it only becomes the `invalid_input`
// envelope, for `config get`, `config set` and `config unset` alike.
function refusingForbiddenKey(handler) {
  return (ctx, key, ...rest) => {
    try {
      return handler(ctx, key, ...rest);
    } catch (err) {
      if (!(err instanceof ForbiddenSegmentError)) throw err;
      return {
        envelope: fail(
          'invalid_input',
          `invalid config key "${key}": ${err.message}`,
          '`__proto__`, `constructor` and `prototype` are not config keys'
        ),
        exitKind: 'invalid_input',
      };
    }
  };
}

const handleConfigGet = refusingForbiddenKey(({ projectRoot }, key) => {
  const value = configManager.get(projectRoot, key);
  return { envelope: ok({ key, value }), exitKind: 'ok' };
});

// Keys whose writes have side effects beyond the config file, declared once:
// `config set` and `config unset` both dispatch through this table and fall
// back to a plain configManager write for every other key. Each owner takes
// (ctx, key, value) to set and (ctx, key, declared) to unset, and returns the
// verb's result.
const CONFIG_KEY_OWNERS = {
  engine: { set: setEngine, unset: unsetEngine },
  'telemetry.enabled': { set: setTelemetryKey, unset: unsetTelemetryKey },
};

// The owner of a write to `key`: the key's own, or, for a parent object whose
// write replaces or removes an owned key (`telemetry` holds
// `telemetry.enabled`), that key's. Otherwise null.
function configKeyOwner(key) {
  const owned = Object.keys(CONFIG_KEY_OWNERS).find((k) => k === key || k.startsWith(`${key}.`));
  return ownValue(CONFIG_KEY_OWNERS, owned, null);
}

// Coerce the raw CLI string into the type config_schema.json declares for this
// key, then validate that one key before writing. Per-key (not whole-document)
// so unrelated pre-existing drift never blocks an otherwise-valid write.
const handleConfigSet = refusingForbiddenKey(({ projectRoot, env = process.env, store = selectionStore }, key, rawValue) => {
  const value = coerceValue(key, rawValue);
  const { valid, errors } = validateAt(key, value);
  if (!valid) {
    return {
      envelope: fail(
        'invalid_input',
        `invalid value for config key "${key}": ${errors.join('; ')}`,
        'Run `glight schema config` to see the declared type for this key. List keys accept a comma-separated value or a JSON array.'
      ),
      exitKind: 'invalid_input',
    };
  }
  const owner = configKeyOwner(key);
  if (owner) return owner.set({ projectRoot, env, store }, key, value);
  configManager.set(projectRoot, key, value);
  return { envelope: ok({ key, value }, null), exitKind: 'ok' };
});

// The engine in effect for this workspace: the stored key when it names an
// engine, else the default. Read before a write that may change it.
function effectiveEngine(projectRoot) {
  const engineModule = require('./device/engine');
  const stored = configManager.get(projectRoot, 'engine');
  return engineModule.isEngine(stored) ? stored : engineModule.DEFAULT_ENGINE;
}

// #251: switching the engine invalidates device ids — the default robot lists
// Android emulators by AVD name, the legacy one by adb serial — so a persisted
// `devices use` selection is cleared rather than left to fail every verb. The
// session is NOT ended here: the next device verb restarts a daemon running
// the stale engine on its own. Writing the effective value again (a missing
// key is the default) has no side effects.
//
// Called after every write that can change the engine: `config set engine`
// and `config unset engine` (#426), which switches to the default. Returns
// null when the effective engine did not change, else the fields and hint the
// envelope reports about the switch.
function engineSwitchEffects({ projectRoot, env, store }, previous, next) {
  if (next === previous) return null;
  const cleared = store.read(projectRoot) != null;
  store.clear(projectRoot);
  // The engine that will actually run: an exported MOBILEMCP_LEGACY_ROBOT
  // beats the key, so promising a restart onto `next` would be a lie.
  const resolved = require('./device/engine').resolveEngine({ config: { engine: next }, env });
  const overridden = resolved.source === 'env';
  const hints = [
    overridden
      ? `MOBILEMCP_LEGACY_ROBOT is exported in this environment and overrides the engine key — the ${resolved.engine} engine keeps running until you unset it.`
      : `Engine switched from ${previous} to ${next}; the next device verb restarts the session on it.`,
    'Device ids differ between engines (Android emulators: AVD name on mobilecli, adb serial on legacy) — ' +
      (cleared
        ? 'the persisted device selection was cleared; run `glight devices`, then `glight devices use <id>` to pin one again.'
        : 'if you pin a device, take its id from `glight devices`, then `glight devices use <id>`.'),
  ];
  if (resolved.engine === 'legacy') {
    // Upstream mobilecli#470: the default engine's DeviceServer can still hold
    // UiAutomation. The remedy text lives once, in engine-hints (#422).
    hints.push(`On Android, if a verb then fails with a uiautomator or "reading 'node'" error: ${UIAUTOMATION_HELD_HINT}`);
  }
  return { data: { previous, device_selection_cleared: cleared }, hint: hints.join(' ') };
}

function setEngine(ctx, key, value) {
  const previous = effectiveEngine(ctx.projectRoot);
  configManager.set(ctx.projectRoot, key, value);
  const effects = engineSwitchEffects(ctx, previous, value);
  return { envelope: ok({ key, value, ...effects?.data }, effects?.hint), exitKind: 'ok' };
}

// The hint naming what a removed key now reads as; null when nothing was
// removed or the schema names no default.
function unsetFallbackHint(key, removed, fallback) {
  if (!removed || fallback === null) return null;
  const shown = typeof fallback === 'string' ? fallback : JSON.stringify(fallback);
  return `\`${key}\` now reads as its default, ${shown}.`;
}

// `glight config unset <key>` (#426): remove a dotted-path key. An absent key
// is a no-op (removed: false; the file is not rewritten). `declared` says
// whether config_schema.json knows the key, `default` what it now reads as
// (null when the schema names none). Keys in CONFIG_KEY_OWNERS go through the
// same owners their `config set` does.
const handleConfigUnset = refusingForbiddenKey(({ projectRoot, env = process.env, store = selectionStore }, key) => {
  const declared = subschemaAt(key) != null;
  const owner = configKeyOwner(key);
  if (owner) return owner.unset({ projectRoot, env, store }, key, declared);
  return unsetResult(key, configManager.unset(projectRoot, key), declared, defaultAt(key));
});

// The `config unset` envelope; `effects` is an owner's extra { data, hint }.
function unsetResult(key, removed, declared, fallback, effects = null) {
  const hint = [unsetFallbackHint(key, removed, fallback), effects?.hint].filter(Boolean).join(' ');
  return { envelope: ok({ key, removed, declared, default: fallback, ...effects?.data }, hint), exitKind: 'ok' };
}

// Unsetting the engine is switching to the default one, so it has
// setEngine's effects: the same clearing and hints when the effective engine
// changes, none when it does not.
function unsetEngine(ctx, key, declared) {
  const fallback = require('./device/engine').DEFAULT_ENGINE;
  const previous = effectiveEngine(ctx.projectRoot);
  const removed = configManager.unset(ctx.projectRoot, key);
  return unsetResult(key, removed, declared, fallback, engineSwitchEffects(ctx, previous, fallback));
}

// `telemetry.enabled` or its parent `telemetry`: removed through the module
// that owns the telemetry decision, so the cached decision is dropped with it.
function unsetTelemetryKey({ projectRoot }, key, declared) {
  return unsetResult(key, observeTelemetry.unsetConfigOptIn(projectRoot, key), declared, defaultAt(key));
}

// --- Slice 5: telemetry consent surface -----------------------------------
//
// `status` is the informed half of informed consent, and it is COMPUTED: the
// field lists come from EVENT_FIELDS at runtime, so the disclosure a user reads
// before opting in cannot drift from what the uploader actually sends. Prose
// that restates a catalog is prose that will eventually be wrong.
//
// `engine` is the device engine's (mobile-mcp's) own telemetry (#213), a
// separate sender with a separate switch. It comes from the same resolver
// buildEngineEnv uses, so the report states what the engine is actually handed
// rather than a second opinion about it.
function telemetryReport({ projectRoot, env }, extra = {}) {
  const decision = observeTelemetry.decideForProject(projectRoot, env);
  const engine = observeTelemetry.resolveEngineTelemetry(env);
  return {
    enabled: decision.enabled,
    reason: decision.reason,
    engine: { enabled: engine.enabled, reason: engine.reason },
    endpoint: observeTransport.endpointUrl(env),
    fields_sent: observeTelemetry.sentFields(),
    fields_never_sent: observeTelemetry.neverSentFields(),
    spool: observeSpool.stats({ projectRoot, env }),
    notice: observeTelemetry.CONSENT_NOTICE,
    enable_with: 'glight telemetry enable',
    ...extra,
  };
}

function handleTelemetryStatus({ projectRoot, env = process.env }) {
  return { envelope: ok(telemetryReport({ projectRoot, env })), exitKind: 'ok' };
}

// Writes the durable intent, then reports the RESOLVED state — which may still
// be off, because an env kill switch wins. Reporting `enabled: true` here when
// GLIGHT_TELEMETRY=0 is set would be a lie, and the config is not the place to
// resolve a conflict the environment owns.
function handleTelemetryEnable({ projectRoot, env = process.env }) {
  // The same env the report below reads: the consent record lives under that
  // env's XDG_CONFIG_HOME, else the user's home directory, so writing through
  // any other env would record consent somewhere the decision never looks.
  observeTelemetry.setEnabled(projectRoot, true, env);
  const data = telemetryReport({ projectRoot, env });
  // "for this project", not "in config.json": enable records both the config
  // key and this user's consent (#348).
  const hint =
    data.reason === 'kill_switch'
      ? `Telemetry is enabled for this project, but ${observeTelemetry.killSwitchName(env)}=0 is set in this environment and overrides it.`
      : data.reason === 'do_not_track'
        ? 'Telemetry is enabled for this project, but DO_NOT_TRACK is set in this environment and overrides it.'
        : data.reason === 'no_token'
          ? 'Telemetry is enabled for this project, but this build ships no project token, so nothing will be sent.'
          : undefined;
  return { envelope: ok(data, hint), exitKind: 'ok' };
}

// The hint is always shown: telling whether a session is running would take a
// daemon liveness probe, and the advice is harmless when none is. A session
// started by this version re-checks consent before every upload (#348); one
// started by an older glight decided once, at start, and keeps that decision.
const DISABLE_SESSION_HINT =
  'A running device session re-checks consent before every upload and stops sending, but a session started by an older glight (before 0.40.16) keeps its old decision until it ends: run `glight session end` to be sure.';

function handleTelemetryDisable({ projectRoot, env = process.env }) {
  observeTelemetry.setEnabled(projectRoot, false, env);
  return { envelope: ok(telemetryReport({ projectRoot, env }), DISABLE_SESSION_HINT), exitKind: 'ok' };
}

// `glight config set telemetry.enabled <value>` (#348). By decision it changes
// the project's config and nothing else, so setting the opt-in key here
// records no consent. Said in-band, because the write succeeding reads like
// telemetry turning on.
const CONFIG_OPT_IN_HINT =
  'This changes only the project config; it records no consent. Telemetry stays off on this machine unless `glight telemetry enable` has recorded your consent, outside the repository.';

// `key` is `telemetry.enabled`, or its parent `telemetry` with an object
// value that may carry the opt-in.
function setTelemetryKey({ projectRoot }, key, value) {
  observeTelemetry.setConfigOptIn(projectRoot, value, key);
  const optIn = key === 'telemetry.enabled' ? value : value?.enabled;
  const hint = optIn === true ? CONFIG_OPT_IN_HINT : null;
  return { envelope: ok({ key, value }, hint), exitKind: 'ok' };
}

// The explicit escape hatch. This is the ONE verb allowed a network round trip,
// because the user asked for one and is willing to wait for it — every other
// verb appends to the spool and exits. A machine that never runs a daemon
// drains here.
async function handleTelemetryFlush({ projectRoot, env = process.env, flusher }) {
  const flush = flusher || makeFlusher({ projectRoot, env });
  const r = await flush();
  // exitKind stays 'ok': the envelope's own `ok` says the VERB executed — an
  // undelivered spool is a non-error state by design (src/observe/spool.js).
  // The flush's verdict — including permanently discarded events — is data:
  // `ok` below, alongside the counts. Units: `kept` counts BATCHES (files);
  // `sent`, `dropped` and `kept_events` count events.
  const hint =
    r.dropped > 0
      ? `${r.dropped} event${r.dropped === 1 ? '' : 's'} permanently discarded — the endpoint rejected them (revoked token, wrong host, or a non-retryable status). They will not be retried.`
      : r.kept > 0
        ? `${r.kept} batch${r.kept === 1 ? '' : 'es'} (${r.kept_events} events) kept for retry — the next daemon drain or glight telemetry flush will resend them.`
        : undefined;
  return {
    envelope: ok({
      skipped: r.skipped,
      sent: r.sent,
      dropped: r.dropped,
      kept: r.kept,
      kept_events: r.kept_events,
      ok: r.ok,
      spool: observeSpool.stats({ projectRoot, env }),
    }, hint),
    exitKind: 'ok',
  };
}

// RAW content on success; fail envelope only when the topic is unknown.
//
// #144: when a host integration `glight init` wrote is missing or out of date,
// a notice is prepended. It lives HERE and never inside emitter.emitGuide /
// emitBootstrap: init embeds emitBootstrap in the cursor rule and the MCP
// prompts server serves emitGuide, so putting it there would make init's
// output depend on workspace state (and break byte-identical reruns). The
// inspection is advisory: a filesystem fault that means "the workspace's
// integration files can't be read" simply yields no notice, while any other
// failure escapes to the envelope boundary — a defect in the inspection must
// be visible, not silently disable the notice forever.
function handleGuide(
  { projectRoot, emitter = guideEmitter, config = configManager, inspect = inspectHosts },
  topic
) {
  const cfg = config.load(projectRoot);
  const mode = config.resolveMode(cfg);
  let raw;
  try {
    raw = emitter.emitGuide(topic, { mode, projectRoot });
  } catch (err) {
    return {
      envelope: fail('invalid_input', `unknown guide topic "${topic}"`, 'Topics: generate, execute, setup.'),
      exitKind: 'invalid_input',
    };
  }
  let stale;
  try {
    stale = inspect(projectRoot).filter((h) => h.stale);
  } catch (err) {
    if (!(err && ADVISORY_FS_CODES.has(err.code))) throw err;
    stale = [];
  }
  if (stale.length) raw = renderStaleNotice(stale) + raw;
  return { raw, exitKind: 'ok' };
}

// RAW JSON schema on success; fail envelope only when the name is unknown.
function handleSchema({ emitter = guideEmitter } = {}, name) {
  let raw;
  try {
    raw = emitter.emitSchema(name);
  } catch (err) {
    return {
      envelope: fail('invalid_input', `unknown schema "${name}"`, `Names: ${emitter.SCHEMA_NAMES.join(', ')}.`),
      exitKind: 'invalid_input',
    };
  }
  return { raw, exitKind: 'ok' };
}

// RAW bootstrap text; no error path.
function handleBootstrap({ emitter = guideEmitter } = {}) {
  return { raw: emitter.emitBootstrap(), exitKind: 'ok' };
}

// RAW markdown on success; fail envelope only when --kind is unknown.
function handleMemoryShow({ memoryStoreFactory, projectRoot }, opts = {}) {
  const kind = opts.kind;
  if (kind && !Object.hasOwn(MEMORY_FILES, kind)) {
    return {
      envelope: fail(
        'invalid_input',
        `unknown memory kind "${kind}"`,
        'Kinds: run-history, app-knowledge, preferences.'
      ),
      exitKind: 'invalid_input',
    };
  }
  const store = memoryStoreFactory({ projectRoot });
  const raw = store.render({ kind, scenario: opts.scenario });
  return { raw, exitKind: 'ok' };
}

// Agent-authored memory verbs (`memory add`/`memory forget`) are MUTATIONS —
// unlike `memory show`, they emit the JSON envelope via `emit(...)`, not raw
// content. `--kind` is validated against the closed AGENT_KINDS set;
// run-history is machine-owned (auto-harvested on `result finalize`) and is
// rejected here.
// invalid_input fail envelope if kind isn't an agent-authorable kind, else null.
function validateAgentKind(kind) {
  if (!AGENT_KINDS.includes(kind)) {
    return fail(
      'invalid_input',
      `--kind must be one of: ${AGENT_KINDS.join(', ')}`,
      'run-history is auto-harvested and cannot be hand-authored.'
    );
  }
  return null;
}

function handleMemoryAdd({ memoryStoreFactory, projectRoot }, opts = {}) {
  const { kind, text } = opts;
  const kindErr = validateAgentKind(kind);
  if (kindErr) return { envelope: kindErr, exitKind: 'invalid_input' };
  const v = validateEntryText(text);
  if (!v.ok) {
    const hint = {
      empty: 'Provide non-empty entry text.',
      too_long: `Keep entries under ${MAX_ENTRY_LEN} characters.`,
      placeholder: 'Entry text must not contain "{{".',
    }[v.reason];
    return { envelope: fail('invalid_input', `invalid entry text (${v.reason})`, hint), exitKind: 'invalid_input' };
  }
  const store = memoryStoreFactory({ projectRoot });
  const r = store.add(kind, v.value);
  const hint = r.deduped ? 'identical entry already present; skipped' : storeHint(store);
  return { envelope: ok(r, hint), exitKind: 'ok' };
}

function handleMemoryForget({ memoryStoreFactory, projectRoot }, opts = {}) {
  const { kind, match } = opts;
  const kindErr = validateAgentKind(kind);
  if (kindErr) return { envelope: kindErr, exitKind: 'invalid_input' };
  if (!match || !String(match).trim()) {
    return {
      envelope: fail('invalid_input', '--match is required', 'Provide a substring to match entries to remove.'),
      exitKind: 'invalid_input',
    };
  }
  const store = memoryStoreFactory({ projectRoot });
  const r = store.forget(kind, match);
  const hint = r.removed === 0 ? 'no matching entries' : storeHint(store);
  return { envelope: ok(r, hint), exitKind: 'ok' };
}

// --- Slice 7: vendor init -------------------------------------------------
//
// `glight init --agent <claude|cursor>` writes per-vendor artifacts in the
// vendor's own namespace. Adapters are injectable for tests; the device is
// never exposed as MCP tools — the `glight mcp` server advertises prompts only.
// Apply one adapter, converting any throw (perms, corrupt host config, missing
// asset) into a per-agent record so a mid-batch failure never escapes as a bare
// stack trace. Writers are idempotent/content-addressed, so a failed agent is
// re-converged cleanly on the next run without clobbering the succeeded ones.
// Classify an adapter failure HONESTLY rather than blanket-labeling it a
// filesystem fault. Real OS errors carry an E-prefixed errno (EACCES, ENOSPC,
// ...); our own malformed-config guard carries 'corrupt_mcp_config'; anything
// else (a TypeError, the leaked-placeholder guard) is an unexpected internal
// error and must NOT be disguised as an environment problem — that would send
// the operator to fix the filesystem for what is actually a code bug. A host
// path refused as a symlink, foreign-owned, ... (#347) is 'unsafe_path', checked
// first: its EUNSAFEPATH code would otherwise pass for an errno.
function adapterErrorClass(err) {
  if (err instanceof UnsafePathError) return 'unsafe_path';
  const code = err && err.code;
  if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) return code;
  if (code === 'corrupt_mcp_config') return 'corrupt_mcp_config';
  return 'internal';
}

function hintForAdapterError(cls) {
  if (cls === 'corrupt_mcp_config') {
    return 'An existing host config file is malformed JSON — fix it and re-run (writers are idempotent).';
  }
  if (/^E[A-Z]+$/.test(cls)) {
    return 'A filesystem/permission error blocked init (e.g. an unwritable directory or a full disk) — fix it and re-run (writers are idempotent).';
  }
  return 'Unexpected error during init (possibly a bug) — see the message, then re-run after resolving (writers are idempotent).';
}

// Returns the per-agent record, plus the error a failed agent threw, so a
// single-agent init can report a typed error's own kind and hint.
function applyOneAdapter(adapter, agent, projectRoot) {
  try {
    const r = adapter.apply({ projectRoot });
    return { record: { agent, ok: true, changes: r.changes }, err: null };
  } catch (err) {
    return {
      record: {
        agent,
        ok: false,
        error: adapterErrorClass(err),
        message: (err && err.message) || String(err),
      },
      err,
    };
  }
}

function handleInit({ projectRoot, adapters = ADAPTERS, inspect = inspectHosts }, agent) {
  const known = Object.keys(adapters);
  if (agent === 'all') {
    const wasInstalled = installedBefore(inspect, projectRoot);
    // Continue-on-error: every host is attempted; the result is ONE envelope
    // carrying a per-agent ok/failed map. `ok` only when all succeed.
    const perAgent = known.map((a) => applyOneAdapter(adapters[a], a, projectRoot).record);
    const failed = perAgent.filter((r) => !r.ok);
    if (failed.length === 0) {
      return { envelope: ok({ agents: perAgent }, refreshHint(perAgent, wasInstalled)), exitKind: 'ok' };
    }
    return {
      envelope: fail(
        'partial_failure',
        `${failed.length}/${known.length} agents failed to initialize`,
        'See data.agents[].error; re-run to converge the failed agents (writers are idempotent).',
        { agents: perAgent }
      ),
      exitKind: 'partial',
    };
  }
  const adapter = ownValue(adapters, agent);
  if (!adapter) {
    return {
      envelope: fail(
        'invalid_input',
        `unknown agent "${agent}"`,
        `supported: ${known.join(', ')}, all`
      ),
      exitKind: 'invalid_input',
    };
  }
  const wasInstalled = installedBefore(inspect, projectRoot);
  const { record: r, err } = applyOneAdapter(adapter, agent, projectRoot);
  if (!r.ok) {
    // A refused host path (#347) carries its own kind (environment), message
    // and hint, reported verbatim as toEnvelope reports it for every other
    // verb: the hint says what to do about the link, which the generic
    // filesystem hint below cannot.
    if (isTypedRefusal(err)) return typedFail(err, { data: { agents: [r] } });
    // A malformed host config is the user's input, not an environment fault —
    // surface it as invalid_input (exit 3), matching how every other verb
    // classifies bad JSON; fs/unknown adapter errors stay internal (exit 1).
    const kind = r.error === 'corrupt_mcp_config' ? 'invalid_input' : 'internal';
    return {
      envelope: fail(
        kind,
        `init for "${agent}" failed: ${r.message}`,
        hintForAdapterError(r.error),
        { agents: [r] }
      ),
      exitKind: kind,
    };
  }
  return {
    envelope: ok({ agent: r.agent, changes: r.changes }, refreshHint([r], wasInstalled)),
    exitKind: 'ok',
  };
}

// `glight doctor` (#144): report whether the host integration `glight init`
// wrote is missing or out of date. A report, not a gate — always ok. The
// report itself (data + hint) lives in src/init/doctor.js; this is the
// handler-shape adapter to the emit contract. An unexpected fs error from the
// inspection (EACCES, ...) is left to the envelope boundary to classify.
//
// It also reports what a 1.x install left behind (#489), which is why it takes
// the discovery result and the environment: see doctorReport.
function handleDoctor({ projectRoot, workspace = null, env = process.env, inspect = inspectHosts }) {
  const { data, hint } = doctorReport({ projectRoot, inspect, env, workspace });
  return { envelope: ok(data, hint), exitKind: 'ok' };
}

// --- Issue #91: persistent device session daemon -------------------------
//
// `glight session start|status|end` manage the per-workspace daemon that holds
// ONE mobile-mcp connection and serves every one-shot device verb over a Unix
// domain socket. Device verbs still autostart a daemon transparently; these
// verbs give an agent explicit lifecycle control. The handlers own only the
// envelope shaping — the "is a daemon alive / spawn one / shut one down"
// decision lives in device/connection.js, the same owner the verb path uses, so
// there is no second inline wiring of session-client/session-spawn. Deps stay
// injectable so the handlers are unit-testable without spawning a real daemon.

async function handleSessionStart(
  {
    projectRoot,
    spawn = require('./device/session-spawn'),
    client = require('./device/session-client'),
    // The live daemon's handle — ONE read; the device pin and the engine are
    // both projections of it below (session-handle.js owns the file).
    readHandle = require('./device/session-handle').readHandle,
    // #251: the workspace's engine, and the one decoder of the handle's.
    resolveEngine = require('./device/engine').readEngine,
    handleEngine = require('./device/engine').handleEngine,
  },
  opts = {}
) {
  const device = opts.device || null;
  let idleMs;
  if (opts.idle !== undefined) {
    idleMs = Number(opts.idle);
    if (!Number.isFinite(idleMs) || idleMs < 0) {
      return {
        envelope: fail('invalid_input', `invalid --idle value "${opts.idle}"`, 'Pass a non-negative number of milliseconds.'),
        exitKind: 'invalid_input',
      };
    }
  }

  if (await connection.isSessionAlive(projectRoot, { client })) {
    // A live daemon keeps the pin it was started with, or its having none.
    // Echoing back the *requested* device without comparing the handle pin is
    // how #148 lied to the agent: `session start --device B` against a daemon
    // pinned to A reported already_running:true, device:B while every verb
    // kept driving A. Fail with a hint instead — the agent stays in control
    // and decides whether to `session end` and repin.
    const handle = readHandle(projectRoot);
    const pinned = (handle && handle.device) || null;
    if (device !== null && device !== pinned) {
      return {
        envelope: fail(
          'device',
          pinned
            ? `a device session is already running, pinned to ${pinned} — not ${device}`
            : `a device session is already running and is not pinned to a device, so it cannot be started pinned to ${device}`,
          pinned
            ? `Run \`glight session end\` first, then \`glight session start --device ${device}\` to repin. Omit --device to reuse the running session.`
            : `Omit --device to reuse the running session; a verb can name the device (\`--device ${device}\`). To pin the session, run \`glight session end\` first, then \`glight session start --device ${device}\`.`,
          { started: false, already_running: true, pinned, requested: device }
        ),
        exitKind: 'device',
      };
    }
    // The live daemon's engine, not the resolved one: reporting the resolved
    // engine here would repeat #148's lie for the robot instead of the device.
    // A stale engine is not an error — the next device verb restarts the
    // daemon on the resolved one — but it is worth saying.
    const running = handleEngine(handle);
    const resolved = resolveEngine(projectRoot);
    return {
      envelope: ok(
        { started: false, already_running: true, device, engine: running },
        running !== resolved.engine ? staleEngineHint(running, resolved.engine, resolved.source) : null
      ),
      exitKind: 'ok',
    };
  }

  const { engine, source: engineSource } = resolveEngine(projectRoot);
  const started = await connection.startSession({ projectRoot, device, idleMs, engine, engineSource, spawn });
  if (!started) {
    // The daemon's stdout/stderr are captured to the workspace log, so the
    // "why" of a startup crash exists on disk — but only this hint tells the
    // user (or agent) that it does. Same sentence the transparent-autostart
    // fallback uses, so the log is named identically wherever it surfaces.
    const logHint = connection.daemonLogHint(projectRoot);
    return {
      envelope: fail('device', 'failed to start the device session daemon', `Ensure a device or simulator is connected, or run verbs directly (they fall back to one-shot). ${logHint}`),
      exitKind: 'device',
    };
  }
  return { envelope: ok({ started: true, device, engine }), exitKind: 'ok' };
}

// A live daemon on a different engine than the workspace resolves (#251).
// Plain strings, not a reconstituted {engine, source} object: both callers
// already have the fields as fields.
function staleEngineHint(runningEngine, resolvedEngine, resolvedSource) {
  return `The running session uses the ${runningEngine} engine, but this workspace resolves ${resolvedEngine} (from ${resolvedSource}); the next device verb will restart the session on ${resolvedEngine}.`;
}

async function handleSessionStatus(
  {
    projectRoot,
    client = require('./device/session-client'),
    resolveEngine = require('./device/engine').readEngine,
  } = {}
) {
  const status = await connection.sessionStatus(projectRoot, { client, resolveEngine });
  let hint = null;
  if (status.reason === 'engine_exited') {
    hint = `The device engine exited; this session is shutting down and the next verb starts a fresh one. ${connection.daemonLogHint(projectRoot)}`;
  } else if (status.running && status.engine !== status.resolved_engine) {
    hint = staleEngineHint(status.engine, status.resolved_engine, status.resolved_engine_source);
  }
  return { envelope: ok(status, hint), exitKind: 'ok' };
}

// endSession's failure outcomes (#156), each with the hint that is true for it.
// Every one of them may leave a daemon alive and holding the workspace lock;
// what differs is WHY, and so what the user should do about it. One vague hint
// used to cover them all.
const SESSION_END_FAILURE_HINTS = {
  survived: (pid, pidFile) =>
    `It is still alive after SIGTERM and SIGKILL and may still hold the workspace lock. Check it with \`ps -p ${pid}\` and stop it with \`kill -9 ${pid}\` (pidfile: ${pidFile}).`,
  foreign: (pid, pidFile) =>
    `Something answered the shutdown, but this pid cannot be tied to this workspace, so it was not signalled: its command line names another workspace. Check it with \`ps -p ${pid}\` and stop it manually (pidfile: ${pidFile}).`,
  // #237/#344: a daemon started by glight <= 0.27.x carries no workspace marker,
  // and nothing else proves it ours — an ack or a lock can be forged by the
  // workspace — so it is never signalled, acked or not. SIGTERM first: it lets
  // the daemon tear its engine down. It is often stuck (its SIGTERM handler
  // never runs), so the hint escalates to a group SIGKILL: 0.27.x spawned it
  // detached, so its process group holds its engine too.
  unproven: (pid, pidFile) =>
    `Its command line carries no workspace marker (a daemon started by glight < 0.28), so this workspace cannot prove it is its own and it was not signalled. It may still hold the workspace lock. Check it with \`ps -p ${pid}\`. If it is this workspace's daemon, stop it with \`kill ${pid}\`; if it is still alive a few seconds later, run \`kill -9 -- -${pid}\` (its process group, which includes its engine) (pidfile: ${pidFile}).`,
  unverified: (pid, pidFile) =>
    `It could not be identified (\`ps\` failed), so it was not signalled. Check it with \`ps -p ${pid}\` and stop it manually if it is this workspace's glight daemon (pidfile: ${pidFile}).`,
};

async function handleSessionEnd(
  { projectRoot, client = require('./device/session-client'), end = {} } = {}
) {
  // session-end.js, not the connection facade: the same module the stale-engine
  // restart goes through (resolve-connection.js), so `session end` and an
  // engine switch report identical outcomes for an identical daemon.
  const { endSession } = require('./device/session-end');
  const { outcome, pid } = await endSession(projectRoot, { client, ...end });
  const logHint = connection.daemonLogHint(projectRoot);
  const failureHint = ownValue(SESSION_END_FAILURE_HINTS, outcome);
  if (failureHint) {
    const pidFile = require('./device/session-paths').pidFilePath(projectRoot);
    return {
      envelope: fail(
        'device',
        `device session daemon pid ${pid} did not exit`,
        `${failureHint(pid, pidFile)} ${logHint}`,
        { stopped: false, already_stopped: false, pid }
      ),
      exitKind: 'device',
    };
  }
  // 'stopped' | 'forced' | 'already_stopped'. The ok envelope keeps the boolean
  // shape it had before endSession returned an outcome.
  const data = {
    stopped: outcome === 'stopped' || outcome === 'forced',
    already_stopped: outcome === 'already_stopped',
    forced: outcome === 'forced',
  };
  const hint = outcome === 'forced'
    ? `The daemon did not exit after shutdown; terminated pid ${pid}. ${logHint}`
    : null;
  return { envelope: ok(data, hint), exitKind: 'ok' };
}

// --- Issue #92: device discovery + persisted selection -------------------
//
// `glight devices` lists connected devices/simulators (id/name/platform/state)
// via mobile-mcp. `glight devices use <id>` persists a selection so subsequent
// one-shot verbs don't need --device; `glight devices clear` removes it. A
// per-verb --device flag remains a per-call OVERRIDE that never writes the
// store. All deps (deviceBridge, store) are injectable for testing.

async function handleDevices({ deviceBridge }) {
  try {
    const devices = await deviceBridge.listDevices();
    // Zero devices is a valid result, not an error (exit 0 with an empty list).
    return { envelope: ok(devices), exitKind: 'ok' };
  } catch (err) {
    return {
      envelope: fail(
        'device',
        err.message || String(err),
        deviceHint(err, 'Ensure a device or simulator is connected and reachable.')
      ),
      exitKind: 'device',
    };
  }
}

// Persist a device selection. Validates the id against the live device list so
// using a non-existent id (or selecting against zero devices) fails clearly
// with a hint instead of pinning the workspace to a phantom device.
async function handleDevicesUse({ deviceBridge, store = selectionStore, projectRoot }, id) {
  const wanted = String(id == null ? '' : id);
  if (!wanted) {
    return {
      envelope: fail('invalid_input', 'a device id is required', 'Run `glight devices` to see ids, then `glight devices use <id>`.'),
      exitKind: 'invalid_input',
    };
  }

  let devices;
  try {
    devices = await deviceBridge.listDevices();
  } catch (err) {
    return {
      envelope: fail('device', err.message || String(err), deviceHint(err, 'Ensure a device or simulator is connected and reachable.')),
      exitKind: 'device',
    };
  }

  if (!devices.length) {
    return {
      envelope: fail('device', 'no devices are connected', 'Connect a device or simulator, then run `glight devices`.'),
      exitKind: 'device',
    };
  }

  const match = devices.find((d) => d.id === wanted);
  if (!match) {
    const ids = devices.map((d) => d.id).join(', ');
    return {
      envelope: fail('device', `no connected device matches id "${wanted}"`, `Choose one of: ${ids}`),
      exitKind: 'device',
    };
  }

  store.write(projectRoot, match.id);
  return { envelope: ok({ selected: match.id, device: match }), exitKind: 'ok' };
}

async function handleDevicesClear({
  store = selectionStore,
  projectRoot,
  isAlive = require('./device/connection').isSessionAlive,
  // The live daemon's handle, same seam as handleSessionStart: one read, the
  // pin is a projection of it.
  readHandle = require('./device/session-handle').readHandle,
} = {}) {
  const previous = store.read(projectRoot);
  store.clear(projectRoot);
  // Clearing selection.json only forgets the *persisted* choice; a running
  // daemon keeps the pin it was started with (its handle pin is the truth, and
  // rewriting the handle would lie between file and reality). Surface that so
  // the agent knows `glight session end` is required to switch; an unpinned one
  // serves whatever device a verb names (#396).
  const alive = await isAlive(projectRoot);
  if (!alive) {
    return { envelope: ok({ cleared: previous || null }), exitKind: 'ok' };
  }
  const handle = readHandle(projectRoot);
  const pinned = (handle && handle.device) || null;
  return {
    envelope: ok(
      { cleared: previous || null, daemon_still_pinned: pinned },
      pinned
        ? `a running device session is still pinned to ${pinned} — run \`glight session end\` to switch devices`
        : 'the running device session is not pinned to a device — a verb can name one with `--device <id>`'
    ),
    exitKind: 'ok',
  };
}

// --- Crash diagnostics (slice 4) -----------------------------------------
//
// A DIAGNOSTIC verb, like `devices` / `session` / `memory` — deliberately NOT
// in src/device/action-catalog.js, which holds exactly the scenario-schema
// actions and whose lint guard asserts parity in both directions.

const CRASH_REPORT_HEAD_LINES = 200;
const CRASH_LIST_HINT =
  'The device engine could not read crash reports. Run `glight devices` to confirm the device is reachable; crash reporting needs the helper binary that ships with the device engine.';

// Default watermark: when a device session is live, its handle already records
// started_at (src/device/session-daemon.js). Bind, do not copy — there is no new
// timestamp artifact and no second source of truth for "when did this session
// begin". No handle means no watermark, which means UNSCOPED, which the envelope
// reports as `since: null` rather than pretending the list is recent.
function sessionWatermark(projectRoot) {
  const { readHandle } = require('./device/session-handle');
  const handle = readHandle(projectRoot);
  const t = handle && handle.started_at;
  return typeof t === 'string' && Number.isFinite(Date.parse(t)) ? t : null;
}

// Split a crash list around a watermark. Reports whose own time is unreadable
// are neither included nor discarded — they are counted, so the caller can see
// that the device returned something the tool could not place in time.
function scopeCrashes(crashes, sinceMs) {
  if (sinceMs == null) return { crashes, unattributed: 0 };
  const inWindow = [];
  let unattributed = 0;
  for (const c of crashes) {
    const ms = crashTimestampMs(c);
    if (ms == null) unattributed += 1;
    else if (ms >= sinceMs) inWindow.push(c);
  }
  return { crashes: inWindow, unattributed };
}

async function handleCrashList({ deviceBridge, projectRoot }, opts = {}) {
  const sinceRaw = opts.since !== undefined ? opts.since : sessionWatermark(projectRoot);
  let sinceMs = null;
  if (sinceRaw != null) {
    sinceMs = Date.parse(sinceRaw);
    if (!Number.isFinite(sinceMs)) {
      return {
        envelope: fail(
          'invalid_input',
          `could not parse --since "${sinceRaw}" as a date`,
          'Pass an ISO 8601 timestamp, e.g. --since 2026-09-05T10:00:00Z.'
        ),
        exitKind: 'invalid_input',
      };
    }
  }

  let all;
  try {
    all = await deviceBridge.listCrashes();
  } catch (err) {
    // "Could not look" is NOT "found none". Reporting ok:true with an empty
    // list here would be this slice's own bug with the sign flipped.
    return {
      envelope: fail(err.kind || 'device', err.message || String(err), deviceHint(err, CRASH_LIST_HINT)),
      exitKind: err.kind || 'device',
    };
  }

  const { crashes, unattributed } = scopeCrashes(all, sinceMs);
  record(
    {
      level: 'info',
      src: 'cli',
      event: 'crash.list',
      crash_count: Number.isFinite(crashes.length) ? crashes.length : undefined,
    },
    { projectRoot }
  );
  return {
    envelope: ok({
      crashes,
      count: crashes.length,
      since: sinceMs == null ? null : sinceRaw,
      unattributed,
    }),
    exitKind: 'ok',
  };
}

function crashWriteFailure(given, err) {
  return {
    envelope: fail(
      'environment',
      `could not write the crash report to ${given}: ${err.message}`,
      'Check the directory exists and is writable.'
    ),
    exitKind: 'environment',
  };
}

// --out writes the FULL report and returns only its path. This is how a
// tens-of-kilobytes native tombstone reaches a result file without passing
// through the agent's context window.
//
// It is a path the caller chose in an untrusted checkout (#347), resolved
// against the caller's cwd as handleScreenshot's is (#214). Inside
// .glight/ (through a symlinked alias of the root too) it gets the
// workspace rules, elsewhere in the project the path-scope ones (#362): every
// directory walked and a link on the way refused before the device is asked;
// the write creates the missing directories and refuses a link at the report
// itself. Outside the workspace it must also land in one of the roots
// src/workspace/output-roots.js allows, checked before the device is asked.
// A bad --out costs no device work, and the pre-check creates nothing. A
// filesystem error is the write failure; anything else, a refusal (that
// rule's or a link's) included, propagates to toEnvelope. `outRootsHost` is
// passed through to that module untouched (its host facts, which it
// defaults; tests inject them).
async function handleCrashGet({ deviceBridge, projectRoot, cwd = process.cwd(), outRootsHost }, id, opts = {}) {
  // The id reaches the engine, which reads a report by that name from a
  // directory (#371); refuse anything that is not one report name before
  // --out is checked or the device is asked. The id is quoted and its control
  // characters escaped, so the message cannot drive a terminal.
  const refusal = crashIdRefusal(id);
  if (refusal) {
    const shown = neutraliseControls(JSON.stringify(String(id)));
    return {
      envelope: fail(
        'invalid_input',
        `crash id ${shown} is not a report name: ${refusal}`,
        'Pass an id exactly as `glight crash list` reports it.'
      ),
      exitKind: 'invalid_input',
    };
  }

  let target = null;
  if (opts.out) {
    try {
      target = crashOutTarget(projectRoot, path.resolve(cwd, opts.out), outRootsHost);
    } catch (err) {
      if (!isFsError(err)) throw err;
      return crashWriteFailure(opts.out, err);
    }
  }

  let report;
  try {
    report = await deviceBridge.getCrash(id);
  } catch (err) {
    return {
      envelope: fail(err.kind || 'device', err.message || String(err), deviceHint(err, CRASH_LIST_HINT)),
      exitKind: err.kind || 'device',
    };
  }

  if (target) {
    try {
      writeCrashReport(target, report);
    } catch (err) {
      if (!isFsError(err)) throw err;
      return crashWriteFailure(opts.out, err);
    }
    return { envelope: ok({ crash_id: id, path: opts.out, truncated: false }), exitKind: 'ok' };
  }

  const lines = String(report).split('\n');
  const truncated = !opts.full && lines.length > CRASH_REPORT_HEAD_LINES;
  return {
    envelope: ok({
      crash_id: id,
      report: truncated ? lines.slice(0, CRASH_REPORT_HEAD_LINES).join('\n') : String(report),
      truncated,
    }),
    exitKind: 'ok',
  };
}

// ---------------------------------------------------------------------------
// Program wiring
// ---------------------------------------------------------------------------

// Build a DeviceBridge via the one connection seam, which transparently reuses
// the per-workspace device session daemon when one fits and falls back to a
// one-shot mobile-mcp spawn otherwise. Returns { bridge, close } — the
// `deviceBridgeFactory` seam + contract are preserved so existing handler tests
// stay green. When the bridge is daemon-backed, close() only releases this
// verb's socket; it never tears the shared daemon down. This is a thin alias:
// the daemon-vs-oneshot decision lives entirely in device/connection.js.
function realDeviceBridge(args) {
  return require('./device/connection').acquireConnection(args);
}

// The metadata flags `glight run` and `glight result finalize` share.
const APP_VERSION_OPTION = ['--app-version <v>', 'app version under test'];
const ENVIRONMENT_OPTION = ['--environment <v>', "target environment (e.g. 'staging')"];
// The replay options `glight run` and `glight suite` (#438) share.
const TIMEOUT_MS_OPTION = ['--timeout-ms <ms>', 'cap, in milliseconds, on how long any one step waits (a positive integer)'];
const UPDATE_REFERENCES_OPTION = ['--update-references', 'record each screenshot_match capture as its reference image instead of comparing'];
const JUDGE_OPTION = ['--judge <who>', 'who decides the assertions only an agent can judge (accepted: none)', 'none'];

function buildProgram(deps = {}) {
  const {
    // Factory returning { bridge, close }. Overridable in tests.
    deviceBridgeFactory = realDeviceBridge,
    validator = new ScenarioValidator(),
    // The subscenario validator. Like `validator`, it compiles its schema on
    // its first validate() call, so building it at every start costs nothing.
    subscenarioValidator = createSubscenarioValidator(),
    // Factory for the incremental result store. Overridable in tests.
    resultStoreFactory = (args) => new ResultStore(args),
    // Factory for the cross-session memory store. Overridable in tests.
    memoryStoreFactory = (args) => new MemoryStore(args),
    // Where the creating verbs (setup, init) write: always the directory the
    // user stands in, never a discovered ancestor. Defaults to an injected
    // projectRoot so tests that inject only a root keep writing there.
    cwd = deps.projectRoot !== undefined ? deps.projectRoot : process.cwd(),
    // The upward-discovery result (#188; a `kind`-tagged outcome, see
    // findWorkspaceRoot): run() resolves it once and passes it in, tests
    // inject it wholesale, and a bare buildProgram() discovers from cwd
    // exactly as run() does. ONE fabrication rule, stated once: a caller that
    // injects ONLY a projectRoot is trusted to know where the workspace is
    // ({ kind: 'found', root: projectRoot }) — the legacy
    // handler-test seam, and deliberately gate-arming. run() passes cwd +
    // workspace and NEVER projectRoot, so production cannot arm this branch
    // and silently disable the requireWorkspace gate.
    workspace = deps.projectRoot !== undefined
      ? { kind: 'found', root: deps.projectRoot, searched: [deps.projectRoot] }
      : findWorkspaceRoot(cwd),
  } = deps;

  // The `{ scenario, subscenario }` pair every scenario load takes (#446):
  // the subscenario validator also checks each subscenario a call reaches.
  const validators = { scenario: validator, subscenario: subscenarioValidator };

  // The discovered root, or null for every other outcome, derived ONCE here.
  // Everything that only asks "is there a workspace, and where" reads this:
  // the project root below, the autostart gate, assert's root. Only the two
  // places whose failure differs by outcome (requireWorkspace through
  // workspaceFailure, and setup) look at `kind`. A refused (`unsafe`)
  // workspace reads as none, deliberately: its directory is never adopted.
  const foundRoot = foundRootOf(workspace);

  const {
    // Project root used to resolve .glight/results/ — and, through the
    // emitters below, .glight/.logs/. One root, one tree: the
    // discovered one, or cwd for the tolerant verbs (guide, mcp, read-only
    // device/session), which have always used it.
    projectRoot = foundRoot || cwd,
    // The exit paths. run() passes its own instance so the help/version and
    // fatal paths it owns share this program's resolved verb.
    emitters = makeEmitters({ projectRoot }),
    // Sink used to emit the rendered envelope + drive the exit code.
    emit = emitters.emit,
    // Host OS, for the unsupported-host gate (#165). Overridable in tests.
    platform = process.platform,
    // `{ now, sleep }` for `glight run`'s polls and retry backoff. Overridable
    // in tests, which run on a fake clock.
    clock = realClock,
  } = deps;

  const program = new LeftoverCommand();
  program
    .name(CLI_NAME)
    .description('Platform-agnostic mobile automation CLI')
    // Commander owns `-V, --version` rather than a hand-rolled argv pre-scan.
    // A scan like `argv.some((a) => a === '--version')` is positionally blind:
    // it cannot honor the POSIX `--` separator, which is a state transition in
    // the parser (everything after it is an operand), not a token to match. It
    // therefore hijacked the value in `glight type -- --version`, making a
    // literal "--version" impossible to type into a device by ANY invocation.
    // Commander tracks that state, so `--` works and the version flag still
    // resolves anywhere else. Emits `commander.version` via exitOverride, which
    // run() treats as a display outcome and exits 0.
    .version(PKG_VERSION)
    .option('--human', 'render human-readable output instead of JSON', false);

  // Parse-level failures (unknown option, missing required option/argument,
  // unknown subcommand) must NOT bypass the envelope contract (#146). Without
  // exitOverride, commander prints bare text to stderr and calls process.exit
  // itself. exitOverride makes it throw a CommanderError instead; configureOutput
  // swallows commander's own stderr text so it never reaches the agent raw (the
  // message is carried in the envelope instead). Both are set on the ROOT before
  // any subcommand is created so every subcommand inherits them (commander copies
  // _exitCallback + _outputConfiguration to children via copyInheritedSettings).
  program.exitOverride(function (err) {
    // Attach the envelope hint: the throwing command's usage line, after the
    // joined-flag sentence when there is one.
    // `this` is the command that threw: commander invokes the callback as a
    // method of the throwing command even when the callback is inherited from
    // the root, so this.usage() names the exact subcommand that failed.
    if (this && typeof this.usage === 'function') {
      const joined = JOINED_FLAG_CODES.has(err.code) ? joinedFlagHint(this) : null;
      err.hint = joined ? `${joined} ${usageLine(this)}` : usageLine(this);
    }
    throw err;
  });
  program.configureOutput({ writeErr: () => {} });

  // Name the verb for the observability record, from commander's own resolution
  // rather than from argv. preAction fires only after a SUCCESSFUL parse and
  // only for a command that exists, which is what makes `verb` provably a name
  // out of the vocabulary this CLI ships — the property event.js's `sends: true`
  // classification asserts. Hooks registered on the root are inherited by every
  // subcommand, so one registration covers all of them.
  //
  // `actionCommand` is the innermost command (`get` in `config get mode`), so
  // walk up to the child of the root: the record names the verb, not its
  // subcommand, keeping the vocabulary the size of the verb list.
  program.hook('preAction', (_thisCommand, actionCommand) => {
    // Read --run-id off the INNERMOST command (e.g. `add-step`) before walking
    // up to name the verb (`result`). The three result verbs already require
    // it, so they correlate with no new flag and no environment variable; an
    // explicit flag beats the ambient GLIGHT_RUN_ID because it is scoped to this
    // invocation and the environment is not.
    const opts = actionCommand.opts();
    emitters.setRunId(
      (typeof opts.runId === 'string' && opts.runId ? opts.runId : null) || resolveRunId(process.env)
    );
    let command = actionCommand;
    while (command.parent && command.parent.parent) command = command.parent;
    emitters.setVerb(command.name());
  });

  const humanFlag = () => Boolean(program.opts().human);

  // The single envelope boundary. Wrap every `.action(...)` callback so any
  // error that escapes a handler (an unprotected JSON.parse, an fs write, a
  // bridge-connect rejection, ...) is converted into a fail envelope + the
  // right exit code instead of a raw stack trace. Handlers that already
  // self-classify expected errors emit first and never reach this catch; it
  // only fires on the UNEXPECTED leaks. Belt-and-suspenders for buildProgram's
  // own throws lives in run() below.
  const withEnvelope = (action) => async (...args) => {
    try {
      await action(...args);
    } catch (err) {
      const classified = toEnvelope(err);
      diagnose(err, classified.exitKind);
      emit(classified, humanFlag());
    }
  };

  // Gate for verbs whose whole job is reading or writing the workspace. With
  // no workspace discovered, carrying on against cwd is what produced #188's
  // confident wrong answers — `ok:true` with a value silently absent, an
  // "empty" memory store, a result file written where nobody will look — and
  // `config set` would even create a stray workspace. Fail environment
  // (exit 5) naming where we looked (or why the workspace there was refused,
  // or where the legacy one is), so the agent can recover.
  const requireWorkspace = (action) => (...args) => {
    if (!foundRoot) {
      emit(workspaceFailure(workspace), humanFlag());
      return undefined;
    }
    return action(...args);
  };

  // Gate for verbs that reach the device session layer (#165). Runs before
  // anything is spawned or connected; see hostGate. Emits and returns true when
  // the host is unsupported, so a caller can bail out.
  const refuseUnsupportedHost = () => {
    const refusal = hostGate(platform);
    if (!refusal) return false;
    emit(refusal, humanFlag());
    return true;
  };
  const requireSupportedHost = (action) => (...args) =>
    (refuseUnsupportedHost() ? undefined : action(...args));

  // Resolve which device a verb targets: explicit --device wins, else the
  // persisted selection, else null (mobile-mcp auto-selects a single device).
  // Keeping the no-selection fast path returning null preserves zero-config use.
  const resolveVerbDevice = (explicit) =>
    selectionStore.resolveDevice({ explicit, projectRoot, store: selectionStore }).device;

  // Connect a DeviceBridge for an ALREADY-RESOLVED device, run `fn` against it,
  // emit its result, and always release the connection. The factory call is
  // INSIDE the try with its own catch so a connect failure (no device, daemon
  // spawn failure, socket error) lands as a `device` envelope (exit 2) — the
  // kind an agent expects — rather than escaping as a generic `internal`.
  // `deviceBridgeFactory` is realDeviceBridge -> connection.acquireConnection
  // (the single connection seam), so this keeps both the envelope boundary and
  // the acquire-seam refactor.
  const connectBridge = async (device, fn) => {
    // Before the factory: on an unsupported host there is nothing to connect,
    // and a connect failure would land below as a misleading `device` kind.
    if (refuseUnsupportedHost()) return;
    let bridge;
    let close;
    try {
      // autostart: the daemon is a per-workspace artifact — its .session/ tree
      // and logs live under .glight/. With no discovered workspace
      // there is nowhere legitimate to put one, so never autostart: the verb
      // connects one-shot and creates nothing. `ok:true` plus a phantom
      // workspace is the exact #188 pathology. An `unsafe` workspace counts as
      // none here on purpose (#346): a daemon autostarted there would put its
      // socket in a directory someone else controls.
      ({ bridge, close } = await deviceBridgeFactory({
        device,
        projectRoot,
        autostart: Boolean(foundRoot),
      }));
    } catch (err) {
      emit(deviceFail(err), humanFlag());
      return;
    }
    try {
      // AFTER the connect, deliberately: the handle is written when the daemon
      // starts listening, so before this point it may legitimately not exist
      // yet. An absent or malformed handle reads as null, a normal state (a
      // one-shot fallback connection has no daemon at all). A handle path
      // safe-fs refuses (#345) throws instead and fails the verb environment
      // through withEnvelope. Inside this block so that `finally` closes the
      // connection on that throw too.
      emitters.setSessionId(readSessionId(projectRoot));
      const r = await fn(bridge);
      // The ONE window where a device failure can still be investigated: after
      // fn(bridge) has produced its verdict and before `finally` closes the
      // connection. The connect-failure catch above cannot do this — there is
      // no bridge there — which is why this is here and not wrapped around the
      // whole function.
      //
      // The return value of BOTH calls is deliberately unused. `r` reaches
      // emit() untouched (aside from probeCrashes's own in-place, additive
      // mutation of r.envelope) whether either helper succeeded, failed, or
      // never ran; neither may mask or replace the error the caller actually
      // asked about. Probe before screenshot: the probe has its own short,
      // gated deadline and must not sit behind the screenshot's device round
      // trip.
      //
      // A run's outcome gets neither: it is not a device call that failed (see
      // handleRun, src/run/handle.js).
      if (!r.runOutcome) {
        await probeCrashes({
          bridge,
          envelope: r.envelope,
          verb: emitters.getVerb(),
          projectRoot,
          watermark: sessionWatermark(projectRoot),
        });
        await captureOnFailure({
          bridge,
          result: r,
          projectRoot,
          runId: emitters.getRunId(),
          verb: emitters.getVerb(),
        });
      }
      emit(r, humanFlag());
    } finally {
      if (typeof close === 'function') await close();
    }
  };

  program
    .command('elements')
    .description('List the agnostic UI elements currently on screen')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((opts) =>
      connectBridge(resolveVerbDevice(opts.device), (bridge) =>
        handleElements({ deviceBridge: bridge })
      )
    ));

  program
    .command('screenshot <path>')
    .description('Save a screenshot to the given path')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((destPath, opts) =>
      connectBridge(resolveVerbDevice(opts.device), (bridge) =>
        handleScreenshot({ deviceBridge: bridge, projectRoot, cwd }, destPath)
      )
    ));

  program
    .command('validate <file>')
    .description('Validate a scenario or subscenario JSON file against its schema')
    .option('--strict', 'fail (instead of warn) when the scenario cannot replay unattended')
    .option('--expanded', 'also return the document with every subscenario call expanded, as glight run executes it')
    .action(withEnvelope((file, opts) => {
      const r = handleValidate({ validators, projectRoot: foundRoot }, file, {
        strict: Boolean(opts && opts.strict), expanded: Boolean(opts && opts.expanded),
      });
      emit(r, humanFlag());
    }));

  const subscenario = program
    .command('subscenario')
    .description('Subscenarios: the reusable blocks a scenario can call');

  subscenario
    .command('list')
    .description("List the workspace's subscenarios with their inputs and outputs")
    .action(withEnvelope(requireWorkspace(() => {
      emit(handleSubscenarioList({ validators, projectRoot }), humanFlag());
    })));

  // --- Action verbs (one-shot; CLI owns the mechanical work) ---------------

  const withBridge = (explicitDevice, fn) =>
    connectBridge(resolveVerbDevice(explicitDevice), fn);

  // What `glight run` and `glight suite` share once every refusal is made: one
  // bridge, one device lookup (its failure is the verb's), then `fn(replayDeps,
  // shared)` with the replay deps replayAndFinalize takes (src/run/handle.js)
  // and the input the device and the flags resolve to. The device id is
  // resolved here, not inside the bridge, so the executor records the device
  // the run connected to (null: mobile-mcp auto-selected one).
  const withReplayDevice = (opts, fn) => {
    const deviceId = resolveVerbDevice(opts.device);
    return connectBridge(deviceId, async (bridge) => {
      const { device, failure } = await lookUpDevice(bridge);
      if (failure) return failure;
      return fn(
        { bridge, resultStoreFactory, memoryStoreFactory, projectRoot, finalizeRun, clock, cwd },
        {
          deviceId, device, updateReferences: opts.updateReferences === true,
          appVersion: opts.appVersion, environment: opts.environment,
        }
      );
    });
  };

  // `glight run <scenario>` (replay R1, #278; graduated in #284). prepareRun
  // (src/run/prepare.js) makes every refusal before connectBridge, so none
  // touches a device. Its report options (--junit, --html) and their values
  // come from the report registry (src/run/report-options.js).
  addReportOptions(program
    .command('run <scenario>')
    .description('Replay a scenario unattended and finalize its result')
    .option('--device <id>', 'target device id')
    .option('--run-id <id>', 'run identifier (run_YYYYMMDD_HHMMSS); minted when omitted')
    .option(...TIMEOUT_MS_OPTION)
    .option(...UPDATE_REFERENCES_OPTION)
    .option(...JUDGE_OPTION))
    .option(...APP_VERSION_OPTION)
    .option(...ENVIRONMENT_OPTION)
    .action(withEnvelope(requireWorkspace(async (file, opts) => {
      const prepared = prepareRun({
        validators, projectRoot, file: path.resolve(cwd, file), runId: opts.runId, timeoutMs: opts.timeoutMs, judge: opts.judge,
        reports: reportValues(opts), cwd, env: process.env,
      });
      if (prepared.failure) return emit(prepared.failure, humanFlag());
      // The preAction hook saw only the flag and the environment; this covers
      // a minted id, so verb.end lands in the same trace as the run's stamps.
      emitters.setRunId(prepared.runId);
      // Every envelope handleRun returns carries the run's frozen data, so
      // each one renders as the run summary under --human. A refusal above, a
      // connect or device-lookup failure or a thrown error take the generic
      // render.
      return withReplayDevice(opts, async (replayDeps, shared) => ({
        ...(await handleRun(
          { ...replayDeps, trace: makeRunTrace({ projectRoot, runId: prepared.runId }) },
          { ...prepared, ...shared }
        )),
        renderHuman: renderRunHuman,
      }));
    })));

  // `glight suite <path...>` (#438): several scenarios, one invocation, one
  // merged report per format. Every refusal comes before connectBridge: the
  // options (prepareRunOptions, as `glight run` checks them), then the
  // selection, every scenario loaded strict (selectScenarios). One bridge and
  // one device lookup for the whole suite; each scenario its own run id and
  // run trace (handleSuite, src/run/suite/handle.js).
  addReportOptions(program
    .command('suite <paths...>')
    .description('Replay several scenarios (files or directories) in one invocation, with one merged report')
    .option('--include-tags <tags>', 'run only the scenarios carrying any of these comma-separated tags')
    .option('--exclude-tags <tags>', 'skip the scenarios carrying any of these comma-separated tags (wins over --include-tags)')
    .option('--fail-fast', 'stop after the first failed scenario; the rest are not run')
    .option('--device <id>', 'target device id')
    .option(...TIMEOUT_MS_OPTION)
    .option(...UPDATE_REFERENCES_OPTION)
    .option(...JUDGE_OPTION))
    .option(...APP_VERSION_OPTION)
    .option(...ENVIRONMENT_OPTION)
    .action(withEnvelope(requireWorkspace(async (paths, opts) => {
      const options = prepareRunOptions({
        projectRoot, timeoutMs: opts.timeoutMs, judge: opts.judge, reports: reportValues(opts), cwd, verb: 'suite',
      });
      if (options.failure) return emit(options.failure, humanFlag());
      const selection = selectScenarios({
        validators, projectRoot, cwd, paths, includeTags: opts.includeTags, excludeTags: opts.excludeTags,
      });
      if (selection.failure) return emit(selection.failure, humanFlag());
      // Every envelope handleSuite returns carries the suite's frozen data, so
      // each one renders as the suite summary under --human.
      return withReplayDevice(opts, async (replayDeps, shared) => ({
        ...(await handleSuite(
          { ...replayDeps, makeTrace: (runId) => makeRunTrace({ projectRoot, runId }) },
          { ...options, selected: selection.selected, ...shared, failFast: opts.failFast === true }
        )),
        renderHuman: renderSuiteHuman,
      }));
    })));

  program
    .command('tap')
    .description('Tap at absolute screen coordinates')
    .requiredOption('--at <x,y>', 'coordinates as "x,y"')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((opts) => withBridge(opts.device, (bridge) => handleTap({ deviceBridge: bridge }, opts.at))));

  program
    .command('type <text>')
    .description('Type text into the focused element')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((text, opts) => withBridge(opts.device, (bridge) => handleType({ deviceBridge: bridge }, text))));

  program
    .command('swipe')
    .description('Swipe in a cardinal direction')
    .requiredOption('--direction <dir>', 'up | down | left | right')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((opts) => withBridge(opts.device, (bridge) => handleSwipe({ deviceBridge: bridge }, opts.direction))));

  program
    .command('press <button>')
    .description('Press a system/hardware button (BACK, HOME, ENTER, ...)')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((button, opts) => withBridge(opts.device, (bridge) => handlePress({ deviceBridge: bridge, clock }, button))));

  program
    .command('long-press')
    .description('Long-press at absolute screen coordinates')
    .requiredOption('--at <x,y>', 'coordinates as "x,y"')
    .option('--duration <ms>', `press duration in milliseconds (default ${DEFAULT_LONG_PRESS_MS})`)
    .option('--device <id>', 'target device id')
    .action(withEnvelope((opts) => withBridge(opts.device, (bridge) => handleLongPress({ deviceBridge: bridge }, opts.at, { duration: opts.duration }))));

  program
    .command('double-tap')
    .description('Double-tap at absolute screen coordinates')
    .requiredOption('--at <x,y>', 'coordinates as "x,y"')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((opts) => withBridge(opts.device, (bridge) => handleDoubleTap({ deviceBridge: bridge }, opts.at))));

  program
    .command('launch <appId>')
    .description('Launch an installed app by its package/bundle id, restarting it if it is already running')
    .option('--resume', 'bring a running app to the front instead of restarting it')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((appId, opts) => withBridge(opts.device, (bridge) => handleLaunch({ deviceBridge: bridge }, appId, { resume: Boolean(opts.resume) }))));

  program
    .command('terminate <appId>')
    .description('Stop a running app by its package/bundle id')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((appId, opts) => withBridge(opts.device, (bridge) => handleTerminate({ deviceBridge: bridge }, appId))));

  program
    .command('install <path>')
    .description('Install an app from a local .apk/.app/.ipa path')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((appPath, opts) => withBridge(opts.device, (bridge) => handleInstall({ deviceBridge: bridge }, appPath))));

  program
    .command('uninstall <appId>')
    .description('Uninstall an app by its package/bundle id')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((appId, opts) => withBridge(opts.device, (bridge) => handleUninstall({ deviceBridge: bridge }, appId))));

  program
    .command('open-url <url>')
    .description('Open a URL (deep link or web) on the device')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((url, opts) => withBridge(opts.device, (bridge) => handleOpenUrl({ deviceBridge: bridge }, url))));

  program
    .command('orientation <orientation>')
    .description('Set the device orientation (portrait | landscape)')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((orientation, opts) => withBridge(opts.device, (bridge) => handleOrientation({ deviceBridge: bridge }, orientation))));

  program
    .command('assert <type>')
    .description('Evaluate an assertion against the current screen (mechanical types decided by the CLI; screenshot_match compared against --reference; other visual types deferred to the agent)')
    .option('--target <s>', 'element/target description')
    .option('--expected <s>', 'expected value')
    .option('--operator <op>', 'comparison operator for count assertions')
    .option('--count <n>', 'expected count')
    .option('--pattern <re>', 'regex pattern')
    .option('--variable <name>', 'captured variable name')
    .option('--permission <name>', 'permission_dialog_shown: the permission the dialog must name (e.g. camera)')
    .option('--reference <path>', 'screenshot_match: reference image, relative to the workspace directory')
    .option('--tolerance <n>', 'screenshot_match: similarity it must reach, 0..1 (default 0.9)')
    .option('--mask <spec>', 'screenshot_match: region to ignore, "x,y,width,height" or an element description; repeatable', collect, [])
    .option('--update-references', 'screenshot_match: record this screen as the reference instead of comparing')
    .option('--device <id>', 'target device id')
    .action(withEnvelope((type, opts) =>
      withBridge(opts.device, (bridge) =>
        handleAssert({ deviceBridge: bridge, projectRoot: foundRoot, clock }, type, {
          target: opts.target,
          expected: opts.expected,
          operator: opts.operator,
          count: opts.count,
          pattern: opts.pattern,
          variable: opts.variable,
          permission: opts.permission,
          reference: opts.reference,
          tolerance: opts.tolerance,
          mask: opts.mask,
          updateReferences: opts.updateReferences === true,
        })
      )
    ));

  // --- Result persistence verbs --------------------------------------------

  const result = program.command('result').description('Incremental result file operations');

  result
    .command('add-step')
    .description('Append a step result to the run file')
    .requiredOption('--run-id <id>', 'run identifier (run_YYYYMMDD_HHMMSS)')
    .option('--scenario-id <id>', 'scenario identifier')
    .requiredOption('--step-id <id>', 'step identifier')
    .requiredOption('--status <s>', 'pass | fail | skipped | error')
    .option('--attempts <n>', 'number of attempts (>1 records flakiness on pass)')
    .option('--screenshot <path>', 'path to the screenshot backing this step')
    .option('--error-message <text>', 'diagnostic detail for a failed step')
    .option(
      '--observation <type:message>',
      `typed observation (${OBSERVATION_TYPES.join(' | ')}); repeatable`,
      collect,
      []
    )
    .option('--capture <name=value>', 'captured variable; repeatable', collect, [])
    .action(withEnvelope(requireWorkspace((opts) => {
      const r = handleResultAddStep(
        { resultStoreFactory, projectRoot },
        {
          runId: opts.runId,
          scenarioId: opts.scenarioId,
          stepId: opts.stepId,
          status: opts.status,
          attempts: opts.attempts,
          screenshot: opts.screenshot,
          errorMessage: opts.errorMessage,
          observation: opts.observation,
          capture: opts.capture,
        }
      );
      emit(r, humanFlag());
    })));

  result
    .command('add-assertion')
    .description('Record an assertion verdict against a step')
    .requiredOption('--run-id <id>', 'run identifier (run_YYYYMMDD_HHMMSS)')
    .option('--scenario-id <id>', 'scenario identifier')
    .requiredOption('--step-id <id>', 'step this assertion belongs to')
    .requiredOption('--type <t>', 'assertion type (see `glight schema scenario`)')
    .requiredOption('--pass <verdict>', 'true | false | pending — the verdict, or pending for an agent to decide later')
    .option('--judge <who>', 'agent | none — who decided (pending implies none)')
    .option('--assertion-id <id>', 'stable assertion identifier (derived when omitted)')
    .option('--message <text>', 'human-readable justification for the verdict')
    .option('--expected <v>', 'expected value')
    .option('--actual <v>', 'observed value')
    .option('--reference-screenshot <path>', 'screenshot_match: the reference image compared against')
    .option('--actual-screenshot <path>', 'screenshot_match: the screenshot captured for it')
    .option('--diff-screenshot <path>', 'screenshot_match: the diff image the comparison wrote')
    .option('--similarity-score <n>', 'screenshot_match: the similarity measured (0..1)')
    .action(withEnvelope(requireWorkspace((opts) => {
      const r = handleResultAddAssertion(
        { resultStoreFactory, projectRoot },
        {
          runId: opts.runId,
          scenarioId: opts.scenarioId,
          stepId: opts.stepId,
          type: opts.type,
          pass: opts.pass,
          judge: opts.judge,
          assertionId: opts.assertionId,
          message: opts.message,
          expected: opts.expected,
          actual: opts.actual,
          referenceScreenshot: opts.referenceScreenshot,
          actualScreenshot: opts.actualScreenshot,
          diffScreenshot: opts.diffScreenshot,
          similarityScore: opts.similarityScore,
        }
      );
      emit(r, humanFlag());
    })));

  result
    .command('add-crash')
    .description('Record an app crash observed during the run')
    .requiredOption('--run-id <id>', 'run identifier (run_YYYYMMDD_HHMMSS)')
    .option('--scenario-id <id>', 'scenario identifier')
    .requiredOption('--crash-id <id>', 'device-local report id (from `glight crash list`)')
    .option('--step-id <id>', 'step in flight when the crash was observed')
    .option('--process <name>', 'package/bundle identifier of the process that died')
    .option('--crash-timestamp <iso>', "the device's own time for the report")
    .option('--excerpt <text>', 'head of the crash report (stored capped at 2000 chars)')
    .option('--report-path <path>', 'path to the full report written by `glight crash get --out`')
    .action(withEnvelope(requireWorkspace((opts) => {
      const r = handleResultAddCrash(
        { resultStoreFactory, projectRoot },
        {
          runId: opts.runId,
          scenarioId: opts.scenarioId,
          crashId: opts.crashId,
          stepId: opts.stepId,
          process: opts.process,
          crashTimestamp: opts.crashTimestamp,
          excerpt: opts.excerpt,
          reportPath: opts.reportPath,
        }
      );
      emit(r, humanFlag());
    })));

  result
    .command('finalize')
    .description('Assemble and write the final result file')
    .requiredOption('--run-id <id>', 'run identifier')
    .option('--scenario-id <id>', 'scenario identifier')
    .option('--status <s>', RUN_STATUSES.join(' | '))
    .option('--scenario <path>', 'scenario file to check the recorded ids against and hash into executor')
    .option('--duration <secs>', 'total duration in seconds')
    .option(...APP_VERSION_OPTION)
    .option('--device-model <v>', 'device the run executed on')
    .option('--api-level <v>', 'OS API level / version')
    .option(...ENVIRONMENT_OPTION)
    .option('--summary <text>', 'override the generated one-line result summary')
    .action(withEnvelope(requireWorkspace((opts) => {
      const r = handleResultFinalize(
        { resultStoreFactory, memoryStoreFactory, projectRoot, validators, cwd },
        {
          runId: opts.runId,
          scenarioId: opts.scenarioId,
          status: opts.status,
          scenario: opts.scenario,
          duration: opts.duration,
          appVersion: opts.appVersion,
          deviceModel: opts.deviceModel,
          apiLevel: opts.apiLevel,
          environment: opts.environment,
          summary: opts.summary,
        }
      );
      emit(r, humanFlag());
    })));

  result
    .command('export')
    .description('Render finalized result files as a CI report (read-only)')
    .requiredOption('--run-id <id>', 'run to export; repeatable', collect, [])
    .requiredOption('--format <f>', REPORT_FORMATS.join(' | '))
    .option('--out <path>', 'write the report here instead of returning it in data.xml (junit) or data.html (html)')
    .action(withEnvelope(requireWorkspace((opts) => {
      const r = handleResultExport(
        { projectRoot, cwd },
        { runIds: opts.runId, format: opts.format, out: opts.out }
      );
      emit(r, humanFlag());
    })));

  // --- Slice 3 verbs --------------------------------------------------------

  // Emit a handler result that may be either an envelope (success/error) OR
  // raw content. Raw content with exitKind 'ok' prints verbatim (exit 0);
  // anything else is an envelope error and goes through the normal emit path.
  const emitMaybeRaw = (r) => {
    if (r.raw !== undefined && r.exitKind === 'ok') {
      emitters.emitRaw(r.raw, r.exitKind);
    } else {
      emit(r, humanFlag());
    }
  };

  program
    .command('setup')
    .description('Scaffold the workspace (.glight/) and write a config')
    .option('--mode <mode>', 'aware (platform-aware) | agnostic (platform-agnostic); a new workspace defaults to aware, an existing one keeps its mode')
    .action(withEnvelope((opts) => {
      // cwd, not the discovered root: setup creates a workspace where the user
      // stands. handleSetup reads the discovery result for the rest.
      const r = handleSetup({ projectRoot: cwd, workspace }, { mode: opts.mode });
      emit(r, humanFlag());
    }));

  const config = program.command('config').description('Read or update the workspace config');
  config
    .command('get <key>')
    .description('Get a dotted-path config value')
    .action(withEnvelope(requireWorkspace((key) => emit(handleConfigGet({ projectRoot }, key), humanFlag()))));
  config
    .command('set <key> <value>')
    .description('Set a dotted-path config value (coerced to its declared type per `glight schema config`)')
    .action(withEnvelope(requireWorkspace((key, value) => emit(handleConfigSet({ projectRoot }, key, value), humanFlag()))));
  config
    .command('unset <key>')
    .description('Remove a dotted-path config key (it then reads as its schema default, if any)')
    .action(withEnvelope(requireWorkspace((key) => emit(handleConfigUnset({ projectRoot }, key), humanFlag()))));

  program
    .command('guide <topic>')
    .description('Print the RAW workflow guide for a topic (generate|execute|setup)')
    .action(withEnvelope((topic) => emitMaybeRaw(handleGuide({ projectRoot }, topic))));

  program
    .command('schema <name>')
    .description(`Print the RAW JSON schema (${guideEmitter.SCHEMA_NAMES.join('|')})`)
    .action(withEnvelope((name) => emitMaybeRaw(handleSchema({}, name))));

  program
    .command('bootstrap')
    .description('Print the RAW bootstrap (verb map + invariants)')
    .action(withEnvelope(() => emitMaybeRaw(handleBootstrap({}))));

  // --- Cross-session memory verbs ------------------------------------------

  const memory = program.command('memory').description('Cross-session memory (learning) operations');

  memory
    .command('show')
    .description('Print RAW memory markdown (run-history[, app-knowledge, preferences])')
    .option('--kind <k>', 'run-history | app-knowledge | preferences')
    .option('--scenario <id>', 'filter run-history to one scenario')
    .action(withEnvelope(requireWorkspace((opts) =>
      emitMaybeRaw(
        handleMemoryShow({ memoryStoreFactory, projectRoot }, { kind: opts.kind, scenario: opts.scenario })
      )
    )));

  memory
    .command('add <text>')
    .description('Record an agent-authored memory entry (app-knowledge or preferences)')
    .requiredOption('--kind <k>', 'app-knowledge | preferences')
    .action(withEnvelope(requireWorkspace((text, opts) =>
      emit(handleMemoryAdd({ memoryStoreFactory, projectRoot }, { kind: opts.kind, text }), humanFlag())
    )));

  memory
    .command('forget')
    .description('Remove agent-authored memory entries whose text contains a substring')
    .requiredOption('--kind <k>', 'app-knowledge | preferences')
    .requiredOption('--match <substr>', 'remove entries containing this substring')
    .action(withEnvelope(requireWorkspace((opts) =>
      emit(handleMemoryForget({ memoryStoreFactory, projectRoot }, { kind: opts.kind, match: opts.match }), humanFlag())
    )));

  // --- Slice 7: vendor init + MCP prompts server ---------------------------

  program
    .command('init')
    .description('Install native Agent Skills (+ slash commands/rules + MCP entry) for an agent')
    .requiredOption('--agent <name>', 'claude | cursor | gemini | copilot | agents | all')
    .action(withEnvelope((opts) => {
      // cwd, as before discovery existed: init writes host files where the
      // user invoked it.
      const r = handleInit({ projectRoot: cwd }, opts.agent);
      emit(r, humanFlag());
    }));

  // No requireWorkspace: like guide, doctor runs on the discovered workspace
  // or cwd, and must work before `glight setup` has ever run.
  program
    .command('doctor')
    .description("Report whether this project's agent integration (glight init) is missing or out of date")
    .action(withEnvelope(() => emit(handleDoctor({ projectRoot, workspace }), humanFlag())));

  // `glight migrate` (#488): the 1.x-to-2.0 upgrade of a project, all of it in
  // src/migrate/. No requireWorkspace: a project it has to migrate has, by
  // definition, no workspace discovery would adopt. It starts from cwd and
  // finds the project by discovery's own walk, so it works from a subdirectory.
  program
    .command('migrate')
    .description(MIGRATE_DESCRIPTION)
    .action(withEnvelope(() => emit(migrateWorkspace(cwd), humanFlag())));

  // --- Issue #91: device session lifecycle ---------------------------------

  const session = program
    .command('session')
    .description('Manage the persistent device session daemon (one reused mobile-mcp connection)');

  session
    .command('start')
    .description('Start the device session daemon (subsequent verbs reuse its connection)')
    .option('--device <id>', 'pin the daemon to a target device id')
    .option('--idle <ms>', 'idle timeout in milliseconds before the daemon self-reaps')
    .action(withEnvelope(requireSupportedHost(requireWorkspace(async (opts) => {
      const r = await handleSessionStart({ projectRoot }, { device: opts.device, idle: opts.idle });
      emit(r, humanFlag());
    }))));

  session
    .command('status')
    .description('Report whether a device session daemon is running')
    .action(withEnvelope(requireSupportedHost(async () => {
      const r = await handleSessionStatus({ projectRoot });
      emit(r, humanFlag());
    })));

  session
    .command('end')
    .description('Stop the device session daemon and remove its socket/pidfile')
    .action(withEnvelope(requireSupportedHost(async () => {
      const r = await handleSessionEnd({ projectRoot });
      emit(r, humanFlag());
    })));

  // --- Issue #92: device discovery + persisted selection -------------------

  const devices = program
    .command('devices')
    .description('List connected devices/simulators (id/name/platform/state)')
    .action(withEnvelope(() =>
      // device:null deliberately bypasses the persisted selection — this verb
      // lists ALL connected devices, it does not target the pinned one.
      connectBridge(null, (bridge) => handleDevices({ deviceBridge: bridge }))
    ));

  devices
    .command('use <id>')
    .description('Persist a device selection so subsequent verbs reuse it (--device still overrides per-call)')
    .action(withEnvelope(requireWorkspace((id) =>
      connectBridge(null, (bridge) =>
        handleDevicesUse({ deviceBridge: bridge, projectRoot }, id)
      )
    )));

  devices
    .command('clear')
    .description('Remove the persisted device selection')
    // Deliberately OUTSIDE the host gate (#165): its only session-layer probe,
    // sessionClient.isAlive, is a socket ping — it never runs `ps` or signals a
    // process, so it answers safely on an unsupported host too. That invariant
    // is executable, not just prose: the canary in
    // tests/unit/cli-host-support.test.js ("devices clear stays process-free")
    // fails if this verb ever starts spawning child processes.
    .action(withEnvelope(async () => {
      const r = await handleDevicesClear({ projectRoot });
      emit(r, humanFlag());
    }));

  const crash = program
    .command('crash')
    .description('Diagnostics: crash reports currently readable on the device');

  crash
    .command('list')
    .description('List crash reports, scoped to the current device session by default')
    .option('--device <id>', 'target device id')
    .option('--since <iso>', 'only reports at or after this ISO timestamp (default: session start)')
    .action(withEnvelope((opts) =>
      connectBridge(resolveVerbDevice(opts.device), (bridge) =>
        handleCrashList(
          { deviceBridge: bridge, projectRoot },
          opts.since === undefined ? {} : { since: opts.since }
        )
      )
    ));

  crash
    .command('get <id>')
    .description('Fetch one crash report (head by default)')
    .option('--device <id>', 'target device id')
    .option('--full', 'return the whole report instead of its head')
    .option('--out <path>', 'write the full report to a file and return its path')
    .action(withEnvelope((id, opts) =>
      connectBridge(resolveVerbDevice(opts.device), (bridge) =>
        handleCrashGet({ deviceBridge: bridge, projectRoot, cwd }, id, { full: opts.full, out: opts.out })
      )
    ));

  // --- Slice 5: telemetry ---------------------------------------------------

  const telemetryCmd = program
    .command('telemetry')
    .description('Inspect and control anonymous usage telemetry (off by default)');

  // requireWorkspace, same as config get/set: telemetry status/enable/disable
  // all read or write .glight/config.json, and flush reads/claims
  // .glight/.logs/telemetry.spool, so all four have #188's exact
  // failure mode without the gate — status would report the SAME
  // not_configured/no_token answer for "no workspace here" as for "a real,
  // just-unconfigured workspace", and enable/disable would create a stray
  // .glight/ wherever the caller happened to be standing.
  telemetryCmd
    .command('status')
    .description('Report whether telemetry is on, what would be sent, and what is queued')
    .action(withEnvelope(requireWorkspace(() => emit(handleTelemetryStatus({ projectRoot }), humanFlag()))));

  telemetryCmd
    .command('enable')
    .description('Turn on anonymous usage telemetry')
    .action(withEnvelope(requireWorkspace(() => emit(handleTelemetryEnable({ projectRoot }), humanFlag()))));

  telemetryCmd
    .command('disable')
    .description('Turn off anonymous usage telemetry')
    .action(withEnvelope(requireWorkspace(() => emit(handleTelemetryDisable({ projectRoot }), humanFlag()))));

  telemetryCmd
    .command('flush')
    .description('Upload any spooled telemetry now instead of waiting for the daemon')
    .action(withEnvelope(requireWorkspace(async () => emit(await handleTelemetryFlush({ projectRoot }), humanFlag()))));

  program
    .command('mcp')
    .description('Run the MCP prompts server (stdio) exposing the glight workflows as prompts')
    .action(withEnvelope(async () => {
      // Long-lived: connect the stdio transport and serve until the client
      // closes. Loaded lazily so the MCP SDK is only required for `glight mcp`.
      const { runServer } = require('./mcp/server');
      await runServer({ projectRoot });
    }));

  return program;
}

// Keep the stack of a genuinely-unexpected error on STDERR so a crash stays
// debuggable. The stdout envelope (the agent's contract) is untouched, and the
// expected/diagnosed classes (invalid_input, environment) carry an actionable
// message + hint — so only `internal` warrants a trace.
function diagnose(err, exitKind) {
  if (exitKind === 'internal' && err && err.stack) {
    // An internal error's message can carry device text, so the trace is
    // neutralised before it reaches a human's terminal (#353). Newlines are
    // kept: a stack is multi-line by design.
    process.stderr.write(neutraliseControls(err.stack) + '\n');
  }
}

// The exit paths, bound to ONE invocation's resolved dependencies. Per
// invocation rather than module-scope because every input they need is: as
// module-level functions, finish() could not see the projectRoot buildProgram()
// was handed, so it reached around the program's own DI to process.cwd() and
// wrote the record of a verb into a different tree than the verb ran against.
function makeEmitters({ projectRoot = process.cwd() } = {}) {
  // The top-level command commander actually RESOLVED, or null when parsing
  // never got that far (a parse failure, or help/version). Set via setVerb()
  // from buildProgram()'s preAction hook.
  //
  // Deliberately not `process.argv[2]`: event.js marks `verb` as `sends: true`
  // on the grounds that it is "a fixed vocabulary we ship", and slice 5 ships
  // it to a third party on that justification. argv[2] is arbitrary user text —
  // `glight --human config get mode` recorded `--human`.
  let resolvedVerb = null;

  // The run this invocation belongs to, and the daemon lifetime it used.
  //
  // Both follow resolvedVerb's pattern for resolvedVerb's reason: finish() is
  // closed over this invocation's state, and every exit path reaches it
  // through commander's own call stack, so there is nowhere else to put them.
  //
  // resolvedRunId is NOT validated here. It becomes a filename in exactly one
  // place — runTracePath — which refuses anything unsafe and returns null, so
  // a second predicate here could only disagree with that one.
  let resolvedRunId = null;
  // Set ONLY by connectBridge, and only after a successful connect. That is
  // what makes `session_id` on a CLI event mean "this verb reached the device
  // through that daemon".
  let resolvedSessionId = null;

  // THE process-ending path: every way this CLI terminates goes through here,
  // so "is this invocation observable" has exactly one answer. Only `glight mcp`
  // is outside it — it serves until its client disconnects and then returns,
  // with no termination to record.
  //
  // One function rather than four copies of a ten-line record() literal. Two of
  // the four got written, and the classes left unrecorded were parse failures
  // (#146) — the crashes this instrumentation exists to see — and help/version.
  //
  // `text` is optional: commander writes help/version itself, so that path has
  // an invocation to record but nothing left to print.
  //
  // dur_ms uses process.uptime() (seconds since THIS process started, no state
  // needed). A Date.now() stamped at require time would measure from whenever
  // cli.js was loaded, which is not process start for anything that requires it
  // first (a test harness, bin/glight.js's own guards).
  function finish({ text = '', exitKind, ok: succeeded, errorKind, runOutcome, exitCode = exitCodeFor(exitKind) }) {
    // The flag-resolved id when a command parsed, the environment otherwise: a
    // parse failure reaches no preAction hook and so has no flag, but it is
    // still part of the run and is exactly the class of failure (#146) this
    // instrumentation exists to see.
    const runId = resolvedRunId || resolveRunId(process.env);
    // null for an id that cannot safely name a file. Every hostile
    // GLIGHT_RUN_ID lands here as "no trace" — but NOT as "no run_id below":
    // the raw id is still recorded on the glight.ndjson line, so a refused id
    // is provably distinguishable from one never exported at all (no field).
    const tracePath = runTracePath(projectRoot, runId);

    // Record BEFORE the write: process.exit() below is immediate.
    const fields = {
      event: 'verb.end',
      // `info`, not `warn`-on-failure: the failure is carried by `ok` and
      // `error_kind`, and the LEVEL only decides routing. At `warn` every
      // failed verb would clear the stderr threshold and echo the envelope the
      // CLI just wrote. stderr stays a human's channel; the file sink
      // (threshold `info`) keeps the forensic record either way.
      level: 'info',
      src: 'cli',
      // Absent, not guessed, when no command resolved. makeEvent drops
      // undefined fields, so the line carries no `verb` rather than a lie.
      verb: resolvedVerb || undefined,
      // Recorded even when the id could not name a trace file: the
      // correlation still belongs in glight.ndjson, where it is the only thing
      // tying this line to a run. sends:false in the event catalog.
      run_id: runId || undefined,
      session_id: resolvedSessionId || undefined,
      ok: succeeded,
      error_kind: errorKind,
      // Absent on every verb.end but a run's outcome (handleRun).
      run_outcome: runOutcome,
      exit_code: exitCode,
      dur_ms: Math.round(process.uptime() * 1000),
    };
    record(fields, { projectRoot, tracePath: tracePath || undefined });
    if (text) process.stdout.write(text.endsWith('\n') ? text : text + '\n');
    process.exit(exitCode);
  }

  // `renderHuman` is a handler's own --human rendering of its envelope (only
  // `glight run` has one, src/output/run-human.js); without --human, or
  // without one, the generic render. JSON output is the same either way.
  const fromEnvelope = (envelope, exitKind, human, renderHuman) => ({
    text: human && typeof renderHuman === 'function' ? renderHuman(envelope) : render(envelope, { human }),
    exitKind,
    ok: Boolean(envelope && envelope.ok),
    errorKind: envelope && envelope.error ? envelope.error.kind : undefined,
  });

  return {
    finish,
    setVerb: (verb) => {
      resolvedVerb = verb;
    },
    setRunId: (runId) => {
      resolvedRunId = runId;
    },
    setSessionId: (sessionId) => {
      resolvedSessionId = sessionId;
    },
    // Read-only counterparts to the setters above, for the one other call site
    // that needs this invocation's resolved run id / verb: connectBridge's
    // screenshot-on-failure hook. Both values are already committed by the
    // preAction hook by the time any verb's fn(bridge) can have returned, so
    // there is nothing to resolve here — only to expose.
    getRunId: () => resolvedRunId,
    getVerb: () => resolvedVerb,

    emit: ({ envelope, exitKind, renderHuman, runOutcome }, human) =>
      finish({ ...fromEnvelope(envelope, exitKind, human, renderHuman), runOutcome }),

    // Raw content (markdown / JSON schema / text) with no envelope
    // wrapping. Used by the guide/schema/bootstrap/memory show success paths.
    // Memory markdown and config-filled guide placeholders are workspace-
    // controlled, so control characters are neutralised (#353); newlines,
    // tabs and CRLF line endings (memory files may be CRLF) are kept, so
    // clean content passes through byte-identical.
    emitRaw: (content, exitKind) => finish({ text: neutraliseControls(content), exitKind, ok: true }),

    // Last-resort emit for errors that escape BEFORE any action runs, so the
    // in-program withEnvelope boundary can't see them — a throw inside
    // buildProgram, or a stray unhandled rejection. One JSON envelope on stdout
    // + the mapped exit code, never a raw stack trace.
    emitFatal: (err, human = false) => {
      const { envelope, exitKind } = toEnvelope(err);
      diagnose(err, exitKind);
      finish(fromEnvelope(envelope, exitKind, human));
    },
  };
}

// bin/glight.js registers the exported emitFatal as a PROCESS-wide
// unhandledRejection handler, which can fire before run() has built anything —
// so it needs a module-level way to reach the invocation in flight. A pointer to
// the per-invocation instance, not a second copy of its state: an unhandled
// rejection is exactly the crash class this instrumentation exists to see, and
// it should carry the verb and projectRoot the invocation actually resolved.
let activeEmitters = null;
const emitFatal = (err, human = false) => (activeEmitters || makeEmitters()).emitFatal(err, human);

async function run(argv) {
  // Belt-and-suspenders around the in-program withEnvelope boundary: a throw in
  // buildProgram() (e.g. a default-param dependency failing to construct)
  // happens before any `.action` callback, so only this outer try/catch can
  // convert it into the envelope contract. (A corrupt bundled schema no longer
  // lands here: validators compile on their first validate(), inside a verb.) The matching
  // `unhandledRejection` guard lives in bin/glight.js (the process entry point),
  // not here, so calling run() in tests never installs a global exit-on-reject
  // listener that would leak across the suite.
  //
  // The workspace is resolved ONCE, here, and the same root reaches both the
  // emitters (the .logs/ file sink and run traces) and every handler — and,
  // through connection.js, the session daemon's GLIGHT_SESSION_PROJECT_ROOT.
  // No workspace found falls back to cwd for the verbs that tolerate that;
  // buildProgram fails the ones that cannot (#188).
  const cwd = process.cwd();
  let workspace;
  try {
    workspace = findWorkspaceRoot(cwd);
  } catch (err) {
    // Discovery throws only what it cannot classify (EMFILE, a bug): the
    // normal fatal envelope, rooted at cwd, never an unhandled rejection.
    activeEmitters = makeEmitters({ projectRoot: cwd });
    activeEmitters.emitFatal(err, argv.slice(2).includes('--human'));
    return;
  }
  // The same derivation buildProgram makes (foundRoot), needed here first
  // because the emitters exist before the program does.
  const projectRoot = foundRootOf(workspace) || cwd;
  const emitters = makeEmitters({ projectRoot });
  activeEmitters = emitters;
  try {
    // No projectRoot here, deliberately: buildProgram derives it from the
    // workspace, and an injected projectRoot is the test seam
    // that FABRICATES a workspace — passing one would arm that branch and
    // silently disable the requireWorkspace gate.
    const program = buildProgram({ emitters, cwd, workspace });
    await program.parseAsync(argv);
  } catch (err) {
    // Help/version are NOT errors: commander already wrote the human-readable
    // text to stdout, so they get no envelope wrapped around them (#146). Same
    // COMMANDER_NON_FAILURES set toEnvelope classifies against, so "which
    // commander outcomes aren't failures" has exactly one answer.
    //
    // They still exit through finish(), with no text of their own to print.
    // They are real invocations, and slice 5 computes rates off this stream —
    // omitting a whole invocation class skews every one of those denominators.
    // `exitCode` comes from commander rather than a kind because commander
    // already computed one: `.help({error:true})` yields 1, not 0.
    if (err && err.name === 'CommanderError' && COMMANDER_NON_FAILURES.has(err.code)) {
      emitters.finish({ exitCode: err.exitCode || 0, ok: true });
      return;
    }
    emitters.emitFatal(err, argv.slice(2).includes('--human'));
  }
}

module.exports = {
  run,
  buildProgram,
  toEnvelope,
  diagnose,
  emitFatal,
  handleElements,
  handleScreenshot,
  handleValidate,
  handleTap,
  handleLongPress,
  handleDoubleTap,
  handleType,
  handleSwipe,
  handlePress,
  handleLaunch,
  handleTerminate,
  handleInstall,
  handleUninstall,
  handleOpenUrl,
  handleOrientation,
  handleAssert,
  handleResultAddStep,
  handleResultAddAssertion,
  handleResultAddCrash,
  handleResultFinalize,
  finalizeRun,
  handleRun,
  handleResultExport,
  handleSetup,
  handleConfigGet,
  handleConfigSet,
  handleConfigUnset,
  handleGuide,
  handleSchema,
  handleBootstrap,
  handleMemoryShow,
  handleMemoryAdd,
  handleMemoryForget,
  handleInit,
  handleDoctor,
  handleSessionStart,
  handleSessionStatus,
  handleSessionEnd,
  handleDevices,
  handleDevicesUse,
  handleDevicesClear,
  handleTelemetryStatus,
  handleTelemetryEnable,
  handleTelemetryDisable,
  handleTelemetryFlush,
  handleCrashList,
  handleCrashGet,
};
