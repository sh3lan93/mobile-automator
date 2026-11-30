'use strict';

// A focused text field with a caret, standing in for the DeviceBridge methods
// clear_text uses (#378). It reacts as the devices were probed to: BACKSPACE
// and `\b` delete before the caret and do nothing at the start; DPAD_RIGHT
// moves the caret and, past the end, moves focus to whatever is to the right;
// a tap just inside the right edge puts the caret at the end.
//
//   makeFakeField({ text, caret, platform, bounds, ... })
//
// - `text`: null means no focused text field. `caret` defaults to the end.
// - `sticky`: deletions are ignored.
// - `rtl`: DPAD_RIGHT at the start of the text leaves the field.
// - `nextField`: the text of the field focus moves to on leaving this one
//   (null: nothing that is a text field).
// - `loseFocusAfter`: focus is lost once this many inputs were sent.
//
// `inputs` logs every input as [method, arg]; `state` is live.

const BOUNDS = [16, 134, 386, 198];

function makeFakeField({
  text = '', caret = null, platform = 'android', bounds = BOUNDS,
  sticky = false, rtl = false, nextField = null, loseFocusAfter = Infinity,
} = {}) {
  const inputs = [];
  const state = { text, caret: caret === null && text !== null ? text.length : caret, reads: 0 };

  const leave = () => {
    state.text = nextField;
    state.caret = nextField === null ? null : nextField.length;
  };
  const input = (...entry) => {
    if (inputs.push(entry) >= loseFocusAfter) leave();
  };
  const deleteOne = () => {
    if (sticky || state.text === null || state.caret === 0) return;
    const size = [...state.text.slice(0, state.caret)].pop().length;
    state.text = state.text.slice(0, state.caret - size) + state.text.slice(state.caret);
    state.caret -= size;
  };
  const right = () => {
    if (state.text === null) return;
    if (state.caret === state.text.length || (rtl && state.caret === 0)) leave();
    else state.caret += [...state.text.slice(state.caret)][0].length;
  };

  return {
    inputs,
    state,
    getPlatform: async () => platform,
    getFocusedField: async () => {
      state.reads += 1;
      return state.text === null ? null : { value: state.text, bounds };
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
      const [x1, y1, x2, y2] = bounds;
      const inside = Number.isInteger(x) && Number.isInteger(y) && x >= x1 && x < x2 && y >= y1 && y < y2;
      if (!inside) leave();
      else if (state.text !== null) state.caret = x >= Math.floor((x1 + x2) / 2) ? state.text.length : 0;
      input('tap', { x, y });
    },
  };
}

module.exports = { makeFakeField };
