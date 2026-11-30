'use strict';

// A focused text field with a caret, and optionally a second field below it,
// standing in for the DeviceBridge methods clear_text uses (#378). They react
// as the devices were probed to: BACKSPACE and `\b` delete before the caret and
// do nothing at the start; DPAD_RIGHT moves the caret and, past the end, moves
// focus on; a tap just inside the right edge puts the caret at the end.
//
//   makeFakeField({ text, caret, platform, bounds, ... })
//
// - `text`: null means no focused text field. `caret` defaults to the end.
// - `sticky`: deletions in the first field are ignored.
// - `rtl`: DPAD_RIGHT at the start of the text leaves the field.
// - `nextField`: the text of the field focus moves to on leaving the first one
//   (null: nothing that is a text field).
// - `moveFocusAfter`: focus moves on, once, after this many inputs.
// - `boundsAfter`: the first field's bounds once any input was sent.
//
// `inputs` logs every input as [method, arg]; `state` is live: `text` and
// `next` are what the two fields hold, `reads` counts getFocusedField calls.

const BOUNDS = [16, 134, 386, 198];
const NEXT_BOUNDS = [16, 1000, 386, 1064];

function makeFakeField({
  text = '', caret = null, platform = 'android', bounds = BOUNDS, boundsAfter = null,
  sticky = false, rtl = false, nextField = null, moveFocusAfter = Infinity,
} = {}) {
  const inputs = [];
  const makeField = (value, at) => (value === null ? null : { text: value, caret: value.length, bounds: at });
  const first = makeField(text, bounds);
  if (first && caret !== null) first.caret = caret;
  const second = makeField(nextField, NEXT_BOUNDS);
  let focused = first;
  let reads = 0;

  const leave = () => {
    if (focused === first) focused = second;
  };
  const input = (...entry) => {
    if (boundsAfter && first) first.bounds = boundsAfter;
    if (inputs.push(entry) === moveFocusAfter) leave();
  };
  const deleteOne = () => {
    if (!focused || focused.caret === 0 || (sticky && focused === first)) return;
    const size = [...focused.text.slice(0, focused.caret)].pop().length;
    focused.text = focused.text.slice(0, focused.caret - size) + focused.text.slice(focused.caret);
    focused.caret -= size;
  };
  const right = () => {
    if (!focused) return;
    if (focused.caret === focused.text.length || (rtl && focused.caret === 0)) leave();
    else focused.caret += [...focused.text.slice(focused.caret)][0].length;
  };

  return {
    inputs,
    state: {
      get text() { return first && first.text; },
      get next() { return second && second.text; },
      get reads() { return reads; },
    },
    getPlatform: async () => platform,
    getFocusedField: async () => {
      reads += 1;
      return focused && { value: focused.text, bounds: focused.bounds };
    },
    pressButton: async (button) => {
      if (button === 'BACKSPACE') deleteOne();
      else if (button === 'DPAD_RIGHT') right();
      else throw new Error(`unexpected button ${button}`);
      input('pressButton', button);
    },
    type: async (keys) => {
      for (const key of keys) {
        if (key !== '\b') throw new Error(`unexpected key ${JSON.stringify(key)}`);
        deleteOne();
      }
      input('type', keys);
    },
    tap: async ({ x, y }) => {
      if (focused) {
        const [x1, y1, x2, y2] = focused.bounds;
        const inside = Number.isInteger(x) && Number.isInteger(y) && x >= x1 && x < x2 && y >= y1 && y < y2;
        if (!inside) leave();
        else focused.caret = x >= Math.floor((x1 + x2) / 2) ? focused.text.length : 0;
      }
      input('tap', { x, y });
    },
  };
}

module.exports = { makeFakeField };
