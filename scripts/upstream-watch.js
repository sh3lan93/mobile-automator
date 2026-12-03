#!/usr/bin/env node
'use strict';

// Flag a closed upstream issue that one of our workarounds exists for (#405).
//
// .github/upstream-watch.json lists every upstream issue a workaround here
// depends on: the files and symbols of the workaround, the condition that
// removes it, and the local issue that tracks it. Nothing told us when one of
// those issues was fixed, and a workaround that outlives its bug is dead code
// nobody can safely remove. This script reads the state of each tracked
// upstream issue and, when one has closed, opens an issue in this repo (label
// `upstream-watch`) that names the workaround to remove.
//
//   node scripts/upstream-watch.js [--dry-run] [--repo owner/name] [--list path]
//
//   exit 0  done (or, with --dry-run, planned and printed; reads still happen)
//   exit 2  could not run: bad arguments, a bad list, or a GitHub call failed
//
// Per tracked entry:
//   - `acknowledged` set: already closed upstream and decided here; skipped.
//   - upstream open: nothing to do.
//   - upstream closed: the issue here carrying its marker comment
//     (`<!-- upstream-watch: owner/repo#N -->`) among `upstream-watch` issues
//     in any state is found; open → its body is brought up to date, closed →
//     left alone (someone handled it), none → one is created.
//
// The repo comes from --repo or GITHUB_REPOSITORY, the token from
// GITHUB_TOKEN (gh reads it from the environment). GitHub is called through
// scripts/apply-ruleset.js's gh runner. The weekly workflow is
// .github/workflows/upstream-watch.yml; tests/lint/upstream-citations.test.js
// reads the list through loadWatchList, so the guard and this script share
// one parser.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { gh } = require('./apply-ruleset');

const DEFAULT_LIST = path.join(__dirname, '..', '.github', 'upstream-watch.json');
const LABEL = 'upstream-watch';
const UPSTREAM = /^([\w.-]+)\/([\w.-]+)#([1-9]\d*)$/;

const TOP_KEYS = ['tracked', 'references'];
const TRACKED_KEYS = ['upstream', 'local_issue', 'workarounds', 'exit', 'acknowledged'];
const WORKAROUND_KEYS = ['file', 'symbol'];
const REFERENCE_KEYS = ['upstream', 'file', 'reason'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim().length > 0;

/** Parse and validate the watch list's text. Throws a named error. */
function loadWatchList(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch (err) {
    throw new Error(`upstream-watch list is not JSON: ${err.message}`);
  }
  const fail = (msg) => {
    throw new Error(`upstream-watch list: ${msg}`);
  };
  const onlyKeys = (obj, keys, where) => {
    for (const key of Object.keys(obj)) if (!keys.includes(key)) fail(`${where}: unknown key "${key}"`);
  };
  const text_ = (obj, key, where) => {
    if (!isText(obj[key])) fail(`${where}: "${key}" must be a non-empty string`);
  };
  const upstream = (obj, where) => {
    if (typeof obj.upstream !== 'string' || !UPSTREAM.test(obj.upstream)) {
      fail(`${where}: "upstream" must be "owner/repo#N", got ${JSON.stringify(obj.upstream)}`);
    }
  };

  if (!isObject(list)) fail('must be a JSON object');
  onlyKeys(list, TOP_KEYS, 'top level');
  if (!Array.isArray(list.tracked) || list.tracked.length === 0) fail('"tracked" must be a non-empty array');
  if (!Array.isArray(list.references)) fail('"references" must be an array');

  const seen = new Set();
  list.tracked.forEach((e, i) => {
    const where = `tracked[${i}]`;
    if (!isObject(e)) fail(`${where} must be an object`);
    onlyKeys(e, TRACKED_KEYS, where);
    upstream(e, where);
    if (seen.has(e.upstream)) fail(`${where}: duplicate upstream "${e.upstream}"`);
    seen.add(e.upstream);
    if (!('local_issue' in e) || !(e.local_issue === null || (Number.isInteger(e.local_issue) && e.local_issue > 0))) {
      fail(`${where}: "local_issue" must be a positive integer or null`);
    }
    if (!Array.isArray(e.workarounds) || e.workarounds.length === 0) fail(`${where}: "workarounds" must be a non-empty array`);
    e.workarounds.forEach((w, j) => {
      const at = `${where}.workarounds[${j}]`;
      if (!isObject(w)) fail(`${at} must be an object`);
      onlyKeys(w, WORKAROUND_KEYS, at);
      text_(w, 'file', at);
      text_(w, 'symbol', at);
    });
    text_(e, 'exit', where);
    if ('acknowledged' in e) text_(e, 'acknowledged', where);
  });

  list.references.forEach((r, i) => {
    const where = `references[${i}]`;
    if (!isObject(r)) fail(`${where} must be an object`);
    onlyKeys(r, REFERENCE_KEYS, where);
    upstream(r, where);
    text_(r, 'file', where);
    text_(r, 'reason', where);
  });
  return list;
}

/** `owner/repo#N` → its parts. */
function parseUpstream(ref) {
  const m = UPSTREAM.exec(ref);
  if (!m) throw new Error(`not an upstream reference: ${JSON.stringify(ref)}`);
  return { owner: m[1], repo: m[2], number: Number(m[3]) };
}

const marker = (upstream) => `<!-- upstream-watch: ${upstream} -->`;

const issueTitle = (entry) => `Upstream closed: ${entry.upstream} — remove the workaround`;

/** The issue body: deterministic, so an unchanged entry needs no update. */
function issueBody(entry, upstreamIssue) {
  const closed = upstreamIssue.closed_at ? upstreamIssue.closed_at.slice(0, 10) : 'an unknown date';
  const reason = upstreamIssue.state_reason ? ` (${upstreamIssue.state_reason})` : '';
  return [
    `${upstreamIssue.html_url} closed on ${closed}${reason}.`,
    '',
    'A workaround here exists only because of that upstream issue. Check that the pinned engine includes the fix, then remove the workaround on purpose.',
    '',
    '**Workaround:**',
    '',
    ...entry.workarounds.map((w) => `- \`${w.file}\`: \`${w.symbol}\``),
    '',
    `**Exit condition:** ${entry.exit}`,
    '',
    `Local issue: ${entry.local_issue === null ? 'none' : `#${entry.local_issue}`}`,
    '',
    'When the workaround is gone, remove its entry from `.github/upstream-watch.json` (or, to keep the workaround, add an `acknowledged` note there) and close this issue.',
    '',
    marker(entry.upstream),
    '',
  ].join('\n');
}

/**
 * What to do for each tracked entry. Reads only. Each step has `upstream` and
 * `action`: acknowledged | none | create | update | current | handled.
 */
async function plan(list, client, repo) {
  const steps = [];
  let labelled = null;
  for (const entry of list.tracked) {
    const { upstream } = entry;
    if (entry.acknowledged) {
      steps.push({ upstream, action: 'acknowledged', note: entry.acknowledged });
      continue;
    }
    const up = await client.getIssue(upstream);
    if (up.state !== 'closed') {
      steps.push({ upstream, action: 'none', note: `upstream is ${up.state}` });
      continue;
    }
    if (labelled === null) labelled = await client.listLabelled(repo, LABEL);
    const mine = labelled.filter((i) => String(i.body || '').includes(marker(upstream)));
    const body = issueBody(entry, up);
    const open = mine.find((i) => i.state === 'open');
    if (open) {
      steps.push(
        open.body === body
          ? { upstream, action: 'current', number: open.number }
          : { upstream, action: 'update', number: open.number, body },
      );
    } else if (mine.length > 0) {
      steps.push({ upstream, action: 'handled', number: mine[0].number });
    } else {
      steps.push({ upstream, action: 'create', title: issueTitle(entry), body });
    }
  }
  return steps;
}

/** Carry out the writes a plan calls for. Returns one line per step. */
async function execute(steps, client, repo) {
  const lines = [];
  let labelReady = false;
  for (const s of steps) {
    if (s.action === 'create') {
      if (!labelReady) {
        await client.ensureLabel(repo, LABEL);
        labelReady = true;
      }
      const made = await client.createIssue(repo, { title: s.title, body: s.body, labels: [LABEL] });
      lines.push(`${s.upstream}: opened ${made.html_url}`);
    } else if (s.action === 'update') {
      const made = await client.updateIssue(repo, s.number, { body: s.body });
      lines.push(`${s.upstream}: updated ${made.html_url}`);
    } else {
      lines.push(describe(s));
    }
  }
  return lines;
}

function describe(s) {
  switch (s.action) {
    case 'acknowledged':
      return `${s.upstream}: skipped, acknowledged: ${s.note}`;
    case 'none':
      return `${s.upstream}: nothing to do, ${s.note}`;
    case 'current':
      return `${s.upstream}: issue #${s.number} is open and up to date`;
    case 'handled':
      return `${s.upstream}: issue #${s.number} is closed; left alone`;
    case 'update':
      return `${s.upstream}: would update issue #${s.number}`;
    case 'create':
      return `${s.upstream}: would create "${s.title}"`;
    default:
      throw new Error(`unknown action ${s.action}`);
  }
}

/**
 * A client over gh (apply-ruleset's runner). Synchronous, since gh is
 * spawned synchronously; plan and execute await whatever a client returns.
 * Every call throws on failure.
 */
function ghClient(spawn = spawnSync) {
  const json = (args, input) => {
    const out = gh(spawn, args, input);
    try {
      return JSON.parse(out);
    } catch {
      throw new Error(`gh ${args.join(' ')} did not return JSON: ${out.slice(0, 200)}`);
    }
  };
  return {
    getIssue(ref) {
      const { owner, repo, number } = parseUpstream(ref);
      return json(['api', `repos/${owner}/${repo}/issues/${number}`]);
    },
    listLabelled(repo, label) {
      // One JSON object per line across every page; the issues endpoint
      // also returns pull requests, which are dropped.
      const out = gh(spawn, [
        'api',
        '--paginate',
        `repos/${repo}/issues?labels=${encodeURIComponent(label)}&state=all&per_page=100`,
        '--jq',
        '.[] | @json',
      ]);
      return out
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l))
        .filter((i) => !i.pull_request);
    },
    ensureLabel(repo, label) {
      try {
        gh(
          spawn,
          ['api', '--method', 'POST', `repos/${repo}/labels`, '--input', '-'],
          JSON.stringify({ name: label, color: 'c5def5', description: 'A tracked upstream issue closed (scripts/upstream-watch.js)' }),
        );
      } catch (err) {
        // gh prints the 422 body (with `already_exists`) on stdout, not in
        // the error, so a 422 is confirmed by reading the label back.
        if (!/HTTP 422/.test(err.message)) throw err;
        const found = json(['api', `repos/${repo}/labels/${encodeURIComponent(label)}`]);
        if (!found || found.name !== label) throw err;
      }
    },
    createIssue(repo, body) {
      return json(['api', '--method', 'POST', `repos/${repo}/issues`, '--input', '-'], JSON.stringify(body));
    },
    updateIssue(repo, number, body) {
      return json(['api', '--method', 'PATCH', `repos/${repo}/issues/${number}`, '--input', '-'], JSON.stringify(body));
    },
  };
}

const USAGE = 'usage: upstream-watch.js [--dry-run] [--repo owner/name] [--list path]';

function parseArgs(argv) {
  const opts = { dryRun: false, repo: null, list: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if ((a === '--repo' || a === '--list') && argv[i + 1] && !argv[i + 1].startsWith('--')) {
      opts[a.slice(2)] = argv[i + 1];
      i += 1;
    } else throw new Error(`unknown argument ${a}; ${USAGE}`);
  }
  return opts;
}

async function main({
  argv = process.argv.slice(2),
  env = process.env,
  readFile = (p) => fs.readFileSync(p, 'utf8'),
  makeClient = () => ghClient(spawnSync),
  log = console.log,
} = {}) {
  try {
    const opts = parseArgs(argv);
    const repo = opts.repo || env.GITHUB_REPOSITORY;
    if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`no repo: pass --repo owner/name or set GITHUB_REPOSITORY`);
    if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is not set');
    const list = loadWatchList(readFile(opts.list || DEFAULT_LIST));
    const client = makeClient();
    const steps = await plan(list, client, repo);
    if (opts.dryRun) {
      for (const s of steps) {
        log(describe(s));
        if (s.body) log(`--- body ---\n${s.body}--- end ---`);
      }
      log('upstream-watch: dry run; nothing written');
      return 0;
    }
    for (const line of await execute(steps, client, repo)) log(line);
    return 0;
  } catch (err) {
    log(`upstream-watch: ${err.message}`);
    return 2;
  }
}

if (require.main === module) {
  void main().then((code) => {
    process.exitCode = code;
  });
}

module.exports = {
  LABEL,
  loadWatchList,
  parseUpstream,
  marker,
  issueTitle,
  issueBody,
  plan,
  execute,
  ghClient,
  main,
};
