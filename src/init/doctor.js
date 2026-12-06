'use strict';

// `glight doctor`: a report, not a gate — the CLI always renders it as an ok
// envelope. Two halves:
//
//   - the host integration `glight init` wrote, missing or out of date (#144):
//     `initialised`, `hosts`, `stale`;
//   - what a 1.x install left behind (#489): `checks`, from
//     src/migrate/leftovers.js. A leftover is a `warn`, never a failure.
//
// It reads and never writes. The inspection is honest: an unexpected fs error
// (EACCES, ...) propagates to the caller's envelope boundary to classify, it
// is never swallowed.

const { HOSTS } = require('./host-plan');
const { initCommands } = require('./stale-notice');
const { previousLeftoverChecks } = require('../migrate/leftovers');

const sentence = (text) => (text.endsWith('.') ? text : `${text}.`);

// What to do about the host integration, or null.
function hostHint({ stale, installed, previousWorkspace }) {
  if (stale.length) return initCommands(stale).map((c) => `run \`${c}\``).join('; ');
  // In a 1.x project the first step is `glight migrate`, which writes the host
  // files itself: sending the user to init as well would be the wrong order.
  if (installed.length === 0 && !previousWorkspace) {
    return `no host integration found — run \`glight init --agent <host>\` (${HOSTS.join(' | ')} | all)`;
  }
  return null;
}

// Returns { data, hint } for the `glight doctor` envelope. `workspace` is the
// discovery result for where the user stands, when the caller has one: in a
// 1.x project discovery adopts no root, so the project inspected is the
// directory that holds the 1.x workspace, not wherever the user stands.
function doctorReport({ projectRoot, inspect, env = process.env, workspace = null, fs, getuid }) {
  const previousWorkspace = Boolean(workspace) && workspace.kind === 'previous';
  const root = previousWorkspace ? workspace.dir : projectRoot;

  const installed = inspect(root).filter((h) => h.installed);
  const stale = installed.filter((h) => h.stale).map((h) => h.agent);
  const checks = previousLeftoverChecks(root, { env, workspace, fs, getuid });
  const data = {
    initialised: installed.length > 0,
    hosts: installed.map(({ agent, stale: s, files, mcp }) => ({ agent, stale: s, files, mcp })),
    stale,
    checks,
  };

  const host = hostHint({ stale, installed, previousWorkspace });
  const leftovers = checks.filter((c) => c.status === 'warn').map((c) => `${c.message}: ${c.fix}`);
  // With no leftover the hint is the host one, word for word as before #489.
  if (leftovers.length === 0) return { data, hint: host };
  return { data, hint: [host, ...leftovers].filter(Boolean).map(sentence).join(' ') };
}

module.exports = { doctorReport };
