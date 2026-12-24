import { describe, expect, it } from 'vitest';
import { resolveDynamic, type Evaluation } from '../../src/engine.js';
import { evaluationOf, startSurface } from './support.js';

const { surface } = startSurface({ dataModel: { title: 'T', rows: [{ id: 'r0' }, { id: 'r1' }, { id: 'r2', tags: ['x'] }] } });
const resolve = (value: unknown, more: Partial<Evaluation> = { scope: { path: '/rows/2', index: 2 } }): unknown => resolveDynamic(value, evaluationOf(surface, more));

describe('a dynamic value', () => {
  it('is itself when nothing in it is dynamic', () => {
    for (const literal of ['text', '${title}', 7, true, null, undefined, [1, [2]], { path: '/title', call: 'x' }]) expect(resolve(literal)).toEqual(literal);
  });

  it('is the data at its path, in its scope', () => {
    expect([{ '@path': '/title' }, { '@path': 'id' }, { '@path': 'tags/0' }, { '@path': '' }, { '@path': '/missing/path' }].map(value => resolve(value)))
      .toEqual(['T', 'r2', 'x', { id: 'r2', tags: ['x'] }, undefined]);
  });

  it('is resolved at every level, in lists too', () => {
    expect(resolve({ label: { '@path': 'id' }, list: [{ '@path': '/title' }, { n: { '@call': '@index' } }], path: '/literal' })).toEqual({ label: 'r2', list: ['T', { n: 2 }], path: '/literal' });
  });

  it('loses one @ of a key that starts with two', () => {
    expect(resolve({ '@@path': '/x', '@@@odd': { '@@call': 1 } })).toEqual({ '@path': '/x', '@@odd': { '@call': 1 } });
  });

  it('has the number of its row, plus an offset that may be dynamic', () => {
    expect([{ '@call': '@index' }, { '@call': '@index', args: {} }, { '@call': '@index', args: { offset: 1 } }, { '@call': '@index', args: { offset: { '@call': '@index' } } }].map(value => resolve(value))).toEqual([2, 2, 3, 4]);
  });

  it.each([
    [{ '@path': 4 }, 'EXPRESSION_ERROR'], [{ '@path': '/constructor' }, 'DATA_ERROR'], [{ '@call': '@index', args: { offset: '1' } }, 'EXPRESSION_ERROR'],
    [{ '@call': 'formatString', args: { value: 'x' } }, 'EXPRESSION_ERROR'], [{ '@call': 'toString' }, 'EXPRESSION_ERROR'], [{ '@call': 7 }, 'EXPRESSION_ERROR'],
  ])('%j fails as %s', (value, code) => {
    expect(() => resolve(value)).toThrow(expect.objectContaining({ code }));
  });

  it('has no row number outside a template', () => {
    expect(() => resolve({ '@call': '@index' }, {})).toThrow(/inside a collection template/);
  });

  it('keeps a key named __proto__ an ordinary key', () => {
    const value = resolve(JSON.parse('{"__proto__": {"polluted": {"@path": "id"}}}')) as object;
    expect([Object.getPrototypeOf(value), Object.entries(value)]).toEqual([Object.prototype, [['__proto__', { polluted: 'r2' }]]]);
  });
});
