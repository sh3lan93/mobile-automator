'use strict';

const { ALLOW_LABELS, DENY_LABELS, findByLabels } = require('../../dialog/permission-labels');
const { poll } = require('../../util/poll');
const { realClock } = require('../../util/clock');

// Raised when a semantic action cannot be performed on the current screen/
// platform. `.kind`/`.hint` let the CLI map it onto the `device` envelope.
class SemanticResolutionError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'SemanticResolutionError';
    this.kind = 'device';
    this.hint = hint;
  }
}

// The type the engine gives a key of the iOS keyboard. A native app's keyboard
// is listed this way; a Flutter app's is not listed at all.
const IOS_KEYBOARD_KEY = 'Key';

// How long a one-shot `glight press` waits to see its effect, and the gap
// between two looks. `glight run` waits on the step's own budget instead.
const ONE_SHOT_WAIT_MS = 3000;
const ONE_SHOT_LOOK_MS = 500;

// A `wait(probe)`: look until the probe returns `{ done: true }` or the time is
// up, and return the last outcome. This is the one-shot verb's.
function oneShotWait(clock = realClock) {
  return (probe) => poll(ONE_SHOT_WAIT_MS, probe, clock, ONE_SHOT_LOOK_MS);
}

// The most characters deleted between two looks at the field. It keeps one iOS
// call well inside the engine's time limit (190 took 8 s, 800 failed), and
// bounds what is deleted elsewhere when the app moves focus.
const DELETE_CHUNK = 100;

// How far inside a field's bottom-right corner the iOS caret tap lands.
const CORNER_INSET = 4;

function notSeenEmpty(why) {
  return new SemanticResolutionError(
    `clear_text: the field was not seen empty (${why}).`,
    'Read the screen before going on: the field may hold some of its text, or the app may refuse or rewrite edits.'
  );
}

// The characters the caret steps over, which is fewer than `length` for emoji.
function graphemeCount(text) {
  return [...new Intl.Segmenter().segment(text)].length;
}

function overlaps([ax1, ay1, ax2, ay2], [bx1, by1, bx2, by2]) {
  return ax1 < bx2 && bx1 < ax2 && ay1 < by2 && by1 < ay2;
}

class SemanticResolver {
  // How much of a field's text the engine reports.
  readableLength = Infinity;

  // Every action returns `{ mechanism, verified }`: `verified` is true only
  // when the action saw its effect on screen, and false when it did not look.
  // `wait` is how an action that looks waits for that effect (see oneShotWait).
  constructor(bridge, wait = oneShotWait()) {
    this.bridge = bridge;
    this.wait = wait;
  }

  async _tapByLabels(labels, intent) {
    const el = findByLabels(await this.bridge.listElements(), labels);
    if (!el) {
      throw new SemanticResolutionError(
        `Could not find a "${intent}" affordance on screen.`,
        'Ensure the relevant system dialog/control is visible before this step.'
      );
    }
    await this.bridge.tap({ x: el.element.center[0], y: el.element.center[1] });
    return { mechanism: `tap:${el.label}`, verified: false };
  }

  // Read the focused field again and require it to be `field`. Fields have no
  // id, and their size changes with their contents (a chat box shrinks upwards,
  // a clear button takes width), so the same field is one that overlaps it.
  async _sameField(field) {
    const now = await this.bridge.getFocusedField();
    if (!now) throw notSeenEmpty('it lost focus');
    if (!overlaps(now.bounds, field.bounds)) throw notSeenEmpty('focus moved to another field');
    return now;
  }

  // Delete everything before the caret. A chunk that changes nothing means the
  // caret is at the start.
  async _deletePass(field) {
    let now = field;
    for (let left = field.value.length; left > 0 && now.value !== ''; left -= DELETE_CHUNK) {
      const { value } = now;
      await this._deleteBefore(Math.min(left, DELETE_CHUNK));
      now = await this._sameField(now);
      if (now.value === value) break;
    }
    return now;
  }

  // Empty the focused text field (#378). Deletion is backwards from the caret,
  // so text left after one pass means the caret was not at the end: move it
  // there and delete again. Deleting too often is harmless, so the count is
  // `length`. Every chunk is followed by a check that the same field still has
  // focus, and success is only ever a read of that field empty.
  async clearText() {
    const before = await this.bridge.getFocusedField();
    if (!before) {
      throw new SemanticResolutionError(
        'clear_text: no focused text field is visible.',
        'Tap the text field first, so it has focus. The default engine does not report a focused Flutter field on ' +
          'Android, so clear_text cannot clear one there.'
      );
    }
    if (before.value === '') return { mechanism: 'already_empty', verified: true };
    if (before.value.length >= this.readableLength) {
      throw new SemanticResolutionError(
        `clear_text: the field holds ${this.readableLength} characters or more, which cannot be read in full.`,
        "Nothing was deleted. Clear it with the app's own control if it has one."
      );
    }

    let field = await this._deletePass(before);
    if (field.value !== '') {
      await this._caretToEnd(field);
      field = await this._sameField(field);
    }
    field = await this._deletePass(field);
    if (field.value !== '') throw notSeenEmpty('it still holds text');
    return { mechanism: this.deleteMechanism, verified: true };
  }
}

class AndroidResolver extends SemanticResolver {
  deleteMechanism = 'button:BACKSPACE';

  async _deleteBefore(count) {
    for (let i = 0; i < count; i++) await this.bridge.pressButton('BACKSPACE');
  }

  // The caret is at the start here, so this many presses reach the end and no
  // further. In right-to-left text the start is the right edge, where the press
  // moves focus instead; the caller checks for that.
  async _caretToEnd({ value }) {
    for (let i = graphemeCount(value); i > 0; i--) await this.bridge.pressButton('DPAD_RIGHT');
  }

  async pressBack() {
    await this.bridge.pressButton('BACK');
    return { mechanism: 'button:BACK', verified: false };
  }

  // BACK also hides the IME on Android. Caveat: with no keyboard open this pops
  // the screen — accepted; mobile-mcp exposes no reliable IME-visible signal.
  async dismissKeyboard() {
    await this.bridge.pressButton('BACK');
    return { mechanism: 'button:BACK', verified: false };
  }

  async grantPermission() {
    return this._tapByLabels(ALLOW_LABELS.android, 'grant permission');
  }

  async denyPermission() {
    return this._tapByLabels(DENY_LABELS.android, 'deny permission');
  }
}

class IOSResolver extends SemanticResolver {
  deleteMechanism = 'type:backspace';

  // Text past this is cut off (probed on iOS 26.5, mobile-mcp 1.0.15), so a
  // longer field reads the same while its end is being deleted.
  readableLength = 512;

  async _deleteBefore(count) {
    await this.bridge.type('\b'.repeat(count));
  }

  // iOS takes no caret keys: they are typed as text. A field smaller than the
  // inset is tapped at its centre.
  async _caretToEnd({ bounds: [x1, y1, x2, y2] }) {
    await this.bridge.tap({
      x: Math.floor(Math.max(x2 - CORNER_INSET, (x1 + x2) / 2)),
      y: Math.floor(Math.max(y2 - CORNER_INSET, (y1 + y2) / 2)),
    });
  }

  // No hardware back on iOS: left-edge interactive-pop gesture.
  async pressBack() {
    const { width, height } = await this.bridge.getScreenSize();
    // Without a real screen size the swipe would be a degenerate no-op that
    // still reports success — hard-fail instead of silently doing nothing.
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new SemanticResolutionError(
        `Cannot perform the iOS back gesture without a valid screen size (got ${width}x${height}).`,
        'Ensure a device or simulator is connected.'
      );
    }
    await this.bridge.swipe({
      direction: 'right',
      x: 1,
      y: Math.round(height / 2),
      distance: Math.round(width * 0.6),
    });
    return { mechanism: 'edge_swipe', verified: false };
  }

  async _keyboardListed() {
    return (await this.bridge.listElements()).some((el) => el.type === IOS_KEYBOARD_KEY);
  }

  // Press ENTER, which closes the keyboard of a single-line field (#439). No
  // key or app control is tapped: a label such as "Search" also names buttons
  // of the app. Success is checked only when the keyboard was listed before,
  // because a keyboard that is never listed cannot be seen to leave.
  async dismissKeyboard() {
    const listed = await this._keyboardListed();
    await this.bridge.pressButton('ENTER');
    if (!listed) return { mechanism: 'button:ENTER', verified: false };

    const { done } = await this.wait(async () => ({ done: !(await this._keyboardListed()) }));
    if (!done) {
      throw new SemanticResolutionError(
        'dismiss_keyboard: the keyboard is still on screen after ENTER was pressed.',
        'A multi-line field takes ENTER as a new line. Tap a control of the app that closes the keyboard instead.'
      );
    }
    return { mechanism: 'button:ENTER', verified: true };
  }

  async grantPermission() {
    return this._tapByLabels(ALLOW_LABELS.ios, 'grant permission');
  }

  async denyPermission() {
    return this._tapByLabels(DENY_LABELS.ios, 'deny permission');
  }
}

module.exports = { SemanticResolver, AndroidResolver, IOSResolver, SemanticResolutionError, oneShotWait };
