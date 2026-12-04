'use strict';

const { DeviceBridge, DEFAULT_LONG_PRESS_MS } = require('../../../src/device/bridge');

describe('DeviceBridge', () => {
  test('throws TypeError when call is not a function', () => {
    expect(() => new DeviceBridge({})).toThrow(TypeError);
    expect(() => new DeviceBridge({ call: 'nope' })).toThrow(TypeError);
  });

  describe('listElements', () => {
    test('invokes mobile_list_elements_on_screen and returns normalized agnostic elements', async () => {
      const calls = [];
      const call = async (tool, args) => {
        calls.push([tool, args]);
        return {
          elements: [
            {
              text: 'Login',
              bounds: [0, 0, 100, 50],
              resource_id: 'com.app:id/login',
              type: 'Button',
            },
          ],
        };
      };
      const bridge = new DeviceBridge({ call });
      const els = await bridge.listElements();

      // mobile-mcp 1.0.5 defaults this tool to a line-per-element TEXT format;
      // only format:"json" yields the parseable array (#199).
      expect(calls).toEqual([['mobile_list_elements_on_screen', { format: 'json' }]]);
      expect(els).toHaveLength(1);
      expect(els[0]).toEqual({
        text: 'Login',
        accessibility_label: null,
        bounds: [0, 0, 100, 50],
        center: [50, 25],
        type: 'Button',
      });
      expect(Object.keys(els[0])).not.toContain('resource_id');
    });

    test('tolerates the result being a bare array', async () => {
      const call = async () => [{ text: 'A', bounds: [0, 0, 2, 2] }];
      const bridge = new DeviceBridge({ call });
      const els = await bridge.listElements();
      expect(els).toHaveLength(1);
      expect(els[0].center).toEqual([1, 1]);
    });

    test('rejects (never ok:true with []) when the engine answers in the 1.0.5 text format', async () => {
      const call = async () =>
        'One element per line: @ref Type text= label= name= value= id= at=x,y size=WxH [focused] [selected] [checked] [disabled]\n' +
        '@e1 Button text="Login" at=10,20 size=100x40';
      const bridge = new DeviceBridge({ call });
      await expect(bridge.listElements()).rejects.toThrow(/could not be parsed/i);
    });
  });

  describe('listDevices', () => {
    test('invokes mobile_list_available_devices with {} and returns normalized devices', async () => {
      const calls = [];
      const call = async (tool, args) => {
        calls.push([tool, args]);
        return {
          devices: [
            { id: 'emulator-5554', name: 'Pixel', os: 'android', state: 'running', resource_id: 'leak' },
          ],
        };
      };
      const bridge = new DeviceBridge({ call });
      const devices = await bridge.listDevices();

      expect(calls).toEqual([['mobile_list_available_devices', {}]]);
      expect(devices).toEqual([
        { id: 'emulator-5554', name: 'Pixel', platform: 'android', state: 'running' },
      ]);
      expect(JSON.stringify(devices)).not.toMatch(/resource_id/);
    });

    test('tolerates the result being a bare array', async () => {
      const call = async () => [{ id: 'a' }, { id: 'b' }];
      const bridge = new DeviceBridge({ call });
      const devices = await bridge.listDevices();
      expect(devices.map((d) => d.id)).toEqual(['a', 'b']);
    });
  });

  describe('screenshot', () => {
    test('invokes mobile_save_screenshot with the dest path under the saveTo key', async () => {
      const calls = [];
      const call = async (tool, args) => {
        calls.push([tool, args]);
        return { path: '/tmp/actual.png' };
      };
      const bridge = new DeviceBridge({ call });
      const p = await bridge.screenshot('/tmp/req.png');
      expect(calls).toEqual([['mobile_save_screenshot', { saveTo: '/tmp/req.png' }]]);
      expect(p).toBe('/tmp/actual.png');
    });

    test('falls back to the requested path when result has none', async () => {
      const call = async () => ({});
      const bridge = new DeviceBridge({ call });
      const p = await bridge.screenshot('/tmp/req.png');
      expect(p).toBe('/tmp/req.png');
    });
  });

  describe('tap', () => {
    test('invokes mobile_click_on_screen_at_coordinates with x,y', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.tap({ x: 12, y: 34 });
      expect(calls).toEqual([['mobile_click_on_screen_at_coordinates', { x: 12, y: 34 }]]);
    });
  });

  describe('longPress', () => {
    // #324: the engine's own 500 ms default sits on Flutter's 500 ms
    // kLongPressTimeout, so a press without a duration races the recognizer.
    test('sends DEFAULT_LONG_PRESS_MS when no duration is given (never the engine default)', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.longPress({ x: 12, y: 34 });
      expect(calls).toStrictEqual([['mobile_long_press_on_screen_at_coordinates', { x: 12, y: 34, duration: DEFAULT_LONG_PRESS_MS }]]);
    });

    test('DEFAULT_LONG_PRESS_MS clears the 500 ms platform long-press thresholds with margin', () => {
      expect(DEFAULT_LONG_PRESS_MS).toBe(1000);
    });

    test('forwards duration when provided', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.longPress({ x: 12, y: 34, duration: 1200 });
      expect(calls).toEqual([['mobile_long_press_on_screen_at_coordinates', { x: 12, y: 34, duration: 1200 }]]);
    });
  });

  describe('doubleTap', () => {
    test('invokes mobile_double_tap_on_screen with x,y', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.doubleTap({ x: 12, y: 34 });
      expect(calls).toEqual([['mobile_double_tap_on_screen', { x: 12, y: 34 }]]);
    });
  });

  describe('type', () => {
    test('invokes mobile_type_keys with text and submit=false', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.type('hello');
      expect(calls).toEqual([['mobile_type_keys', { text: 'hello', submit: false }]]);
    });
  });

  describe('swipe', () => {
    // Direction-only swipes send explicit geometry (centre ± 30%) instead of
    // the engine default, which mobile-mcp 1.x changed to a fixed 400px (#199).
    test('direction-only reads the screen size then sends explicit centred geometry', async () => {
      const calls = [];
      const call = async (tool, args) => {
        calls.push([tool, args]);
        if (tool === 'mobile_get_screen_size') return 'Screen size is 1080x2400 pixels';
        return {};
      };
      const bridge = new DeviceBridge({ call });
      await bridge.swipe({ direction: 'up' });
      expect(calls).toEqual([
        ['mobile_get_screen_size', {}],
        ['mobile_swipe_on_screen', { direction: 'up', x: 540, y: 1920, distance: 1440 }],
      ]);
    });

    test('direction-only on a 0x0 screen rejects and sends no swipe', async () => {
      const calls = [];
      const call = async (tool, args) => {
        calls.push([tool, args]);
        if (tool === 'mobile_get_screen_size') return { width: 0, height: 0, scale: 1 };
        return {};
      };
      const bridge = new DeviceBridge({ call });
      await expect(bridge.swipe({ direction: 'left' })).rejects.toThrow(/screen size/i);
      expect(calls.map(([t]) => t)).toEqual(['mobile_get_screen_size']);
    });
  });

  describe('getOrientation', () => {
    test.each([
      ['Current device orientation is portrait', 'portrait'],
      ['Current device orientation is LANDSCAPE', 'landscape'],
    ])('parses %j', async (reply, expected) => {
      const call = jest.fn().mockResolvedValue(reply);
      await expect(new DeviceBridge({ call }).getOrientation()).resolves.toBe(expected);
      expect(call).toHaveBeenCalledWith('mobile_get_orientation', {});
    });

    test('an unreadable reply is an error, never a guess', async () => {
      const call = jest.fn().mockResolvedValue('sideways');
      await expect(new DeviceBridge({ call }).getOrientation()).rejects.toThrow(/orientation/);
    });
  });

  describe('pressButton', () => {
    test('invokes mobile_press_button with the button name', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.pressButton('BACK');
      expect(calls).toEqual([['mobile_press_button', { button: 'BACK' }]]);
    });
  });

  describe('launchApp', () => {
    test('invokes mobile_launch_app with the packageName', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.launchApp('com.example.app');
      expect(calls).toEqual([
        ['mobile_list_available_devices', {}],
        ['mobile_launch_app', { packageName: 'com.example.app' }],
      ]);
    });
  });

  // #326: on an iOS simulator the engine starts its on-device agent lazily, on
  // the first call that needs it, and starting it sends the simulator to the
  // home screen. Launch and terminate do not need the agent, so a launch
  // followed by `elements` used to leave the app in the background. The bridge
  // now makes a cheap call that needs the agent BEFORE the launch: the screen
  // size (0.13s with the agent running, and no dump of the current screen).
  describe('launch on an iOS simulator starts the device agent first (#326)', () => {
    const SIM = { id: 'sim-1', name: 'iPhone 16 Pro', platform: 'ios', type: 'simulator', state: 'online' };
    const EMU = { id: 'emu-1', name: 'Pixel 9', platform: 'android', type: 'emulator', state: 'online' };
    const REAL = { id: 'real-1', name: 'iPhone', platform: 'ios', type: 'real', state: 'online' };
    const WARM_UP = ['mobile_get_screen_size', {}];
    const APP = { packageName: 'com.example.app' };

    function bridgeFor({ devices, device, fail = {} }) {
      const calls = [];
      const call = async (tool, args) => {
        calls.push([tool, args]);
        if (fail[tool]) throw fail[tool];
        if (tool === 'mobile_list_available_devices') return { devices };
        if (tool === 'mobile_get_screen_size') return 'Screen size is 402x874 pixels';
        return { launched: true };
      };
      return { bridge: new DeviceBridge({ call, device }), calls };
    }
    const withoutLookup = (calls) => calls.filter(([tool]) => tool !== 'mobile_list_available_devices');

    test('launchApp reads the screen size before launching', async () => {
      const { bridge, calls } = bridgeFor({ devices: [SIM, EMU], device: 'sim-1' });
      await expect(bridge.launchApp('com.example.app')).resolves.toEqual({ launched: true });
      expect(withoutLookup(calls)).toEqual([WARM_UP, ['mobile_launch_app', APP]]);
    });

    test('restartApp reads the screen size once, before the terminate', async () => {
      const { bridge, calls } = bridgeFor({ devices: [SIM], device: null });
      await bridge.restartApp('com.example.app');
      expect(withoutLookup(calls)).toEqual([
        WARM_UP,
        ['mobile_terminate_app', APP],
        ['mobile_launch_app', APP],
      ]);
    });

    test.each([
      ['an Android emulator', EMU],
      ['a real iOS device', REAL],
    ])('%s gets no warm-up call', async (_name, target) => {
      const { bridge, calls } = bridgeFor({ devices: [SIM, EMU, REAL], device: target.id });
      await bridge.restartApp('com.example.app');
      expect(withoutLookup(calls)).toEqual([
        ['mobile_terminate_app', APP],
        ['mobile_launch_app', APP],
      ]);
    });

    test('a failing warm-up does not stop the launch', async () => {
      const { bridge, calls } = bridgeFor({
        devices: [SIM],
        device: 'sim-1',
        fail: { mobile_get_screen_size: new Error('agent did not start') },
      });
      await expect(bridge.launchApp('com.example.app')).resolves.toEqual({ launched: true });
      expect(withoutLookup(calls).map(([tool]) => tool)).toEqual(['mobile_get_screen_size', 'mobile_launch_app']);
    });

    test('a failing device lookup does not stop the launch', async () => {
      const { bridge, calls } = bridgeFor({
        devices: [SIM],
        device: 'sim-1',
        fail: { mobile_list_available_devices: new Error('engine busy') },
      });
      await expect(bridge.restartApp('com.example.app')).resolves.toEqual({ launched: true });
      expect(withoutLookup(calls).map(([tool]) => tool)).toEqual([
        'mobile_terminate_app',
        'mobile_launch_app',
      ]);
    });
  });

  describe('getForegroundApp', () => {
    const bridgeAnswering = (reply) => new DeviceBridge({ call: async () => reply });

    test('invokes mobile_get_foreground_app', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return 'Foreground app: Shop (com.example.app)'; };
      await new DeviceBridge({ call }).getForegroundApp();
      expect(calls).toEqual([['mobile_get_foreground_app', {}]]);
    });

    test.each([
      ['Foreground app: Sample Shop (com.example.app), activity: FlutterViewController', 'com.example.app'],
      ['Foreground app: SpringBoard (com.apple.springboard), activity: _SBAlertController', 'com.apple.springboard'],
      ['Foreground app: Shop (beta) (com.example.app)', 'com.example.app'],
      ['Foreground app: com.example.app (com.example.app), activity: com.example.app.MainActivity', 'com.example.app'],
    ])('%s -> %s', async (reply, id) => {
      await expect(bridgeAnswering(reply).getForegroundApp()).resolves.toBe(id);
    });

    test.each([['ok'], [''], [null], [{ packageName: 'com.example.app' }]])(
      'an unreadable reply (%p) is an error, never a guess',
      async (reply) => {
        await expect(bridgeAnswering(reply).getForegroundApp()).rejects.toThrow(/Could not read the foreground app/);
      }
    );
  });

  describe('terminateApp', () => {
    test('invokes mobile_terminate_app with exactly the packageName', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.terminateApp('com.example.app');
      expect(calls).toEqual([['mobile_terminate_app', { packageName: 'com.example.app' }]]);
    });
  });

  describe('restartApp', () => {
    const SIMCTL_NOT_RUNNING =
      'failed to terminate app on device X: failed to execute xcrun simctl command: exit status 3\n';

    test('terminates then launches, in that order', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.restartApp('com.example.app');
      expect(calls).toEqual([
        ['mobile_list_available_devices', {}],
        ['mobile_terminate_app', { packageName: 'com.example.app' }],
        ['mobile_launch_app', { packageName: 'com.example.app' }],
      ]);
    });

    test('an app that is not running is still launched', async () => {
      const calls = [];
      const call = async (tool) => {
        calls.push(tool);
        if (tool === 'mobile_terminate_app') throw new Error(SIMCTL_NOT_RUNNING);
        return { launched: true };
      };
      const bridge = new DeviceBridge({ call });
      await expect(bridge.restartApp('com.example.app')).resolves.toEqual({ launched: true });
      expect(calls).toEqual(['mobile_list_available_devices', 'mobile_terminate_app', 'mobile_launch_app']);
    });

    test('any other terminate failure rejects with a --resume hint and never launches', async () => {
      const calls = [];
      const call = async (tool) => {
        calls.push(tool);
        if (tool === 'mobile_terminate_app') throw new Error('device offline');
        return {};
      };
      const bridge = new DeviceBridge({ call });
      const err = await bridge.restartApp('com.example.app').catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toBe('device offline');
      expect(err.hint).toMatch(/--resume/);
      expect(calls).toEqual(['mobile_list_available_devices', 'mobile_terminate_app']);
    });

    test('an existing hint on the terminate error is kept', async () => {
      const call = async () => {
        const e = new Error('boom');
        e.hint = 'original hint';
        throw e;
      };
      const bridge = new DeviceBridge({ call });
      const err = await bridge.restartApp('com.example.app').catch((e) => e);
      expect(err.hint).toBe('original hint');
    });

    test('a launch failure after a successful terminate propagates', async () => {
      const call = async (tool) => {
        if (tool === 'mobile_launch_app') throw new Error('not installed');
        return {};
      };
      const bridge = new DeviceBridge({ call });
      await expect(bridge.restartApp('com.example.app')).rejects.toThrow('not installed');
    });
  });

  describe('installApp', () => {
    test('invokes mobile_install_app with the artifact path', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.installApp('/tmp/app.apk');
      expect(calls).toEqual([['mobile_install_app', { path: '/tmp/app.apk' }]]);
    });
  });

  describe('uninstallApp', () => {
    test('invokes mobile_uninstall_app with the packageName', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.uninstallApp('com.example.app');
      expect(calls).toEqual([['mobile_uninstall_app', { packageName: 'com.example.app' }]]);
    });
  });

  describe('openUrl', () => {
    test('invokes mobile_open_url with the url', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.openUrl('https://example.com');
      expect(calls).toEqual([['mobile_open_url', { url: 'https://example.com' }]]);
    });
  });

  describe('setOrientation', () => {
    test('invokes mobile_set_orientation with the orientation', async () => {
      const calls = [];
      const call = async (tool, args) => { calls.push([tool, args]); return {}; };
      const bridge = new DeviceBridge({ call });
      await bridge.setOrientation('landscape');
      expect(calls).toEqual([['mobile_set_orientation', { orientation: 'landscape' }]]);
    });
  });
});

describe('getPlatform', () => {
  test('returns the lowercased platform of the single connected device', async () => {
    const call = async (tool) => {
      if (tool === 'mobile_list_available_devices') {
        return [{ id: 'emu-5554', name: 'Pixel', os: 'android', state: 'booted' }];
      }
      return {};
    };
    const bridge = new DeviceBridge({ call });
    expect(await bridge.getPlatform()).toBe('android');
  });

  test('matches the pinned device id when several are connected', async () => {
    const call = async (tool) => {
      if (tool === 'mobile_list_available_devices') {
        return [
          { id: 'emu-5554', os: 'android' },
          { id: 'sim-iphone', os: 'ios' },
        ];
      }
      return {};
    };
    const bridge = new DeviceBridge({ call, device: 'sim-iphone' });
    expect(await bridge.getPlatform()).toBe('ios');
  });

  test('a device the engine does not list fails with the platform_unknown code', async () => {
    const call = async (tool) => (tool === 'mobile_list_available_devices' ? [{ id: 'emu-5554', os: 'android' }] : {});
    const bridge = new DeviceBridge({ call, device: 'gone' });
    await expect(bridge.getPlatform()).rejects.toMatchObject({ code: 'platform_unknown' });
  });
});

describe('getDeviceInfo (#389)', () => {
  const listing = (devices) => {
    const calls = [];
    const call = async (tool) => {
      calls.push(tool);
      return devices;
    };
    return { calls, call };
  };

  test('returns the current device record, platform lower-cased, from one device-list call', async () => {
    const { calls, call } = listing([
      { id: 'sim-1', name: 'iPhone 15', platform: 'iOS', type: 'simulator', version: '17.0', state: 'online', model: 'm' },
      { id: 'emu-1', platform: 'android' },
    ]);
    const bridge = new DeviceBridge({ call, device: 'sim-1' });
    expect(await bridge.getDeviceInfo()).toEqual({
      id: 'sim-1', name: 'iPhone 15', platform: 'ios', type: 'simulator', version: '17.0', state: 'online', model: 'm',
    });
    expect(calls).toEqual(['mobile_list_available_devices']);
  });

  test.each([
    ['is not listed', [{ id: 'other', os: 'android' }]],
    ['has no platform', [{ id: 'sim-1', name: 'n', version: '17.0' }]],
  ])('a device that %s fails with the platform_unknown code', async (_label, devices) => {
    const bridge = new DeviceBridge({ call: listing(devices).call, device: 'sim-1' });
    await expect(bridge.getDeviceInfo()).rejects.toMatchObject({ code: 'platform_unknown' });
    await expect(bridge.getPlatform()).rejects.toMatchObject({ code: 'platform_unknown' });
  });

  test('getPlatform reads the same record', async () => {
    const bridge = new DeviceBridge({ call: async () => [] });
    bridge.getDeviceInfo = async () => ({ platform: 'ios' });
    expect(await bridge.getPlatform()).toBe('ios');
  });
});

describe('getScreenSize', () => {
  test('parses mobile-mcp\'s real "Screen size is WxH pixels" string', async () => {
    const call = async (tool) => {
      // This is the shape mobile-mcp returns (0.0.55 server.js:296; 1.0.5 and
      // 1.0.13 unchanged — real captures in contract-1.0.13.test.js).
      if (tool === 'mobile_get_screen_size') return 'Screen size is 1080x1920 pixels';
      return {};
    };
    const bridge = new DeviceBridge({ call });
    expect(await bridge.getScreenSize()).toEqual({ width: 1080, height: 1920 });
  });

  test('also accepts a structured {width,height} shape', async () => {
    const call = async (tool) => {
      if (tool === 'mobile_get_screen_size') return { width: 1080, height: 1920 };
      return {};
    };
    const bridge = new DeviceBridge({ call });
    expect(await bridge.getScreenSize()).toEqual({ width: 1080, height: 1920 });
  });

  test('hard-fails (never NaN) when the size is unreadable', async () => {
    const call = async () => 'no dimensions here';
    const bridge = new DeviceBridge({ call });
    await expect(bridge.getScreenSize()).rejects.toThrow(/screen size/i);
  });

  // mobile-mcp 1.0.5's mobilecli path returns {width:0,height:0,scale:1} when
  // the size is unknown instead of throwing (#199).
  test.each([
    ['structured all-zero', { width: 0, height: 0, scale: 1.0 }],
    ['structured zero height', { width: 1080, height: 0 }],
    ['structured negative', { width: -1, height: 1920 }],
    ['structured non-numeric', { width: 'abc', height: 1920 }],
    ['string 0x0', 'Screen size is 0x0 pixels'],
    ['string zero width', 'Screen size is 0x1920 pixels'],
  ])('hard-fails on a non-positive size (%s)', async (_label, value) => {
    const bridge = new DeviceBridge({ call: async () => value });
    const err = await bridge.getScreenSize().then(() => null, (e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/screen size/i);
    expect(err.hint).toMatch(/device or simulator is connected/i);
  });
});

describe('swipe with coordinates', () => {
  test('forwards explicit x/y/distance untouched and never reads the screen size', async () => {
    const calls = [];
    const call = async (tool, args) => { calls.push([tool, args]); return {}; };
    const bridge = new DeviceBridge({ call });
    await bridge.swipe({ direction: 'right', x: 1, y: 960, distance: 648 });
    expect(calls).toEqual([['mobile_swipe_on_screen', { direction: 'right', x: 1, y: 960, distance: 648 }]]);
  });

  test('partial explicit geometry passes through as given, absent keys omitted', async () => {
    const calls = [];
    const call = async (tool, args) => { calls.push([tool, args]); return {}; };
    const bridge = new DeviceBridge({ call });
    await bridge.swipe({ direction: 'down', x: 10, y: 20 });
    expect(calls).toEqual([['mobile_swipe_on_screen', { direction: 'down', x: 10, y: 20 }]]);
  });
});

describe('crash primitives', () => {
  it('lists crashes through mobile_list_crashes and returns the normalized model', async () => {
    const calls = [];
    const bridge = new DeviceBridge({
      call: async (tool, args) => {
        calls.push([tool, args]);
        return [{ id: 'r1', processName: 'com.acme.app', timestamp: '2026-09-05T10:00:00Z' }];
      },
    });
    await expect(bridge.listCrashes()).resolves.toEqual([
      { id: 'r1', process: 'com.acme.app', timestamp: '2026-09-05T10:00:00Z' },
    ]);
    // No `device` argument: src/device/tool-args.js injects the resolved id into
    // every call except discovery, exactly as it does for tap/listElements.
    expect(calls).toEqual([['mobile_list_crashes', {}]]);
  });

  it('fetches one report through mobile_get_crash and returns it as text', async () => {
    const calls = [];
    const bridge = new DeviceBridge({
      call: async (tool, args) => {
        calls.push([tool, args]);
        return 'FATAL EXCEPTION: main\n\tat com.acme.Login.onClick(Login.java:42)';
      },
    });
    await expect(bridge.getCrash('r1')).resolves.toContain('FATAL EXCEPTION');
    expect(calls).toEqual([['mobile_get_crash', { id: 'r1' }]]);
  });

  it('stringifies a non-string report body rather than returning an object', async () => {
    const bridge = new DeviceBridge({ call: async () => ({ content: 'boom' }) });
    await expect(bridge.getCrash('r1')).resolves.toBe('boom');
  });

  it('propagates an engine failure rather than reporting an empty list', async () => {
    // "mobilecli is not available" must NOT launder into `ok: true, []`. See
    // "The absent-versus-empty problem".
    const bridge = new DeviceBridge({
      call: async () => {
        throw new Error('mobilecli is not available or not working properly');
      },
    });
    await expect(bridge.listCrashes()).rejects.toThrow(/mobilecli is not available/);
  });
});

// mobilecli#539: on a macOS 27 host an iOS simulator's crash list is `[]` even
// right after a crash, so an EMPTY list there is not evidence of no crash. Only
// that one combination must refuse; positive evidence and every other device
// keep today's behaviour, and the device lookup is paid only on an empty list.
describe('listCrashes: an empty iOS-simulator list is not evidence (mobilecli#539)', () => {
  const SIM = { id: 'sim-1', name: 'iPhone 15', platform: 'ios', type: 'simulator', state: 'online' };
  const REAL_IOS = { id: 'ios-real', name: 'iPhone', platform: 'ios', type: 'real', state: 'online' };
  const EMU = { id: 'Pixel_9_Pro', name: 'Pixel 9 Pro', platform: 'android', type: 'emulator', state: 'online' };

  function bridgeFor({ crashes, devices, device = null, devicesThrow = null }) {
    const calls = [];
    const call = async (tool) => {
      calls.push(tool);
      if (tool === 'mobile_list_crashes') return crashes;
      if (tool === 'mobile_list_available_devices') {
        if (devicesThrow) throw devicesThrow;
        return { devices };
      }
      throw new Error(`unexpected tool ${tool}`);
    };
    return { bridge: new DeviceBridge({ call, device }), calls };
  }

  it('rejects with a hint when an iOS simulator reports no crashes', async () => {
    const { bridge } = bridgeFor({ crashes: [], devices: [SIM, EMU], device: 'sim-1' });
    const err = await bridge.listCrashes().then(
      () => null,
      (e) => e
    );
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/iOS simulator/);
    expect(err.hint).toContain('mobilecli/issues/539');
  });

  it('rejects with the typed CrashListUnverifiableError, so callers can tell it from a broken engine', async () => {
    const { CrashListUnverifiableError } = require('../../../src/device/crash-model');
    const { bridge } = bridgeFor({ crashes: [], devices: [SIM], device: 'sim-1' });
    const err = await bridge.listCrashes().then(
      () => null,
      (e) => e
    );
    expect(err).toBeInstanceOf(CrashListUnverifiableError);
    expect(err.code).toBe('crash_list_unverifiable');
    expect(err.kind).toBe('device');
  });

  it('resolves the single connected simulator when nothing is pinned', async () => {
    const { bridge } = bridgeFor({ crashes: [], devices: [SIM] });
    await expect(bridge.listCrashes()).rejects.toThrow(/iOS simulator/);
  });

  it('returns a non-empty iOS-simulator list without looking the device up', async () => {
    const report = { id: 'r1', processName: 'Preferences', timestamp: '2026-10-25T10:00:00Z' };
    const { bridge, calls } = bridgeFor({ crashes: [report], devices: [SIM], device: 'sim-1' });
    await expect(bridge.listCrashes()).resolves.toEqual([
      { id: 'r1', process: 'Preferences', timestamp: '2026-10-25T10:00:00Z' },
    ]);
    expect(calls).toEqual(['mobile_list_crashes']);
  });

  it('returns [] for an Android emulator with no crashes', async () => {
    const { bridge } = bridgeFor({ crashes: [], devices: [SIM, EMU], device: 'Pixel_9_Pro' });
    await expect(bridge.listCrashes()).resolves.toEqual([]);
  });

  it('returns [] for a real iOS device with no crashes', async () => {
    const { bridge } = bridgeFor({ crashes: [], devices: [REAL_IOS, SIM], device: 'ios-real' });
    await expect(bridge.listCrashes()).resolves.toEqual([]);
  });

  it('propagates a failing device lookup — that is "could not check", not "none"', async () => {
    const { bridge } = bridgeFor({ crashes: [], devicesThrow: new Error('device list failed') });
    await expect(bridge.listCrashes()).rejects.toThrow('device list failed');
  });

  it('rejects when the pinned device is absent from the list — an unmatched device is "could not check"', async () => {
    const { bridge } = bridgeFor({ crashes: [], devices: [EMU], device: 'sim-gone' });
    await expect(bridge.listCrashes()).rejects.toThrow('Cannot determine the platform of device "sim-gone".');
  });
});

// #423: under the legacy engine an Android emulator is named by its adb serial
// (`emulator-5554`), but the engine's crash tools shell out to mobilecli, which
// names it by AVD name — so they fail with `device not found: <serial>`. That
// is an engine limitation, not a broken engine: it becomes the typed
// CrashListUnavailableError. Any other error, including mobile-mcp's own
// `Device "X" not found`, is rethrown unchanged.
describe('crash tools on an engine that cannot find the device (#423)', () => {
  const fs = require('fs');
  const path = require('path');
  const { parseToolResult } = require('../../../src/device/mobile-mcp-client');
  const { CrashListUnavailableError, CrashListUnverifiableError } = require('../../../src/device/crash-model');

  // ASSUMPTION pending a real-device capture: the `Command failed:` line is
  // execFileSync's real shape, but mobilecli's exact JSON wrapper around
  // `device not found: emulator-5554` is hand-written. The orchestrator will
  // replace the fixture with captured text; the narrow match on
  // `device not found` must keep passing against it.
  const LEGACY_CRASH_ERROR = fs.readFileSync(
    path.join(__dirname, '../../fixtures/device/mobile-mcp-1.0.13/android-legacy.crashes-error.txt'),
    'utf8'
  );

  // What makeCall does with mobile-mcp's real-exception result: the server
  // wraps it as `Error: <message>` with isError, and parseToolResult throws it.
  const engineThrows = (text) => () =>
    parseToolResult({ content: [{ type: 'text', text }], isError: true });

  const failingBridge = (text, engine = 'legacy') =>
    new DeviceBridge({ device: 'emulator-5554', engine, call: async () => engineThrows(text)() });

  const caught = (p) => p.then(() => null, (e) => e);

  it('listCrashes maps mobilecli\'s `device not found` to CrashListUnavailableError', async () => {
    const err = await caught(failingBridge(`Error: ${LEGACY_CRASH_ERROR}`).listCrashes());
    expect(err).toBeInstanceOf(CrashListUnavailableError);
    expect(err.kind).toBe('device');
    expect(err.code).toBe('crash_list_unavailable');
    expect(err.name).toBe('CrashListUnavailableError');
    expect(err.deviceId).toBe('emulator-5554');
    expect(err.cause).toContain('device not found: emulator-5554');
    expect(err.hint).toContain('mauto config set engine mobilecli');
    expect(err.hint).toMatch(/legacy engine/);
    expect(err.hint).toMatch(/unknown/);
    expect(err.hint).toContain('MOBILEMCP_LEGACY_ROBOT');
    expect(err.hint).not.toMatch(/mobile_/);
  });

  it('getCrash maps the same failure to CrashListUnavailableError', async () => {
    const text = `Error: ${LEGACY_CRASH_ERROR.replace('crashes list', 'crashes get r1')}`;
    const err = await caught(failingBridge(text).getCrash('r1'));
    expect(err).toBeInstanceOf(CrashListUnavailableError);
    expect(err.kind).toBe('device');
  });

  // On the default engine (or one not known) the same text means the device
  // really went away (an emulator killed mid-run): a real failure, never the
  // legacy limitation, so it is rethrown untouched and still warns.
  for (const engine of ['mobilecli', null]) {
    it(`rethrows \`device not found\` unchanged when the engine is ${engine}`, async () => {
      for (const op of [(b) => b.listCrashes(), (b) => b.getCrash('r1')]) {
        const original = new Error(LEGACY_CRASH_ERROR);
        const bridge = new DeviceBridge({ device: 'emulator-5554', engine, call: async () => { throw original; } });
        await expect(op(bridge)).rejects.toBe(original);
      }
    });
  }

  it('defaults to an unknown engine, which never maps', async () => {
    const original = new Error(LEGACY_CRASH_ERROR);
    const bridge = new DeviceBridge({ device: 'emulator-5554', call: async () => { throw original; } });
    expect(bridge.engine).toBeNull();
    await expect(bridge.listCrashes()).rejects.toBe(original);
  });

  it('rethrows mobile-mcp\'s own `Device "X" not found` unchanged', async () => {
    const text =
      'Device "emulator-5554" not found. Use the mobile_list_available_devices tool to see available devices.. Please fix the issue and try again.';
    for (const op of [(b) => b.listCrashes(), (b) => b.getCrash('r1')]) {
      const err = await caught(op(failingBridge(text)));
      expect(err).not.toBeInstanceOf(CrashListUnavailableError);
      expect(err.message).toBe(text);
    }
  });

  it('rethrows an unrelated engine error unchanged', async () => {
    const original = new Error('mobilecli is not available or not working properly');
    for (const op of [(b) => b.listCrashes(), (b) => b.getCrash('r1')]) {
      const bridge = new DeviceBridge({ call: async () => { throw original; } });
      await expect(op(bridge)).rejects.toBe(original);
    }
  });

  it('keeps the iOS-simulator empty-list guard (mobilecli#539)', async () => {
    const bridge = new DeviceBridge({
      device: 'sim-1',
      call: async (tool) =>
        tool === 'mobile_list_crashes'
          ? []
          : { devices: [{ id: 'sim-1', name: 'iPhone 15', platform: 'ios', type: 'simulator', state: 'online' }] },
    });
    await expect(bridge.listCrashes()).rejects.toBeInstanceOf(CrashListUnverifiableError);
  });
});
