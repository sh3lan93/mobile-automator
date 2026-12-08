'use strict';

// tests/lint/case-study-workflow.test.js
//
// #374 (1.0 gate #267): `.github/workflows/case-study-notesnook.yml` measures
// the case-study suite on the Notesnook Android app, 5 runs x 2 engines with
// retries off. It is dispatched by hand, rarely, and its numbers are
// published, so a wiring change that skews them (a retry, a missing engine,
// an unpinned glight) would only show as a wrong table. Fail when:
//
//   a. the triggers are anything but `workflow_dispatch`: it must never run on
//      a PR, a push or a schedule (the cost decision).
//   b. a job's check name (matrix-expanded) is in `.github/required-checks.json`.
//   c. REPLAY_RETRIES is not '0' in the top-level env, or any job, step or
//      script sets it again: a retry turns a flake into a pass.
//   d. the replay does not call `showcase-app/ci/replay.sh` and
//      `showcase-app/ci/device-id.sh` (paths resolved from the step's working
//      directory), or a copy of either exists under `case-study/`: one copy.
//   e. the matrix engines are not exactly the config schema's `engine` enum,
//      or the matrix runs are not 1..5, or `fail-fast` is not false.
//   f. GLIGHT_VERSION is not an exact semver (`latest` would measure whatever
//      npm serves that day), or npm does not install the package at it.
//   q. the install step does not check the command the package installs, a
//      shared script's default binary is not that command, or the workflow
//      sets GLIGHT anywhere: the shared scripts must run the pinned install.
//   g. `ci/fetch-apk.sh x86_64 <dest>` does not run before the `adb install`
//      of that same <dest>, or app.env lacks a 64-hex SHA-256 for an APK URL.
//   h. an upload-artifact step lacks `if: always()`.
//   i. the aggregate job does not need `replay`, lacks `if: always()`, or does
//      not run `case-study/notesnook/ci/aggregate.js`.
//   j. any job or step is neutralised (workflow-guard's neutraliserProblems).
//   k. the replay line stops writing meta.json or stops failing on a replay.sh
//      exit above 1: a scenario failure is a result, a harness failure is not.
//   l. the scenario glob is not `scenarios/*.json`.
//   m. a run's artifact is not exactly the replay's OUT directory (several
//      paths would be rooted at their common ancestor, nesting meta.json
//      below where aggregate.js reads it), a replay-job step after the
//      emulator lacks `if: always()`, or the aggregate job's download is not
//      `case-study-*` with merge-multiple false (one directory per run).
//   p. the emulator script's first line is not `bash ci/settle-emulator.sh`:
//      a boot-time ANR dialog over the app would be counted as failed
//      scenarios (the first dispatch lost 5 of 10 runs to one).
//   And fetch-apk.sh itself: a checksum mismatch exits 1 and deletes the file,
//   a match exits 0, an unknown ABI exits 64. And settle-emulator.sh, against a
//   stub adb: it answers "Wait" on an ANR dialog and then settles, and exits 1
//   when the device never settles.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const { REPO_ROOT, repoFiles } = require('./docs-corpus');
const {
  loadWorkflow,
  asList,
  executedScripts,
  isAlways,
  neutraliserProblems,
  requiredNames,
} = require('./workflow-guard');
const { appEnv } = require('./case-study-app');
const { REPLAY_SCRIPT, replayClasses } = require('./replay-classes');
const { loadPolicy } = require('../../scripts/apply-ruleset');
const { CLI_NAME, PACKAGE_NAME } = require('../../src/brand');

const WORKFLOW = '.github/workflows/case-study-notesnook.yml';
const REQUIRED_FILE = '.github/required-checks.json';
const CONFIG_SCHEMA = 'src/schemas/config_schema.json';
const CASE_ROOT = 'case-study';
const FETCH_APK = 'case-study/notesnook/ci/fetch-apk.sh';
const SHARED = { 'replay.sh': REPLAY_SCRIPT, 'device-id.sh': 'showcase-app/ci/device-id.sh' };
const AGGREGATE = 'case-study/notesnook/ci/aggregate.js';
const SETTLE = 'case-study/notesnook/ci/settle-emulator.sh';
const EMULATOR = /^reactivecircus\/android-emulator-runner@/;
const UPLOAD = /^actions\/upload-artifact@/;

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

/** A `${{ env.X }}` working directory, resolved against the workflow's top-level env. */
function resolveDir(value, env) {
  return String(value || '.').replace(/\$\{\{\s*env\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (_, k) => {
    if (!(k in env)) throw new Error(`working-directory names env.${k}, which the top-level env does not set`);
    return String(env[k]);
  });
}

describe('case-study workflow (#374)', () => {
  const wf = loadWorkflow(WORKFLOW);
  const jobs = wf.jobs || {};
  const env = wf.env || {};
  const replay = jobs.replay || {};
  const replaySteps = replay.steps || [];
  const emulator = replaySteps.filter((s) => s && EMULATOR.test(String(s.uses || '')));

  test('a. the only trigger is workflow_dispatch', () => {
    const on = wf.on;
    expect(on && typeof on === 'object' && !Array.isArray(on)).toBe(true);
    expect(Object.keys(on)).toEqual(['workflow_dispatch']);
  });

  test('b. no job of this workflow is a required check', () => {
    const { checks } = loadPolicy(read(REQUIRED_FILE));
    expect(Object.keys(jobs).length).toBeGreaterThan(0);
    const required = Object.entries(jobs).flatMap(([id, job]) => requiredNames(job, id, checks));
    expect(required).toEqual([]);
  });

  test("c. REPLAY_RETRIES is '0' at the top level and set nowhere else", () => {
    expect(env.REPLAY_RETRIES).toBe('0');
    const overrides = [];
    for (const [id, job] of Object.entries(jobs)) {
      if ('REPLAY_RETRIES' in (job.env || {})) overrides.push(`job ${id}: env`);
      (job.steps || []).filter(Boolean).forEach((s, i) => {
        const where = `job ${id}, step ${s.name || i}`;
        if ('REPLAY_RETRIES' in (s.env || {})) overrides.push(`${where}: env`);
        if ('REPLAY_RETRIES' in (s.with || {})) overrides.push(`${where}: with`);
        for (const script of executedScripts([s])) {
          if (/\bREPLAY_RETRIES=/.test(script)) overrides.push(`${where}: script`);
        }
      });
    }
    expect(overrides).toEqual([]);
  });

  test('d. the replay calls the shared replay.sh and device-id.sh, and case-study/ has no copy', () => {
    expect(emulator).toHaveLength(1);
    const dir = resolveDir(emulator[0].with && emulator[0].with['working-directory'], env);
    const script = String((emulator[0].with || {}).script || '');
    for (const [base, target] of Object.entries(SHARED)) {
      const calls = [...script.matchAll(new RegExp(`\\bbash\\s+(\\S*${base.replace('.', '\\.')})`, 'g'))].map((m) => m[1]);
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) expect(path.posix.normalize(path.posix.join(dir, call))).toBe(target);
    }
    expect(script).toMatch(/device-id\.sh android\b/);

    const shared = Object.values(SHARED).map(read);
    const copies = repoFiles(CASE_ROOT).filter(
      (f) => Object.keys(SHARED).includes(path.posix.basename(f)) || shared.includes(read(f)),
    );
    expect(copies).toEqual([]);
  });

  test("e. the matrix is the config schema's engines x runs 1..5, fail-fast off", () => {
    const schema = JSON.parse(read(CONFIG_SCHEMA));
    const engines = schema.properties.engine.enum;
    expect(engines.length).toBeGreaterThan(1);
    const strategy = replay.strategy || {};
    expect(strategy['fail-fast']).toBe(false);
    expect([...strategy.matrix.engine].sort()).toEqual([...engines].sort());
    expect(strategy.matrix.engine).toHaveLength(new Set(strategy.matrix.engine).size);
    expect(strategy.matrix.run).toEqual([1, 2, 3, 4, 5]);
    // The engine reaches the workspace config.
    const sets = executedScripts(replaySteps).filter((s) => new RegExp(`\\b${CLI_NAME} config set engine\\b`).test(s));
    expect(sets).toHaveLength(1);
    const setStep = replaySteps.find((s) => s && s.run === sets[0]);
    expect(String((setStep.env || {}).ENGINE)).toMatch(/^\$\{\{\s*matrix\.engine\s*\}\}$/);
    expect(sets[0]).toMatch(new RegExp(`${CLI_NAME} config set engine "\\$ENGINE"`));
  });

  test('f. GLIGHT_VERSION is an exact semver and is what npm installs', () => {
    expect(String(env.GLIGHT_VERSION)).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
    const install = new RegExp(`npm i(nstall)? -g "${PACKAGE_NAME}@\\$\\{GLIGHT_VERSION\\}"`);
    expect(executedScripts(replaySteps).some((s) => install.test(s))).toBe(true);
  });

  test('q. the shared scripts run the command the pinned release installs', () => {
    const installed = executedScripts(replaySteps)
      .map((x) => /^\s*(\S+) --version$/m.exec(x))
      .filter(Boolean)
      .map((m) => m[1]);
    expect(installed).toEqual([CLI_NAME]);
    for (const file of Object.values(SHARED)) expect(read(file)).toMatch(new RegExp(`^\\w+="\\$\\{GLIGHT:-${CLI_NAME}\\}"$`, 'm'));
    const overrides = 'GLIGHT' in env ? ['top-level env'] : [];
    for (const [id, job] of Object.entries(jobs)) {
      if ('GLIGHT' in (job.env || {})) overrides.push(`job ${id}`);
      (job.steps || []).filter(Boolean).forEach((x, i) => {
        if ('GLIGHT' in (x.env || {})) overrides.push(`job ${id}, step ${x.name || i}`);
      });
    }
    expect(overrides).toEqual([]);
  });

  test('g. fetch-apk.sh runs before the install of the file it fetched; app.env pins every APK', () => {
    const fetchAt = replaySteps.findIndex((s) => s && /\bbash ci\/fetch-apk\.sh x86_64 /.test(String(s.run || '')));
    expect(fetchAt).toBeGreaterThanOrEqual(0);
    const replayDir = resolveDir(((replay.defaults || {}).run || {})['working-directory'], env);
    expect(path.posix.join(replayDir, 'ci/fetch-apk.sh')).toBe(FETCH_APK);
    const dest = /fetch-apk\.sh x86_64 (\S+)/.exec(replaySteps[fetchAt].run)[1];

    const installAt = replaySteps.findIndex((s) => executedScripts([s]).some((x) => /\badb install\b/.test(x)));
    expect(installAt).toBeGreaterThan(fetchAt);
    const install = executedScripts([replaySteps[installAt]]).join('\n');
    expect(install).toContain(`adb install ${dest}`);

    const vars = appEnv();
    const urls = Object.keys(vars).filter((k) => k.startsWith('APK_URL_'));
    expect(urls.length).toBeGreaterThan(0);
    expect(urls).toContain('APK_URL_X86_64');
    for (const k of urls) {
      expect(vars[k]).toMatch(/^https:\/\//);
      expect(vars[k.replace('APK_URL_', 'APK_SHA256_')]).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  test('h. every artifact upload runs with if: always()', () => {
    const uploads = Object.values(jobs).flatMap((j) => (j.steps || []).filter((s) => s && UPLOAD.test(String(s.uses || ''))));
    expect(uploads.length).toBeGreaterThanOrEqual(2);
    for (const s of uploads) expect(isAlways(s.if)).toBe(true);
  });

  test('i. the aggregate job needs replay, always runs, and runs aggregate.js', () => {
    const agg = jobs.aggregate;
    expect(agg).toBeDefined();
    expect(asList(agg.needs)).toContain('replay');
    expect(isAlways(agg.if)).toBe(true);
    const scripts = executedScripts(agg.steps);
    expect(scripts.some((s) => new RegExp(`^node ${AGGREGATE.replace(/\./g, '\\.')}\\s`, 'm').test(s))).toBe(true);
  });

  test('j. no job or step is neutralised', () => {
    const problems = Object.entries(jobs).flatMap(([id, job]) => neutraliserProblems(id, job));
    expect(problems).toEqual([]);
  });

  test('k. the replay line writes meta.json and fails only on a replay.sh exit above 1', () => {
    const lines = String((emulator[0].with || {}).script || '').split('\n');
    const line = lines.find((l) => /replay\.sh/.test(l));
    expect(line).toBeDefined();
    expect(line).toMatch(/\{ bash \S*replay\.sh [^;]*; RC=\$\?; \}/);
    expect(line).toMatch(/"engine":"%s","run":%s,"suite_seconds":%s/);
    expect(line).toMatch(/> "\$OUT\/meta\.json"/);
    expect(line).toMatch(/&& \[ "\$RC" -le 1 \]\s*$/);
  });

  test("m. each run's artifact is exactly the replay's OUT directory, so meta.json sits at its root", () => {
    const out = String((emulator[0].env || {}).OUT || '');
    expect(out).toMatch(/\S/);
    const uploads = replaySteps.filter((s) => s && UPLOAD.test(String(s.uses || '')));
    expect(uploads).toHaveLength(1);
    expect(String(uploads[0].with.path).trim()).toBe(out);
    expect(String(uploads[0].with.name)).toMatch(/^case-study-/);
    // Every step after the replay (the copy into OUT, the upload) runs even
    // when the harness failed: that run's evidence matters most.
    const after = replaySteps.slice(replaySteps.indexOf(emulator[0]) + 1).filter(Boolean);
    expect(after.length).toBeGreaterThanOrEqual(1);
    for (const s of after) expect([s.name, isAlways(s.if)]).toEqual([s.name, true]);
    const agg = (jobs.aggregate.steps || []).find((s) => s && /^actions\/download-artifact@/.test(String(s.uses || '')));
    expect(agg).toBeDefined();
    expect(agg.with.pattern).toBe('case-study-*');
    expect(agg.with['merge-multiple']).toBe(false);
  });

  test('l. the scenario glob is scenarios/*.json, unquoted in the replay call', () => {
    expect(env.SCENARIOS).toBe('scenarios/*.json');
    expect(String((emulator[0].with || {}).script || '')).toMatch(/replay\.sh\b.*\s\$\{?SCENARIOS\}?(\s|;|$)/);
  });

  test("n. aggregate.js knows exactly replay.sh's classes, with the retry-only one rejected", () => {
    // A class replay.sh adds or renames must not be counted silently as a
    // failure in the published numbers: aggregate.js treats anything outside
    // RESULT_CLASSES as a harness error, so the two lists must stay equal.
    const { RESULT_CLASSES, RETRY_ONLY_CLASS } = require(path.join(REPO_ROOT, AGGREGATE));
    expect([...RESULT_CLASSES, RETRY_ONLY_CLASS].sort()).toEqual(replayClasses());
    expect(RESULT_CLASSES).not.toContain(RETRY_ONLY_CLASS);
  });

  test('o. app.env sets each key once, so the guards and fetch-apk.sh read the same values', () => {
    expect(() => appEnv()).not.toThrow();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'app-env-'));
    try {
      const dup = path.join(tmp, 'app.env');
      fs.writeFileSync(dup, `APK_SHA256_X86_64=${'a'.repeat(64)}\nAPK_SHA256_X86_64=${'b'.repeat(64)}\n`);
      expect(() => appEnv(path.relative(REPO_ROOT, dup))).toThrow(/APK_SHA256_X86_64 more than once/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('p. the emulator settles before anything else runs on it', () => {
    const lines = String((emulator[0].with || {}).script || '').split('\n').filter((l) => l.trim());
    expect(lines[0].trim()).toBe('bash ci/settle-emulator.sh');
    expect(path.posix.join(String(emulator[0].with['working-directory']).replace('${{ env.CASE_DIR }}', env.CASE_DIR), 'ci/settle-emulator.sh')).toBe(SETTLE);
  });
});

describe('settle-emulator.sh (#374)', () => {
  const script = path.join(REPO_ROOT, SETTLE);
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

describe('fetch-apk.sh (#374)', () => {
  const script = path.join(REPO_ROOT, FETCH_APK);
  let tmp;
  let apk;
  let sha;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-apk-'));
    apk = path.join(tmp, 'source.apk');
    fs.writeFileSync(apk, 'not really an apk\n');
    sha = crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex');
  });
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const fetch = (want, abi = 'x86_64') => {
    const envFile = path.join(tmp, `${want}.env`);
    fs.writeFileSync(envFile, `# test\nAPK_URL_X86_64=file://${apk}\nAPK_SHA256_X86_64=${want}\n`);
    const dest = path.join(tmp, 'out', `${want}.apk`);
    const res = spawnSync('bash', [script, abi, dest], {
      env: { ...process.env, CASE_APP_ENV: envFile },
      encoding: 'utf8',
    });
    return { status: res.status, exists: fs.existsSync(dest), stderr: res.stderr };
  };

  test('a matching checksum keeps the file and exits 0', () => {
    expect(fetch(sha)).toMatchObject({ status: 0, exists: true });
  });

  test('a mismatched checksum deletes the file and exits 1', () => {
    const r = fetch('0'.repeat(64));
    expect(r).toMatchObject({ status: 1, exists: false });
    expect(r.stderr).toMatch(/checksum mismatch/);
  });

  test('an unknown ABI exits 64', () => {
    expect(fetch(sha, 'mips').status).toBe(64);
  });
});
