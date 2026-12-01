'use strict';
const { makeCall, parseToolResult } = require('../../../src/device/mobile-mcp-client');
const { DeviceResolutionError } = require('../../../src/device/device-resolver');

function rawWith(devices) {
  const calls = [];
  const rawCall = jest.fn(async (tool, args) => {
    calls.push({ tool, args });
    if (tool === 'mobile_list_available_devices') return devices;  // parsed already
    return `ok:${tool}`;
  });
  return { rawCall, calls };
}

describe('makeCall device threading', () => {
  test('injects an explicit device into action tool calls', async () => {
    const { rawCall, calls } = rawWith([]);
    const { call } = makeCall({ rawCall, device: 'emulator-5554' });
    await call('mobile_click_on_screen_at_coordinates', { x: 1, y: 2 });
    expect(calls[0]).toEqual({ tool: 'mobile_click_on_screen_at_coordinates', args: { x: 1, y: 2, device: 'emulator-5554' } });
  });

  test('auto-discovers the single device when none was pinned, and caches it', async () => {
    const { rawCall, calls } = rawWith([{ id: 'emulator-5554', name: 'Pixel' }]);
    const { call } = makeCall({ rawCall, device: null });
    await call('mobile_type_keys', { text: 'a' });
    await call('mobile_swipe_on_screen', { direction: 'up' });
    // one discovery call + two action calls, all actions carry the resolved device
    const discovery = calls.filter((c) => c.tool === 'mobile_list_available_devices');
    expect(discovery).toHaveLength(1);
    expect(calls.find((c) => c.tool === 'mobile_type_keys').args.device).toBe('emulator-5554');
    expect(calls.find((c) => c.tool === 'mobile_swipe_on_screen').args.device).toBe('emulator-5554');
  });

  test('mobile_list_available_devices itself never carries a device arg', async () => {
    const { rawCall, calls } = rawWith([{ id: 'd1' }]);
    const { call } = makeCall({ rawCall, device: null });
    await call('mobile_list_available_devices', {});
    expect(calls[0].args).toEqual({});
  });

  test('throws DeviceResolutionError when discovery finds no device', async () => {
    const { rawCall } = rawWith([]);
    const { call } = makeCall({ rawCall, device: null });
    await expect(call('mobile_save_screenshot', { path: '/tmp/x.png' })).rejects.toBeInstanceOf(DeviceResolutionError);
  });

  test('concurrent action calls trigger only one discovery', async () => {
    const { rawCall, calls } = rawWith([{ id: 'emulator-5554' }]);
    const { call } = makeCall({ rawCall, device: null });
    await Promise.all([
      call('mobile_type_keys', { text: 'a' }),
      call('mobile_swipe_on_screen', { direction: 'up' }),
    ]);
    expect(calls.filter((c) => c.tool === 'mobile_list_available_devices')).toHaveLength(1);
  });
});

describe('makeCall stale auto-resolved device re-resolution', () => {
  test('re-resolves and retries once when the auto-resolved device goes stale', async () => {
    const calls = [];
    const rawCall = jest.fn(async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'mobile_list_available_devices') {
        const n = calls.filter((c) => c.tool === 'mobile_list_available_devices').length;
        return n === 1 ? [{ id: 'A' }] : [{ id: 'B' }];
      }
      if (tool === 'tap') {
        const n = calls.filter((c) => c.tool === 'tap').length;
        if (n === 1) throw new Error('Device "A" not found');
        return { ok: true };
      }
      return `ok:${tool}`;
    });
    const { call } = makeCall({ rawCall, device: null });
    await expect(call('tap', {})).resolves.toEqual({ ok: true });
    const taps = calls.filter((c) => c.tool === 'tap');
    expect(taps).toHaveLength(2);
    expect(taps[0].args.device).toBe('A');
    expect(taps[1].args.device).toBe('B');
    expect(calls.filter((c) => c.tool === 'mobile_list_available_devices')).toHaveLength(2);
  });

  test('never re-resolves when the device was pinned', async () => {
    const calls = [];
    const rawCall = jest.fn(async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'mobile_list_available_devices') return [{ id: 'B' }];
      throw new Error('Device "A" not found');
    });
    const { call } = makeCall({ rawCall, device: 'A' });
    await expect(call('tap', {})).rejects.toThrow(/Device "A" not found/);
    expect(calls.filter((c) => c.tool === 'tap')).toHaveLength(1);
    expect(calls.filter((c) => c.tool === 'mobile_list_available_devices')).toHaveLength(0);
  });

  test('retries at most once even when re-resolution returns the same stale device', async () => {
    const calls = [];
    const rawCall = jest.fn(async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'mobile_list_available_devices') return [{ id: 'A' }];
      throw new Error('Device "A" not found');
    });
    const { call } = makeCall({ rawCall, device: null });
    await expect(call('tap', {})).rejects.toThrow(/Device "A" not found/);
    expect(calls.filter((c) => c.tool === 'tap')).toHaveLength(2);
    expect(calls.filter((c) => c.tool === 'mobile_list_available_devices')).toHaveLength(2);
  });

  test('does not bust the cache for a non-device error', async () => {
    const calls = [];
    const rawCall = jest.fn(async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'mobile_list_available_devices') return [{ id: 'A' }];
      throw new Error('element not found');
    });
    const { call } = makeCall({ rawCall, device: null });
    await expect(call('tap', {})).rejects.toThrow('element not found');
    expect(calls.filter((c) => c.tool === 'tap')).toHaveLength(1);
    expect(calls.filter((c) => c.tool === 'mobile_list_available_devices')).toHaveLength(1);
  });

  test('does not cache a failed discovery', async () => {
    const calls = [];
    const rawCall = jest.fn(async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'mobile_list_available_devices') throw new Error('bridge down');
      return `ok:${tool}`;
    });
    const { call } = makeCall({ rawCall, device: null });
    await expect(call('tap', {})).rejects.toThrow('bridge down');
    await expect(call('tap', {})).rejects.toThrow('bridge down');
    expect(calls.filter((c) => c.tool === 'mobile_list_available_devices')).toHaveLength(2);
  });
});

// #396: a call may name its own device, which is how an unpinned daemon serves a
// verb that names one.
describe('makeCall with a device named per call', () => {
  const tapped = (calls) => calls.filter((c) => c.tool === 'tap').map((c) => c.args.device);
  const listed = (calls) => calls.filter((c) => c.tool === 'mobile_list_available_devices');

  test('an unpinned connection drives the named device without listing', async () => {
    const { rawCall, calls } = rawWith([{ id: 'A' }, { id: 'B' }]);
    const { call } = makeCall({ rawCall });
    await call('tap', { x: 1, device: 'A' });
    await call('tap', { x: 1, device: 'B' });
    await call('tap', { x: 1, device: 'A' });
    expect(tapped(calls)).toEqual(['A', 'B', 'A']);
    expect(listed(calls)).toHaveLength(0);
  });

  test('a named call does not become the auto-resolved device', async () => {
    const { rawCall, calls } = rawWith([{ id: 'A' }]);
    const { call } = makeCall({ rawCall });
    await call('tap', { device: 'B' });
    await call('tap', {});
    await call('tap', { device: 'B' });
    expect(tapped(calls)).toEqual(['B', 'A', 'B']);
  });

  test('a named device that is gone fails: it is never re-resolved', async () => {
    const calls = [];
    const rawCall = async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'mobile_list_available_devices') return [{ id: 'A' }];
      throw new Error(`Device "${args.device}" not found`);
    };
    const { call } = makeCall({ rawCall });
    await expect(call('tap', { device: 'B' })).rejects.toThrow('Device "B" not found');
    expect(tapped(calls)).toEqual(['B']);
    expect(listed(calls)).toHaveLength(0);
  });

  test('a pinned connection refuses a call naming another device, before the engine', async () => {
    const { rawCall, calls } = rawWith([{ id: 'A' }, { id: 'B' }]);
    const { call } = makeCall({ rawCall, device: 'A' });
    await expect(call('tap', { device: 'B' })).rejects.toThrow(/pinned to A.*not B/);
    expect(calls).toEqual([]);
  });

  test('a pinned connection accepts a call naming its own device', async () => {
    const { rawCall, calls } = rawWith([]);
    const { call } = makeCall({ rawCall, device: 'A' });
    await call('tap', { device: 'A' });
    expect(tapped(calls)).toEqual(['A']);
  });
});

describe('parseToolResult error surfacing', () => {
  test('throws with the mobile-mcp message when isError is set', () => {
    const res = { isError: true, content: [{ type: 'text', text: 'Error: boom' }] };
    expect(() => parseToolResult(res)).toThrow('Error: boom');
  });

  test('throws on an ActionableError returned as plain text without isError', () => {
    // mobile-mcp returns ActionableError failures as text + this sentinel suffix
    // and NO isError flag (e.g. an unsupported press button). Must still fail.
    const res = {
      content: [{ type: 'text', text: 'Button "press_back" is not supported. Please fix the issue and try again.' }],
    };
    expect(() => parseToolResult(res)).toThrow(/not supported/);
  });

  test('does not throw on ordinary success text', () => {
    const res = { content: [{ type: 'text', text: 'Screenshot saved to: /tmp/x.png' }] };
    expect(parseToolResult(res)).toBe('Screenshot saved to: /tmp/x.png');
  });

  test('throws a generic message when isError is set without text content', () => {
    expect(() => parseToolResult({ isError: true, content: [] })).toThrow(/mobile-mcp/i);
  });

  test('returns parsed JSON text content on success', () => {
    const res = { content: [{ type: 'text', text: '{"path":"/tmp/x.png"}' }] };
    expect(parseToolResult(res)).toEqual({ path: '/tmp/x.png' });
  });

  test('returns structuredContent when present on success', () => {
    expect(parseToolResult({ structuredContent: { a: 1 } })).toEqual({ a: 1 });
  });
});
