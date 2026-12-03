const fs = require('fs');
const path = require('path');

const {
  loadWatchList,
  marker,
  issueTitle,
  issueBody,
  plan,
  execute,
  ghClient,
  main,
  LABEL,
} = require('../../scripts/upstream-watch');

const UP = 'acme/engine#7';
const entry = (over = {}) => ({
  upstream: UP,
  local_issue: 12,
  workarounds: [{ file: 'src/a.js', symbol: 'doA' }],
  exit: 'drop doA',
  ...over,
});
const list = (over = {}) => ({ tracked: [entry()], references: [], ...over });

const CLOSED = {
  state: 'closed',
  state_reason: 'completed',
  closed_at: '2026-12-02T15:05:29Z',
  html_url: 'https://github.com/acme/engine/issues/7',
};
const OPEN = { state: 'open', state_reason: null, closed_at: null, html_url: 'https://github.com/acme/engine/issues/7' };

/** A fake client: reads from tables, records every write. */
function fakeClient({ upstream = {}, marked = [], fail = {} } = {}) {
  const writes = [];
  const reads = [];
  const maybeFail = (name) => {
    if (fail[name]) throw new Error(`${name} failed`);
  };
  return {
    writes,
    reads,
    async getIssue(ref) {
      reads.push(['getIssue', ref]);
      maybeFail('getIssue');
      if (!(ref in upstream)) throw new Error(`no such issue ${ref}`);
      return upstream[ref];
    },
    async listLabelled(repo, label) {
      reads.push(['listLabelled', repo, label]);
      maybeFail('listLabelled');
      return marked;
    },
    async ensureLabel(repo, label) {
      writes.push(['ensureLabel', repo, label]);
      maybeFail('ensureLabel');
    },
    async createIssue(repo, body) {
      writes.push(['createIssue', repo, body]);
      maybeFail('createIssue');
      return { number: 99, html_url: `https://github.com/${repo}/issues/99` };
    },
    async updateIssue(repo, number, body) {
      writes.push(['updateIssue', repo, number, body]);
      maybeFail('updateIssue');
      return { number, html_url: `https://github.com/${repo}/issues/${number}` };
    },
  };
}

const REPO = 'me/app';

describe('loadWatchList', () => {
  test('accepts a well-formed list and the real file', () => {
    expect(loadWatchList(JSON.stringify(list()))).toEqual(list());
    const real = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'upstream-watch.json'), 'utf8');
    expect(loadWatchList(real).tracked.length).toBeGreaterThan(0);
  });

  test('rejects text that is not JSON', () => {
    expect(() => loadWatchList('{')).toThrow(/not JSON/);
  });

  test('rejects a top level that is not an object', () => {
    expect(() => loadWatchList('[]')).toThrow(/object/);
  });

  test.each([
    ['an unknown top-level key', { extra: 1 }, /unknown key "extra"/],
    ['tracked not an array', { tracked: {} }, /"tracked"/],
    ['tracked empty', { tracked: [] }, /"tracked"/],
    ['references not an array', { references: null }, /"references"/],
    ['an upstream that is not owner/repo#N', { tracked: [entry({ upstream: 'engine#7' })] }, /"upstream"/],
    ['an upstream with #0', { tracked: [entry({ upstream: 'acme/engine#0' })] }, /"upstream"/],
    ['local_issue as a string', { tracked: [entry({ local_issue: '12' })] }, /"local_issue"/],
    ['local_issue zero', { tracked: [entry({ local_issue: 0 })] }, /"local_issue"/],
    ['workarounds empty', { tracked: [entry({ workarounds: [] })] }, /"workarounds"/],
    ['a workaround without a symbol', { tracked: [entry({ workarounds: [{ file: 'a.js' }] })] }, /"symbol"/],
    ['a workaround with an empty file', { tracked: [entry({ workarounds: [{ file: '', symbol: 's' }] })] }, /"file"/],
    ['a workaround with an unknown key', { tracked: [entry({ workarounds: [{ file: 'a', symbol: 's', line: 3 }] })] }, /unknown key "line"/],
    ['an empty exit', { tracked: [entry({ exit: ' ' })] }, /"exit"/],
    ['an empty acknowledged', { tracked: [entry({ acknowledged: '' })] }, /"acknowledged"/],
    ['an unknown tracked key', { tracked: [entry({ owner: 'x' })] }, /unknown key "owner"/],
    ['a duplicate upstream', { tracked: [entry(), entry()] }, /duplicate.*acme\/engine#7/],
    ['a reference without a reason', { references: [{ upstream: 'acme/engine#8', file: 'a.js' }] }, /"reason"/],
    ['a reference with a bad upstream', { references: [{ upstream: 'x', file: 'a.js', reason: 'r' }] }, /"upstream"/],
    ['a reference with an unknown key', { references: [{ upstream: 'acme/engine#8', file: 'a.js', reason: 'r', x: 1 }] }, /unknown key "x"/],
  ])('rejects %s', (_label, over, message) => {
    expect(() => loadWatchList(JSON.stringify(list(over)))).toThrow(message);
  });

  test('rejects a tracked entry missing local_issue (null must be explicit)', () => {
    const e = entry();
    delete e.local_issue;
    expect(() => loadWatchList(JSON.stringify(list({ tracked: [e] })))).toThrow(/"local_issue"/);
  });

  test('accepts a null local_issue', () => {
    expect(() => loadWatchList(JSON.stringify(list({ tracked: [entry({ local_issue: null })] })))).not.toThrow();
  });
});

describe('issue text', () => {
  test('the marker names the upstream exactly', () => {
    expect(marker(UP)).toBe('<!-- upstream-watch: acme/engine#7 -->');
  });

  test('the title names the upstream', () => {
    expect(issueTitle(entry())).toBe('Upstream closed: acme/engine#7 — remove the workaround');
  });

  test('the body names the upstream URL, close date, every workaround, the exit, the local issue and the marker', () => {
    const body = issueBody(entry({ workarounds: [{ file: 'src/a.js', symbol: 'doA' }, { file: 'src/b.js', symbol: 'B' }] }), CLOSED);
    expect(body).toContain('https://github.com/acme/engine/issues/7');
    expect(body).toContain('2026-12-02');
    expect(body).toContain('`src/a.js`');
    expect(body).toContain('`doA`');
    expect(body).toContain('`src/b.js`');
    expect(body).toContain('`B`');
    expect(body).toContain('drop doA');
    expect(body).toContain('#12');
    expect(body).toContain(marker(UP));
  });

  test('the body says there is no local issue when there is none', () => {
    expect(issueBody(entry({ local_issue: null }), CLOSED)).toMatch(/Local issue: none/);
  });
});

describe('plan', () => {
  test('an open upstream needs nothing, and no issue search runs', async () => {
    const client = fakeClient({ upstream: { [UP]: OPEN } });
    const steps = await plan(list(), client, REPO);
    expect(steps).toEqual([expect.objectContaining({ upstream: UP, action: 'none' })]);
    expect(client.reads.map((r) => r[0])).toEqual(['getIssue']);
  });

  test('an acknowledged entry is skipped without reading upstream', async () => {
    const client = fakeClient();
    const steps = await plan(list({ tracked: [entry({ acknowledged: '2026-12-03: handled' })] }), client, REPO);
    expect(steps).toEqual([expect.objectContaining({ upstream: UP, action: 'acknowledged' })]);
    expect(client.reads).toEqual([]);
  });

  test('a closed upstream with no marked issue plans a create', async () => {
    const client = fakeClient({ upstream: { [UP]: CLOSED }, marked: [] });
    const [step] = await plan(list(), client, REPO);
    expect(step.action).toBe('create');
    expect(step.title).toBe(issueTitle(entry()));
    expect(step.body).toBe(issueBody(entry(), CLOSED));
    expect(client.reads).toContainEqual(['listLabelled', REPO, LABEL]);
  });

  test('a closed upstream with an open marked issue plans an update', async () => {
    const marked = [{ number: 5, state: 'open', body: `old\n${marker(UP)}` }];
    const [step] = await plan(list(), fakeClient({ upstream: { [UP]: CLOSED }, marked }), REPO);
    expect(step).toEqual(expect.objectContaining({ action: 'update', number: 5 }));
  });

  test('an open marked issue whose body is already current needs no write', async () => {
    const marked = [{ number: 5, state: 'open', body: issueBody(entry(), CLOSED) }];
    const [step] = await plan(list(), fakeClient({ upstream: { [UP]: CLOSED }, marked }), REPO);
    expect(step).toEqual(expect.objectContaining({ action: 'current', number: 5 }));
  });

  test('a closed marked issue is left alone', async () => {
    const marked = [{ number: 5, state: 'closed', body: marker(UP) }];
    const [step] = await plan(list(), fakeClient({ upstream: { [UP]: CLOSED }, marked }), REPO);
    expect(step).toEqual(expect.objectContaining({ action: 'handled', number: 5 }));
  });

  test('a marker for a longer issue number does not match', async () => {
    const marked = [{ number: 5, state: 'open', body: marker('acme/engine#70') }];
    const [step] = await plan(list(), fakeClient({ upstream: { [UP]: CLOSED }, marked }), REPO);
    expect(step.action).toBe('create');
  });

  test('an API error propagates', async () => {
    await expect(plan(list(), fakeClient({ upstream: { [UP]: CLOSED }, fail: { getIssue: true } }), REPO)).rejects.toThrow(
      /getIssue failed/,
    );
    await expect(plan(list(), fakeClient({ upstream: { [UP]: CLOSED }, fail: { listLabelled: true } }), REPO)).rejects.toThrow(
      /listLabelled failed/,
    );
  });
});

describe('execute', () => {
  const create = { upstream: UP, action: 'create', title: 'T', body: 'B' };
  const update = { upstream: UP, action: 'update', number: 5, body: 'B' };

  test('create ensures the label, then opens a labelled issue', async () => {
    const client = fakeClient();
    await execute([create], client, REPO);
    expect(client.writes).toEqual([
      ['ensureLabel', REPO, LABEL],
      ['createIssue', REPO, { title: 'T', body: 'B', labels: [LABEL] }],
    ]);
  });

  test('update rewrites the body only', async () => {
    const client = fakeClient();
    await execute([update], client, REPO);
    expect(client.writes).toEqual([['updateIssue', REPO, 5, { body: 'B' }]]);
  });

  test('none, acknowledged, current and handled write nothing', async () => {
    const client = fakeClient();
    await execute(
      ['none', 'acknowledged', 'current', 'handled'].map((action) => ({ upstream: UP, action })),
      client,
      REPO,
    );
    expect(client.writes).toEqual([]);
  });

  test('a write error propagates', async () => {
    await expect(execute([create], fakeClient({ fail: { createIssue: true } }), REPO)).rejects.toThrow(/createIssue failed/);
  });
});

describe('ghClient', () => {
  const okSpawn = (stdoutFor) => {
    const calls = [];
    const spawn = (cmd, args, opts) => {
      calls.push({ cmd, args, input: opts && opts.input });
      return { status: 0, stdout: stdoutFor(args) };
    };
    return { calls, spawn };
  };

  test('getIssue reads the upstream issue through gh api', () => {
    const { calls, spawn } = okSpawn(() => JSON.stringify(CLOSED));
    expect(ghClient(spawn).getIssue('acme/engine#7')).toEqual(CLOSED);
    expect(calls[0].cmd).toBe('gh');
    expect(calls[0].args).toEqual(['api', 'repos/acme/engine/issues/7']);
  });

  test('listLabelled pages through every issue in any state and drops pull requests', () => {
    const lines = [
      JSON.stringify({ number: 1, state: 'open', body: 'a' }),
      JSON.stringify({ number: 2, state: 'closed', body: null, pull_request: {} }),
      JSON.stringify({ number: 3, state: 'closed', body: 'c' }),
    ].join('\n');
    const { calls, spawn } = okSpawn(() => `${lines}\n`);
    const issues = ghClient(spawn).listLabelled(REPO, LABEL);
    expect(issues.map((i) => i.number)).toEqual([1, 3]);
    expect(calls[0].args).toEqual(expect.arrayContaining(['--paginate']));
    expect(calls[0].args.join(' ')).toMatch(/repos\/me\/app\/issues\?labels=upstream-watch&state=all/);
  });

  test('ensureLabel tolerates an existing label: a 422, then the label reads back', () => {
    const calls = [];
    const spawn = (cmd, args) => {
      calls.push(args);
      if (args.includes('POST')) return { status: 1, stdout: '{"errors":[{"code":"already_exists"}]}', stderr: 'gh: Validation Failed (HTTP 422)' };
      return { status: 0, stdout: JSON.stringify({ name: LABEL }) };
    };
    expect(() => ghClient(spawn).ensureLabel(REPO, LABEL)).not.toThrow();
    expect(calls[1]).toEqual(['api', 'repos/me/app/labels/upstream-watch']);
  });

  test('ensureLabel rethrows a 422 when the label does not read back', () => {
    const spawn = (cmd, args) =>
      args.includes('POST')
        ? { status: 1, stdout: '', stderr: 'gh: Validation Failed (HTTP 422)' }
        : { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
    expect(() => ghClient(spawn).ensureLabel(REPO, LABEL)).toThrow(/404/);
  });

  test('ensureLabel rethrows any other failure', () => {
    const spawn = () => ({ status: 1, stdout: '', stderr: 'gh: Resource not accessible by integration (HTTP 403)' });
    expect(() => ghClient(spawn).ensureLabel(REPO, LABEL)).toThrow(/403/);
  });

  test('createIssue and updateIssue send JSON on stdin', () => {
    const { calls, spawn } = okSpawn(() => JSON.stringify({ number: 9, html_url: 'u' }));
    const client = ghClient(spawn);
    client.createIssue(REPO, { title: 'T', body: 'B', labels: [LABEL] });
    client.updateIssue(REPO, 9, { body: 'B' });
    expect(calls[0].args).toEqual(['api', '--method', 'POST', 'repos/me/app/issues', '--input', '-']);
    expect(JSON.parse(calls[0].input)).toEqual({ title: 'T', body: 'B', labels: [LABEL] });
    expect(calls[1].args).toEqual(['api', '--method', 'PATCH', 'repos/me/app/issues/9', '--input', '-']);
  });

  test('a gh failure throws', () => {
    const spawn = () => ({ status: 1, stdout: '', stderr: 'HTTP 500' });
    expect(() => ghClient(spawn).getIssue(UP)).toThrow(/500/);
  });

  test('non-JSON output throws a named error (apply-ruleset\'s ghJson)', () => {
    const { spawn } = okSpawn(() => '<html>rate limited</html>');
    expect(() => ghClient(spawn).getIssue(UP)).toThrow(/did not return JSON: <html>/);
  });
});

describe('main', () => {
  const run = async ({ argv = [], env = { GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: 't' }, client, text = JSON.stringify(list()) } = {}) => {
    const out = [];
    const code = await main({ argv, env, readFile: () => text, makeClient: () => client, log: (l) => out.push(l) });
    return { code, out: out.join('\n') };
  };

  test('a closed upstream opens an issue and exits 0', async () => {
    const client = fakeClient({ upstream: { [UP]: CLOSED } });
    const { code, out } = await run({ client });
    expect(code).toBe(0);
    expect(client.writes.map((w) => w[0])).toEqual(['ensureLabel', 'createIssue']);
    expect(out).toMatch(/acme\/engine#7/);
  });

  test('--dry-run prints the plan and writes nothing', async () => {
    const client = fakeClient({ upstream: { [UP]: CLOSED } });
    const { code, out } = await run({ argv: ['--dry-run'], client });
    expect(code).toBe(0);
    expect(client.writes).toEqual([]);
    expect(out).toMatch(/would create/i);
    expect(out).toContain(marker(UP));
  });

  test('--repo overrides GITHUB_REPOSITORY', async () => {
    const client = fakeClient({ upstream: { [UP]: CLOSED } });
    await run({ argv: ['--repo', 'other/repo'], client });
    expect(client.writes[1][1]).toBe('other/repo');
  });

  test('an API error exits non-zero', async () => {
    const { code, out } = await run({ client: fakeClient({ upstream: { [UP]: CLOSED }, fail: { createIssue: true } }) });
    expect(code).not.toBe(0);
    expect(out).toMatch(/createIssue failed/);
  });

  test('a bad list exits non-zero before any API call', async () => {
    const client = fakeClient();
    const { code } = await run({ client, text: '{"tracked": []}' });
    expect(code).not.toBe(0);
    expect(client.reads).toEqual([]);
  });

  test('a missing repo or token exits non-zero', async () => {
    expect((await run({ env: { GITHUB_TOKEN: 't' }, client: fakeClient() })).code).not.toBe(0);
    expect((await run({ env: { GITHUB_REPOSITORY: REPO }, client: fakeClient() })).code).not.toBe(0);
  });

  test('an unknown argument exits non-zero', async () => {
    expect((await run({ argv: ['--apply'], client: fakeClient() })).code).not.toBe(0);
  });
});
