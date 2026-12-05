'use strict';

// clear_text (#378) on both platforms, against a fake field with a caret.

const fs = require('fs');
const path = require('path');
const { selectResolver, SemanticResolutionError } = require('../../../../src/device/semantic-press');
const { deviceFail } = require('../../../../src/output/device-fail');
const { DeviceBridge } = require('../../../../src/device/bridge');
const { makeFakeField } = require('../../../helpers/fake-field');

// As pressSemantic does: the device's platform picks the resolver.
const clear = async (bridge) => selectResolver(await bridge.getPlatform(), bridge).clearText();
const MECHANISM = { android: 'button:BACKSPACE', ios: 'type:backspace' };
const times = (n, entry) => Array.from({ length: n }, () => entry);
const BACKSPACE = ['pressButton', 'BACKSPACE'];
const RIGHT = ['pressButton', 'DPAD_RIGHT'];

async function refusal(field) {
  const err = await clear(field).catch((e) => e);
  expect(err).toBeInstanceOf(SemanticResolutionError);
  return err;
}

describe.each(['android', 'ios'])('clear_text on %s', (platform) => {
  const mechanism = MECHANISM[platform];
  const make = (opts) => makeFakeField({ platform, ...opts });

  test('an empty field needs no input', async () => {
    const field = make({ text: '' });
    await expect(clear(field)).resolves.toEqual({ mechanism: 'already_empty', verified: true });
    expect(field.inputs).toEqual([]);
  });

  test('caret at the end: one pass, two reads', async () => {
    const field = make({ text: 'zzqq' });
    await expect(clear(field)).resolves.toEqual({ mechanism, verified: true });
    expect(field.state).toMatchObject({ text: '', reads: 2 });
  });

  test.each([0, 1, 3])('caret at %i of 4: the rest is cleared too', async (caret) => {
    const field = make({ text: 'abcd', caret });
    await expect(clear(field)).resolves.toEqual({ mechanism, verified: true });
    expect(field.state.text).toBe('');
  });

  test.each([1, 3, 7])('emoji text with the caret at %i', async (codePoints) => {
    const text = 'a\u{1F44D}b\u{1F44D}c\u{1F600}d';
    const field = make({ text, caret: [...text].slice(0, codePoints).join('').length });
    await expect(clear(field)).resolves.toEqual({ mechanism, verified: true });
    expect(field.state.text).toBe('');
  });

  // One engine call that deletes a long text outlives its timeout (800
  // characters failed on iOS after 11 s).
  test.each([[250, 250], [250, 120], [250, 0]])('%i characters, caret at %i: cleared in bounded calls', async (length, caret) => {
    const field = make({ text: 'a'.repeat(length), caret });
    await expect(clear(field)).resolves.toEqual({ mechanism, verified: true });
    expect(field.state.text).toBe('');
    for (const [m, keys] of field.inputs) if (m === 'type') expect(keys.length).toBeLessThanOrEqual(100);
  });

  test('focus that moves during a long text is noticed within 100 deletions', async () => {
    const field = make({ text: 'a'.repeat(250), moveFocusAfter: 1, nextField: 'other' });
    expect((await refusal(field)).message).toMatch(/not seen empty/);
    const deletions = field.inputs.map(([m, k]) => (m === 'type' ? k.length : 1));
    expect(deletions.reduce((a, b) => a + b)).toBeLessThanOrEqual(100);
  });

  test('a pass that deletes nothing more stops early', async () => {
    const field = make({ text: 'a'.repeat(350), caret: 0 });
    await clear(field);
    const before = field.inputs.findIndex(([m, k]) => m === 'tap' || k === 'DPAD_RIGHT');
    expect(field.inputs.slice(0, before)).toHaveLength(platform === 'android' ? 100 : 1);
  });

  test('a field already empty after a chunk gets no more input', async () => {
    const field = make({ text: '\u{1F44D}'.repeat(75) });
    await clear(field);
    expect(field.inputs).toHaveLength(platform === 'android' ? 100 : 1);
  });

  test('text that stays is an error, not ok', async () => {
    const err = await refusal(make({ text: 'zzqq', sticky: true }));
    expect(err.message).toMatch(/not seen empty/);
    expect(err.message).not.toContain('zzqq');
  });

  test.each([null, 'other', 'ab', ''])('focus that moves while deleting (to %p) is an error, and stops there', async (nextField) => {
    const field = make({ text: 'zzqq', caret: 2, moveFocusAfter: 1, nextField });
    expect((await refusal(field)).message).toMatch(/not seen empty/);
    // The first pass was already sent; nothing follows it.
    expect(field.inputs).toEqual(platform === 'android' ? times(4, BACKSPACE) : [['type', '\b\b\b\b']]);
    expect(field.state.text).not.toBe('');
    if (platform === 'ios') expect(field.state.next).toBe(nextField);
  });

  test.each([null, 'other', ''])('focus that moves on the last deletion (to %p) is an error', async (nextField) => {
    const field = make({ text: 'zzqq', moveFocusAfter: platform === 'android' ? 4 : 1, nextField });
    expect((await refusal(field)).message).toMatch(/not seen empty/);
    expect(field.state.next).toBe(nextField);
  });

  // The caret fallback can move focus: DPAD_RIGHT in right-to-left text, a tap
  // on a trailing icon. Nothing may be deleted over there, not even from a
  // field holding the same text.
  test.each([null, 'other', 'cd', ''])('focus that moves while placing the caret (to %p) stops the deleting', async (nextField) => {
    const firstPass = platform === 'android' ? 4 : 1;
    const field = make({ text: 'abcd', caret: 2, moveFocusAfter: firstPass + 1, nextField });
    expect((await refusal(field)).message).toMatch(/not seen empty/);
    expect(field.inputs.slice(firstPass).filter(([m, k]) => m === 'type' || k === 'BACKSPACE')).toEqual([]);
    expect(field.state).toMatchObject({ text: 'cd', next: nextField });
  });

  // The showcase field changes height when emptied; a chat box shrinks upwards;
  // a clear button takes width.
  test.each([[[16, 134, 386, 199]], [[16, 170, 386, 198]], [[16, 134, 300, 198]]])(
    'a field that changes size to %p is still the same field', async (boundsAfter) => {
      const field = make({ text: 'abcd', caret: 2, boundsAfter });
      await expect(clear(field)).resolves.toEqual({ mechanism, verified: true });
      expect(field.state.text).toBe('');
    }
  );

  test.each([[[16, 198, 386, 262]], [[16, 70, 386, 134]], [[386, 134, 500, 198]], [[0, 134, 16, 198]]])(
    'a field at %p only touches the first one, so it is another field', async (boundsAfter) => {
      await refusal(make({ text: 'zzqq', boundsAfter }));
    }
  );

  test('no focused text field: refused before any input', async () => {
    const field = make({ text: null });
    const err = await refusal(field);
    expect(err.kind).toBe('device');
    expect(err.hint).toMatch(/[Tt]ap the text field first/);
    expect(err.hint).toMatch(/Flutter field on Android/);
    expect(field.inputs).toEqual([]);
  });

  test('a focused element that is not a text field: refused before any input', async () => {
    const launcher = fs.readFileSync(
      path.join(__dirname, '../../../fixtures/device/focused-field-1.0.15/android.launcher.txt'), 'utf8'
    );
    const tools = [];
    const bridge = new DeviceBridge({
      call: async (tool) => {
        tools.push(tool);
        if (tool === 'mobile_list_available_devices') return [{ id: 'd', name: 'D', platform, state: 'online' }];
        return launcher;
      },
    });
    await refusal(bridge);
    expect(tools).toEqual(['mobile_list_available_devices', 'mobile_list_elements_on_screen']);
  });
});

describe('android inputs', () => {
  test('a text of 512 characters is read in full, so it is cleared', async () => {
    const field = makeFakeField({ text: 'a'.repeat(512) });
    await clear(field);
    expect(field.state.text).toBe('');
  });

  test('one BACKSPACE per character', async () => {
    const field = makeFakeField({ text: 'zzqq' });
    await clear(field);
    expect(field.inputs).toEqual(times(4, BACKSPACE));
  });

  test('a caret mid-text moves right exactly over what is left', async () => {
    const field = makeFakeField({ text: 'abcd', caret: 1 });
    await clear(field);
    expect(field.inputs).toEqual([...times(4, BACKSPACE), ...times(3, RIGHT), ...times(3, BACKSPACE)]);
  });

  test.each([null, 'other', ''])('right-to-left text: DPAD_RIGHT that leaves the field (to %p) stops the deleting', async (nextField) => {
    const field = makeFakeField({ text: 'abcd', caret: 1, rtl: true, nextField });
    expect((await refusal(field)).message).toMatch(/not seen empty/);
    expect(field.inputs.slice(4).filter(([, b]) => b === 'BACKSPACE')).toEqual([]);
    expect(field.state.next).toBe(nextField);
  });

  test('an engine that cannot press BACKSPACE fails with a hint naming the default engine', async () => {
    const field = makeFakeField({ text: 'zzqq' });
    // mobile-mcp 1.0.15's legacy robot, as parseToolResult throws it.
    field.pressButton = async (b) => {
      throw new Error(`Button "${b}" is not supported. Please fix the issue and try again.`);
    };
    const { envelope, exitKind } = deviceFail(await clear(field).catch((e) => e));
    expect(exitKind).toBe('device');
    expect(envelope.hint).toMatch(/clear_text needs the default engine/);
  });
});

describe('ios inputs', () => {
  const make = (opts) => makeFakeField({ platform: 'ios', ...opts });

  // The engine reports at most the first 512 characters of an iOS field.
  test('a field whose text may be cut off is refused before any input', async () => {
    const field = make({ text: 'a'.repeat(512) });
    const err = await refusal(field);
    expect(err.message).toMatch(/512/);
    expect(err.hint).toMatch(/shorter|app/);
    expect(field.inputs).toEqual([]);
    await expect(clear(make({ text: 'a'.repeat(511) }))).resolves.toEqual({ mechanism: 'type:backspace', verified: true });
  });

  test('one type call of that many backspaces', async () => {
    const field = make({ text: 'zzqq' });
    await clear(field);
    expect(field.inputs).toEqual([['type', '\b\b\b\b']]);
  });

  test('a caret mid-text: one tap inside the bottom-right corner, then the rest', async () => {
    const field = make({ text: 'abcd', caret: 1 });
    await clear(field);
    expect(field.inputs).toEqual([['type', '\b\b\b\b'], ['tap', { x: 382, y: 194 }], ['type', '\b\b\b']]);
  });

  // The fake leaves the field on a tap that is fractional or outside it.
  test.each([
    [[0, 0, 1, 1]], [[10, 20, 11, 60]], [[10, 20, 13, 22]], [[10, 20, 18, 28]],
    [[16.33, 134.67, 385.67, 198.33]], [[10.6, 20.6, 11.4, 21.4]],
  ])('the tap is on an integer point inside %p', async (bounds) => {
    const field = make({ text: 'abcd', caret: 1, bounds });
    await clear(field);
    expect(field.inputs.map(([m]) => m)).toEqual(['type', 'tap', 'type']);
    expect(field.state.text).toBe('');
  });

  test('a tap that empties the field itself (a trailing clear button) is followed by no typing', async () => {
    const field = make({ text: 'abcd', caret: 1 });
    const { tap } = field;
    let emptied = false;
    field.tap = async (at) => { await tap(at); emptied = true; };
    const read = field.getFocusedField;
    field.getFocusedField = async () => ({ ...(await read()), ...(emptied ? { value: '' } : {}) });
    await expect(clear(field)).resolves.toEqual({ mechanism: 'type:backspace', verified: true });
    expect(field.inputs.map(([m]) => m)).toEqual(['type', 'tap']);
  });
});
