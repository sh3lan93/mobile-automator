'use strict';

const { fail } = require('../output/envelope');

// The one builder of a scenario loader's invalid_input failure:
// `{ failure: { envelope, exitKind } }`, `data` on the envelope only when
// given. Every refusal in load.js and the resolver (expand.js) goes through
// it; it lives apart so the resolver, which load.js requires, can use it
// without a require cycle.
const invalidInput = (message, hint, data) => ({
  failure: { envelope: fail('invalid_input', message, hint, data), exitKind: 'invalid_input' },
});

module.exports = { invalidInput };
