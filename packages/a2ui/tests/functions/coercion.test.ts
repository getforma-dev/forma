import { describe, expect, it, vi } from 'vitest';
import { A2UI_BASIC_SCHEMA, CHECK_BOX_COMPONENT, CHOICE_PICKER_COMPONENT, SLIDER_COMPONENT, TEXT_COMPONENT } from '../../src/generated/basic-schema.js';
import { DYNAMIC_BOOLEAN } from '../../src/generated/schema.js';
import { coerce } from '../../src/engine.js';
import { call, format, local, page, withFunctions } from './support.js';

// Upstream's `dynamic_boolean_coercion_*` and `dynamic_string_coercion_*`, as 1.0 data.
const BOOLEANS: [unknown, boolean][] = [
  [true, true], [false, false], ['True', true], ['true', true], ['FALSE', false], ['hello', false], ['', false], ['1', false], [-3, true], [0, false], [0.5, true], [null, false], [undefined, false],
  [{ valid: true }, true], [{ valid: false, message: 'Bad' }, false], [{ valid: 'true' }, false], [{ other: 1 }, false], [[], false], [[true], false],
];
const TEXTS: [unknown, string][] = [
  ['as it is', 'as it is'], [true, 'true'], [false, 'false'], [100, '100'], [-0, '0'], [1e21, '1e+21'], [1e-7, '1e-7'], [2.5e-6, '0.0000025'], [0.30000000000000004, '0.30000000000000004'],
  [{ a: 1 }, '{"a":1}'], [[1, 2], '[1,2]'], [[], '[]'],
];

describe('where a boolean is asked for', () => {
  it.each(BOOLEANS)('%s becomes the boolean %s', (value, expected) => {
    const { model, evaluate } = page();
    if (value !== undefined) model.set('/flag', value as never);
    // A property of a component, and an argument of a function: not() gets the boolean.
    expect(coerce({ schema: A2UI_BASIC_SCHEMA, at: CHECK_BOX_COMPONENT }, { value })).toEqual({ value: expected });
    expect(evaluate(call('not', { value: { '@path': '/flag' } }))).toBe(!expected);
    expect(evaluate(call('or', { values: [{ '@path': '/flag' }, false] }))).toBe(expected);
  });
});

it('a long text is not read to find out that it is not "true"', () => {
  const { evaluate } = page({ long: 'true'.repeat(1000) });
  const lower = vi.spyOn(String.prototype, 'toLowerCase');
  try {
    expect(evaluate(call('or', { values: [{ '@path': '/long' }, false] }))).toBe(false);
    expect(lower.mock.contexts.filter(text => String(text).length > 4)).toEqual([]);
  } finally {
    lower.mockRestore();
  }
});

describe('where text is asked for', () => {
  it.each(TEXTS)('%s becomes the text %s', (value, expected) => {
    const { evaluate } = page({ value });
    expect(coerce({ schema: A2UI_BASIC_SCHEMA, at: TEXT_COMPONENT }, { component: 'Text', text: value })).toEqual({ component: 'Text', text: expected });
    expect(evaluate(call('pluralize', { value: 1, other: { '@path': '/value' } }))).toBe(expected);
    expect(evaluate(format('[${/value}]'))).toBe(`[${expected}]`);
  });

  it('nothing stays nothing in a property, and is no text inside a sentence', () => {
    const { evaluate } = page({ nil: null });
    for (const value of [null, undefined]) expect(coerce({ schema: A2UI_BASIC_SCHEMA, at: TEXT_COMPONENT }, { text: value })).toEqual({ text: value });
    expect(evaluate(format('a${/nil}b${/missing}c'))).toBe('abc');
  });
});

it('a value that is asked for as a number, as anything, or not at all keeps its type', () => {
  expect(coerce({ schema: A2UI_BASIC_SCHEMA, at: SLIDER_COMPONENT }, { value: '5', extra: { valid: true } })).toEqual({ value: '5', extra: { valid: true } });
  // The labels of a list are texts, and what stands beside them is plain data.
  expect(coerce({ schema: A2UI_BASIC_SCHEMA, at: CHOICE_PICKER_COMPONENT }, { options: [{ label: 7, value: 'seven' }], value: [1] })).toEqual({ options: [{ label: '7', value: 'seven' }], value: [1] });
  const { evaluate } = page({ list: [1] });
  expect(evaluate(call('required', { value: { '@path': '/list' } }))).toEqual({ valid: true });
});

it('a function of the application gets its arguments in the types its table asks for', () => {
  const seen: unknown[] = [];
  const schema = [...A2UI_BASIC_SCHEMA, { p: { '@call': 'mine', args: A2UI_BASIC_SCHEMA.length + 1 }, q: 1 }, { p: { on: DYNAMIC_BOOLEAN } }];
  const { evaluate } = page({ on: 'TRUE' }, { catalogs: [withFunctions({ mine: local(({ on }) => { seen.push(on); }, { table: { schema, at: A2UI_BASIC_SCHEMA.length } }) })] });
  evaluate(call('mine', { on: { '@path': '/on' } }));
  evaluate(call('mine', { on: call('required', { value: '' }) }));
  evaluate(call('mine'));
  expect(seen).toEqual([true, false, undefined]);
});
