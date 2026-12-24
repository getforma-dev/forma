import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as limits from '../../src/engine/limits.js';
import { DataModel } from '../../src/engine.js';
import { components, create, data, remove, start, startSurface } from './support.js';

/** A value with `levels` levels below it. */
const nested = (levels: number): unknown => Array.from({ length: levels }).reduce<unknown>(value => ({ a: value }), 'leaf');
const many = (count: number, from = 0): Record<string, unknown>[] => Array.from({ length: count }, (_, index) => ({ id: `c${from + index}`, component: 'Text' }));

it('every cap of the threat model is here with its number', () => {
  const text = readFileSync(resolve(__dirname, '../../../../docs/design/agent-ui/SECURITY.md'), 'utf8');
  const rows = text.split('\n').filter(line => line.startsWith('| ')).map(line => line.split('|').map(cell => cell.trim()))
    .filter(cells => /\bengine\b/i.test(cells[3] ?? '') && /^\d/.test(cells[2] ?? ''));
  const numbers = Object.fromEntries(rows.map(cells => [cells[1], [...cells[2]!.matchAll(/\d[\d,]*/g)].map(([number]) => Number(number.replaceAll(',', '')))]));
  expect(numbers).toEqual({
    'Nesting depth: components, data model values, JSON in a message': [limits.MAX_NESTING],
    'Expression nesting': [limits.MAX_EXPRESSION_NESTING],
    'Expression text and parts': [limits.MAX_EXPRESSION_LENGTH, limits.MAX_EXPRESSION_PARTS],
    '`regex` pattern and value': [limits.MAX_REGEX_PATTERN, limits.MAX_REGEX_VALUE],
    'List index in a data path': [limits.MAX_LIST_INDEX],
    'Expanded nodes in one surface': [limits.MAX_NODES],
    'Components held in one surface': [limits.MAX_COMPONENTS],
    'Live surfaces in one engine': [limits.MAX_SURFACES],
    'Diagnostics kept by one run store': [limits.MAX_WARNINGS],
  });
});

describe('a cap is refused one past its number, and nothing is stored', () => {
  it('for the levels of a message', () => {
    const { processor, surface, codes } = startSurface();
    // A property of a component is four levels into its message.
    processor.processMessages(components({ id: 'a', component: 'Text', deep: nested(46) }));
    expect(codes()).toEqual([]);
    processor.processMessages(components({ id: 'b', component: 'Text', deep: nested(47) }));
    expect(codes()).toEqual([['RECURSION_LIMIT_EXCEEDED', 's']]);
    expect(surface.componentIds()).toEqual(['a']);
  });

  it('for the levels of the data, wherever the write is and whoever makes it', () => {
    const model = new DataModel();
    const path = '/p'.repeat(30);
    model.set(path, nested(20) as never);
    const before = structuredClone(model.get('/'));
    expect(() => model.set(path, nested(21) as never)).toThrow(/Global recursion limit exceeded/);
    expect(() => model.set('/p'.repeat(51), 1)).toThrow(/Global recursion limit exceeded/);
    expect(() => new DataModel(nested(51) as never)).toThrow(/Global recursion limit exceeded/);
    expect(model.get('/')).toEqual(before);
    model.set('/p'.repeat(50), 1);
  });

  it('for a value of any depth, without a stack overflow', () => {
    const { processor, codes } = startSurface();
    const loop: Record<string, unknown> = {};
    loop.again = loop;
    processor.processMessages([data('/a', nested(200_000)), components({ id: 'a', component: 'Text', loop }), nested(200_000)]);
    expect(codes()).toEqual([['RECURSION_LIMIT_EXCEEDED', 's'], ['RECURSION_LIMIT_EXCEEDED', 's'], ['RECURSION_LIMIT_EXCEEDED', '']]);
  });

  it('for the components of a surface', () => {
    const { processor, surface, codes } = startSurface();
    processor.processMessages([components(...many(limits.MAX_COMPONENTS - 1)), components(...many(2, limits.MAX_COMPONENTS - 1))]);
    expect(codes()).toEqual([['INTEGRITY_ERROR', 's']]);
    expect(surface.componentIds()).toHaveLength(limits.MAX_COMPONENTS - 1);
    // One more fits, and after it an update of what is there still does.
    processor.processMessages([components(...many(1, limits.MAX_COMPONENTS - 1)), components(...many(5))]);
    expect([codes().length, surface.componentIds().length]).toEqual([1, limits.MAX_COMPONENTS]);
    processor.processMessages(create('t', { components: many(limits.MAX_COMPONENTS + 1) }));
    expect([codes().at(-1), processor.surfaceIds()]).toEqual([['INTEGRITY_ERROR', 't'], ['s']]);
  });

  it('for the live surfaces of a processor', () => {
    const { processor, codes } = start();
    processor.processMessages(Array.from({ length: limits.MAX_SURFACES + 1 }, (_, index) => create(`s${index}`)));
    expect(codes()).toEqual([['INTEGRITY_ERROR', `s${limits.MAX_SURFACES}`]]);
    processor.processMessages([remove('s0'), create('again')]);
    expect([codes().length, processor.surfaceIds().length]).toEqual([1, limits.MAX_SURFACES]);
  });

  it('for the warnings of a processor, and each is given once', () => {
    const { surface, reports } = startSurface();
    const warn = (index: number): void => surface.report({ code: 'VALIDATION_FAILED', level: 'warning', origin: 'message', message: `warning ${index}` });
    for (let index = 0; index < limits.MAX_WARNINGS + 20; index += 1) { warn(index); warn(index); }
    expect(reports.map(({ message }) => message)).toEqual(Array.from({ length: limits.MAX_WARNINGS }, (_, index) => `warning ${index}`));
    surface.report({ code: 'DATA_ERROR', level: 'error', origin: 'message', message: 'an error still arrives' });
    expect(reports).toHaveLength(limits.MAX_WARNINGS + 1);
  });
});
