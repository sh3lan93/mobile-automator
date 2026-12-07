'use strict';

// What to say about the 1.x-named environment variables that are still set.
// One wording for the two verbs that report them (`migrate`'s hint and
// `doctor`'s previous_env_vars check), so they cannot disagree about the one
// variable that is still read.
//
// Names only, never a value: one of these variables held a token. `still_read`
// is true for the single old-named variable anything still reads, and only
// with the value that makes it an off-switch (that value is the one printed);
// asking telemetry about that one variable alone keeps the rule in
// telemetry.js (killSwitchName).

const { currentEnvName, previousEnvNamesSet } = require('../brand');
const { killSwitchName } = require('../observe/telemetry');

// `found`: `{ name, replacement, still_read }` per variable, sorted by name.
// `parts`: the sentences about them, without a full stop; empty when none is set.
function describePreviousEnv(env = process.env) {
  const found = previousEnvNamesSet(env).map((variable) => ({
    name: variable,
    replacement: currentEnvName(variable),
    still_read: killSwitchName({ [variable]: env[variable] }) === variable,
  }));
  const parts = [];
  const ignored = found.filter((v) => !v.still_read);
  if (ignored.length) {
    parts.push(`set but no longer read: ${ignored.map((v) => `${v.name} (now ${v.replacement})`).join(', ')}`);
  }
  for (const v of found.filter((x) => x.still_read)) {
    parts.push(
      `${v.name}=${env[v.name]} still disables telemetry (the one 1.x variable still read, and only as this off-switch); move it to ${v.replacement}`
    );
  }
  return { found, parts };
}

module.exports = { describePreviousEnv };
