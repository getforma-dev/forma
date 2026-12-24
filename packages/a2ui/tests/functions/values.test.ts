// What one evaluation may look at, and which paths it reads: SECURITY.md section 6. A template resolves every setting
// again for each of its rows, so whatever one evaluation is free to do is done ten thousand times.
import { describe, expect, it } from 'vitest';
import { evaluateChecks, newBudget } from '../../src/engine.js';
import { MAX_NESTING, MAX_PATH, MAX_VALUES } from '../../src/engine/limits.js';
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

  it('with each member of a check result that the standard does not name as one, because every rule makes a copy of them', () => {
    const more = (members: number): object => ({ valid: false, code: 'c', message: 'm', severity: 'info', ...Object.fromEntries(Array.from({ length: members }, (_, index) => [`k${index}`, index])) });
    const { surface } = page({ four: more(0), many: more(1000) });
    const spent = (path: string): [number, unknown] => {
      const budget = newBudget();
      const { validationResults } = evaluateChecks([{ condition: { '@path': path } }], evaluationOf(surface, { budget }));
      return [MAX_VALUES - budget.values, validationResults];
    };
    // The rule and its binding.
    expect([spent('/four'), spent('/many')]).toEqual([[2, [more(0)]], [1002, [more(1000)]]]);
    expect(failureOf(() => evaluateChecks([{ condition: { '@path': '/many' } }], evaluationOf(surface, { budget: newBudget(undefined, 1001) })))).toMatch(values);
  });

  it('with what a function keeps for later as fifty when it is made, and as nothing after that', () => {
    const { evaluate } = page();
    const spent = (currency: string): number => {
      const budget = newBudget();
      expect(evaluate(call('formatCurrency', { value: 1, currency }), { budget })).toMatch(/1\.00$/);
      return MAX_VALUES - budget.values;
    };
    // The call and its two arguments are three.
    expect([spent('USD'), spent('USD'), spent('EUR')]).toEqual([53, 3, 53]);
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
    // The call, its two arguments and the binding are four more, and to make what is kept for the pattern is fifty.
    expect(MAX_VALUES - budget.values).toBeCloseTo(steps * 10 + 4 + 50, 6);
    // A drawing that has looked at all it may ends a pattern like anything else.
    expect(failureOf(() => page({ v: 'a'.repeat(4096) }).evaluate(call('regex', { value: { '@path': '/v' }, pattern: `${pattern}|x` }), { budget: newBudget(undefined, 1000) }))).toMatch(values);
  });
});

describe('a path of more than 1,024 characters is not read where a value is resolved', () => {
  it('and one of 1,024 is, whatever its characters are', () => {
    // A character is one unit of a JavaScript string: never more than the bytes that the server counts.
    const names = { ascii: 'a'.repeat(MAX_PATH - 1), wide: '\u6f22'.repeat(MAX_PATH - 1), pairs: '\u{1f600}'.repeat((MAX_PATH - 2) / 2) + 'a' };
    const { evaluate } = page({ ...Object.fromEntries(Object.values(names).flatMap(name => [[name, 'read'], [`${name}a`, 'not read']])) });
    for (const name of Object.values(names)) {
      expect(`/${name}`).toHaveLength(MAX_PATH);
      expect(new TextEncoder().encode(`/${name}`).length).toBeGreaterThanOrEqual(MAX_PATH);
      expect(evaluate({ '@path': `/${name}` })).toBe('read');
      expect(failureOf(() => evaluate({ '@path': `/${name}a` }))).toBe('DATA_ERROR: A data path of more than 1024 characters is not read.');
    }
    expect([isLong(''), isLong('a'.repeat(MAX_PATH)), isLong('a'.repeat(MAX_PATH + 1))]).toEqual([false, false, true]);
  });

  it('nor one of more parts than data has levels, where nothing can be', () => {
    const { evaluate } = page();
    const read: string[] = [];
    const evaluated = (path: string): unknown => evaluate({ '@path': path }, { read: at => { read.push(at); return 'read'; } });
    const parts = (count: number): string => Array.from({ length: count }, () => 'a').join('/');
    // Two slashes are one, and one at the end is none.
    const fits = [parts(MAX_NESTING), `/${parts(MAX_NESTING)}/`, `//${parts(MAX_NESTING).replaceAll('/', '//')}//`, `a${'/'.repeat(900)}b`];
    expect(fits.map(evaluated)).toEqual(fits.map(() => 'read'));
    expect(read.splice(0)).toEqual([...fits.slice(1).map(() => `/${parts(MAX_NESTING)}`), '/a/b']);
    expect([parts(MAX_NESTING + 1), `/${parts(MAX_NESTING + 1)}`, 'a/'.repeat(511)].map(evaluated)).toEqual([undefined, undefined, undefined]);
    expect(read).toEqual([]);
  });

  it('nor taken apart: a path that fills a message costs each of 100,000 rows nothing', () => {
    const { evaluate } = page();
    const long = { '@path': `/${'a/'.repeat(450_000)}` };
    const from = process.cpuUsage();
    for (let row = 0; row < 100_000; row += 1) expect(evaluate(long, { failed: () => {} })).toBeNull();
    const { user, system } = process.cpuUsage(from);
    // Tens of milliseconds. To split it in every row takes minutes.
    expect((user + system) / 1_000).toBeLessThan(5_000);
  });
});
