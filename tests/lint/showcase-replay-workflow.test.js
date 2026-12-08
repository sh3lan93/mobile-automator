'use strict';

// tests/lint/showcase-replay-workflow.test.js
//
// PRD #304, #313: `.github/workflows/showcase-replay.yml` replays every
// shipped showcase scenario with agent-free `glight run` on an Android emulator
// and an iOS simulator, against the live TMDB API, on a weekly schedule. It is
// also the file people copy into their own app's repo. Nothing runs it on a
// PR, so a broken wiring would sit unnoticed until the next Monday (or, in a
// copy, forever). These rules pin what the workflow promises:
//
//   1. Triggers are exactly `schedule` + `workflow_dispatch`. It talks to a
//      live API with a repository secret, so it must never run on
//      `pull_request` / `pull_request_target` (a fork's PR would either fail
//      without the key or, with `_target`, run untrusted code with it), and
//      not on `push`.
//   2. It is never a required check: a TMDB outage must not block merges.
//   3. The TMDB key reaches steps only through `env:` mappings, never
//      interpolated into a `run:` script (where it lands in the script file
//      and in any `set -x` trace), and no `run:` echoes it.
//   4. The `key` job gates everything: without the secret (forks) every other
//      job is skipped and the run stays green; and a failed `tmdb` live-data
//      check skips both device jobs, so an outage never reads as a red replay.
//   5. Both device jobs replay `$SCENARIOS`, a glob that resolves to every
//      scenario in `showcase-app/scenarios/`, so there is no hand list to fall
//      behind when a scenario is added.
//   6. `replay.sh` really runs `glight run` with `--device` and `--junit`.
//   7. The artifacts upload with `if: always()`: the report matters most when
//      the replay failed, which is when a plain upload step is skipped.
//   8. `tmdb-check.sh` restates FilterState.kt's discover query and
//      KtorTmdbClient.searchMovies's search query in shell (a second copy,
//      decision 4 of the plan), so its parameter names and
//      MIN_VOTES_FOR_RATING must equal the Kotlin ones.
//   9. glight installs from npm at `GLIGHT_VERSION`, never a packed tarball: a
//      copy of this workflow has no glight source tree to pack.
//  10. Each device job resolves the replay's device id with the generic
//      `ci/device-id.sh <its platform>`, and no workflow script runs jq over
//      `glight devices` output: that parsing lives in one tested script.
//  11. replay.sh's exit-code case labels for passed, failed and needs_agent
//      equal glight's own EXIT.OK, EXIT.TEST_FAILED and EXIT.INCOMPLETE
//      (src/output/envelope.js), and the codes its retry skips are exactly
//      EXIT.OK and EXIT.INCOMPLETE, so a renumbered exit code cannot leave the
//      copyable script classifying (or retrying) by stale numbers.
//  12. No annotation title in the workflow or its ci/ scripts contains a
//      comma: GitHub splits workflow-command properties on `,`, so
//      `::error title=Outage, not glight::` shows the title "Outage".
//  13. Steps named `(generic)` stay copyable: none names `tmdb` (any case,
//      so `ci/tmdb-check.sh` too) in its `run:`, `with.script` or `env:`, and
//      none sets REPLAY_PROBE. The probe is the top-level env's REPLAY_PROBE,
//      the per-app block a copy edits. The one exemption is an env entry that
//      only passes a secret through (`KEY: ${{ secrets.X }}`): secrets must
//      stay step-scoped (rule 3), so the replay steps carry the probe's.
//  14. The emulator step sets a device `profile`: without one the AVD is
//      320x640, where the app's top bar hides the "Popular films" title every
//      scenario waits for, so every Android replay fails at its first wait.
//  15. The iOS replay step stretches the engine's timeouts (#387): a hosted
//      macOS runner can take longer than the unscaled bounds to answer. Only
//      that step: anywhere else it would hide a slow Android emulator. The
//      value must be one glight accepts, or it is silently unscaled.
//  16. glight reads a subscenario only from the workspace's
//      .glight/subscenarios/, so each device job copies the top-level
//      `SUBSCENARIOS` glob (which resolves to exactly the files in
//      showcase-app/scenarios/subscenarios/) there, unquoted so the shell
//      expands it, after the step that runs `glight setup` and before the
//      replay. Without it every scenario that calls one fails to load.
//  17. The Android emulator step runs the generic `ci/settle-emulator.sh`
//      (resolved from the step's working directory to
//      showcase-app/ci/settle-emulator.sh, the one copy the Notesnook case
//      study runs too) after `adb install` and before the replay: a boot-time
//      "isn't responding" dialog over the launcher otherwise covers every
//      screen, and run 48112521567 lost all 16 Android scenarios to one.
//   And settle-emulator.sh itself, against a stub adb: it answers "Wait" on
//   an ANR dialog and then settles, and exits 1 when the device never settles.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { REPO_ROOT } = require('./docs-corpus');
const { loadWorkflow, asList, executedScripts, isAlways } = require('./workflow-guard');
const { EXIT } = require('../../src/output/envelope');
const { TIMEOUT_SCALE_ENV, MIN_TIMEOUT_SCALE, resolveTimeoutScale } = require('../../src/device/timeout-scale');

const WORKFLOW = '.github/workflows/showcase-replay.yml';
const REQUIRED_FILE = '.github/required-checks.json';
const REPLAY_SH = 'showcase-app/ci/replay.sh';
const TMDB_CHECK = 'showcase-app/ci/tmdb-check.sh';
const DEVICE_ID_SH = 'showcase-app/ci/device-id.sh';
const SETTLE_SH = 'showcase-app/ci/settle-emulator.sh';
const FILTER_STATE =
  'showcase-app/shared/src/commonMain/kotlin/io/github/sh3lan93/mobileautomator/showcase/data/FilterState.kt';
const TMDB_CLIENT =
  'showcase-app/shared/src/commonMain/kotlin/io/github/sh3lan93/mobileautomator/showcase/data/KtorTmdbClient.kt';
const SCENARIO_DIR = 'showcase-app/scenarios';
const SUBSCENARIO_DIR = `${SCENARIO_DIR}/subscenarios`;
const DEVICE_JOBS = ['android', 'ios'];
const DEVICE_JOB_PLATFORM = { android: 'android', ios: 'ios' };

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

/**
 * Every string leaf of a parsed YAML tree with its key path, so a rule can ask
 * "where does this text occur" without knowing the workflow's shape.
 */
function leaves(node, at = []) {
  if (typeof node === 'string') return [{ path: at, value: node }];
  if (Array.isArray(node)) return node.flatMap((v, i) => leaves(v, [...at, i]));
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([k, v]) => leaves(v, [...at, k]));
  }
  return [];
}

/** Every shell script a job runs (see workflow-guard's executedScripts). */
const scripts = (job) => executedScripts(job.steps);

/** `dir/*.json`-style glob → the file names it matches. Only `*` is supported, loudly. */
function resolveGlob(baseDir, glob) {
  const dir = path.posix.dirname(glob);
  const pattern = path.posix.basename(glob);
  if (/[?[\]{}]/.test(glob) || dir.includes('*')) {
    throw new Error(`unsupported glob "${glob}": only a "*" in the file name is understood here`);
  }
  const re = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+^$()|\\]/g, '\\$&')).join('[^/]*')}$`);
  const abs = path.join(REPO_ROOT, baseDir, dir);
  return fs.readdirSync(abs).filter((f) => re.test(f)).map((f) => path.posix.join(baseDir, dir, f)).sort();
}

describe('showcase replay workflow (#313)', () => {
  const wf = loadWorkflow(WORKFLOW);
  const jobs = wf.jobs || {};
  const env = wf.env || {};

  test('1. triggers are exactly schedule + workflow_dispatch', () => {
    const on = wf.on;
    expect(on && typeof on === 'object' && !Array.isArray(on)).toBe(true);
    expect(Object.keys(on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    expect(asList(on.schedule).map((s) => s.cron)).toEqual(['23 4 * * 1']);
  });

  test('2. no job of this workflow is a required check', () => {
    const { checks } = JSON.parse(read(REQUIRED_FILE));
    const names = Object.entries(jobs).map(([id, job]) => (job.name == null ? id : String(job.name)));
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => checks.includes(n))).toEqual([]);
  });

  test('3. the TMDB secret reaches steps only through env, and no script prints it', () => {
    const uses = leaves(wf).filter((l) => /secrets\.TMDB_API_KEY\b/.test(l.value));
    expect(uses.length).toBeGreaterThan(0);
    // Every occurrence is the value of an `env:` mapping entry: [..., 'env', NAME].
    const notEnv = uses.filter((l) => l.path[l.path.length - 2] !== 'env').map((l) => l.path.join('.'));
    expect(notEnv).toEqual([]);

    // The env names the secret is bound to, plus its own name.
    const names = new Set(['TMDB_API_KEY', ...uses.map((l) => String(l.path[l.path.length - 1]))]);
    const printed = [];
    for (const [id, job] of Object.entries(jobs)) {
      for (const script of scripts(job)) {
        expect(script).not.toMatch(/secrets\./);
        for (const line of script.split('\n')) {
          for (const name of names) {
            const ref = new RegExp(`\\$\\{?${name}\\b`);
            if (/\b(echo|printf|cat)\b/.test(line) && ref.test(line)) printed.push(`${id}: ${line.trim()}`);
          }
        }
      }
    }
    expect(printed).toEqual([]);
  });

  test('4. the key job gates tmdb and both device jobs; device jobs also need tmdb', () => {
    expect(jobs.key && jobs.key.outputs && jobs.key.outputs.has_key).toBeTruthy();
    for (const id of ['tmdb', ...DEVICE_JOBS]) {
      const job = jobs[id];
      expect(job).toBeDefined();
      expect(asList(job.needs || [])).toContain('key');
      expect(String(job.if || '')).toMatch(/needs\.key\.outputs\.has_key/);
    }
    for (const id of DEVICE_JOBS) expect(asList(jobs[id].needs)).toContain('tmdb');
  });

  test('5. both device jobs replay $SCENARIOS, which resolves to every shipped scenario', () => {
    expect(env.APP_DIR).toBe('showcase-app');
    const shipped = fs
      .readdirSync(path.join(REPO_ROOT, SCENARIO_DIR))
      .filter((f) => f.endsWith('.json'))
      .map((f) => `${SCENARIO_DIR}/${f}`)
      .sort();
    expect(shipped.length).toBeGreaterThanOrEqual(1);
    expect(resolveGlob(env.APP_DIR, String(env.SCENARIOS))).toEqual(shipped);

    for (const id of DEVICE_JOBS) {
      const call = scripts(jobs[id]).find((s) => s.includes('ci/replay.sh'));
      expect(call).toBeDefined();
      // Unquoted, so the shell expands the glob into one argument per scenario.
      expect(call).toMatch(/ci\/replay\.sh\b.*\s\$\{?SCENARIOS\}?(\s|$)/);
    }
  });

  test('6. replay.sh runs glight run with --device and --junit', () => {
    const sh = read(REPLAY_SH);
    expect(sh).toMatch(/^glight="\$\{GLIGHT:-glight\}"$/m);
    const run = sh.split('\n').find((l) => /"\$glight" run\b/.test(l));
    expect(run).toBeDefined();
    expect(run).toMatch(/\s--device\s/);
    expect(run).toMatch(/\s--junit\s/);
  });

  test('7. each device job uploads its artifacts with if: always()', () => {
    for (const id of DEVICE_JOBS) {
      const uploads = (jobs[id].steps || []).filter((s) => /^actions\/upload-artifact@/.test(String(s.uses || '')));
      expect(uploads.length).toBeGreaterThan(0);
      for (const s of uploads) expect(isAlways(s.if)).toBe(true);
    }
  });

  test("8. tmdb-check.sh's discover and search parameters and vote floor equal the Kotlin client's", () => {
    const sh = read(TMDB_CHECK);
    const kt = read(FILTER_STATE);

    const query = /fun toDiscoverQuery\(\)[\s\S]*?\n {4}\}\n/.exec(kt);
    expect(query).not.toBeNull();
    const ktKeys = new Set([...query[0].matchAll(/put\("([^"]+)"/g)].map((m) => m[1]));

    // Each `tmdb discover/movie` call with its backslash-continued "name=value" args.
    const calls = [...sh.matchAll(/^tmdb discover\/movie((?:[^\n]*\\\n)*[^\n]*)$/gm)];
    expect(calls.length).toBeGreaterThan(0);
    const shKeys = new Set(calls.flatMap((c) => [...c[1].matchAll(/"([^"=]+)=/g)].map((m) => m[1])));

    expect(ktKeys.size).toBeGreaterThan(0);
    expect([...shKeys].sort()).toEqual([...ktKeys].sort());

    // search/movie: every call sends exactly the names KtorTmdbClient.searchMovies does.
    const search = /fun searchMovies\([\s\S]*?call\("search\/movie", params = \{([\s\S]*?)\n\s*\}\)/.exec(
      read(TMDB_CLIENT),
    );
    expect(search).not.toBeNull();
    const ktSearch = [...search[1].matchAll(/parameter\("([^"]+)"/g)].map((m) => m[1]).sort();
    expect(ktSearch.length).toBeGreaterThan(0);
    const searchCalls = [...sh.matchAll(/^tmdb search\/movie (.*)$/gm)];
    expect(searchCalls.length).toBeGreaterThan(0);
    for (const c of searchCalls) {
      const names = c[1].trim().split(/\s+/).map((arg) => arg.replace(/^"/, '').split('=')[0]).sort();
      expect(names).toEqual(ktSearch);
    }

    const ktVotes = /const val MIN_VOTES_FOR_RATING = (\d+)/.exec(kt);
    const shVotes = /readonly MIN_VOTES_FOR_RATING=(\d+)/m.exec(sh);
    expect(ktVotes && shVotes).toBeTruthy();
    expect(shVotes[1]).toBe(ktVotes[1]);
  });

  test('9. glight installs from npm at GLIGHT_VERSION, never from a packed tarball', () => {
    expect(env.GLIGHT_VERSION).toBeTruthy();
    for (const id of DEVICE_JOBS) {
      const all = scripts(jobs[id]);
      expect(all.some((s) => /npm i(nstall)? -g "?glight-cli@\$\{?GLIGHT_VERSION\}?"?/.test(s))).toBe(true);
      expect(all.filter((s) => /npm pack|\.tgz\b/.test(s))).toEqual([]);
    }
  });

  test('10. each device job resolves its id with ci/device-id.sh, and no script parses glight devices itself', () => {
    for (const id of DEVICE_JOBS) {
      const platform = DEVICE_JOB_PLATFORM[id];
      const lines = scripts(jobs[id]).flatMap((s) => s.split('\n'));
      expect(lines.some((l) => new RegExp(`\\bci/device-id\\.sh ${platform}\\b`).test(l))).toBe(true);
    }
    const parsing = Object.entries(jobs).flatMap(([id, job]) =>
      scripts(job)
        .filter((s) => /\bmauto devices\b/.test(s) && /\bjq\b/.test(s))
        .map((s) => `${id}: ${s.trim().split('\n')[0]}`),
    );
    expect(parsing).toEqual([]);
  });

  test("11. replay.sh's exit-code labels equal glight's EXIT codes", () => {
    const sh = read(REPLAY_SH);
    // Each case arm: a numeric label line, then the `class=<name>;` it sets.
    const arms = Object.fromEntries(
      [...sh.matchAll(/^\s*(\d+)\)\s*\n\s*class=(passed|failed|needs_agent);/gm)].map((m) => [m[2], Number(m[1])]),
    );
    expect(arms).toEqual({ passed: EXIT.OK, failed: EXIT.TEST_FAILED, needs_agent: EXIT.INCOMPLETE });

    // The retry condition: `[ "$code" -ne N ]` tests on the line that gates it.
    const retry = sh.split('\n').filter((l) => /\$retries"?\s+-eq\s+1/.test(l));
    expect(retry).toHaveLength(1);
    const skipped = [...retry[0].matchAll(/"\$code"\s+-ne\s+(\d+)/g)].map((m) => Number(m[1])).sort();
    expect(skipped).toEqual([EXIT.OK, EXIT.INCOMPLETE].sort());
  });

  test('12. no annotation title contains a comma', () => {
    const titles = [];
    for (const file of [WORKFLOW, REPLAY_SH, TMDB_CHECK, DEVICE_ID_SH, SETTLE_SH]) {
      const text = read(file);
      for (const m of text.matchAll(/::(error|warning|notice) title=([^:]*)::/g)) titles.push({ file, title: m[2] });
      // replay.sh builds its annotation from a `title="…"` variable.
      for (const m of text.matchAll(/\btitle="([^"]*)"/g)) titles.push({ file, title: m[1] });
    }
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.some((t) => t.title === '$title')).toBe(true);
    expect(titles.filter((t) => t.title.includes(','))).toEqual([]);
  });

  test('13. generic steps name no TMDB and set no probe; the probe is top-level REPLAY_PROBE', () => {
    expect(typeof env.REPLAY_PROBE).toBe('string');
    expect(Object.keys(env)).toContain('REPLAY_PROBE');

    const generic = Object.entries(jobs).flatMap(([id, job]) =>
      (job.steps || []).filter((s) => s && String(s.name || '').includes('(generic)')).map((s) => ({ id, s })),
    );
    expect(generic.length).toBeGreaterThan(0);

    const secretPassthrough = (value) => /^\$\{\{\s*secrets\.[A-Za-z_][A-Za-z0-9_]*\s*\}\}$/.test(String(value).trim());
    const offenders = [];
    for (const { id, s } of generic) {
      const where = `${id} / ${s.name}`;
      for (const text of executedScripts([s])) {
        if (/tmdb/i.test(text)) offenders.push(`${where}: script names tmdb`);
      }
      for (const [name, value] of Object.entries(s.env || {})) {
        if (name === 'REPLAY_PROBE') offenders.push(`${where}: env sets REPLAY_PROBE`);
        if (secretPassthrough(value)) continue;
        if (/tmdb/i.test(name) || /tmdb/i.test(String(value))) offenders.push(`${where}: env ${name} names tmdb`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('14. the emulator step sets a device profile, not the 320x640 default', () => {
    const emulator = (jobs.android.steps || []).filter((s) => /^reactivecircus\/android-emulator-runner@/.test(String(s.uses || '')));
    expect(emulator).toHaveLength(1);
    expect(String((emulator[0].with || {}).profile || '').trim()).not.toBe('');
  });

  test("15. only the iOS replay step scales the engine's timeouts", () => {
    const set = leaves(wf).filter((l) => l.path[l.path.length - 1] === TIMEOUT_SCALE_ENV);
    expect(set).toHaveLength(1);
    const step = jobs.ios.steps.findIndex((s) => executedScripts([s]).some((x) => x.includes('ci/replay.sh')));
    expect(set[0].path).toEqual(['jobs', 'ios', 'steps', step, 'env', TIMEOUT_SCALE_ENV]);
    expect(resolveTimeoutScale({ [TIMEOUT_SCALE_ENV]: set[0].value })).toBeGreaterThan(MIN_TIMEOUT_SCALE);
  });

  test('16. each device job copies $SUBSCENARIOS into .glight/subscenarios/ after glight setup, before the replay', () => {
    const shipped = fs
      .readdirSync(path.join(REPO_ROOT, SUBSCENARIO_DIR))
      .filter((f) => f.endsWith('.json'))
      .map((f) => `${SUBSCENARIO_DIR}/${f}`)
      .sort();
    expect(shipped.length).toBeGreaterThanOrEqual(1);
    expect(resolveGlob(env.APP_DIR, String(env.SUBSCENARIOS))).toEqual(shipped);

    for (const id of DEVICE_JOBS) {
      const steps = jobs[id].steps || [];
      const at = (pred) => steps.findIndex((s) => executedScripts([s]).some(pred));
      const setup = at((x) => /^\s*glight setup\b/m.test(x));
      const copy = at((x) => /\bfor \w+ in \$\{?SUBSCENARIOS\}?;/.test(x) && /\bcp\b[^\n]*\.glight\/subscenarios\//.test(x));
      const replay = at((x) => x.includes('ci/replay.sh'));
      expect({ id, setup: setup >= 0, copy: copy >= 0, order: setup < copy && copy < replay })
        .toEqual({ id, setup: true, copy: true, order: true });
    }
  });

  test('17. the Android emulator settles after adb install and before the replay', () => {
    const emulator = (jobs.android.steps || []).filter((s) => /^reactivecircus\/android-emulator-runner@/.test(String(s.uses || '')));
    expect(emulator).toHaveLength(1);
    const dir = String((emulator[0].with || {})['working-directory'] || '.').replace(/\$\{\{\s*env\.APP_DIR\s*\}\}/, env.APP_DIR);
    const lines = String((emulator[0].with || {}).script || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const settle = lines.findIndex((l) => /^bash \S*settle-emulator\.sh$/.test(l));
    const install = lines.findIndex((l) => /^adb install\b/.test(l));
    const replay = lines.findIndex((l) => /\bci\/replay\.sh\b/.test(l));
    expect(settle).toBeGreaterThanOrEqual(0);
    expect(path.posix.normalize(path.posix.join(dir, lines[settle].split(/\s+/)[1]))).toBe(SETTLE_SH);
    expect({ install, settle, replay, order: install >= 0 && install < settle && settle < replay })
      .toEqual({ install, settle, replay, order: true });
  });
});

describe('settle-emulator.sh (#374, shared by the showcase and the case study)', () => {
  const script = path.join(REPO_ROOT, SETTLE_SH);
  let tmp;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'settle-'));
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // A stub adb: `dumpsys window` prints the next line of focus.txt (the last
  // one repeats), `cat` prints a UI dump with a "Wait" button, and every call
  // is logged to calls.txt.
  const run = (focusLines, extraEnv = {}) => {
    fs.writeFileSync(path.join(tmp, 'focus.txt'), `${focusLines.join('\n')}\n`);
    const adb = path.join(tmp, 'adb');
    fs.writeFileSync(
      adb,
      [
        '#!/usr/bin/env bash',
        `dir=${JSON.stringify(tmp)}`,
        'echo "$*" >> "$dir/calls.txt"',
        'case "$*" in',
        '  "shell dumpsys window")',
        '    n=$(cat "$dir/n" 2>/dev/null || echo 1)',
        '    line=$(sed -n "${n}p" "$dir/focus.txt"); [ -n "$line" ] || line=$(tail -n 1 "$dir/focus.txt")',
        '    echo "$((n + 1))" > "$dir/n"',
        '    echo "  mCurrentFocus=$line" ;;',
        '  "shell cat /sdcard/settle.xml")',
        '    echo \'<node index="0" text="Close app" bounds="[0,0][10,10]" /><node index="1" text="Wait" resource-id="" bounds="[100,200][300,400]" />\' ;;',
        'esac',
        'exit 0',
      ].join('\n')
    );
    fs.chmodSync(adb, 0o755);
    const res = spawnSync('bash', [script], {
      env: { ...process.env, PATH: `${tmp}:${process.env.PATH}`, SETTLE_INTERVAL: '0', ...extraEnv },
      encoding: 'utf8',
    });
    const calls = fs.readFileSync(path.join(tmp, 'calls.txt'), 'utf8').split('\n');
    return { status: res.status, calls, stderr: res.stderr };
  };

  test('turns error dialogs off, answers Wait on an ANR dialog, then settles', () => {
    const anr = 'Window{1 u0 Application Not Responding: com.android.systemui}';
    const home = 'Window{2 u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity}';
    const r = run([anr, home], { SETTLE_STABLE: '3' });
    expect(r.status).toBe(0);
    expect(r.calls[0]).toBe('shell settings put global hide_error_dialogs 1');
    expect(r.calls).toContain('shell input tap 200 300');
    expect(r.calls.filter((c) => c === 'shell dumpsys window')).toHaveLength(4);
  });

  test('exits 1 when the device never settles', () => {
    const r = run(['null'], { SETTLE_TIMEOUT: '1' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/did not settle/);
  });
});
