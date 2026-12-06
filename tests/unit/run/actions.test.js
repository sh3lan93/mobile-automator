'use strict';

// The per-action handlers of `glight run` (src/run/actions/), each driven
// against the scripted fake bridge. Handler contract: `handler(step, ctx)`
// resolves on success, throws on failure; a throw carrying `fatal: true` is
// never retried by runStep.

const catalog = require('../../../src/device/action-catalog');
const { FatalStepError } = require('../../../src/run/fatal');
const { ACTION_HANDLERS, handlerFor } = require('../../../src/run/actions');
const { launchApp } = require('../../../src/run/actions/launch');
const { resolveOnScreen, tap, type, longPress, doubleTap, swipe, pressButton, openUrl } = require('../../../src/run/actions/gestures');
const { waitForElement, waitForElementGone, waitForLoadingComplete } = require('../../../src/run/actions/wait');
const { scrollToElement } = require('../../../src/run/actions/scroll');
const { captureValue } = require('../../../src/run/actions/capture');
const { runSettings } = require('../../../src/run/settings');
const { SEMANTIC_ACTIONS } = require('../../../src/device/semantic-press');
const { makeRunCtx } = require('../../helpers/run-ctx');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');
const { makeFakeField } = require('../../helpers/fake-field');

const ctxFor = makeRunCtx;

describe('ACTION_HANDLERS', () => {
  test('every key is a scenario-schema action in the action catalog', () => {
    for (const action of Object.keys(ACTION_HANDLERS)) expect(catalog.ACTION_CATALOG).toHaveProperty(action);
  });

  test('an action outside the map gets a fatal handler naming it', async () => {
    const b = makeFakeBridge();
    const err = await handlerFor('not_an_action')({ id: 's', action: 'not_an_action' }, ctxFor(b)).catch((e) => e);
    expect(err.message).toBe('action "not_an_action" is not supported by glight run yet');
    expect(err.fatal).toBe(true);
    expect(b.calls).toEqual([]);
  });

  test('a prototype key is not mistaken for a handler', async () => {
    const err = await handlerFor('toString')({ id: 's', action: 'toString' }, ctxFor(makeFakeBridge())).catch((e) => e);
    expect(err.fatal).toBe(true);
  });

  test('the semantic actions are all mapped', () => {
    for (const action of SEMANTIC_ACTIONS) expect(ACTION_HANDLERS).toHaveProperty(action);
  });
});

describe('launch_app', () => {
  test('cold start by default goes through restartApp', async () => {
    const b = makeFakeBridge({ elements: [[el('Home')]] });
    await launchApp({ id: 'l', action: 'launch_app' }, ctxFor(b));
    expect(b.methods()).toEqual(['restartApp', 'listElements', 'getForegroundApp']);
    expect(b.calls[0].args).toEqual(['com.example.app']);
  });

  test('cold: false resumes through launchApp', async () => {
    const b = makeFakeBridge({ elements: [[el('Home')]] });
    await launchApp({ id: 'l', action: 'launch_app', cold: false }, ctxFor(b));
    expect(b.methods()).toEqual(['launchApp', 'listElements', 'getForegroundApp']);
  });

  test('zero elements until the timeout is a fatal drift error', async () => {
    const b = makeFakeBridge({ elements: [[]] });
    const err = await launchApp({ id: 'l', action: 'launch_app', wait_config: { timeout_ms: 3000 } }, ctxFor(b)).catch((e) => e);
    expect(err.fatal).toBe(true);
    expect(err.message).toBe(
      'engine returned zero elements after a successful launch of com.example.app ' +
        '(waited 3000ms): the element response shape drifted or the app did not render'
    );
    expect(b.of('listElements')).toHaveLength(3);
  });

  test('a launch the device refuses propagates as a retryable error', async () => {
    const b = makeFakeBridge({ methods: { restartApp: () => { throw new Error('no such app'); } } });
    const err = await launchApp({ id: 'l', action: 'launch_app' }, ctxFor(b)).catch((e) => e);
    expect(err.message).toBe('no such app');
    expect(err.fatal).toBeUndefined();
  });

  // #326: the element list alone cannot tell the app from the device home
  // screen, which has elements too. So the step asks which app is in front and
  // brings the scenario's app back once when it is another one.
  describe('an app that is not in front after the launch', () => {
    test('is brought to the front once, without restarting it', async () => {
      const b = makeFakeBridge({
        elements: [[el('Maps')]],
        methods: { getForegroundApp: () => 'com.apple.springboard' },
      });
      await launchApp({ id: 'l', action: 'launch_app' }, ctxFor(b));
      expect(b.methods()).toEqual(['restartApp', 'listElements', 'getForegroundApp', 'launchApp']);
      expect(b.of('launchApp')[0].args).toEqual(['com.example.app']);
    });

    test('still passes: a system permission dialog is in front of a launch that worked', async () => {
      const b = makeFakeBridge({
        elements: [[el('Allow')]],
        methods: { getForegroundApp: () => 'com.apple.springboard' },
      });
      await expect(launchApp({ id: 'l', action: 'launch_app' }, ctxFor(b))).resolves.toBeUndefined();
    });

    test('an engine that cannot report the foreground app changes nothing', async () => {
      const b = makeFakeBridge({
        elements: [[el('Home')]],
        methods: { getForegroundApp: () => { throw new Error('not supported in legacy robot mode'); } },
      });
      await expect(launchApp({ id: 'l', action: 'launch_app' }, ctxFor(b))).resolves.toBeUndefined();
      expect(b.methods()).toEqual(['restartApp', 'listElements', 'getForegroundApp']);
    });

    test('a failing relaunch propagates like any launch failure', async () => {
      const b = makeFakeBridge({
        elements: [[el('Maps')]],
        methods: {
          getForegroundApp: () => 'com.apple.springboard',
          launchApp: () => { throw new Error('device offline'); },
        },
      });
      await expect(launchApp({ id: 'l', action: 'launch_app' }, ctxFor(b))).rejects.toThrow('device offline');
    });
  });
});

describe('tap', () => {
  test('taps the first match and observes that the target is ambiguous', async () => {
    const lines = [];
    const b = makeFakeBridge({ elements: [[el('Home', { center: [1, 2] }), el('Home again', { center: [3, 4] })]] });
    await tap({ id: 't', action: 'tap', target: 'Home' }, ctxFor(b, { observe: (l) => lines.push(l) }));
    expect(b.of('tap')[0].args).toEqual([{ x: 1, y: 2 }]);
    expect(lines).toEqual(['target "Home" matched 2 elements; used the first']);
  });

  test('a missing target throws TargetNotFoundError (retryable)', async () => {
    const b = makeFakeBridge({ elements: [[el('Other')]] });
    const err = await tap({ id: 't', action: 'tap', target: 'Home' }, ctxFor(b)).catch((e) => e);
    expect(err.name).toBe('TargetNotFoundError');
    expect(err.fatal).toBeUndefined();
  });
});

// #421: a run taps only what element_visible would call visible.
describe('on-screen targets', () => {
  const SIZE = { width: 1280, height: 2856 };
  const offCopy = el('Notes', { bounds: [1328, 561, 2513, 621], center: [1920, 591] });
  const onCopy = el('Notes', { bounds: [40, 561, 1240, 621], center: [640, 591] });

  test('resolveOnScreen reads the screen size and passes it to the resolver', async () => {
    const b = makeFakeBridge({ elements: [[offCopy, onCopy]], screenSize: SIZE });
    const r = await resolveOnScreen('Notes', ctxFor(b));
    expect(b.of('getScreenSize')).toHaveLength(1);
    expect(r.element).toBe(onCopy);
  });

  test('tap skips an off-screen copy listed first and taps the on-screen one', async () => {
    const b = makeFakeBridge({ elements: [[offCopy, onCopy]], screenSize: SIZE });
    await tap({ id: 't', action: 'tap', target: 'Notes' }, ctxFor(b));
    expect(b.of('tap')[0].args).toEqual([{ x: 640, y: 591 }]);
  });

  test('a tap whose only match is off-screen is a TargetNotFoundError', async () => {
    const b = makeFakeBridge({ elements: [[offCopy]], screenSize: SIZE });
    const err = await tap({ id: 't', action: 'tap', target: 'Notes' }, ctxFor(b)).catch((e) => e);
    expect(err.name).toBe('TargetNotFoundError');
    expect(err.message).toContain('1 off-screen match ignored');
  });

  test('wait_for_element_gone passes once only an off-screen copy remains', async () => {
    const b = makeFakeBridge({ elements: [[onCopy], [offCopy]], screenSize: SIZE });
    const clock = makeFakeClock();
    await waitForElementGone({ id: 'g', action: 'wait_for_element_gone', target: 'Notes' }, ctxFor(b, { clock }));
    expect(b.of('listElements')).toHaveLength(2);
  });

  test('wait_for_element keeps polling while the only match is off-screen', async () => {
    const b = makeFakeBridge({ elements: [[offCopy], [onCopy]], screenSize: SIZE });
    const clock = makeFakeClock();
    await waitForElement({ id: 'w', action: 'wait_for_element', target: 'Notes' }, ctxFor(b, { clock }));
    expect(b.of('listElements')).toHaveLength(2);
  });

  test('a device error reading the screen size propagates', async () => {
    const b = makeFakeBridge({ elements: [[onCopy]], methods: { getScreenSize: () => { throw new Error('no size'); } } });
    const err = await tap({ id: 't', action: 'tap', target: 'Notes' }, ctxFor(b)).catch((e) => e);
    expect(err.message).toBe('no size');
    expect(b.of('tap')).toHaveLength(0);
  });
});

describe('an invalid target_pattern', () => {
  test('is a real FatalStepError, not retryable', async () => {
    const b = makeFakeBridge({ elements: [[el('Home')]] });
    const err = await tap({ id: 't', action: 'tap', target_pattern: '(' }, ctxFor(b)).catch((e) => e);
    expect(err).toBeInstanceOf(FatalStepError);
    expect(err.fatal).toBe(true);
    expect(err.message).toMatch(/^invalid target_pattern "\(": /);
  });
});

describe('type', () => {
  test('types the value as a string', async () => {
    const b = makeFakeBridge();
    await type({ id: 'y', action: 'type', value: 42 }, ctxFor(b));
    expect(b.calls).toEqual([{ method: 'type', args: ['42'] }]);
  });

  test.each([undefined, null])('a step without a value (%s) is fatal', async (value) => {
    const b = makeFakeBridge();
    const err = await type({ id: 'y', action: 'type', value }, ctxFor(b)).catch((e) => e);
    expect(err.fatal).toBe(true);
    expect(err.message).toBe('type step has no value');
    expect(b.calls).toEqual([]);
  });
});

// makeFakeBridge methods backed by a fake text field.
const fieldMethods = (field) => ({
  getFocusedField: () => field.getFocusedField(),
  pressButton: ([button]) => field.pressButton(button),
  type: ([text]) => field.type(text),
  tap: ([point]) => field.tap(point),
});

describe('semantic actions', () => {
  // What each action needs beyond the permission dialog on screen.
  const methodsFor = { clear_text: () => fieldMethods(makeFakeField({ text: 'zzqq' })) };

  test.each(SEMANTIC_ACTIONS)('%s is resolved per platform through pressSemantic', async (action) => {
    const b = makeFakeBridge({
      platform: 'android',
      elements: [[el('Allow'), el("Don't allow")]],
      methods: methodsFor[action] ? methodsFor[action]() : {},
    });
    await ACTION_HANDLERS[action]({ id: 's', action }, ctxFor(b));
    expect(b.methods()[0]).toBe('getPlatform');
    expect(b.methods().some((m) => m === 'pressButton' || m === 'tap')).toBe(true);
  });

  test('on iOS press_back is the edge swipe', async () => {
    const b = makeFakeBridge({ platform: 'ios' });
    await ACTION_HANDLERS.press_back({ id: 's', action: 'press_back' }, ctxFor(b));
    expect(b.methods()).toEqual(['getPlatform', 'getScreenSize', 'swipe']);
  });

  // #439: a listed keyboard is `Key` elements; ENTER is pressed and the screen
  // read again on the run's clock.
  describe('dismiss_keyboard on iOS', () => {
    const key = el('delete', { type: 'Key' });
    const step = { id: 's', action: 'dismiss_keyboard' };

    test('presses ENTER and passes once the listed keys are gone', async () => {
      const b = makeFakeBridge({ platform: 'ios', elements: [[el('Search', { type: 'Button' }), key], [el('Search')]] });
      await ACTION_HANDLERS.dismiss_keyboard(step, ctxFor(b));
      expect(b.methods()).toEqual(['getPlatform', 'listElements', 'pressButton', 'listElements']);
      expect(b.of('pressButton')[0].args).toEqual(['ENTER']);
    });

    // The wait is the step's own budget, as for every waiting handler, not
    // the one-shot verb's 3 s.
    test('fails the step when the listed keys stay, after waiting the step budget', async () => {
      const b = makeFakeBridge({ platform: 'ios', elements: [[key]] });
      const clock = makeFakeClock();
      const timed = { ...step, wait_config: { timeout_ms: 1500 } };
      await expect(ACTION_HANDLERS.dismiss_keyboard(timed, ctxFor(b, { clock })))
        .rejects.toThrow(/keyboard is still on screen/);
      expect(clock.now()).toBe(1500);
      expect(b.of('pressButton')).toHaveLength(1);
    });

    test('with no keys listed it presses ENTER and reads the screen once', async () => {
      const b = makeFakeBridge({ platform: 'ios', elements: [[el('Search')]] });
      await ACTION_HANDLERS.dismiss_keyboard(step, ctxFor(b));
      expect(b.methods()).toEqual(['getPlatform', 'listElements', 'pressButton']);
    });
  });

  test.each(['android', 'ios'])('clear_text on %s empties the focused field', async (platform) => {
    const field = makeFakeField({ text: 'abcd', caret: 1 });
    const b = makeFakeBridge({ platform, methods: fieldMethods(field) });
    await ACTION_HANDLERS.clear_text({ id: 's', action: 'clear_text' }, ctxFor(b));
    expect(field.state.text).toBe('');
  });

  test('clear_text with no focused field fails the step and sends no input', async () => {
    const b = makeFakeBridge();
    const err = await ACTION_HANDLERS.clear_text({ id: 's', action: 'clear_text' }, ctxFor(b)).catch((e) => e);
    expect(err.message).toMatch(/no focused text field/);
    expect(b.methods()).toEqual(['getPlatform', 'getFocusedField']);
  });
});

describe('wait_for_element', () => {
  test('resolves as soon as the target is on screen', async () => {
    const b = makeFakeBridge({ elements: [[el('Loading')], [el('Ready')]] });
    const clock = makeFakeClock();
    await waitForElement({ id: 'w', action: 'wait_for_element', target: 'Ready' }, ctxFor(b, { clock }));
    expect(b.of('listElements')).toHaveLength(2);
    expect(clock.now()).toBe(1500);
  });

  test('times out with the last miss in the message', async () => {
    const b = makeFakeBridge({ elements: [[el('Loading')]] });
    const err = await waitForElement(
      { id: 'w', action: 'wait_for_element', target: 'Ready', wait_config: { timeout_ms: 1000 } },
      ctxFor(b)
    ).catch((e) => e);
    expect(err.message).toBe('timed out after 1000ms: no element matches target "Ready"; on screen: "Loading"');
  });

  test('a non-TargetNotFound error is not swallowed by the poll', async () => {
    const b = makeFakeBridge({ methods: { listElements: () => { throw new Error('device gone'); } } });
    const err = await waitForElement({ id: 'w', action: 'wait_for_element', target: 'Ready' }, ctxFor(b)).catch((e) => e);
    expect(err.message).toBe('device gone');
  });
});


describe('long_press', () => {
  test('long-presses the resolved target centre', async () => {
    const b = makeFakeBridge({ elements: [[el('Item', { center: [7, 8] })]] });
    await longPress({ id: 'l', action: 'long_press', target: 'Item' }, ctxFor(b));
    expect(b.of('longPress')[0].args).toEqual([{ x: 7, y: 8 }]);
  });

  test('a numeric value is the duration in ms', async () => {
    const b = makeFakeBridge({ elements: [[el('Item', { center: [7, 8] })]] });
    await longPress({ id: 'l', action: 'long_press', target: 'Item', value: 1200 }, ctxFor(b));
    expect(b.of('longPress')[0].args).toEqual([{ x: 7, y: 8, duration: 1200 }]);
  });

  test('a non-numeric value sends no duration', async () => {
    const b = makeFakeBridge({ elements: [[el('Item', { center: [7, 8] })]] });
    await longPress({ id: 'l', action: 'long_press', target: 'Item', value: 'long' }, ctxFor(b));
    expect(b.of('longPress')[0].args).toEqual([{ x: 7, y: 8 }]);
  });
});

describe('double_tap', () => {
  test('double-taps the resolved target centre', async () => {
    const b = makeFakeBridge({ elements: [[el('Item', { center: [3, 4] })]] });
    await doubleTap({ id: 'd', action: 'double_tap', target: 'Item' }, ctxFor(b));
    expect(b.of('doubleTap')[0].args).toEqual([{ x: 3, y: 4 }]);
  });
});

describe('swipe', () => {
  test.each(['up', 'down', 'left', 'right'])('swipes %s', async (direction) => {
    const b = makeFakeBridge();
    await swipe({ id: 's', action: 'swipe', value: direction }, ctxFor(b));
    expect(b.of('swipe')[0].args).toEqual([{ direction }]);
  });

  test.each([undefined, 'sideways', 5])('a bad direction (%s) is fatal', async (value) => {
    const b = makeFakeBridge();
    const err = await swipe({ id: 's', action: 'swipe', value }, ctxFor(b)).catch((e) => e);
    expect(err.fatal).toBe(true);
    expect(err.message).toMatch(/swipe step needs a direction/);
    expect(b.calls).toEqual([]);
  });
});

describe('press_button', () => {
  test('upper-cases the value', async () => {
    const b = makeFakeBridge();
    await pressButton({ id: 'p', action: 'press_button', value: 'home' }, ctxFor(b));
    expect(b.of('pressButton')[0].args).toEqual(['HOME']);
  });

  test('no value is fatal', async () => {
    const b = makeFakeBridge();
    const err = await pressButton({ id: 'p', action: 'press_button' }, ctxFor(b)).catch((e) => e);
    expect(err.fatal).toBe(true);
    expect(err.message).toBe('press_button step has no value');
  });
});

describe('open_url', () => {
  test('opens the url', async () => {
    const b = makeFakeBridge({ methods: { openUrl: () => null } });
    await openUrl({ id: 'u', action: 'open_url', value: 'https://example.com' }, ctxFor(b));
    expect(b.of('openUrl')[0].args).toEqual(['https://example.com']);
  });

  test('no value is fatal', async () => {
    const b = makeFakeBridge({ methods: { openUrl: () => null } });
    const err = await openUrl({ id: 'u', action: 'open_url' }, ctxFor(b)).catch((e) => e);
    expect(err.fatal).toBe(true);
    expect(err.message).toBe('open_url step has no value');
  });
});

describe('scroll_to_element', () => {
  const step = { id: 'sc', action: 'scroll_to_element', target: 'Footer' };

  test('found at once: no swipe', async () => {
    const b = makeFakeBridge({ elements: [[el('Footer')]] });
    await scrollToElement(step, ctxFor(b));
    expect(b.of('swipe')).toHaveLength(0);
  });

  test('found after k swipes', async () => {
    const b = makeFakeBridge({ elements: [[el('a')], [el('b')], [el('Footer')]] });
    await scrollToElement(step, ctxFor(b));
    expect(b.of('swipe')).toHaveLength(2);
    expect(b.of('swipe')[0].args).toEqual([{ direction: 'up' }]);
  });

  test('step.value picks the direction', async () => {
    const b = makeFakeBridge({ elements: [[el('a')], [el('Footer')]] });
    await scrollToElement({ ...step, value: 'down' }, ctxFor(b));
    expect(b.of('swipe')[0].args).toEqual([{ direction: 'down' }]);
  });

  test('exhausts scroll_max_swipes and fails with the count', async () => {
    const b = makeFakeBridge({ elements: [[el('a')]] });
    const err = await scrollToElement(step, ctxFor(b)).catch((e) => e);
    expect(b.of('swipe')).toHaveLength(10);
    expect(err.message).toMatch(/after 10 swipes/);
    expect(err.message).toMatch(/no element matches target "Footer"/);
  });

  test('honours the configured scroll_max_swipes', async () => {
    const b = makeFakeBridge({ elements: [[el('a')]] });
    const settings = runSettings({ run: { scroll_max_swipes: 3 } });
    const err = await scrollToElement(step, ctxFor(b, { settings })).catch((e) => e);
    expect(b.of('swipe')).toHaveLength(3);
    expect(err.message).toMatch(/after 3 swipes/);
  });

  test('a bad direction is fatal', async () => {
    const b = makeFakeBridge({ elements: [[el('a')]] });
    const err = await scrollToElement({ ...step, value: 'diagonal' }, ctxFor(b)).catch((e) => e);
    expect(err.fatal).toBe(true);
  });
});

describe('wait_for_element_gone', () => {
  const step = { id: 'g', action: 'wait_for_element_gone', target: 'Spinner' };

  test('gone at once', async () => {
    const b = makeFakeBridge({ elements: [[el('Ready')]] });
    await waitForElementGone(step, ctxFor(b));
    expect(b.of('listElements')).toHaveLength(1);
  });

  test('disappears after a poll', async () => {
    const b = makeFakeBridge({ elements: [[el('Spinner')], [el('Ready')]] });
    const clock = makeFakeClock();
    await waitForElementGone(step, ctxFor(b, { clock }));
    expect(clock.now()).toBe(1500);
  });

  test('times out naming what is still on screen', async () => {
    const b = makeFakeBridge({ elements: [[el('Spinner')]] });
    const err = await waitForElementGone({ ...step, wait_config: { timeout_ms: 1000 } }, ctxFor(b)).catch((e) => e);
    expect(err.message).toBe('timed out after 1000ms: target "Spinner" is still on screen');
  });
});

describe('wait_for_loading_complete', () => {
  const step = { id: 'w', action: 'wait_for_loading_complete', wait_config: { type: 'loading_complete', timeout_ms: 10000 } };
  const settings = runSettings({ run: { loading_indicator_labels: ['Loading', 'Please wait'] } });

  test('needs two consecutive stable polls', async () => {
    const b = makeFakeBridge({ elements: [[el('Loading')], [el('Ready')], [el('Ready')]] });
    const clock = makeFakeClock();
    await waitForLoadingComplete(step, ctxFor(b, { settings, clock }));
    expect(b.of('listElements')).toHaveLength(3);
  });

  test('an indicator reappearing resets the count', async () => {
    const b = makeFakeBridge({ elements: [[el('Ready')], [el('Please wait')], [el('Ready')], [el('Ready')]] });
    await waitForLoadingComplete(step, ctxFor(b, { settings }));
    expect(b.of('listElements')).toHaveLength(4);
  });

  test('a wait_config.indicator word is not a label: only run.loading_indicator_labels count', async () => {
    const b = makeFakeBridge({ elements: [[el('spinner')], [el('spinner')]] });
    const lines = [];
    await waitForLoadingComplete(
      { ...step, wait_config: { type: 'loading_complete', indicator: 'spinner', timeout_ms: 10000 } },
      ctxFor(b, { observe: (l) => lines.push(l) })
    );
    expect(b.of('listElements')).toHaveLength(2);
    expect(lines).toHaveLength(1);
  });

  test('times out while an indicator persists', async () => {
    const b = makeFakeBridge({ elements: [[el('Loading')]] });
    const err = await waitForLoadingComplete({ ...step, wait_config: { type: 'loading_complete', timeout_ms: 3000 } }, ctxFor(b, { settings })).catch((e) => e);
    expect(err.message).toMatch(/timed out after 3000ms: a loading indicator is still on screen: "Loading"/);
  });

  test('no labels configured: passes after two stable polls with a note', async () => {
    const notes = [];
    const b = makeFakeBridge({ elements: [[el('Ready')]] });
    await waitForLoadingComplete(step, ctxFor(b, { observe: (m) => notes.push(m) }));
    expect(b.of('listElements')).toHaveLength(2);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/loading_indicator_labels/);
  });
});

describe('capture_value', () => {
  const step = { id: 'c', action: 'capture_value', target: 'Total', capture_to: 'total' };

  test('stores the text in ctx.variables and the store', async () => {
    const b = makeFakeBridge({ elements: [[el('Total: 5')]] });
    const ctx = ctxFor(b, { declaredVariables: { total: 'string' } });
    await captureValue(step, ctx);
    expect(ctx.variables.total).toBe('Total: 5');
    expect(ctx.store.captureVariable).toHaveBeenCalledWith('total', 'Total: 5');
  });

  test('inside a subscenario call, records the name qualified by the call (#448)', async () => {
    const b = makeFakeBridge({ elements: [[el('Total: 5')]] });
    const ctx = ctxFor(b, { declaredVariables: { total: 'string' }, scope: 'sign_in' });
    await captureValue(step, ctx);
    expect(ctx.variables.total).toBe('Total: 5');
    expect(ctx.store.captureVariable).toHaveBeenCalledWith('sign_in.total', 'Total: 5');
  });

  test('reads its scope\'s declarations, not the scenario\'s variables block', async () => {
    const b = makeFakeBridge({ elements: [[el('Total')]] });
    const ctx = ctxFor(b, { scenario: { scenario_id: 'd', variables: { total: { type: 'string', description: 'x' } } } });
    const err = await captureValue(step, ctx).catch((e) => e);
    expect(err.message).toBe('capture_value step captures to undeclared variable "total"');
  });

  test('falls back to the accessibility label', async () => {
    const b = makeFakeBridge({ elements: [[el(null, { accessibility_label: 'Total label' })]] });
    const ctx = ctxFor(b, { declaredVariables: { total: 'string' } });
    await captureValue(step, ctx);
    expect(ctx.variables.total).toBe('Total label');
  });

  test('missing capture_to is fatal', async () => {
    const b = makeFakeBridge({ elements: [[el('Total')]] });
    const err = await captureValue({ ...step, capture_to: undefined }, ctxFor(b)).catch((e) => e);
    expect(err.fatal).toBe(true);
    expect(err.message).toBe('capture_value step has no capture_to');
  });

  test('an undeclared variable is fatal', async () => {
    const b = makeFakeBridge({ elements: [[el('Total')]] });
    const err = await captureValue(step, ctxFor(b)).catch((e) => e);
    expect(err.fatal).toBe(true);
    expect(err.message).toBe('capture_value step captures to undeclared variable "total"');
  });
});
