import { describe, expect, it } from 'vitest';
import { check } from '../../../shared/check.js';
import { readParameters } from '../../src/parameters.js';

const fits = (schema: unknown, value: unknown): boolean => check(readParameters(schema), 0, value).length === 0;

describe("what a tool's parameters can say", () => {
  it.each<[string, unknown, unknown[], unknown[]]>([
    ['type', { type: 'integer' }, [1, -2, 3.0], [1.5, '1', null, [1], {}]],
    ['several types', { type: ['string', 'null'] }, ['a', null], [1, {}, []]],
    ['several types with a limit', { type: ['number', 'null'], minimum: 2 }, [2, null], [1, 'a']],
    ['several types with an enum', { type: ['string', 'null'], enum: ['a'] }, ['a'], [null, 'b']],
    ['several types with an enum that has null', { type: ['string', 'null'], enum: ['a', null] }, ['a', null], ['b', 1]],
    ['several types, each with its own keywords', { type: ['string', 'array', 'object'], pattern: '^x', items: { type: 'number' }, minItems: 1, properties: { a: { type: 'string' } }, required: ['a'] }, ['x', [1], { a: 'b', c: 1 }], ['y', [], ['x'], {}, { a: 1 }, 1]],
    ['a keyword of another type', { type: 'string', properties: { a: {} }, additionalProperties: false, minItems: 1, minimum: 1 }, ['x'], [{ a: 1 }, {}, 1]],
    ['a pattern on an object, which says nothing about names', { type: 'object', pattern: '^x' }, [{ b: 1 }], ['x']],
    ['keywords without a type', { minimum: 2, pattern: '^x', minItems: 1 }, [2, 'x', [1], {}, null], [1, 'y', []]],
    ['properties without a type, which ask for an object', { properties: { a: { type: 'string' } } }, [{ a: 'x' }, {}], [{ a: 1 }, 'x', null, []]],
    ['several types, one an object', { type: ['object', 'null'], properties: { a: { type: 'string' } }, required: ['a'] }, [{ a: 'x' }, null], [{}, { a: 1 }, 'a']],
    ['enum', { enum: ['a', 1, true] }, ['a', 1, true], ['b', 2, false, '1', null]],
    ['minimum and maximum', { type: 'number', minimum: 1, maximum: 3 }, [1, 2.5, 3], [0.9, 3.1]],
    ['pattern', { type: 'string', pattern: '^[a-z]+$' }, ['abc'], ['', 'A', 'a1', 1]],
    ['items and minItems', { type: 'array', items: { type: 'string' }, minItems: 1 }, [['a'], ['a', 'b']], [[], ['a', 1], 'a', { 0: 'a' }]],
    ['properties and required', { type: 'object', properties: { b: { type: 'number' }, a: { type: 'string' } }, required: ['a'] }, [{ a: 'x' }, { a: 'x', b: 1 }, { a: 'x', more: 1 }], [{}, { b: 1 }, { a: 1 }, { a: 'x', b: 'y' }]],
    ['required without a description', { type: 'object', properties: { a: {} }, required: ['z'] }, [{ z: null }], [{ a: 1 }]],
    ['required and one of the others', { type: 'object', properties: { a: {} }, required: ['total'], additionalProperties: { type: 'number' } }, [{ total: 1 }], [{ total: 'x' }, {}, { total: 1, more: 'x' }]],
    ['no other properties', { type: 'object', properties: { a: true }, additionalProperties: false }, [{}, { a: 1 }], [{ b: 1 }, { a: 1, b: 1 }]],
    ['no properties at all', { type: 'object', additionalProperties: false }, [{}], [{ a: 1 }]],
    ['other properties of one kind', { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: { type: 'number' } }, [{ a: 'x', b: 1 }], [{ b: 'x' }, { a: 1 }]],
    ['other properties at will', { type: 'object', additionalProperties: true }, [{ a: 1 }], [[]]],
    ['a schema inside a schema', { type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } } } }, [{ list: [{ n: 1 }] }], [{ list: [{ n: 1 }, {}] }, { list: [{ n: 'x' }] }]],
    ['notes', { $schema: 'https://json-schema.org/draft/2020-12/schema', title: 't', description: 'd', type: 'string', format: 'email', default: 'x', examples: ['y'] }, ['not an email'], [1]],
    ['nothing', {}, [1, null, 'a', {}], []],
  ])('%s', (_name, schema, good, bad) => {
    for (const value of good) expect(fits(schema, value), JSON.stringify(value)).toBe(true);
    for (const value of bad) expect(fits(schema, value), JSON.stringify(value)).toBe(false);
  });

  it('a member named after a built-in one is a member like any other', () => {
    const schema = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"number"},"constructor":{}},"required":["constructor"],"additionalProperties":false}') as unknown;
    expect(fits(schema, {})).toBe(false);
    expect(fits(schema, JSON.parse('{"constructor":1,"__proto__":2}'))).toBe(true);
    expect(fits(schema, JSON.parse('{"constructor":1,"__proto__":"x"}'))).toBe(false);
    expect(fits(schema, { constructor: 1, toString: 1 })).toBe(false);
  });

  it.each<[string, unknown, string]>([
    ['a keyword it does not know', { oneOf: [] }, 'parameters: the keyword oneOf cannot be checked'],
    ['one further in', { properties: { a: { items: { $ref: '#' } } } }, 'parameters/a/items: the keyword $ref cannot be checked'],
    ['a limit it cannot hold to', { type: 'string', maxLength: 3 }, 'parameters: the keyword maxLength cannot be checked'],
    ['a required member that is not allowed', { type: 'object', properties: { a: {} }, required: ['z'], additionalProperties: false }, 'parameters: z is required and not allowed'],
    ['an enum on an object', { type: ['object', 'null'], enum: [null] }, 'parameters: an enum of objects or lists cannot be checked'],
    ['an enum on what properties make an object', { properties: { a: {} }, enum: ['a'] }, 'parameters: an enum of objects or lists cannot be checked'],
    ['an enum that holds an object', { enum: ['a', { a: 1 }] }, 'parameters: an enum of objects or lists cannot be checked'],
    ['an enum that holds a list', { items: { enum: [[1]] } }, 'parameters/items: an enum of objects or lists cannot be checked'],
    ['an enum that is no list', { enum: 'abc' }, 'parameters: an enum of objects or lists cannot be checked'],
    ['a limit that is no number', { type: 'number', minimum: 'x' }, 'parameters: a limit is not a number'],
    ['a type there is not', { type: 'constructor' }, 'parameters: there is no type constructor'],
    ['a pattern that is none', { pattern: '(' }, 'Invalid regular expression'],
    ['a property named by a number', { properties: { 7: {} } }, 'parameters: a property name may not be a number'],
    ['no schema', 'object', 'parameters: not a schema'],
    ['a list', { items: [{}] }, 'parameters/items: not a schema'],
    ['a schema that allows nothing', { items: false }, 'parameters/items: not a schema'],
  ])('refuses %s', (_name, schema, problem) => {
    expect(() => readParameters(schema)).toThrow(problem);
  });
});
