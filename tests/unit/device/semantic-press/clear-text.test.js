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
    await expect(clear(field)).resolves.toEqual({ mechanism: 'already_empty' });
    expect(field.inputs).toEqual([]);
  });

  test('caret at the end: one pass, two reads', async () => {
    const field = make({ text: 'zzqq' });
    await expect(clear(field)).resolves.toEqual({ mechanism });
    expect(field.state).toMatchObject({ text: '', reads: 2 });
  });

  test.each([0, 1, 3])('caret at %i of 4: the rest is cleared too', async (caret) => {
    const field = make({ text: 'abcd', caret });
    await expect(clear(field)).resolves.toEqual({ mechanism });
    expect(field.state.text).toBe('');
  });

  test.each([1, 3, 7])('emoji text with the caret at %i', async (codePoints) => {
    const text = 'a\u{1F44D}b\u{1F44D}c\u{1F600}d';
    const field = make({ text, caret: [...text].slice(0, codePoints).join('').length });
    await expect(clear(field)).resolves.toEqual({ mechanism });
    expect(field.state.text).toBe('');
  });

  test('text that stays is an error, not ok', async () => {
    const err = await refusal(make({ text: 'zzqq', sticky: true }));
    expect(err.message).toMatch(/not seen empty/);
    expect(err.message).not.toContain('zzqq');
  });

  test.each([null, 'other'])('focus lost while deleting (next field: %p) is an error', async (nextField) => {
    const err = await refusal(make({ text: 'zzqq', caret: 2, loseFocusAfter: 1, nextField, sticky: true }));
    expect(err.message).toMatch(/not seen empty/);
  });

  test('focus lost on the last deletion is an error', async () => {
    const field = make({ text: 'zzqq', loseFocusAfter: platform === 'android' ? 4 : 1 });
    expect((await refusal(field)).message).toMatch(/not seen empty/);
    expect(field.inputs.filter(([m]) => m === 'tap')).toEqual([]);
  });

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

  // DPAD_RIGHT can move focus instead of the caret (right-to-left text, whose
  // start is the field's right edge). Nothing may be deleted over there.
  test.each([null, 'other', ''])('focus that moved on DPAD_RIGHT (to %p) stops the deleting', async (nextField) => {
    const field = makeFakeField({ text: 'abcd', caret: 1, rtl: true, nextField });
    const err = await refusal(field);
    expect(err.message).toMatch(/not seen empty/);
    expect(field.inputs.slice(4).filter(([, b]) => b === 'BACKSPACE')).toEqual([]);
    expect(field.state.text).toBe(nextField);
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
});
