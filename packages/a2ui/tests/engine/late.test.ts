// What a page works out later than a server: `Evaluation.computed` (docs/design/agent-ui/SSR.md section 3).
import { describe, expect, it } from 'vitest';
import { A2uiError, evaluateChecks, resolveDynamic, type Catalog, type Evaluation } from '../../src/engine.js';
import { LATE } from '../../src/engine/dynamic.js';
import { functions } from '../../src/basic/functions.js';
import { CATALOG, evaluationOf, startSurface } from './support.js';

const BASIC: Catalog = { ...CATALOG, id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', functions };
const OWN: Catalog = { ...CATALOG, id: 'https://example.com/catalogs/own/v1/catalog.json', functions };
const { surface } = startSurface({ catalogId: BASIC.id, dataModel: { name: 'Ada', amount: 1234.5, age: '' } }, { catalogs: [BASIC, OWN], locale: 'en-US' });
const at = (path: string): object => ({ '@path': path });
const call = (name: string, args: object, catalogId?: string): object => ({ '@call': name, args, ...(catalogId !== undefined && { catalogId }) });
/** The functions that a server worked out, each with its catalog. */
const computed = new Set(['required', 'formatString', 'regex'].map(name => `${BASIC.id} ${name}`));

function resolve(value: unknown, more: Partial<Evaluation> = {}) {
  const failures: unknown[] = [];
  return { value: resolveDynamic(value, evaluationOf(surface, { failed: error => failures.push(error), ...more })), failures };
}
const greeting = call('formatString', { value: 'Hello, ${/name}' });
const figure = call('formatNumber', { value: at('/amount'), decimals: 1 });

describe('while a page takes over what a server drew', () => {
  it('a function that the server worked out runs, and any other gives null and is handed on as late, not as a failure', () => {
    expect(resolve({ a: greeting, b: figure, c: at('/name') }, { computed })).toEqual({ value: { a: 'Hello, Ada', b: null, c: 'Ada' }, failures: [LATE] });
    expect(LATE).not.toBeInstanceOf(Error);
  });

  it('nothing is late without the set, and everything with an empty one', () => {
    expect(resolve({ a: greeting, b: figure })).toEqual({ value: { a: 'Hello, Ada', b: '1,234.5' }, failures: [] });
    expect(resolve({ a: greeting, b: figure }, { computed: new Set() })).toEqual({ value: { a: null, b: null }, failures: [LATE, LATE] });
  });

  it('a call and its arguments are one binding: a late function in an argument or in a template makes the whole of it late, once', () => {
    const inArgument = call('formatString', { value: call('formatNumber', { value: 1 }) });
    const inTemplate = call('formatString', { value: 'Total ${formatNumber(value: ${/amount}, decimals: 1)} for ${/name}' });
    expect(resolve([inArgument, inTemplate, greeting], { computed })).toEqual({ value: [null, null, 'Hello, Ada'], failures: [LATE, LATE] });
  });

  it('a function is the server\'s only in its own catalog: the same name in another one is late', () => {
    expect(resolve([greeting, call('formatString', { value: 'Hello, ${/name}' }, OWN.id)], { computed })).toEqual({ value: [null, null].with(0, 'Hello, Ada'), failures: [LATE] });
  });

  it('what is wrong with a call is a failure before it is late: no such function, or one that needs a person', () => {
    const { value, failures } = resolve([call('nothing', {}), call('openUrl', { url: 'https://example.com/' }), figure], { computed });
    expect(value).toEqual([null, null, null]);
    expect(failures.map(failure => (failure instanceof A2uiError ? failure.code : failure))).toEqual(['EXPRESSION_ERROR', 'EXPRESSION_ERROR', LATE]);
  });

  it('is thrown as it is where the evaluation takes no failures', () => {
    let thrown: unknown;
    try {
      resolveDynamic(figure, evaluationOf(surface, { computed }));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(LATE);
  });

  it('a check rule that reaches a late function is passed over, and the others are judged', () => {
    const rules = [
      { condition: call('required', { value: at('/age') }), message: 'Needed' },
      { condition: call('regex', { value: figure, pattern: '^0' }), message: 'Not nothing' },
      { condition: call('numeric', { value: at('/amount'), min: 5000 }), message: 'Too little' },
    ];
    const failures: unknown[] = [];
    const judge = (set?: ReadonlySet<string>) => evaluateChecks(rules, evaluationOf(surface, { failed: error => failures.push(error), ...(set && { computed: set }) }));
    // The second rule waits for its figure, and the third for a function that the server has not.
    expect(judge(computed)).toEqual({ isValid: false, validationErrors: ['Needed'], validationResults: [{ valid: false, message: 'Needed', severity: 'error' }] });
    expect(failures).toEqual([LATE, LATE]);
    expect(judge().validationErrors).toEqual(['Needed', 'Not nothing', 'Too little']);
    expect(failures).toEqual([LATE, LATE]);
  });
});
