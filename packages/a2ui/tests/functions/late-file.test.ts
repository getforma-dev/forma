// What reads a pattern is a file that a page loads with its first pattern (src/basic/regex.ts). Until it is there
// `regex` has no value yet. Each test here starts from modules of its own, so that the file is not there, and decides
// itself when it comes.
import { afterEach, describe, expect, it, vi } from 'vitest';

type Engine = typeof import('../../src/engine.js');
type Support = typeof import('../engine/support.js');

/** How the file comes: after `arrive()`, or never because the page cannot get it. */
async function start(file: 'held' | 'gone' = 'held') {
  vi.resetModules();
  let arrive = (): void => {};
  const held = new Promise<void>(resolve => { arrive = resolve; });
  let read = (): void => {};
  const wasRead = new Promise<void>(resolve => { read = resolve; });
  const asked = vi.fn();
  vi.doMock('../../src/basic/regex.js', async () => {
    asked();
    if (file === 'gone') throw new TypeError('Failed to fetch dynamically imported module');
    await held;
    const actual = await vi.importActual('../../src/basic/regex.js');
    read();
    return actual;
  });
  const { functions } = await import('../../src/basic/functions.js');
  const { FILE_PATIENCE } = await import('../../src/renderer/late-file.js');
  const engine: Engine = await import('../../src/engine.js');
  const { LATE } = await import('../../src/engine/dynamic.js');
  const support: Support = await import('../engine/support.js');
  const catalog = { ...support.CATALOG, functions };
  const page = (dataModel: Record<string, unknown> = {}) => support.startSurface({ dataModel }, { catalogs: [catalog], locale: 'en-US' });
  /** Until every turn that the file's arrival takes is over. The test runner brings a module in several of them. */
  const settled = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
  return { functions, FILE_PATIENCE, engine, LATE, support, page, asked, arrive: async () => { arrive(); await wasRead; await settled(); }, settled };
}

const zip = (path = '/zip'): object => ({ '@call': 'regex', args: { value: { '@path': path }, pattern: '^[0-9]{5}$' } });
const codeOf = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    return (error as { code?: string }).code ?? error;
  }
};

afterEach(() => {
  vi.doUnmock('../../src/basic/regex.js');
  vi.useRealTimers();
});

describe('the file that reads a pattern', () => {
  it('is asked for by the first call and by no other function, and the call has no value until it is there', async () => {
    const { engine: { resolveDynamic }, support: { evaluationOf }, LATE, page, asked, arrive } = await start();
    const { surface } = page({ zip: '12345', name: 'Ada' });
    const evaluate = (value: unknown): unknown => codeOf(() => resolveDynamic(value, evaluationOf(surface)));
    expect(evaluate({ '@call': 'length', args: { value: { '@path': '/name' }, min: 1 } })).toEqual({ valid: true });
    expect(evaluate({ '@call': 'email', args: { value: { '@path': '/name' } } })).toMatchObject({ valid: false });
    expect(asked).not.toHaveBeenCalled();

    expect(evaluate(zip())).toBe(LATE);
    expect(evaluate(zip())).toBe(LATE);
    await arrive();
    expect(evaluate(zip())).toEqual({ valid: true });
    expect(evaluate(zip('/name'))).toEqual({ valid: false });
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('is asked for when a message names the function, before anything is drawn or pressed, and not by a message without one', async () => {
    const { functions, page, asked, settled, support: { components } } = await start();
    const { processor, reports } = page();
    processor.processMessages(components({ id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', context: { name: { '@call': 'length', args: { value: 'x', min: 1 } } } } } }));
    await settled();
    expect(asked).not.toHaveBeenCalled();
    processor.processMessages(components({ id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', context: { fits: zip() } } } }));
    await settled();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(reports).toEqual([]);
    // Only `regex` and `formatDate` have such a file, and a message without a date asks for none of the second.
    expect(Object.keys(functions).filter(name => functions[name]?.load !== undefined)).toEqual(['regex', 'formatDate']);
  });

  it('is asked for by a template that comes in the data, and not by data that only speaks of it', async () => {
    const { page, asked, settled, support: { data } } = await start();
    const { processor, reports } = page();
    processor.processMessages(data('/about', 'With regex (a regular expression) you match a text. Call regex(a, b).'));
    await settled();
    expect(asked).not.toHaveBeenCalled();
    processor.processMessages(data('/template', "${regex(value: ${/zip}, pattern: 'a')}"));
    await settled();
    expect([asked.mock.calls.length, reports]).toEqual([1, []]);
  });

  it.each<[string, unknown, number]>([
    ['a template', '${regex(value: ${/zip}, pattern: \'a\')}', 1],
    ['a call in a call of a template', '${not(value: ${regex(value: ${/zip}, pattern: \'a\')})}', 1],
    ['a template with a line break before the bracket', '${regex \n\t(value: ${/zip}, pattern: \'a\')}', 1],
    ['a template in an argument of a call in a list', { '@call': 'and', args: { values: [{ '@call': 'formatString', args: { value: '${regex(value: \'a\', pattern: \'a\')}' } }, true] } }, 1],
    ['a template with an escape in it', '${regex(value: "\\"", pattern: "a")}', 1],
    ['a template that reads a path of that name', '${/regex} (${/a})', 0],
    ['a text that has the word and no interpolation', 'regex(a)', 0],
  ])('is asked for by a message with %s, or not', async (_name, value, times) => {
    const { page, asked, settled, support: { components } } = await start();
    const { processor, reports } = page();
    const said = typeof value === 'string' ? { '@call': 'formatString', args: { value } } : value;
    processor.processMessages(components({ id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', context: { said } } } }));
    await settled();
    expect([asked.mock.calls.length, reports]).toEqual([times, []]);
  });

  it('is looked for in time that grows with the text', async () => {
    const { functions, support: { CATALOG } } = await start();
    const { loadCalled } = await import('../../src/engine/check.js');
    const began = performance.now();
    // An application may give a function of its own such a file, and call it what an escape in JSON looks like.
    const own = { ...CATALOG, functions: { ...functions, turn: { ...functions.regex!, load: () => undefined } } };
    for (const part of ['regex', 'regex\n', 'regex\\n', 'regex\\', 'turn', 'turn\\n', ' ', '@call"  ']) loadCalled('${' + part.repeat(1_000_000 / part.length), [own]);
    // Some 30 ms. In time that grows with the square it is minutes.
    expect(performance.now() - began).toBeLessThan(5_000);
  });

  it('`load` gives one promise while the file is on its way, which settles when it is there, and nothing after that', async () => {
    const { functions, asked, arrive } = await start();
    const load = functions.regex!.load!;
    const coming = load();
    expect(coming).toBeInstanceOf(Promise);
    expect(load()).toBe(coming);
    let done = false;
    void coming!.then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    await arrive();
    expect(done).toBe(true);
    expect(load()).toBeUndefined();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('a binding stands for null without a failure, and whoever read it reads again when the file is there', async () => {
    const { engine: { resolveDynamic }, support: { evaluationOf, bind }, LATE, page, arrive } = await start();
    const { surface, model, reports } = page({ zip: '1234' });
    const failures: unknown[] = [];
    const binding = bind(model, read => resolveDynamic({ fits: zip(), other: { '@path': '/zip' } }, evaluationOf(surface, { read, failed: error => failures.push(error) })));
    expect([binding.runs, binding.value, failures]).toEqual([1, { fits: null, other: '1234' }, [LATE]]);
    await arrive();
    expect([binding.runs, binding.value, failures]).toEqual([2, { fits: { valid: false }, other: '1234' }, [LATE]]);
    // From here on it is a function like every other.
    model.set('/zip', '12345');
    expect([binding.runs, binding.value]).toEqual([3, { fits: { valid: true }, other: '12345' }]);
    expect(reports).toEqual([]);
    binding.dispose();
  });

  it('a rule with a pattern is not known yet: it has no severity and no sentence, stops what depends on it, and the other rules are judged', async () => {
    const { engine: { evaluateChecks }, support: { evaluationOf, bind }, LATE, page, arrive } = await start();
    const { surface, model } = page({ zip: '1234', name: '' });
    const rules = [
      { condition: zip(), message: 'Five digits.' },
      { condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Needed.' },
    ];
    const failures: unknown[] = [];
    const binding = bind(model, read => evaluateChecks(rules, evaluationOf(surface, { read, failed: error => failures.push(error) })));
    expect(binding.value).toEqual({ isValid: false, validationErrors: ['Needed.'], validationResults: [{ valid: false }, { valid: false, message: 'Needed.', severity: 'error' }] });
    model.set('/name', 'Ada');
    // Nothing failed, and still nobody may go on.
    expect(binding.value).toEqual({ isValid: false, validationErrors: [], validationResults: [{ valid: false }] });
    expect(failures).toEqual([LATE, LATE]);
    await arrive();
    expect(binding.value).toEqual({ isValid: false, validationErrors: ['Five digits.'], validationResults: [{ valid: false, message: 'Five digits.', severity: 'error' }] });
    model.set('/zip', '12345');
    expect(binding.value).toEqual({ isValid: true, validationErrors: [], validationResults: [] });
    binding.dispose();
  });

  it('while a page takes over what a server drew, such a rule is passed over like every late one', async () => {
    const { engine: { evaluateChecks }, support: { evaluationOf, CATALOG }, page } = await start();
    const { surface } = page({ zip: '1234' });
    const computed = new Set([`${CATALOG.id} regex`]);
    expect(evaluateChecks([{ condition: zip(), message: 'Five digits.' }], evaluationOf(surface, { computed, failed() {} }))).toEqual({ isValid: true, validationErrors: [], validationResults: [] });
  });

  it('that the page cannot get fails the call, and a rule says its own sentence or that of the failure', async () => {
    const { engine: { evaluateChecks, resolveDynamic, A2uiError }, support: { evaluationOf }, functions, page, asked, settled } = await start('gone');
    const { surface } = page({ zip: '12345' });
    // The first call asks, and has no value for the moment that the browser takes to say no.
    expect(typeof codeOf(() => resolveDynamic(zip(), evaluationOf(surface)))).toBe('symbol');
    await settled();
    let thrown: unknown;
    try {
      resolveDynamic(zip(), evaluationOf(surface));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(A2uiError);
    expect(thrown).toMatchObject({ code: 'EXPRESSION_ERROR', message: 'Function "regex" could not be loaded.' });
    const failures: unknown[] = [];
    expect(evaluateChecks([{ condition: zip(), message: 'Five digits.' }, { condition: zip() }], evaluationOf(surface, { failed: error => failures.push(error) }))).toEqual({
      isValid: false, validationErrors: ['Five digits.', 'Function "regex" could not be loaded.'],
      validationResults: [{ valid: false, message: 'Five digits.', severity: 'error' }, { valid: false, message: 'Function "regex" could not be loaded.', severity: 'error' }],
    });
    expect(failures).toHaveLength(2);
    // It is not asked for again and again, and whoever waits for it is told that there is nothing to wait for.
    expect(asked).toHaveBeenCalledTimes(1);
    expect(functions.regex!.load!()).toBeUndefined();
  });

  it('that does not come in ten seconds is given up, and one that comes after that is still taken', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { engine: { evaluateChecks, resolveDynamic }, support: { evaluationOf, bind }, functions, FILE_PATIENCE, LATE, page, arrive, settled } = await start();
    expect(FILE_PATIENCE).toBe(10_000);
    const { surface, model } = page({ zip: '1234' });
    const binding = bind(model, read => evaluateChecks([{ condition: zip(), message: 'Five digits.' }, { condition: zip('/other') }], evaluationOf(surface, { read, failed() {} })));
    const coming = functions.regex!.load!();
    let done = false;
    void coming!.then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(FILE_PATIENCE - 1);
    expect([done, codeOf(() => resolveDynamic(zip(), evaluationOf(surface))), binding.value!.validationResults]).toEqual([false, LATE, [{ valid: false }, { valid: false }]]);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(binding.value!.validationErrors).toEqual(['Five digits.', 'Function "regex" could not be loaded.']);
    expect(functions.regex!.load!()).toBeUndefined();
    await arrive();
    await settled();
    expect(binding.value!.validationResults).toEqual([{ valid: false, message: 'Five digits.', severity: 'error' }, { valid: false, severity: 'error' }]);
    // No timer of it is left.
    expect(vi.getTimerCount()).toBe(0);
    binding.dispose();
  });

  it('leaves no timer behind when it comes in time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { functions, arrive } = await start();
    void functions.regex!.load!();
    expect(vi.getTimerCount()).toBe(1);
    await arrive();
    expect(vi.getTimerCount()).toBe(0);
  });
});
