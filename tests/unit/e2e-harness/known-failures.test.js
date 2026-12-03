'use strict';

const { PLATFORMS, classify, entryFor, isJobFailure, outcomeMessage, reportedPlatform, failedAssertionIds } = require('../../../sample-app/scripts/lib/known-failures');

const knownFailures = {
  golden_search_empty: [
    {
      issue: 251,
      reason: 'engine drops TextField labels',
      exit: 'drop when the pinned engine fixes upstream#534',
      failing_step: 'tap_search',
    },
  ],
};

describe('classify', () => {
  test('an unlisted scenario that passed is pass', () => {
    expect(classify({ scenarioId: 'smoke_nav', passed: true, failedStep: null, knownFailures })).toBe('pass');
  });

  test('an unlisted scenario that failed is fail', () => {
    expect(classify({ scenarioId: 'smoke_nav', passed: false, failedStep: 'tap_more', knownFailures })).toBe('fail');
  });

  test('a listed scenario that failed AT its failing_step is xfail', () => {
    expect(classify({ scenarioId: 'golden_search_empty', passed: false, failedStep: 'tap_search', knownFailures })).toBe('xfail');
  });

  test('a listed scenario that failed at a DIFFERENT step is fail, not xfail', () => {
    // The real case: a launch failure (an unrelated uiautomator crash) was
    // once excused as the #251 known failure.
    expect(classify({ scenarioId: 'golden_search_empty', passed: false, failedStep: 'launch', knownFailures })).toBe('fail');
  });

  test('a listed scenario that failed only on assertions (no failed step) is fail', () => {
    expect(classify({ scenarioId: 'golden_search_empty', passed: false, failedStep: null, knownFailures })).toBe('fail');
  });

  test('a listed scenario that passed is xpass', () => {
    expect(classify({ scenarioId: 'golden_search_empty', passed: true, failedStep: null, knownFailures })).toBe('xpass');
  });

  test('an entry without failing_step never excuses a failure', () => {
    const loose = { golden_search_empty: [{ issue: 251, reason: 'r' }] };
    expect(classify({ scenarioId: 'golden_search_empty', passed: false, failedStep: 'tap_search', knownFailures: loose })).toBe('fail');
  });

  test('a missing known-failures map treats everything as unlisted', () => {
    expect(classify({ scenarioId: 'golden_search_empty', passed: false, failedStep: 'tap_search' })).toBe('fail');
  });
});

describe('classify — per-engine entries (#251)', () => {
  const scoped = {
    golden_search_empty: [{ issue: 251, reason: 'r', failing_step: 'tap_search', engines: ['mobilecli'] }],
  };

  test('an entry scoped to the current engine excuses a failure at its failing_step', () => {
    expect(
      classify({ scenarioId: 'golden_search_empty', passed: false, failedStep: 'tap_search', knownFailures: scoped, engine: 'mobilecli' })
    ).toBe('xfail');
  });

  test('an entry scoped to the current engine still makes a pass an xpass', () => {
    expect(
      classify({ scenarioId: 'golden_search_empty', passed: true, failedStep: null, knownFailures: scoped, engine: 'mobilecli' })
    ).toBe('xpass');
  });

  test('on another engine the entry is ignored: passing is a plain pass', () => {
    expect(
      classify({ scenarioId: 'golden_search_empty', passed: true, failedStep: null, knownFailures: scoped, engine: 'legacy' })
    ).toBe('pass');
  });

  test('on another engine the entry is ignored: failing, even at failing_step, is fail', () => {
    expect(
      classify({ scenarioId: 'golden_search_empty', passed: false, failedStep: 'tap_search', knownFailures: scoped, engine: 'legacy' })
    ).toBe('fail');
  });

  test('an entry without engines applies to every engine', () => {
    for (const engine of ['mobilecli', 'legacy']) {
      expect(classify({ scenarioId: 'golden_search_empty', passed: true, failedStep: null, knownFailures, engine })).toBe('xpass');
    }
  });

  test('an engine-scoped entry with no current engine is a harness error, not a silent pass', () => {
    expect(() =>
      classify({ scenarioId: 'golden_search_empty', passed: true, failedStep: null, knownFailures: scoped })
    ).toThrow(/engine/);
  });

  test('outcomeMessage ignores an entry scoped to another engine', () => {
    expect(
      outcomeMessage({ scenarioId: 'golden_search_empty', outcome: 'fail', knownFailures: scoped, failedStep: 'tap_search', engine: 'legacy' })
    ).toBe('golden_search_empty: FAIL');
  });

  test('outcomeMessage names the engine an xfail is scoped to', () => {
    const msg = outcomeMessage({
      scenarioId: 'golden_search_empty',
      outcome: 'xfail',
      knownFailures: scoped,
      failedStep: 'tap_search',
      engine: 'mobilecli',
    });
    expect(msg).toContain('XFAIL');
    expect(msg).toContain('mobilecli');
  });
});

describe('isJobFailure', () => {
  test('fail and xpass fail the job; pass and xfail do not', () => {
    expect(isJobFailure('fail')).toBe(true);
    expect(isJobFailure('xpass')).toBe(true);
    expect(isJobFailure('pass')).toBe(false);
    expect(isJobFailure('xfail')).toBe(false);
  });
});

describe('outcomeMessage', () => {
  test('xpass tells you to remove the entry from known-failures.json', () => {
    const msg = outcomeMessage({ scenarioId: 'golden_search_empty', outcome: 'xpass', knownFailures });
    expect(msg).toContain('known-failures.json');
    expect(msg).toMatch(/remove/i);
    expect(msg).toContain('#251');
  });

  // The entry's `exit` is the condition a maintainer checks before removing it
  // (#373), so the XPASS that asks for the removal names it.
  test('xpass names the entry\'s exit condition', () => {
    const msg = outcomeMessage({ scenarioId: 'golden_search_empty', outcome: 'xpass', knownFailures });
    expect(msg).toContain('drop when the pinned engine fixes upstream#534');
  });

  test('xfail names the tracking issue, reason and failure point', () => {
    const msg = outcomeMessage({ scenarioId: 'golden_search_empty', outcome: 'xfail', knownFailures, failedStep: 'tap_search' });
    expect(msg).toContain('#251');
    expect(msg).toContain('engine drops TextField labels');
    expect(msg).toContain('tap_search');
  });

  test('a listed scenario failing elsewhere names the expected and actual failure points', () => {
    const msg = outcomeMessage({ scenarioId: 'golden_search_empty', outcome: 'fail', knownFailures, failedStep: 'launch' });
    expect(msg).toMatch(/FAIL/);
    expect(msg).toContain('expected to fail at step "tap_search"');
    expect(msg).toContain('failed at step "launch"');
  });

  test('a listed scenario failing only on assertions says so', () => {
    const msg = outcomeMessage({ scenarioId: 'golden_search_empty', outcome: 'fail', knownFailures, failedStep: null });
    expect(msg).toContain('expected to fail at step "tap_search"');
    expect(msg).toMatch(/every step passed/);
  });

  test('an unlisted failure is a plain FAIL', () => {
    expect(outcomeMessage({ scenarioId: 'smoke_nav', outcome: 'fail', knownFailures, failedStep: 'x' })).toBe('smoke_nav: FAIL');
  });
});

describe('classify — per-platform entries (#415)', () => {
  const scoped = {
    golden_search_empty: [{ issue: 251, reason: 'r', exit: 'e', failing_step: 'tap_search', engines: ['mobilecli'], platforms: ['android'] }],
  };
  const run = (over) =>
    classify({ scenarioId: 'golden_search_empty', passed: false, failedStep: 'tap_search', knownFailures: scoped, engine: 'mobilecli', ...over });

  test('an entry scoped to the current platform applies', () => {
    expect(run({ platform: 'android' })).toBe('xfail');
    expect(run({ platform: 'android', passed: true, failedStep: null })).toBe('xpass');
  });

  test('on another platform the entry does not exist', () => {
    expect(run({ platform: 'ios' })).toBe('fail');
    expect(run({ platform: 'ios', passed: true, failedStep: null })).toBe('pass');
  });

  test('an entry without platforms applies on every platform', () => {
    for (const platform of ['android', 'ios']) {
      expect(classify({ scenarioId: 'golden_search_empty', passed: true, knownFailures, engine: 'mobilecli', platform })).toBe('xpass');
    }
  });

  test('a platform-scoped entry with no current platform is a harness error, not a silent pass', () => {
    expect(() => run({ passed: true, failedStep: null })).toThrow(/platform/);
  });

  test('engine and platform scopes both have to match', () => {
    expect(run({ platform: 'android', engine: 'legacy' })).toBe('fail');
  });

  test('outcomeMessage names the platform an xfail is scoped to', () => {
    const msg = outcomeMessage({ scenarioId: 'golden_search_empty', outcome: 'xfail', knownFailures: scoped, failedStep: 'tap_search', engine: 'mobilecli', platform: 'android' });
    expect(msg).toContain('XFAIL');
    expect(msg).toContain('android');
  });
});

describe('classify — several entries per scenario (#415)', () => {
  const both = {
    golden_search_empty: [
      { issue: 251, reason: 'labels dropped', exit: 'e1', failing_step: 'tap_search', engines: ['mobilecli'], platforms: ['android'] },
      { issue: 415, reason: 'empty state missing', exit: 'e2', failing_assertions: ['empty_state_shown'], engines: ['mobilecli'], platforms: ['ios'] },
    ],
  };
  const run = (over) => classify({ scenarioId: 'golden_search_empty', knownFailures: both, engine: 'mobilecli', ...over });

  test('the entry for the current platform is the one applied', () => {
    expect(run({ platform: 'android', passed: false, failedStep: 'tap_search' })).toBe('xfail');
    expect(run({ platform: 'ios', passed: false, failedStep: null, failedAssertions: ['empty_state_shown'] })).toBe('xfail');
    // The Android excuse never leaks onto iOS, nor the other way round.
    expect(run({ platform: 'ios', passed: false, failedStep: 'tap_search' })).toBe('fail');
    expect(run({ platform: 'android', passed: false, failedStep: null, failedAssertions: ['empty_state_shown'] })).toBe('fail');
  });

  test('no entry applying (another engine) leaves the scenario unlisted', () => {
    expect(run({ platform: 'ios', engine: 'legacy', passed: true })).toBe('pass');
  });

  test('two entries applying to one engine and platform is a harness error', () => {
    const overlap = {
      golden_search_empty: [
        { issue: 1, reason: 'r', exit: 'e', failing_step: 'tap_search' },
        { issue: 2, reason: 'r', exit: 'e', failing_assertions: ['empty_state_shown'], platforms: ['ios'] },
      ],
    };
    expect(() => classify({ scenarioId: 'golden_search_empty', passed: true, knownFailures: overlap, engine: 'mobilecli', platform: 'ios' })).toThrow(
      /more than one/
    );
    // On Android only the first applies.
    expect(classify({ scenarioId: 'golden_search_empty', passed: true, knownFailures: overlap, engine: 'mobilecli', platform: 'android' })).toBe('xpass');
  });

  test('outcomeMessage for an xpass names the entry by issue under its scenario', () => {
    const msg = outcomeMessage({ scenarioId: 'golden_search_empty', outcome: 'xpass', knownFailures: both, engine: 'mobilecli', platform: 'ios' });
    expect(msg).toContain('remove its #415 entry under "golden_search_empty"');
  });

  test('an empty array of entries is a harness error, not a silent unlisting', () => {
    expect(() => classify({ scenarioId: 'golden_search_empty', passed: true, knownFailures: { golden_search_empty: [] }, platform: 'ios' })).toThrow(
      /empty/
    );
  });
});

describe('classify — failing_assertions entries (#415)', () => {
  const tabs = ['home_tab_active', 'more_tab_active', 'categories_tab_active'];
  const known = { smoke_nav: [{ issue: 415, reason: 'tab labels', exit: 'e', failing_assertions: tabs }] };
  const run = (over) => classify({ scenarioId: 'smoke_nav', passed: false, failedStep: null, knownFailures: known, ...over });

  test('exactly the listed assertions failing, and no step, is xfail (order does not matter)', () => {
    expect(run({ failedAssertions: [...tabs].reverse() })).toBe('xfail');
  });

  test('a subset of the listed assertions failing is fail', () => {
    expect(run({ failedAssertions: tabs.slice(0, 2) })).toBe('fail');
  });

  test('an extra assertion failing beside the listed ones is fail', () => {
    expect(run({ failedAssertions: [...tabs, 'title_shown'] })).toBe('fail');
  });

  test('a failed step is fail even when the listed assertions failed too', () => {
    expect(run({ failedStep: 'tap_more', failedAssertions: tabs })).toBe('fail');
  });

  test('no assertion failed (and no step) is fail', () => {
    expect(run({ failedAssertions: [] })).toBe('fail');
  });

  test('passing is xpass', () => {
    expect(run({ passed: true, failedAssertions: [] })).toBe('xpass');
  });

  test('an incomplete run (a step needed an agent) is fail even when exactly the listed assertions failed', () => {
    expect(run({ incomplete: true, failedAssertions: tabs })).toBe('fail');
  });

  test('an empty failing_assertions list excuses nothing, not "failed with nothing failing" (an incomplete run)', () => {
    const empty = { smoke_nav: [{ issue: 415, reason: 'r', exit: 'e', failing_assertions: [] }] };
    expect(classify({ scenarioId: 'smoke_nav', passed: false, failedStep: null, failedAssertions: [], knownFailures: empty })).toBe('fail');
  });

  test('a step-pinned entry does not excuse failed assertions', () => {
    const step = { smoke_nav: [{ issue: 1, reason: 'r', exit: 'e', failing_step: 'tap_more' }] };
    expect(classify({ scenarioId: 'smoke_nav', passed: false, failedStep: null, failedAssertions: tabs, knownFailures: step })).toBe('fail');
  });

  test('an entry with both failing_step and failing_assertions is a harness error', () => {
    const bad = { smoke_nav: [{ issue: 1, reason: 'r', exit: 'e', failing_step: 'tap_more', failing_assertions: tabs }] };
    expect(() => classify({ scenarioId: 'smoke_nav', passed: true, knownFailures: bad })).toThrow(/exactly one/);
  });

  test('xfail names the excused assertions', () => {
    const msg = outcomeMessage({ scenarioId: 'smoke_nav', outcome: 'xfail', knownFailures: known, failedAssertions: tabs });
    expect(msg).toContain('XFAIL');
    expect(msg).toContain('#415');
    for (const t of tabs) expect(msg).toContain(t);
  });

  test('fail names the assertions that failed and the ones listed', () => {
    const msg = outcomeMessage({ scenarioId: 'smoke_nav', outcome: 'fail', knownFailures: known, failedAssertions: ['home_tab_active', 'title_shown'] });
    expect(msg).toContain('expected exactly assertions [home_tab_active, more_tab_active, categories_tab_active] to fail');
    expect(msg).toContain('failed: [home_tab_active, title_shown]');
  });

  test('fail says when a step failed instead', () => {
    const msg = outcomeMessage({ scenarioId: 'smoke_nav', outcome: 'fail', knownFailures: known, failedStep: 'tap_more', failedAssertions: [] });
    expect(msg).toContain('failed at step "tap_more"');
  });
});

describe('entryFor — one shape: a non-empty array of entry objects', () => {
  const entry = { issue: 1, reason: 'r', exit: 'e', failing_step: 'tap_search' };

  test('returns the one applying entry, or null for an unlisted scenario', () => {
    expect(entryFor('golden_search_empty', { golden_search_empty: [entry] }, 'mobilecli', 'ios')).toBe(entry);
    expect(entryFor('smoke_nav', { golden_search_empty: [entry] }, 'mobilecli', 'ios')).toBeNull();
    expect(entryFor('smoke_nav', undefined, 'mobilecli', 'ios')).toBeNull();
  });

  test('a single entry object, not wrapped in an array, is a harness error', () => {
    expect(() => entryFor('golden_search_empty', { golden_search_empty: entry }, 'mobilecli', 'ios')).toThrow(/array/);
  });

  test('null or any other non-array value is a harness error, not an unlisting', () => {
    for (const value of [null, 'x', 1, true]) {
      expect(() => entryFor('golden_search_empty', { golden_search_empty: value }, 'mobilecli', 'ios')).toThrow(/array/);
    }
  });

  test('an empty array is a harness error', () => {
    expect(() => entryFor('golden_search_empty', { golden_search_empty: [] }, 'mobilecli', 'ios')).toThrow(/empty/);
  });

  test('a non-object element is a harness error, never silently skipped', () => {
    for (const bad of [null, 0, 'x', [entry]]) {
      expect(() => entryFor('golden_search_empty', { golden_search_empty: [entry, bad] }, 'mobilecli', 'ios')).toThrow(/object/);
    }
  });

  test('more than one applying entry throws', () => {
    expect(() => entryFor('golden_search_empty', { golden_search_empty: [entry, { ...entry, issue: 2 }] }, 'mobilecli', 'ios')).toThrow(
      /more than one/
    );
  });
});

describe('reportedPlatform — the platform the run itself reports (#415)', () => {
  test('is the run envelope executor\'s platform', () => {
    expect(reportedPlatform({ platform: 'ios' })).toBe('ios');
    expect(reportedPlatform({ platform: 'android' })).toBe('android');
  });

  test('is null when the bridge could not report one, or there is no executor', () => {
    expect(reportedPlatform({ platform: null })).toBeNull();
    expect(reportedPlatform({})).toBeNull();
    expect(reportedPlatform(undefined)).toBeNull();
    expect(reportedPlatform({ platform: '' })).toBeNull();
  });

  test('a run with no reported platform hits a platform-scoped entry as a harness fault, never a silent pass', () => {
    const scoped = { smoke_nav: [{ issue: 415, reason: 'r', exit: 'e', failing_assertions: ['a'], platforms: ['ios'] }] };
    const platform = reportedPlatform({ platform: null });
    expect(() => classify({ scenarioId: 'smoke_nav', passed: true, knownFailures: scoped, engine: 'mobilecli', platform })).toThrow(
      /no current platform/
    );
  });
});

describe('PLATFORMS', () => {
  test('is the platforms an entry may be scoped to', () => {
    expect(PLATFORMS).toEqual(['android', 'ios']);
    expect(Object.isFrozen(PLATFORMS)).toBe(true);
  });
});

describe('failedAssertionIds', () => {
  const isPassedAssertion = (a) => a.status === 'passed';

  test('lists every recorded assertion that did not pass, once, failing closed', () => {
    const results = [
      { assertion_id: 'a', status: 'passed' },
      { assertion_id: 'b', status: 'failed' },
      { assertion_id: 'c', status: 'weird' },
      { assertion_id: 'b', status: 'failed' },
    ];
    expect(failedAssertionIds(results, isPassedAssertion)).toEqual(['b', 'c']);
  });

  test('a result with no assertion_results array has none', () => {
    expect(failedAssertionIds(undefined, isPassedAssertion)).toEqual([]);
  });
});
