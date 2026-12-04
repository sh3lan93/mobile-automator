'use strict';

const {
  AndroidResolver,
  IOSResolver,
  SemanticResolutionError,
  oneShotWait,
} = require('../../../../src/device/semantic-press/resolver');

function fakeBridge(overrides = {}) {
  const calls = [];
  const bridge = {
    calls,
    pressButton: async (b) => { calls.push(['pressButton', b]); },
    tap: async (xy) => { calls.push(['tap', xy]); },
    swipe: async (a) => { calls.push(['swipe', a]); },
    listElements: async () => overrides.elements || [],
    getScreenSize: async () => overrides.size || { width: 1080, height: 1920 },
  };
  return bridge;
}

describe('AndroidResolver', () => {
  test('press_back presses the BACK button', async () => {
    const b = fakeBridge();
    const r = await new AndroidResolver(b).pressBack();
    expect(r).toEqual({ mechanism: 'button:BACK', verified: false });
    expect(b.calls).toEqual([['pressButton', 'BACK']]);
  });

  test('dismiss_keyboard presses BACK', async () => {
    const b = fakeBridge();
    const r = await new AndroidResolver(b).dismissKeyboard();
    expect(r).toEqual({ mechanism: 'button:BACK', verified: false });
    expect(b.calls).toEqual([['pressButton', 'BACK']]);
  });

  test('grant_permission taps the Allow affordance center', async () => {
    const b = fakeBridge({ elements: [{ text: 'Allow', center: [500, 1500] }] });
    const r = await new AndroidResolver(b).grantPermission();
    expect(r).toEqual({ mechanism: 'tap:Allow', verified: false });
    expect(b.calls).toEqual([['tap', { x: 500, y: 1500 }]]);
  });

  test('deny_permission hard-fails when no deny affordance is present', async () => {
    const b = fakeBridge({ elements: [{ text: 'Allow', center: [1, 2] }] });
    await expect(new AndroidResolver(b).denyPermission()).rejects.toThrow(SemanticResolutionError);
  });
});

describe('IOSResolver', () => {
  test('press_back edge-swipes right from the left edge at mid-height', async () => {
    const b = fakeBridge({ size: { width: 1000, height: 2000 } });
    const r = await new IOSResolver(b).pressBack();
    expect(r).toEqual({ mechanism: 'edge_swipe', verified: false });
    expect(b.calls).toEqual([['swipe', { direction: 'right', x: 1, y: 1000, distance: 600 }]]);
  });

  test('press_back hard-fails (no swipe) when the screen size is unreadable', async () => {
    const b = fakeBridge({ size: { width: NaN, height: NaN } });
    await expect(new IOSResolver(b).pressBack()).rejects.toThrow(SemanticResolutionError);
    expect(b.calls).toEqual([]); // never emit a degenerate no-op swipe
  });

  // dismiss_keyboard (#439). The screens are real captures from an iPhone 17 Pro
  // simulator (iOS 26.5, mobile-mcp 1.0.21), read through the real parser and
  // DeviceBridge: a native app lists its keyboard as `Key` elements, a Flutter
  // app lists nothing of it.
  describe('dismiss_keyboard', () => {
    const fs = require('fs');
    const path = require('path');
    const { parseToolResult } = require('../../../../src/device/mobile-mcp-client');
    const { DeviceBridge } = require('../../../../src/device/bridge');
    const { makeFakeClock } = require('../../../helpers/fake-bridge');

    const FX = path.join(__dirname, '../../../fixtures/device/keyboard-1.0.21');
    const captured = (name) => parseToolResult({
      content: [{ type: 'text', text: fs.readFileSync(path.join(FX, `ios-sim.${name}.txt`), 'utf8') }],
    });

    // An engine that answers one captured screen per element read (the last
    // one repeats) and logs every tool call.
    function engineOver(...screens) {
      const calls = [];
      let reads = 0;
      const call = async (tool, args) => {
        calls.push([tool, args]);
        if (tool !== 'mobile_list_elements_on_screen') return {};
        reads += 1;
        return captured(screens[Math.min(reads, screens.length) - 1]);
      };
      const tools = () => calls.map(([t]) => t);
      return { calls, tools, resolver: new IOSResolver(new DeviceBridge({ call }), oneShotWait(makeFakeClock())) };
    }
    const READ = 'mobile_list_elements_on_screen';
    const PRESS = 'mobile_press_button';

    test('native keyboard listed, gone after ENTER: verified', async () => {
      const { calls, tools, resolver } = engineOver('uikit-keyboard-up', 'uikit-keyboard-gone');
      await expect(resolver.dismissKeyboard()).resolves.toEqual({ mechanism: 'button:ENTER', verified: true });
      expect(tools()).toEqual([READ, PRESS, READ]);
      expect(calls[1][1]).toMatchObject({ button: 'ENTER' });
    });

    test('native keyboard still listed after ENTER: a device error, not a success', async () => {
      const { tools, resolver } = engineOver('uikit-keyboard-up');
      const err = await resolver.dismissKeyboard().catch((e) => e);
      expect(err).toBeInstanceOf(SemanticResolutionError);
      expect(err.kind).toBe('device');
      expect(err.message).toMatch(/keyboard is still on screen/);
      expect(err.hint).toMatch(/new line/);
      expect(tools().filter((t) => t === PRESS)).toHaveLength(1);
    });

    test('a keyboard that takes a moment to leave is waited for', async () => {
      const { tools, resolver } = engineOver('uikit-keyboard-up', 'uikit-keyboard-up', 'uikit-keyboard-gone');
      await expect(resolver.dismissKeyboard()).resolves.toEqual({ mechanism: 'button:ENTER', verified: true });
      expect(tools()).toEqual([READ, PRESS, READ, READ]);
    });

    test("the app's own Search button is never tapped", async () => {
      const { tools, resolver } = engineOver('uikit-keyboard-up', 'uikit-keyboard-gone');
      await resolver.dismissKeyboard();
      expect(tools().filter((t) => t !== READ && t !== PRESS)).toEqual([]);
    });

    test.each(['flutter-keyboard-up', 'flutter-keyboard-gone'])(
      '%s lists no keys: ENTER is pressed, not verified, one element read',
      async (screen) => {
        const { tools, resolver } = engineOver(screen);
        await expect(resolver.dismissKeyboard()).resolves.toEqual({ mechanism: 'button:ENTER', verified: false });
        expect(tools()).toEqual([READ, PRESS]);
      }
    );
  });

  // Through a real DeviceBridge (fake engine `call`).
  describe('through a real DeviceBridge', () => {
    const { DeviceBridge } = require('../../../../src/device/bridge');

    function engine() {
      const calls = [];
      const call = async (tool, args) => {
        calls.push([tool, args]);
        if (tool === 'mobile_get_screen_size') return 'Screen size is 1179x2556 pixels';
        if (tool === 'mobile_list_elements_on_screen') return [];
        return {};
      };
      return { calls, bridge: new DeviceBridge({ call }) };
    }

    test('press_back edge-swipe is forwarded byte-for-byte, one screen-size read', async () => {
      const { calls, bridge } = engine();
      await new IOSResolver(bridge).pressBack();
      expect(calls).toEqual([
        ['mobile_get_screen_size', {}],
        ['mobile_swipe_on_screen', { direction: 'right', x: 1, y: 1278, distance: 707 }],
      ]);
    });
  });

  test('grant_permission accepts an iOS-specific label', async () => {
    const b = fakeBridge({ elements: [{ accessibility_label: 'Allow While Using App', center: [400, 1600] }] });
    const r = await new IOSResolver(b).grantPermission();
    expect(r).toEqual({ mechanism: 'tap:Allow While Using App', verified: false });
    expect(b.calls).toEqual([['tap', { x: 400, y: 1600 }]]);
  });
});
