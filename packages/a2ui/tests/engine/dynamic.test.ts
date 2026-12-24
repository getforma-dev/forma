import { describe, expect, it } from 'vitest';
import { resolveDynamic, type Evaluation } from '../../src/engine.js';
import { functions } from '../../src/basic/functions.js';
import { CATALOG, evaluationOf, startSurface } from './support.js';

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

  describe('that fails', () => {
    const options = [{ label: { '@path': '/title' }, value: 'y' }, { label: { '@path': '/bad~2' }, value: 'n' }, { label: { '@call': 'nothing' }, value: { '@path': 'id' } }];

    it('is null where the evaluation takes failures, and every other binding of the value keeps resolving', () => {
      const failures: unknown[] = [];
      const more = { scope: { path: '/rows/2', index: 2 }, failed: (error: unknown) => failures.push(error) };
      expect(resolve(options, more)).toEqual([{ label: 'T', value: 'y' }, { label: null, value: 'n' }, { label: null, value: 'r2' }]);
      expect(failures).toEqual([expect.objectContaining({ code: 'DATA_ERROR' }), expect.objectContaining({ code: 'EXPRESSION_ERROR' })]);
    });

    it('fails as a whole call when one of its arguments does', () => {
      const failures: unknown[] = [];
      const more = { scope: { path: '/rows/2', index: 2 }, failed: (error: unknown) => failures.push(error) };
      expect(resolve({ at: { '@call': '@index', args: { offset: { '@path': '/bad~2' } } } }, more)).toEqual({ at: null });
      // Not a second one for an offset that is null.
      expect(failures).toEqual([expect.objectContaining({ code: 'DATA_ERROR' })]);
    });

    it('is thrown where the evaluation takes none', () => {
      expect(() => resolve(options)).toThrow(expect.objectContaining({ code: 'DATA_ERROR' }));
    });
  });

  it('tells the length of each text that a call has made, at once, and stops when that is refused', () => {
    const { surface: own } = startSurface({ dataModel: { t: 'four' } }, { catalogs: [{ ...CATALOG, functions }] });
    const call = (value: string): object => ({ '@call': 'formatString', args: { value } });
    const heard: number[] = [];
    const more = { failed: () => {}, made: (characters: number) => { heard.push(characters); if (characters === 9) throw new Error('enough'); } };
    // A text of the message or of the data is not a new one, and neither is a call inside a call.
    const value = [{ a: 'literal', b: { '@path': '/t' }, c: call('${/t}!') }, { '@call': 'length', args: { value: 'x', min: 1 } }, call("${formatString(value: 'ab')}")];
    expect(resolveDynamic(value, evaluationOf(own, more))).toEqual([{ a: 'literal', b: 'four', c: 'four!' }, { valid: true }, 'ab']);
    expect(heard).toEqual([5, 2]);
    expect(() => resolveDynamic([call('${/t}${/t}!'), call('never')], evaluationOf(own, more))).toThrow('enough');
    expect(heard).toEqual([5, 2, 9]);
  });

  it('keeps a key named __proto__ an ordinary key', () => {
    const value = resolve(JSON.parse('{"__proto__": {"polluted": {"@path": "id"}}}')) as object;
    expect([Object.getPrototypeOf(value), Object.entries(value)]).toEqual([Object.prototype, [['__proto__', { polluted: 'r2' }]]]);
  });
});
