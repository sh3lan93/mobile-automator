'use strict';

const { pathSegmentRefusal } = require('../util/path-segment');
const { hasControlChars } = require('../output/neutralise');

// Agnostic crash-report model, in the shape of device-model.js / element-model.js.
//
// It exists because the engine's payload is not glight's contract. mobile-mcp's
// mobile_list_crashes delegates to `mobilecli`, a separately-versioned Go binary
// that reaches us TRANSITIVELY (through mobilewright) rather than as a pin in our
// package.json, so its CrashReport struct is not something this repo can hold
// still. Normalizing here means a key rename upstream costs one line in one
// file instead of a silently-empty crash list at the call sites.
//
// The one thing this module never does is invent a field. An unreadable id or
// time is `null`, and callers treat null-timed reports as UNATTRIBUTED rather
// than assuming them recent or assuming them stale — see the "absent-versus-
// empty problem" section of the slice-4 plan. An at-or-before-epoch time is
// treated as unreadable too, not as a real, ancient instant: no device capable
// of running glight reports a crash at or before 1970-01-01T00:00:00Z, so a
// decoded value that low is a zero-value sentinel (Go's unset int64, or its
// zero-value time.Time) rather than a fact about the crash.

// Plausible spellings for each field, most-likely first. A list rather than a
// single key because "which spelling does mobilecli use this month" is exactly
// the fact we refuse to depend on.
const ID_KEYS = ['id', 'crashId', 'crash_id', 'reportId', 'name'];
const PROCESS_KEYS = ['processName', 'process', 'packageName', 'bundleId', 'bundle_id', 'appId'];
const TIME_KEYS = ['timestamp', 'time', 'date', 'createdAt', 'created_at'];

function firstString(obj, keys) {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim() !== '') return v;
  }
  return null;
}

function firstValue(obj, keys) {
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
}

// Accepts a bare array, a { crashes: [...] } envelope, or the JSON text of
// either — mobile-mcp stringifies its payload and parseToolResult's text
// fallback can hand it to us unparsed.
function toArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      return toArray(JSON.parse(raw));
    } catch (_) {
      return [];
    }
  }
  if (raw && typeof raw === 'object') {
    for (const k of ['crashes', 'reports', 'data', 'items']) {
      if (Array.isArray(raw[k])) return raw[k];
    }
  }
  return [];
}

function normalizeCrashes(raw) {
  return toArray(raw)
    .filter((c) => c && typeof c === 'object' && !Array.isArray(c))
    .map((c) => ({
      id: firstString(c, ID_KEYS),
      process: firstString(c, PROCESS_KEYS),
      timestamp: (() => {
        const t = firstValue(c, TIME_KEYS);
        return t == null ? null : String(t);
      })(),
    }));
}

// Epoch milliseconds for a normalized crash, or null when the time cannot be
// read. Never <= 0 and never NaN. NaN compares false against every watermark,
// so it would silently drop the report. An at-or-before-epoch value is not a
// real crash instant either: no device capable of running glight reports a
// crash at or before 1970-01-01T00:00:00Z, so a decoded instant that low is a
// zero-value sentinel wearing a timestamp's clothes, not a fact about the
// crash — Go emits exactly this for an unset field (a zero int64, or
// json.Marshal's `"0001-01-01T00:00:00Z"` for a zero-value time.Time). A floor
// is used rather than a list of known sentinel spellings because the whole
// reason this module normalizes instead of trusting keys is that we cannot
// enumerate mobilecli's spellings; a new sentinel spelling defeats a list but
// not a floor. Either failure mode is the confident wrong answer this slice
// exists to prevent, so unreadable is reported as unreadable.
function crashTimestampMs(crash) {
  const t = crash && crash.timestamp;
  if (t == null || t === '') return null;
  if (typeof t === 'number' && Number.isFinite(t)) {
    // Heuristic shared with every log tool: a 10-digit value is seconds.
    const ms = t < 1e12 ? Math.round(t * 1000) : Math.round(t);
    return ms > 0 ? ms : null;
  }
  const s = String(t).trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    const ms = n < 1e12 ? n * 1000 : n;
    return ms > 0 ? ms : null;
  }
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) return null;
  return parsed > 0 ? parsed : null;
}

// The engine bug behind the one platform where an empty crash list is not
// evidence of "no crash": an iOS simulator on a macOS 27 host (mobilecli#539).
const MOBILECLI_ISSUE_539 = 'https://github.com/mobile-next/mobilecli/issues/539';

// The crash status is unknown because of an expected engine limitation, not a
// broken engine. Typed (in the shape of device-resolver.js's
// DeviceResolutionError) so the failure probe records every such case at info
// under its own `probeEvent` with ONE branch, and so the `crash` verb maps it
// onto the `device` envelope through err.kind / err.hint. The option is spelled
// `event` so tests/lint/telemetry-vocab-drift.test.js finds each name here.
// A new "could not check" case is a new subclass, not a new probe branch.
class CrashStatusUnknownError extends Error {
  constructor(message, { name, code, event, hint }) {
    super(message);
    this.name = name;
    this.kind = 'device';
    this.code = code;
    this.probeEvent = event;
    this.hint = hint;
  }
}

// Thrown by DeviceBridge#listCrashes when the engine's answer cannot be trusted.
class CrashListUnverifiableError extends CrashStatusUnknownError {
  constructor() {
    super(
      'The device engine cannot confirm the absence of crashes on an iOS simulator: it reports none even after a crash.',
      {
        name: 'CrashListUnverifiableError',
        code: 'crash_list_unverifiable',
        event: 'crash.probe_unverifiable',
        hint:
          `On an iOS simulator an empty crash list is not evidence that the app did not crash (upstream bug ${MOBILECLI_ISSUE_539}). ` +
          'Treat the crash status as unknown, and check that the app is still running by other means (e.g. `glight elements` or a screenshot).',
      }
    );
  }
}

// The engine's crash tools could not find the device at all (#423). Under the
// legacy engine an Android emulator is named by its adb serial (`emulator-5554`),
// but the engine reads crash reports through a tool that names it by AVD name,
// so it answers `device not found`. Like CrashListUnverifiableError this is an
// expected engine limitation, not a broken engine: callers treat it as "could
// not check" (crash status unknown). `engineMessage` keeps the engine's own text.
class CrashListUnavailableError extends CrashStatusUnknownError {
  constructor(deviceId, engineMessage) {
    super(
      deviceId
        ? `The device engine's crash tools cannot find device "${deviceId}".`
        : "The device engine's crash tools cannot find this device.",
      {
        name: 'CrashListUnavailableError',
        code: 'crash_list_unavailable',
        event: 'crash.probe_unavailable',
        hint:
          'On the legacy engine an Android emulator is named by its adb serial, which the crash-report tool does not recognise, so the crash status is unknown. ' +
          'To read crash reports, switch engines with `glight config set engine mobilecli` (and unset `MOBILEMCP_LEGACY_ROBOT` if exported: it overrides the config).',
      }
    );
    this.deviceId = deviceId || null;
    this.engineMessage = engineMessage;
  }
}

// Why a crash id cannot be a report name, or null when it can (#371).
// `crash get` forwards an agent-supplied id to the engine, which on an iOS
// simulator reads the report by that name from ~/Library/Logs/DiagnosticReports.
// Defence in depth: the engine may already refuse these, but glight does not
// rely on a transitively-versioned binary for it. An id must be one path
// segment: no separator, no `.`/`..`, no control character, no leading dash
// (the engine's own CLI would read it as a flag), and at most 255 UTF-8 bytes
// (the usual file-name limit). Spaces, `:`, `.`, `_` and non-ASCII letters are
// all in real report names, so they pass.
const CRASH_ID_MAX_BYTES = 255;

function crashIdRefusal(id) {
  if (typeof id !== 'string') return 'not a string';
  if (hasControlChars(id)) return 'contains a control character';
  const notSegment = pathSegmentRefusal(id);
  if (notSegment) return notSegment;
  if (id.startsWith('-')) return 'starts with a dash';
  if (Buffer.byteLength(id, 'utf8') > CRASH_ID_MAX_BYTES) return `longer than ${CRASH_ID_MAX_BYTES} bytes`;
  return null;
}

module.exports = {
  normalizeCrashes,
  crashTimestampMs,
  crashIdRefusal,
  CrashStatusUnknownError,
  CrashListUnverifiableError,
  CrashListUnavailableError,
};
