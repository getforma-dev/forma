// A page loads what reads a pattern with its first pattern (src/basic/regex.ts). What a person finds meanwhile, on a
// page that draws in the browser: a field that is not marked, a button that is held back, and one sentence when the
// rule is known. Each test starts from modules of its own and decides when the file comes.
import { afterEach, describe, expect, it, vi } from 'vitest';

type Body = Record<string, unknown>;

const ZIP = { '@call': 'regex', args: { value: { '@path': '/zip' }, pattern: '^[0-9]{5}$' } };
const FORM: Body[] = [
  { id: 'root', component: 'Column', children: ['zip', 'go'] },
  { id: 'zip', component: 'TextField', label: 'ZIP', value: { '@path': '/zip' }, '@checks': [{ condition: ZIP, message: 'Five digits.' }] },
  { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } }, '@checks': [{ condition: ZIP, message: 'Five digits.' }] },
  { id: 'label', component: 'Text', text: 'Send' },
];

async function start(components: Body[], dataModel: Body, file: 'held' | 'gone' = 'held') {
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
  const { basicCatalog } = await import('../../src/basic.js');
  const { MessageProcessor, renderSurfaces } = await import('../../src/index.js');
  const processor = new MessageProcessor({ catalogs: [basicCatalog], locale: 'en-US' });
  const reports: string[] = [];
  const actions: unknown[] = [];
  processor.onReport(({ code, level, componentId, message }) => reports.push(`${level} ${code} ${componentId}: ${message}`));
  processor.onAction(({ name, context }) => actions.push({ name, context }));
  const host = document.body.appendChild(document.createElement('main'));
  const views = renderSurfaces(processor, host);
  /** Until every turn that the file's arrival and the page's reports take is over. */
  const settled = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
  processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, components, dataModel } }]);
  processor.complete();
  await settled();

  const find = <E extends HTMLElement>(selector: string): E => host.querySelector<E>(selector)!;
  const field = (): HTMLInputElement => find('.a2ui-text-field input');
  /** Every text that was written below the field or into the button, as a person or a screen reader gets it. */
  const written: string[] = [];
  const watch = new MutationObserver(records => {
    for (const { target } of records) {
      const note = (target instanceof Element ? target : target.parentElement)?.closest('.a2ui-error, .a2ui-hint');
      if (note) written.push(`${note.closest('.a2ui-button') ? 'button' : 'field'} ${note.className}${note.hasAttribute('aria-live') ? ' (read out)' : ''}: ${note.textContent}`);
    }
  });
  watch.observe(host, { subtree: true, childList: true, characterData: true });
  return {
    asked, reports, actions, host, field, settled, written,
    button: (): HTMLButtonElement => find('.a2ui-button'),
    /** What stands below the field: what is read out as it comes, and what is only seen. */
    notes: () => ({ wrong: field().getAttribute('aria-invalid'), problem: find('.a2ui-text-field .a2ui-error').textContent, quiet: find('.a2ui-text-field .a2ui-hint:not([aria-live])').textContent }),
    held: () => ({ disabled: find('.a2ui-button').getAttribute('aria-disabled'), why: find('.a2ui-button .a2ui-error').textContent }),
    type(text: string) {
      field().focus();
      field().value = text;
      field().dispatchEvent(new Event('input', { bubbles: true }));
    },
    leave: () => field().blur(),
    data: (): unknown => processor.surface('s')?.dataModel.get('/zip'),
    arrive: async () => { arrive(); await wasRead; await settled(); },
    end() { watch.disconnect(); views.dispose(); processor.dispose(); },
  };
}

afterEach(() => {
  vi.doUnmock('../../src/basic/regex.js');
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('until the file that reads a pattern is there', () => {
  it('a field with such a rule is not marked and says nothing, and a button with one is held back', async () => {
    const page = await start(FORM, { zip: '1234' });
    expect(page.asked).toHaveBeenCalledTimes(1);
    expect(page.notes()).toEqual({ wrong: null, problem: '', quiet: '' });
    expect(page.held()).toEqual({ disabled: 'true', why: '' });
    page.button().click();
    await page.settled();
    expect([page.actions, page.reports, page.written]).toEqual([[], [], []]);
    page.end();
  });

  it('what a person types at once is kept, and the rule is held against it when the file is there: seen while they type, read out once when they have left', async () => {
    const page = await start(FORM, { zip: '' });
    page.type('12');
    page.type('1234');
    expect([page.data(), page.notes(), page.held()]).toEqual(['1234', { wrong: null, problem: '', quiet: '' }, { disabled: 'true', why: '' }]);
    await page.arrive();
    // Typing is never talked over: the sentence stands there, and is read with the field.
    expect([page.field().value, page.notes(), page.held()]).toEqual(['1234', { wrong: null, problem: '', quiet: 'Five digits.' }, { disabled: 'true', why: 'Five digits.' }]);
    page.leave();
    await page.settled();
    expect(page.notes()).toEqual({ wrong: 'true', problem: 'Five digits.', quiet: '' });
    expect(page.written.filter(text => text.includes('(read out)') && !text.endsWith(': '))).toEqual(['field a2ui-error (read out): Five digits.']);
    expect(page.reports).toEqual([]);
    page.end();
  });

  it('a person who has left the field before the file came hears the sentence once, and nothing was marked before', async () => {
    const page = await start(FORM, { zip: '' });
    page.type('1234');
    page.leave();
    await page.settled();
    expect([page.notes(), page.written]).toEqual([{ wrong: null, problem: '', quiet: '' }, []]);
    await page.arrive();
    expect(page.notes()).toEqual({ wrong: 'true', problem: 'Five digits.', quiet: '' });
    expect(page.written).toEqual(['field a2ui-error (read out): Five digits.', 'button a2ui-error: Five digits.']);
    page.end();
  });

  it('the advice of another rule on the same field is shown meanwhile', async () => {
    const page = await start([
      FORM[0]!, { ...FORM[1], '@checks': [{ condition: ZIP, message: 'Five digits.' }, { condition: { '@path': '/advice' } }] }, ...FORM.slice(2),
    ], { zip: '1', advice: { valid: false, message: 'Look at your last letter.', severity: 'warning' } });
    expect([page.notes().wrong, page.field().closest('.a2ui-text-field')!.textContent]).toEqual([null, expect.stringContaining('Look at your last letter.')]);
    page.end();
  });

  it('a value that fits writes nothing anywhere: the button is free when the rule is known, and a press goes out', async () => {
    const page = await start(FORM, { zip: '12345' });
    expect(page.held()).toEqual({ disabled: 'true', why: '' });
    await page.arrive();
    expect([page.notes(), page.held(), page.written]).toEqual([{ wrong: null, problem: '', quiet: '' }, { disabled: null, why: '' }, []]);
    page.button().click();
    expect(page.actions).toEqual([{ name: 'go', context: {} }]);
    page.end();
  });

  it('a press whose action reads a pattern is lost and not reported, and the next one after the file came goes out', async () => {
    const page = await start([
      { id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', context: { fits: ZIP } } } },
      { id: 'label', component: 'Text', text: 'Send' },
    ], { zip: '12345' });
    // The message named the function, so the file was asked for before anybody pressed.
    expect(page.asked).toHaveBeenCalledTimes(1);
    page.button().click();
    await page.settled();
    expect([page.actions, page.reports]).toEqual([[], []]);
    await page.arrive();
    page.button().click();
    expect(page.actions).toEqual([{ name: 'go', context: { fits: { valid: true } } }]);
    page.end();
  });

  it('a press whose action has a pattern only in a template goes out the first time, because the message asked for the file', async () => {
    const bad = { '@call': 'formatString', args: { value: "${not(value: ${regex(value: ${/zip}, pattern: '^[0-9]{5}$')})}" } };
    const page = await start([
      { id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go', context: { bad } } } },
      { id: 'label', component: 'Text', text: 'Send' },
    ], { zip: '1234' });
    expect(page.asked).toHaveBeenCalledTimes(1);
    await page.arrive();
    page.button().click();
    expect([page.actions, page.reports]).toEqual([[{ name: 'go', context: { bad: 'true' } }], []]);
    page.end();
  });

  it('a page without a pattern never asks for the file', async () => {
    const page = await start([
      { id: 'root', component: 'Column', children: ['name', 'go'] },
      { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/zip' }, '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/zip' } } }, message: 'Needed.' }, { condition: { '@call': 'email', args: { value: { '@path': '/zip' } } } }] },
      { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } }, '@checks': [{ condition: { '@call': 'length', args: { value: { '@path': '/zip' }, min: 3 } }, message: 'Too short.' }] },
      { id: 'label', component: 'Text', text: { '@call': 'formatDate', args: { value: '2026-12-25T10:00:00Z', format: 'yyyy' } } },
    ], { zip: '' });
    page.type('ada@example.com');
    page.leave();
    page.button().click();
    await page.settled();
    expect([page.asked.mock.calls.length, page.actions.length, page.host.querySelector('.a2ui-text')?.textContent]).toEqual([0, 1, '2026']);
    page.end();
  });
});

describe('a test of an application, with the helpers of ./testing', () => {
  /** The helpers and the catalog from modules of their own, with the file held until `arrive`. */
  async function kit() {
    vi.resetModules();
    let arrive = (): void => {};
    const held = new Promise<void>(resolve => { arrive = resolve; });
    vi.doMock('../../src/basic/regex.js', async () => {
      await held;
      return vi.importActual('../../src/basic/regex.js');
    });
    const { basicCatalog } = await import('../../src/basic.js');
    const { drawSurface, openScreen } = await import('../../src/testing.js');
    const turns = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
    const button = (screen: { element(id: string): HTMLElement }): unknown => [screen.element('go').getAttribute('aria-disabled'), screen.element('go').querySelector('.a2ui-error')!.textContent];
    return { basicCatalog, drawSurface, openScreen, arrive, turns, button };
  }

  it('needs no line more: drawSurface waits for the file, so what the test reads is what a person finds when the page is ready', async () => {
    const { basicCatalog, drawSurface, arrive, turns, button } = await kit();
    let screen: Awaited<ReturnType<typeof drawSurface>> | undefined;
    const drawing = drawSurface(basicCatalog, { dataModel: { zip: '1234' }, components: FORM as never }).then(drawn => { screen = drawn; });
    // A surface is whole when it is drawn, also after the wait: a child that never came still fails the test.
    const broken = drawSurface(basicCatalog, { components: [{ ...FORM[0], children: ['zip', 'nobody'] }, FORM[1]] as never }).then(() => 'drawn', (error: Error) => error.message);
    await turns();
    // Nothing is drawn before the file is there, so no test sees a rule that is not known yet.
    expect([screen, document.querySelector('.a2ui-button')]).toEqual([undefined, null]);
    arrive();
    await drawing;
    expect(await broken).toContain('INTEGRITY_ERROR');
    expect(button(screen!)).toEqual(['true', 'Five digits.']);
    await screen!.write('/zip', '12345');
    expect(button(screen!)).toEqual([null, '']);
    expect(screen!.reports()).toEqual([]);
    screen!.dispose();
  });

  it('send waits for the file too, on a screen that a test opened itself', async () => {
    const { basicCatalog, openScreen, arrive, turns, button } = await kit();
    const screen = openScreen(basicCatalog);
    let sent = false;
    const sending = screen.send({ version: '1.0', createSurface: { surfaceId: 'surface', catalogId: basicCatalog.id, dataModel: { zip: '1234' }, components: FORM as never } }).then(() => { sent = true; });
    await turns();
    expect([sent, document.querySelector('.a2ui-button')]).toEqual([false, null]);
    arrive();
    await sending;
    expect(button(screen)).toEqual(['true', 'Five digits.']);
    expect(screen.reports()).toEqual([]);
    screen.dispose();
  });
});

describe('a test of a whole page, which has no helper that waits', () => {
  it('asks for the file first, with one line, and then a button whose rule holds is free as soon as it is drawn', async () => {
    vi.resetModules();
    const { basicCatalog } = await import('../../src/basic.js');
    const { MessageProcessor, renderSurfaces } = await import('../../src/index.js');
    // The line of the page for work by hand.
    await basicCatalog.functions.regex?.load?.();
    const processor = new MessageProcessor({ catalogs: [basicCatalog] });
    const actions: string[] = [];
    processor.onAction(({ name }) => actions.push(name));
    const host = document.body.appendChild(document.createElement('main'));
    const views = renderSurfaces(processor, host);
    processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, components: FORM as never, dataModel: { zip: '12345' } } }]);
    const button = host.querySelector<HTMLElement>('.a2ui-button')!;
    expect(button.getAttribute('aria-disabled')).toBeNull();
    button.click();
    expect(actions).toEqual(['go']);
    views.dispose();
    processor.dispose();
  });
});

describe('when the file that reads a pattern does not come', () => {
  it(`each component with such a rule reports it once, the button stays held back, and a person gets the rule's sentence or the words for a rule that could not run`, async () => {
    const page = await start([
      ...FORM.slice(0, 2),
      { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } }, '@checks': [{ condition: ZIP }] },
      FORM[3]!,
    ], { zip: '12345' }, 'gone');
    expect(page.reports).toEqual(['error EXPRESSION_ERROR zip: Function "regex" could not be loaded.', 'error EXPRESSION_ERROR go: Function "regex" could not be loaded.']);
    expect(page.held()).toEqual({ disabled: 'true', why: 'This could not be checked.' });
    // The field is not empty and the person has not typed in it, so its rule is held against it, as every failed rule is.
    expect(page.notes()).toEqual({ wrong: 'true', problem: 'Five digits.', quiet: '' });
    page.type('54321');
    page.leave();
    page.button().click();
    await page.settled();
    expect([page.reports.length, page.actions, page.held().disabled, page.asked.mock.calls.length]).toEqual([2, [], 'true', 1]);
    page.end();
  });

  it('in ten seconds, the same holds, and a file that comes after that puts everything right', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const page = await start(FORM, { zip: '12345' });
    await vi.advanceTimersByTimeAsync(9_999);
    await page.settled();
    expect([page.held(), page.reports]).toEqual([{ disabled: 'true', why: '' }, []]);
    await vi.advanceTimersByTimeAsync(1);
    await page.settled();
    expect(page.held()).toEqual({ disabled: 'true', why: 'Five digits.' });
    expect(page.reports).toHaveLength(2);
    await page.arrive();
    expect([page.held(), page.notes()]).toEqual([{ disabled: null, why: '' }, { wrong: null, problem: '', quiet: '' }]);
    page.button().click();
    expect(page.actions).toHaveLength(1);
    page.end();
  });
});
