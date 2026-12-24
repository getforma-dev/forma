// What one evaluation may look at, and which paths it reads: SECURITY.md section 6. A template resolves every setting
// again for each of its rows, so whatever one evaluation is free to do is done ten thousand times.
import { describe, expect, it } from 'vitest';
import { evaluateChecks, newBudget } from '../../src/engine.js';
import { MAX_PATH, MAX_VALUES } from '../../src/engine/limits.js';
import { isLonger } from '../../src/engine/json.js';
import { isLong } from '../../src/engine/pointer.js';
import { evaluationOf } from '../engine/support.js';
import { call, failureOf, local, page, withFunctions } from './support.js';

const values = /^RECURSION_LIMIT_EXCEEDED: .*values/;
const size = local(({ values: all }) => (all as unknown[]).length);

describe('one evaluation looks at 1,000,000 values and no more', () => {
  it('in the lists and the objects of what it resolves, counted before they are read', () => {
    const { evaluate } = page({}, { catalogs: [withFunctions({ size })] });
    // The call, its one argument, and what is in the list.
    const list = (length: number): unknown => call('size', { values: Array.from({ length }, () => 0) });
    expect(evaluate(list(MAX_VALUES - 2))).toBe(MAX_VALUES - 2);
    expect(failureOf(() => evaluate(list(MAX_VALUES - 1)))).toMatch(values);
    // A list that is too long is not walked: nothing in it runs.
    let runs = 0;
    const counts = local(() => { runs += 1; return 0; });
    expect(failureOf(() => page({}, { catalogs: [withFunctions({ counts })] }).evaluate(Array.from({ length: MAX_VALUES + 1 }, () => call('counts'))))).toMatch(values);
    expect(runs).toBe(0);
    const members = Object.fromEntries(Array.from({ length: MAX_VALUES + 1 }, (_, index) => [`k${index}`, 0]));
    expect(failureOf(() => evaluate(members))).toMatch(values);
  });

  it('with every binding and every call as one, whichever part of the evaluation it is in', () => {
    const { evaluate } = page({ yes: true }, { catalogs: [withFunctions({ size })] });
    const budget = newBudget();
    // The outermost call and its argument, the 300 entries of the list, and for each the call, its argument and the binding.
    evaluate(call('size', { values: Array.from({ length: 300 }, () => call('not', { value: { '@path': '/yes' } })) }), { budget });
    expect(MAX_VALUES - budget.values).toBe(2 + 300 + 300 * 3);
    // Each binding has a budget of its own for everything else, and this one is the evaluation's.
    const shared = newBudget(undefined, 2000);
    const binding = { '@path': '/yes' };
    expect(evaluate(Array.from({ length: 1000 }, () => binding), { budget: shared, failed: () => {} })).toHaveLength(1000);
    expect(shared.values).toBe(0);
    // Past it a binding stands for nothing, and a list is not read at all.
    const failed: unknown[] = [];
    expect(evaluate(binding, { budget: shared, failed: error => failed.push(error) })).toBeNull();
    expect(failed).toHaveLength(1);
    expect(failureOf(() => evaluate([binding], { budget: shared, failed: () => {} }))).toMatch(values);
  });

  it('with each rule of a component as one, before any of them is judged', () => {
    const { surface } = page({ yes: true });
    const rule = { condition: { '@path': '/yes' } };
    const budget = newBudget();
    evaluateChecks(Array.from({ length: 1000 }, () => rule), evaluationOf(surface, { budget }));
    expect(MAX_VALUES - budget.values).toBe(2000);
    const few = newBudget(undefined, 999);
    expect(failureOf(() => evaluateChecks(Array.from({ length: 1000 }, () => rule), evaluationOf(surface, { budget: few })))).toMatch(values);
    expect(few.values).toBe(-1);
  });

  it('with a step of work on a pattern as ten', () => {
    const { evaluate } = page({ v: 'a'.repeat(4096) });
    const budget = newBudget();
    // Sixty classes, each asked about 4,096 characters.
    const pattern = Array.from({ length: 60 }, (_, index) => String.fromCharCode(0x100 + index)).join('|');
    expect(evaluate(call('regex', { value: { '@path': '/v' }, pattern }), { budget })).toEqual({ valid: false });
    // The call is one step of its own, and that is no work on a pattern.
    const steps = newBudget().steps - budget.steps - 1;
    expect(steps).toBeGreaterThan(100);
    // The call, its two arguments and the binding are the other four.
    expect(MAX_VALUES - budget.values).toBeCloseTo(steps * 10 + 4, 6);
    // A drawing that has looked at all it may ends a pattern like anything else.
    expect(failureOf(() => page({ v: 'a'.repeat(4096) }).evaluate(call('regex', { value: { '@path': '/v' }, pattern: `${pattern}|x` }), { budget: newBudget(undefined, 1000) }))).toMatch(values);
  });
});

describe('a path of more than 1,024 bytes is not read where a value is resolved', () => {
  it('and one of 1,024 bytes is, whatever its characters are', () => {
    const names = { ascii: 'a'.repeat(MAX_PATH - 1), two: '\u00e9'.repeat((MAX_PATH - 2) / 2) + 'a', three: '\u6f22'.repeat((MAX_PATH - 1) / 3), four: '\u{1f600}'.repeat((MAX_PATH - 4) / 4) + 'abc' };
    const { evaluate } = page({ ...Object.fromEntries(Object.values(names).flatMap(name => [[name, 'read'], [`${name}a`, 'not read']])) });
    for (const name of Object.values(names)) {
      expect(new TextEncoder().encode(`/${name}`)).toHaveLength(MAX_PATH);
      expect(evaluate({ '@path': `/${name}` })).toBe('read');
      expect(failureOf(() => evaluate({ '@path': `/${name}a` }))).toBe('DATA_ERROR: A data path of more than 1024 bytes is not read.');
    }
    // A long path is known by its length, and is not read to find that out.
    const long = `/${'a'.repeat(900_000)}`;
    const from = performance.now();
    for (let row = 0; row < 100_000; row += 1) expect(isLong(long)).toBe(true);
    expect(performance.now() - from).toBeLessThan(2000);
    expect(failureOf(() => evaluate({ '@path': long }))).toMatch(/^DATA_ERROR/);
  });

  it('counts bytes as an encoder does, on both sides of any limit', () => {
    for (const text of ['abc', '\u00e9', '\u6f22\u5b57', '\u{1f600}', 'a\u{1f600}\u00e9\u6f22', '\ud83d', '\ude00x', 'x\ud83d']) {
      const bytes = new TextEncoder().encode(text.repeat(3)).length;
      for (const most of [0, 1, bytes - 1, bytes, bytes + 1, bytes * 3]) expect(isLonger(text.repeat(3), most), `${JSON.stringify(text)} ${most}`).toBe(bytes > most);
    }
    expect([isLonger('', 0), isLonger('a'.repeat(5000), 1000), isLonger('\u6f22'.repeat(400), 1199), isLonger('\u6f22'.repeat(400), 1200)]).toEqual([false, true, true, false]);
  });
});
