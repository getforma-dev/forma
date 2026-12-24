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
    'What one action carries, its context and its sentence': [limits.MAX_ACTION_VALUES, limits.MAX_ACTION_BYTES],
    'List index in a data path': [limits.MAX_LIST_INDEX],
    'Expanded nodes in one surface': [limits.MAX_NODES],
    // FORMA-565: a drawing has one count, of the components that have a place. It was a second cap, of 20,000 held.
    'Components that one drawing of a surface holds': [limits.MAX_NODES],
    'Text drawn by one surface': [limits.MAX_TEXT],
    'Rows of the lists in the settings of one surface': [limits.MAX_ROWS],
    'Data subscriptions of one drawing of a surface': [limits.MAX_SUBSCRIPTIONS],
    'All surfaces of one `renderSurfaces` together': [limits.MAX_NODES, limits.MAX_ROWS, limits.MAX_SUBSCRIPTIONS, limits.MAX_TEXT, limits.MAX_VALUES, limits.MAX_EXPRESSION_INPUT].map(each => limits.MAX_TOGETHER * each),
    'Values that one evaluation looks at': [limits.MAX_VALUES],
    'A data path that is read while a surface is drawn, the place of a row of a list, and the id of a component that is drawn': [limits.MAX_PATH],
    'Components held in one surface': [limits.MAX_COMPONENTS],
    'Live surfaces in one engine': [limits.MAX_SURFACES],
    'Diagnostics kept by one run store': [limits.MAX_WARNINGS],
    'Work of one call of `processMessages`': [limits.MAX_WORK],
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

  it('for the ids of a surface that are only read: past it they are given out and not kept', () => {
    const { processor, surface, reports } = startSurface({ components: [{ id: 'root', component: 'Column' }] });
    const kept = surface.component('waits');
    for (let index = 0; index < limits.MAX_COMPONENTS + 500; index += 1) surface.component(`missing${index}`).type();
    expect((surface as unknown as { models: Map<string, unknown> }).models.size).toBe(limits.MAX_COMPONENTS);
    expect(reports).toEqual([{ code: 'INTEGRITY_ERROR', level: 'warning', origin: 'message', message: expect.stringContaining('names more than 10000 components'), surfaceId: 's' }]);
    const extra = surface.component('extra');
    expect([extra.id, extra.type(), surface.component('extra') === extra, surface.component('waits') === kept]).toEqual(['extra', undefined, false, true]);
    // What a reader already waits for still arrives. A new id is refused, so the object above never misses it.
    processor.processMessages([components({ id: 'waits', component: 'Text' }), components({ id: 'extra', component: 'Text' })]);
    expect([kept.type(), extra.type(), surface.componentIds()]).toEqual(['Text', undefined, ['root', 'waits']]);
    expect(reports.slice(1).map(({ code, level, path }) => [code, level, path])).toEqual([['INTEGRITY_ERROR', 'error', '/components']]);
  });

  it('for a list index, also where a null or nothing is in the place of the list', () => {
    for (const a of [null, undefined, []]) {
      const model = new DataModel(a === undefined ? {} : { a });
      const before = structuredClone(model.get('/'));
      expect(() => model.set(`/a/${limits.MAX_LIST_INDEX + 1}`, 1)).toThrow(expect.objectContaining({ code: 'DATA_ERROR' }));
      expect(model.get('/')).toEqual(before);
      model.set(`/a/${limits.MAX_LIST_INDEX}`, 1);
      expect(model.get('/a')).toHaveLength(limits.MAX_LIST_INDEX + 1);
    }
  });

  it('for the length of a path that is watched', () => {
    const model = new DataModel();
    const seen: unknown[] = [];
    const deepest = '/p'.repeat(limits.MAX_NESTING);
    model.subscribe(deepest, value => seen.push(value));
    const beyond = model.subscribe('/p'.repeat(limits.MAX_NESTING + 1), () => seen.push('beyond'));
    expect([model.activeSubscriptions, beyond.value]).toEqual([1, undefined]);
    beyond.unsubscribe();
    model.set(deepest, 1);
    expect([seen, model.activeSubscriptions]).toEqual([[1], 1]);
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
