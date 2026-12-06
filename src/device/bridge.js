'use strict';

const { normalize, parseElements, focusedFields } = require('./element-model');
const { deviceRecords, normalizeDevices, isIosSimulator } = require('./device-model');
const { normalizeCrashes, CrashListUnverifiableError, CrashListUnavailableError } = require('./crash-model');
const { resolveSingleDevice } = require('./device-resolver');
const { centredSwipe } = require('./swipe-geometry');
const { isAppNotRunning } = require('./app-not-running');

// Thin wrapper over an injected mobile-mcp `call(toolName, args)` function.
// Returns the agnostic element model and exposes only the primitives the CLI needs.
// The error code of the bridge's own "cannot report the platform" failure.
const PLATFORM_UNKNOWN = 'platform_unknown';

// Long-press duration (ms) used when the caller gives none (#324). mobile-mcp's
// own default is 500 ms, which sits exactly on Flutter's 500 ms
// kLongPressTimeout (iOS's UILongPressGestureRecognizer also defaults to
// 500 ms), so a default press raced the recognizer and was dropped about one
// time in three while the envelope said ok. Measured on the sample app's cart
// row: 500 ms opened the dialog intermittently on Android (mobilecli and
// legacy) and an iOS simulator; 600 ms and up never missed. 1000 ms keeps
// margin for platforms that raise their threshold (Android's accessibility
// touch-and-hold delay).
const DEFAULT_LONG_PRESS_MS = 1000;

// mobilecli's "no such device" text, as the engine's crash tools pass it on
// (#423): `device not found: <id>`. The three words must be adjacent, so
// mobile-mcp's own `Device "X" not found` never matches; the id, when present,
// is captured for the message.
const CRASH_DEVICE_NOT_FOUND = /\bdevice not found\b(?::\s*([^\s"'}]+))?/i;

class DeviceBridge {
  // `engine` is the robot actually serving this bridge ('mobilecli' |
  // 'legacy'), or null when the caller does not know it. Only _crashCall reads
  // it (#423).
  constructor({ call, device = null, engine = null }) {
    if (typeof call !== 'function') {
      throw new TypeError('DeviceBridge requires a `call` function (toolName, args) => Promise');
    }
    this._call = call;
    this._device = device;
    this._engine = engine;
  }

  get engine() {
    return this._engine;
  }

  // Enumerate connected devices/simulators via mobile-mcp and return the
  // agnostic device model (id/name/platform/state only). Tolerates both a bare
  // array and the { devices: [...] } envelope mobile-mcp may return.
  async listDevices() {
    const result = await this._call('mobile_list_available_devices', {});
    return normalizeDevices(result);
  }

  // format:"json" is required from mobile-mcp 1.0.5, which defaults this tool
  // to a line-per-element text format parseElements cannot read (#199). 0.0.55
  // ignores the unknown key (its zod schema is non-strict), so it is safe on both.
  async _rawElements() {
    return parseElements(await this._call('mobile_list_elements_on_screen', { format: 'json' }));
  }

  async listElements() {
    return normalize(await this._rawElements());
  }

  // The focused text field as { value, bounds }, value '' when it is empty, or
  // null when the engine reports none (#378). More than one is refused rather
  // than guessed between: with no field focused in a web page, the iOS engine
  // reports every element in it as focused.
  async getFocusedField() {
    const fields = focusedFields(await this._rawElements());
    if (fields.length > 1) {
      const err = new Error(`${fields.length} text fields report focus, so the focused one is unknown.`);
      err.hint = 'Tap the field first, so that it alone has focus.';
      throw err;
    }
    return fields[0] || null;
  }

  async screenshot(destPath) {
    // mobile-mcp's save-screenshot tool names the destination `saveTo` (not
    // `path`); passing the wrong key makes it a silent no-op that still reports
    // success. It returns a confirmation string, so we resolve to destPath.
    const result = await this._call('mobile_save_screenshot', { saveTo: destPath });
    return (result && result.path) || destPath;
  }

  // Tap at absolute screen coordinates. The agent derives x,y from listElements
  // centers, so the bridge stays free of any element targeting logic.
  async tap({ x, y } = {}) {
    return await this._call('mobile_click_on_screen_at_coordinates', { x, y });
  }

  // Long-press at absolute screen coordinates for `duration` ms, or
  // DEFAULT_LONG_PRESS_MS when none is given. The engine's own default is
  // never relied on (#324): see the constant for why.
  async longPress({ x, y, duration = DEFAULT_LONG_PRESS_MS } = {}) {
    return await this._call('mobile_long_press_on_screen_at_coordinates', { x, y, duration });
  }

  // Double-tap at absolute screen coordinates.
  async doubleTap({ x, y } = {}) {
    return await this._call('mobile_double_tap_on_screen', { x, y });
  }

  // Type into the focused element. We never auto-submit; pressing ENTER is a
  // distinct, explicit action via pressButton.
  async type(text) {
    return await this._call('mobile_type_keys', { text, submit: false });
  }

  // Swipe in a cardinal direction.
  //
  // Direction-only (x, y and distance all undefined): glight sends explicit
  // centre ± 30% geometry from centredSwipe rather than trusting the engine
  // default, which mobile-mcp 1.x changed from that proportional travel to a
  // fixed 400px on Android and real iOS (#199; see swipe-geometry.js). This
  // costs one extra mobile_get_screen_size round trip per direction-only swipe
  // — acceptable because each verb is one-shot and swipes are not hot-path, so
  // no caching. getScreenSize throws on a zero/unreadable size, so a 0x0 screen
  // can never produce a degenerate swipe.
  //
  // Any explicit key (e.g. the iOS edge-swipe back's x/y/distance) means the
  // caller owns the geometry: everything given is passed through as-is and
  // absent keys are not sent — including partial input such as x,y without
  // distance, which leaves the travel to the engine exactly as before.
  async swipe({ direction, x, y, distance } = {}) {
    if (x === undefined && y === undefined && distance === undefined) {
      const geometry = centredSwipe(await this.getScreenSize(), direction);
      return this._call('mobile_swipe_on_screen', { direction, ...geometry });
    }
    const args = { direction };
    if (x !== undefined) args.x = x;
    if (y !== undefined) args.y = y;
    if (distance !== undefined) args.distance = distance;
    return this._call('mobile_swipe_on_screen', args);
  }

  // The current device's record (see deviceRecords): the pinned id
  // when one was provided, else the single auto-resolved device. A pinned id
  // that is not listed throws — callers treat that as "could not check".
  async _currentDevice() {
    const records = deviceRecords(await this._call('mobile_list_available_devices', {}));
    const id = this._device || resolveSingleDevice(records); // throws DeviceResolutionError on 0/many
    const match = records.find((d) => d.id === id);
    if (!match) throw this._unknownPlatform(id);
    return match;
  }

  _unknownPlatform(id) {
    const err = new Error(`Cannot determine the platform of device "${id}".`);
    err.hint = 'Ensure the device is listed by `glight devices`.';
    // Callers that can live without a platform (glight run's executor record)
    // match on this, so every other failure still propagates.
    err.code = PLATFORM_UNKNOWN;
    return err;
  }

  // The current device's record with its platform lower-cased. Internal: it
  // carries more than `glight devices` shows.
  async getDeviceInfo() {
    const device = await this._currentDevice();
    if (!device.platform) throw this._unknownPlatform(device.id);
    return { ...device, platform: String(device.platform).toLowerCase() };
  }

  // Platform ('android'/'ios') of the current device.
  async getPlatform() {
    return (await this.getDeviceInfo()).platform;
  }

  // Physical screen size in pixels, for geometry-based gestures. mobile-mcp
  // returns this as the human string "Screen size is <w>x<h> pixels" (not an
  // object), so we parse the WxH out of it; a structured {width,height} shape is
  // also accepted in case a future engine returns one. An unreadable size is a
  // hard error — never silently 0/NaN, which would make geometry gestures no-ops.
  // That includes a READABLE zero: mobile-mcp 1.0.5's mobilecli path returns
  // {width:0,height:0,scale:1} for an unknown size instead of throwing (#199).
  async getScreenSize() {
    const r = await this._call('mobile_get_screen_size', {});
    let size = null;
    if (r && typeof r === 'object' && r.width != null && r.height != null) {
      size = { width: Number(r.width), height: Number(r.height) };
    } else {
      const m = /(\d+)\s*x\s*(\d+)/i.exec(String(r));
      if (m) size = { width: Number(m[1]), height: Number(m[2]) };
    }
    const positive = (n) => Number.isFinite(n) && n > 0;
    if (!size || !positive(size.width) || !positive(size.height)) {
      const shown = r && typeof r === 'object' ? JSON.stringify(r) : String(r);
      const err = new Error(`Could not read the device screen size from "${shown}".`);
      err.hint = 'Ensure a device or simulator is connected.';
      throw err;
    }
    return size;
  }

  // Press a hardware/system button (BACK, HOME, ENTER, ...).
  async pressButton(button) {
    return await this._call('mobile_press_button', { button });
  }

  // Launch an installed app by its package/bundle identifier.
  async launchApp(packageName) {
    await this._startAgentBeforeLaunch();
    return await this._launch(packageName);
  }

  async _launch(packageName) {
    return await this._call('mobile_launch_app', { packageName });
  }

  // #326. On an iOS simulator the engine starts its on-device agent lazily, on
  // the first call that needs it, and starting it sends the simulator to the
  // home screen. Launch and terminate do not need the agent; the element list
  // does. So with the agent stopped (a new simulator, or any simulator after a
  // reboot), launch-then-elements left the app in the background and the next
  // step read the home screen. Device-probed on mobile-mcp 1.0.15 / iOS 18.4:
  // stopping the agent reproduces it every time, and one agent-backed call
  // before the launch avoids it.
  //
  // The screen size is that call because it is the cheapest one that needs the
  // agent (about 0.13s with the agent running) and it does not read the screen:
  // an element list here would dump whatever is showing before the restart,
  // which is slowest exactly when the app is stuck.
  //
  // Best effort on purpose: a launch needs neither the device lookup nor the
  // agent, so a failure here must not fail a launch that would have worked.
  // If the agent really cannot start, the next call that needs it says so.
  async _startAgentBeforeLaunch() {
    try {
      if (isIosSimulator(await this._currentDevice())) await this.getScreenSize();
    } catch {
      // see above
    }
  }

  // The package/bundle identifier of the app in front. mobile-mcp answers in
  // prose, "Foreground app: <name> (<id>)[, activity: <class>]", so the id is
  // parsed out; anything else is a hard error rather than a guess. Throws on
  // the legacy engine, which has no such primitive.
  //
  // Not proof that an app is hidden: while a system permission dialog is
  // showing, iOS reports its home-screen process here, in front of an app that
  // launched correctly (device-probed, iOS 18.4).
  async getForegroundApp() {
    const r = await this._call('mobile_get_foreground_app', {});
    const m = typeof r === 'string' ? /^Foreground app: .*\(([^()\s]+)\)(?:, activity: .*)?$/.exec(r) : null;
    if (!m) throw new Error(`Could not read the foreground app from "${String(r)}".`);
    return m[1];
  }

  // Stop a running app by its package/bundle identifier.
  async terminateApp(packageName) {
    return await this._call('mobile_terminate_app', { packageName });
  }

  // Cold start (#255): mobile_launch_app alone brings a running app to the
  // front with its state kept, so stop it first. "Not running" is the one
  // terminate failure that still yields a cold start (iOS reports it as an
  // error; Android does not); anything else is a real fault and propagates,
  // carrying a hint that names the opt-out.
  async restartApp(packageName) {
    await this._startAgentBeforeLaunch();
    try {
      await this.terminateApp(packageName);
    } catch (err) {
      if (!isAppNotRunning(err)) {
        if (err && typeof err === 'object' && !err.hint) {
          err.hint =
            'Could not stop the app before restarting it. Pass --resume to bring it to the front without restarting.';
        }
        throw err;
      }
    }
    return await this._launch(packageName);
  }

  // Install an app from a local artifact (apk/ipa) path.
  async installApp(appPath) {
    return await this._call('mobile_install_app', { path: appPath });
  }

  // Uninstall an app by its bundle/package identifier.
  async uninstallApp(appId) {
    return await this._call('mobile_uninstall_app', { packageName: appId });
  }

  // Open a URL (deep link or web) on the device.
  async openUrl(url) {
    return await this._call('mobile_open_url', { url });
  }

  // Set the device orientation ('portrait'/'landscape').
  async setOrientation(orientation) {
    return await this._call('mobile_set_orientation', { orientation });
  }

  // The device's current orientation, 'portrait' or 'landscape'. mobile-mcp
  // answers in prose ("Current device orientation is portrait"), so the word
  // is parsed out; anything else is a hard error rather than a guess.
  async getOrientation() {
    const r = await this._call('mobile_get_orientation', {});
    const m = /\b(portrait|landscape)\b/i.exec(r && typeof r === 'object' ? JSON.stringify(r) : String(r));
    if (!m) throw new Error(`Could not read the device orientation from "${String(r)}".`);
    return m[1].toLowerCase();
  }

  // Crash reports currently readable on the device, as the agnostic crash
  // model. DIAGNOSTIC only — never invoked by a scenario action, which is why
  // `crash` has no src/device/action-catalog.js entry (that catalog holds
  // exactly the scenario-schema actions and its lint guard asserts parity).
  //
  // No `device` argument: src/device/tool-args.js injects the resolved id into
  // every tool except discovery.
  //
  // Retention differs by platform and the caller must know it: Android reports
  // come from the device log and AGE OUT; iOS device/simulator reports are files
  // that PERSIST and accumulate across runs. Same call, under-inclusive on one
  // platform and over-inclusive on the other — hence the `since` scoping in
  // src/device/failure-probe.js.
  //
  // ONE platform exception, and only for an EMPTY list: on an iOS simulator the
  // pinned engine (mobilecli 1.0.21 through 1.0.25, since mobilecli#482) returns `[]` on
  // macOS 27 hosts even right after the app crashed — its filter requires an
  // `is_simulated` key that those simulator reports lack (mobilecli#539). There
  // an empty list is not evidence of "no crash", so we throw the typed
  // CrashListUnverifiableError instead: callers treat it as "could not check"
  // (handleCrashList fails the verb; the failure probe records it at info and
  // leaves `crashes` absent), never as "found none". A
  // non-empty list is real evidence on every platform and is returned as-is,
  // and the device lookup is paid only on an empty list. Remove this guard
  // when the pinned mobilecli fixes #539: re-capture
  // tests/fixtures/device/mobile-mcp-<ver>/ios-sim.crashes.txt with a real
  // crash in it, then drop the guard and its tests.
  //
  // Separately (#423), on ANY platform: when the engine's crash tool cannot
  // find the device at all (mobilecli's `device not found`, as under the legacy
  // engine, which names an Android emulator by its adb serial), we throw the
  // typed CrashListUnavailableError — also "could not check". See
  // _crashCall.
  async listCrashes() {
    const crashes = normalizeCrashes(await this._crashCall(this._call('mobile_list_crashes', {})));
    if (crashes.length === 0 && isIosSimulator(await this._currentDevice())) {
      throw new CrashListUnverifiableError();
    }
    return crashes;
  }

  // The full text of one crash report. The engine returns a bare string (its
  // `response.data.content`), so coerce rather than assume: an engine that
  // starts wrapping it must not turn this into "[object Object]" at the CLI.
  // Fails with CrashListUnavailableError like listCrashes (#423).
  async getCrash(id) {
    const result = await this._crashCall(this._call('mobile_get_crash', { id }));
    if (typeof result === 'string') return result;
    if (result && typeof result === 'object' && typeof result.content === 'string') {
      return result.content;
    }
    return String(result == null ? '' : result);
  }

  // Awaits a crash-tool call, turning mobilecli's `device not found: <id>` into
  // the typed CrashListUnavailableError (#423). Takes the pending `_call` rather
  // than the tool name so each call site stays a literal `_call('mobile_…')`,
  // which tests/lint/mobile-mcp-tool-coverage.test.js reads. Only under the
  // legacy engine: on mobilecli (or an engine not known) the same text means
  // the device really went away, a real failure that must keep warning. The
  // match is deliberately narrow: mobile-mcp's own `Device "X" not found` (an
  // unknown device, a real error) does not match, and every other error is
  // rethrown unchanged.
  async _crashCall(pending) {
    try {
      return await pending;
    } catch (err) {
      const message = (err && err.message) || '';
      const m = this._engine === 'legacy' && CRASH_DEVICE_NOT_FOUND.exec(message);
      if (m) {
        throw new CrashListUnavailableError(this._device || m[1] || null, message);
      }
      throw err;
    }
  }
}

module.exports = { DeviceBridge, PLATFORM_UNKNOWN, DEFAULT_LONG_PRESS_MS };
