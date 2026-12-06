'use strict';

// DeviceBridge#getFocusedField (#378): the focused text field and what it
// holds, from the raw element list. The fixtures are real captures, the text
// the pinned engine (mobile-mcp 1.0.15) answered with format:"json" on
// 2026-11-30:
//
//   ios-sim.*   iPhone 17 Pro simulator (iOS 26.5), showcase app (Compose)
//   android.*   Pixel 9 Pro emulator (API 36): showcase app (Compose), the
//               launcher (a focused ViewGroup) and a Flutter debug build whose
//               focused field the engine does not report
//   ios-sim.uikit-*  native fields with a placeholder (Settings search, a new
//               contact's first name), which the engine does not report as text
//   ios-sim.web-unfocused  Safari with no field focused: every element in the
//               page claims focus

const fs = require('fs');
const path = require('path');
const { parseToolResult } = require('../../../src/device/mobile-mcp-client');
const { normalize, parseElements } = require('../../../src/device/element-model');
const { DeviceBridge } = require('../../../src/device/bridge');

const FX = path.join(__dirname, '../../fixtures/device/focused-field-1.0.15');
const captured = (name) => parseToolResult({
  content: [{ type: 'text', text: fs.readFileSync(path.join(FX, `${name}.txt`), 'utf8') }],
});

function bridgeOver(result) {
  const calls = [];
  const bridge = new DeviceBridge({ call: async (tool, args) => { calls.push([tool, args]); return result; } });
  return { bridge, calls };
}

const focusedField = (raw) => bridgeOver([raw]).bridge.getFocusedField();
const raw = (over) => ({
  type: 'TextField', focused: true, coordinates: { x: 10, y: 20, width: 30, height: 40 }, ...over,
});

describe('recorded element lists', () => {
  test.each([
    ['ios-sim.filled', { value: 'zzqq', bounds: [16, 134, 386, 198] }],
    ['ios-sim.empty', { value: '', bounds: [16, 134, 386, 199] }],
    ['ios-sim.uikit-search-filled', { value: 'zzqq', bounds: [16, 484, 324, 522] }],
    ['ios-sim.uikit-search-emptied', { value: '', bounds: [16, 484, 324, 522] }],
    ['ios-sim.uikit-contact-filled', { value: 'zzqq', bounds: [36, 407, 366, 431] }],
    ['ios-sim.uikit-contact-emptied', { value: '', bounds: [36, 407, 366, 431] }],
    ['ios-sim.no-focus', null],
    ['android.filled', { value: 'zzqq', bounds: [48, 372, 1232, 564] }],
    ['android.empty', { value: '', bounds: [48, 372, 1232, 564] }],
    ['android.launcher', null],
    ['android.flutter', null],
  ])('%s', async (name, expected) => {
    await expect(bridgeOver(captured(name)).bridge.getFocusedField()).resolves.toEqual(expected);
  });

  test('ios-sim.web-unfocused: several fields claim focus, so none is trusted', async () => {
    await expect(bridgeOver(captured('ios-sim.web-unfocused')).bridge.getFocusedField()).rejects.toMatchObject({
      message: expect.stringMatching(/2 text fields report focus/),
      hint: expect.stringMatching(/tap the field/i),
    });
  });

  test('every capture is covered above', () => {
    expect(fs.readdirSync(FX).sort()).toEqual([
      'android.empty.txt', 'android.filled.txt', 'android.flutter.txt', 'android.launcher.txt',
      'ios-sim.empty.txt', 'ios-sim.filled.txt', 'ios-sim.no-focus.txt',
      'ios-sim.uikit-contact-emptied.txt', 'ios-sim.uikit-contact-filled.txt',
      'ios-sim.uikit-search-emptied.txt', 'ios-sim.uikit-search-filled.txt',
      'ios-sim.web-unfocused.txt',
    ]);
  });

  test('the launcher capture really has a focused element', () => {
    const focused = parseElements(captured('android.launcher')).filter((e) => e.focused === true);
    expect(focused.map((e) => e.type)).toEqual(['android.view.ViewGroup']);
  });

  test('the list call is the one listElements makes', async () => {
    const a = bridgeOver(captured('ios-sim.filled'));
    const b = bridgeOver(captured('ios-sim.filled'));
    await a.bridge.getFocusedField();
    await b.bridge.listElements();
    expect(a.calls).toEqual(b.calls);
  });

  test('glight elements still carries neither focused nor value', () => {
    for (const e of normalize(parseElements(captured('ios-sim.filled')))) {
      expect(Object.keys(e)).toEqual(['text', 'accessibility_label', 'bounds', 'center', 'type']);
    }
  });
});

describe('what counts as a text field', () => {
  test.each([
    'TextField', 'SecureTextField', 'SearchField', 'TextView',
    'android.widget.EditText', 'androidx.appcompat.widget.AppCompatEditText',
    'android.widget.AutoCompleteTextView', 'android.widget.MultiAutoCompleteTextView',
  ])('%s is one', async (type) => {
    await expect(focusedField(raw({ type, value: 'x' }))).resolves.toEqual({ value: 'x', bounds: [10, 20, 40, 60] });
  });

  test.each([
    'android.widget.TextView', 'android.view.ViewGroup', 'android.widget.TextField', 'Button',
    'com.example.EditTextHolder', 'StaticText', '', null, undefined, 7,
  ])('%p is not', async (type) => {
    await expect(focusedField(raw({ type, value: 'x' }))).resolves.toBeNull();
  });

  test.each([undefined, false, 'true', 1])('focused: %p is not focus', async (focused) => {
    await expect(focusedField(raw({ focused }))).resolves.toBeNull();
  });

  test('a focused non-text element before the field is skipped', async () => {
    const { bridge } = bridgeOver([null, raw({ type: 'Other' }), raw({ value: 'x' })]);
    await expect(bridge.getFocusedField()).resolves.toEqual({ value: 'x', bounds: [10, 20, 40, 60] });
  });

  test('a field that cannot be placed is skipped', async () => {
    await expect(focusedField(raw({ coordinates: undefined }))).resolves.toBeNull();
  });
});

describe('the value', () => {
  test('the legacy engine has no value, so its entity-escaped text is decoded', async () => {
    await expect(focusedField(raw({ type: 'android.widget.EditText', text: 'a&amp;b' })))
      .resolves.toMatchObject({ value: 'a&b' });
  });

  // Its length is the number of deletions, so it must be the literal text.
  test('value is literal, not entity-decoded', async () => {
    await expect(focusedField(raw({ value: 'a&amp;b', text: 'other' }))).resolves.toMatchObject({ value: 'a&amp;b' });
  });

  test.each([[{}], [{ text: '' }], [{ value: '', text: '' }], [{ value: null, text: null }]])('%p is empty', async (over) => {
    await expect(focusedField(raw(over))).resolves.toMatchObject({ value: '' });
  });
});
