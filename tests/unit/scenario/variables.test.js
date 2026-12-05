'use strict';

// declaredNames (#448): the one reading of a subscenario's declaration blocks.

const { declaredNames } = require('../../../src/scenario/variables');

describe('declaredNames', () => {
  test('a name like __proto__ is an own key of types, not the prototype', () => {
    const { types, readable } = declaredNames({
      inputs: JSON.parse('{"__proto__": {"type": "string"}}'),
      variables: { constructor: { type: 'integer' } },
    });
    expect(Object.getPrototypeOf(types)).toBe(Object.prototype);
    expect(Object.entries(types)).toEqual([['__proto__', 'string'], ['constructor', 'integer']]);
    expect(readable).toEqual(['__proto__', 'constructor']);
  });
});
