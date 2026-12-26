// What writes a date is a file that a page loads with its first date (src/basic/date.ts). Until it is there
// `formatDate` has no value yet, as `regex` has none without its file: tests/functions/late-file.test.ts holds the
// way that both go. Each test here starts from modules of its own, and decides itself when the file comes.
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
  const asked = { date: vi.fn(), pattern: vi.fn() };
  vi.doMock('../../src/basic/date.js', async () => {
    asked.date();
    if (file === 'gone') throw new TypeError('Failed to fetch dynamically imported module');
    await held;
    const actual = await vi.importActual('../../src/basic/date.js');
    read();
    return actual;
  });
  vi.doMock('../../src/basic/regex.js', async () => {
    asked.pattern();
    return vi.importActual('../../src/basic/regex.js');
  });
  const { functions } = await import('../../src/basic/functions.js');
  const engine: Engine = await import('../../src/engine.js');
  const { LATE } = await import('../../src/engine/dynamic.js');
  const support: Support = await import('../engine/support.js');
  const catalog = { ...support.CATALOG, functions };
  const page = (dataModel: Record<string, unknown> = {}) => support.startSurface({ dataModel }, { catalogs: [catalog], locale: 'en-US' });
  /** Until every turn that the file's arrival takes is over. The test runner brings a module in several of them. */
  const settled = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
  return { functions, engine, LATE, support, page, asked, arrive: async () => { arrive(); await wasRead; await settled(); }, settled };
}

const day = (path = '/day', format = 'd MMM yyyy'): object => ({ '@call': 'formatDate', args: { value: { '@path': path }, format } });
const codeOf = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    return (error as { code?: string }).code ?? error;
  }
};

afterEach(() => {
  vi.doUnmock('../../src/basic/date.js');
  vi.doUnmock('../../src/basic/regex.js');
});

describe('the file that writes a date', () => {
  it('is asked for by the first date and by no other function, and the call has no value until it is there', async () => {
    const { engine: { resolveDynamic }, support: { evaluationOf }, LATE, page, asked, arrive } = await start();
    const { surface } = page({ day: '2026-12-24', price: 3 });
    const evaluate = (value: unknown): unknown => codeOf(() => resolveDynamic(value, evaluationOf(surface)));
    expect(evaluate({ '@call': 'formatNumber', args: { value: { '@path': '/price' }, decimals: 2 } })).toBe('3.00');
    expect(evaluate({ '@call': 'pluralize', args: { value: 1, one: 'day', other: 'days' } })).toBe('day');
    expect(asked.date).not.toHaveBeenCalled();

    expect(evaluate(day())).toBe(LATE);
    expect(evaluate(day())).toBe(LATE);
    await arrive();
    expect(evaluate(day())).toBe('24 Dec 2026');
    expect(evaluate(day('/price', 'ISO'))).toBe('1970-01-01T00:00:00.003Z');
    expect(asked.date).toHaveBeenCalledTimes(1);
    // A date asks for nothing of a pattern.
    expect(asked.pattern).not.toHaveBeenCalled();
  });

  it('is asked for when a message names the function, in a call or in a template, and not by a message without a date', async () => {
    const { functions, page, asked, settled, support: { components, data } } = await start();
    const { processor, reports } = page();
    processor.processMessages(components({ id: 'root', component: 'Text', text: { '@call': 'formatNumber', args: { value: 1 } } }));
    processor.processMessages(data('/note', 'We formatDate nothing here.'));
    await settled();
    expect(asked.date).not.toHaveBeenCalled();
    processor.processMessages(data('/note', { '@call': 'formatString', args: { value: 'Due ${formatDate(value: ${/day}, format: "d MMM")}' } }));
    await settled();
    expect(asked.date).toHaveBeenCalledTimes(1);
    processor.processMessages(components({ id: 'root', component: 'Text', text: day() }));
    await settled();
    expect(asked.date).toHaveBeenCalledTimes(1);
    expect(reports).toEqual([]);
    expect(functions.formatDate!.load!()).toBeInstanceOf(Promise);
  });

  it('a binding stands for null without a failure, and whoever read it reads again when the file is there', async () => {
    const { engine: { resolveDynamic }, support: { evaluationOf, bind }, LATE, page, arrive } = await start();
    const { surface, model, reports } = page({ day: '2026-12-24' });
    const failures: unknown[] = [];
    const binding = bind(model, read => resolveDynamic({ shown: day(), written: { '@path': '/day' } }, evaluationOf(surface, { read, failed: error => failures.push(error) })));
    expect([binding.runs, binding.value, failures]).toEqual([1, { shown: null, written: '2026-12-24' }, [LATE]]);
    await arrive();
    expect([binding.runs, binding.value, failures]).toEqual([2, { shown: '24 Dec 2026', written: '2026-12-24' }, [LATE]]);
    // From here on it is a function like every other.
    model.set('/day', '2027-01-02');
    expect([binding.runs, binding.value]).toEqual([3, { shown: '2 Jan 2027', written: '2027-01-02' }]);
    expect(reports).toEqual([]);
    binding.dispose();
  });

  it('a format that the file refuses is the engine\'s own error, which the file is handed and does not import', async () => {
    const { engine: { resolveDynamic, A2uiError }, support: { evaluationOf }, functions, page, arrive } = await start();
    const { surface } = page({ day: '2026-12-24' });
    void functions.formatDate!.load!();
    await arrive();
    let thrown: unknown;
    try {
      resolveDynamic(day('/day', 'Q'), evaluationOf(surface));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(A2uiError);
    expect(thrown).toMatchObject({ code: 'EXPRESSION_ERROR', message: 'The format of a date has no field that starts at character 0. Put text in single quotes.' });
  });

  it('that the page cannot get fails the call with a sentence that names the function', async () => {
    const { engine: { resolveDynamic, A2uiError }, support: { evaluationOf }, functions, page, asked, settled } = await start('gone');
    const { surface } = page({ day: '2026-12-24' });
    // The first call asks, and has no value for the moment that the browser takes to say no.
    expect(typeof codeOf(() => resolveDynamic(day(), evaluationOf(surface)))).toBe('symbol');
    await settled();
    let thrown: unknown;
    try {
      resolveDynamic(day(), evaluationOf(surface));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(A2uiError);
    expect(thrown).toMatchObject({ code: 'EXPRESSION_ERROR', message: 'Function "formatDate" could not be loaded.' });
    // It is not asked for again and again, and whoever waits for it is told that there is nothing to wait for.
    expect(asked.date).toHaveBeenCalledTimes(1);
    expect(functions.formatDate!.load!()).toBeUndefined();
  });
});

describe('a date on a page that draws', () => {
  it('is missing for the time of one request and then stands there, and a text beside it is there from the start', async () => {
    const { asked, arrive, settled } = await start();
    const { basicCatalog } = await import('../../src/basic.js');
    const { MessageProcessor, renderSurfaces } = await import('../../src/index.js');
    const processor = new MessageProcessor({ catalogs: [basicCatalog], locale: 'en-US' });
    const reports: string[] = [];
    processor.onReport(({ code, message }) => reports.push(`${code}: ${message}`));
    const host = document.body.appendChild(document.createElement('main'));
    const views = renderSurfaces(processor, host);
    processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, dataModel: { day: '2026-12-24' }, components: [
      { id: 'root', component: 'Column', children: ['label', 'date'] }, { id: 'label', component: 'Text', text: 'Due' }, { id: 'date', component: 'Text', text: day() },
    ] } }]);
    processor.complete();
    await settled();
    const texts = (): (string | null)[] => [...host.querySelectorAll('.a2ui-text')].map(({ textContent }) => textContent);
    expect(texts()).toEqual(['Due', '']);
    expect(asked.date).toHaveBeenCalledTimes(1);
    await arrive();
    expect(texts()).toEqual(['Due', '24 Dec 2026']);
    expect(reports).toEqual([]);
    views.dispose();
    host.remove();
  });
});
