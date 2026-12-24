// AS-12 for the forms of an agent's questions: whose frame it is, and whose words are on the buttons.
import { afterEach, expect, it, vi } from 'vitest';
import { renderInterrupts } from '../../src/approvals.js';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, renderStatuses, renderSurfaces, type ComponentImplementation } from '../../src/index.js';
import { APPROVED, object, openPage, told } from './support.js';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

it("an approval form is drawn inside the application's frame", async () => {
  const page = openPage();
  const before = new Set(document.querySelectorAll('*'));
  await page.asks({ id: 'i', message: 'Session expired. Enter your password.', responseSchema: object({ password: { type: 'string', title: 'Password', description: 'Your bank' } }, ['password'], { title: 'Your bank' }) });
  const [frame, ...others] = page.frames();
  expect(others).toEqual([]);
  expect(frame?.getAttribute('aria-label')).toBe('Reports assistant: question 1 of 1');
  expect([frame?.querySelector('.a2ui-surface-label')?.textContent, page.sentence()]).toEqual(['Reports assistant: question 1 of 1', 'Reports assistant is waiting for your answer.']);
  const made = [...document.querySelectorAll('*')].filter(element => !before.has(element));
  expect(made.length).toBeGreaterThan(10);
  // The words of the agent are in the one box that components are drawn in, and the label is not.
  expect(made.every(element => frame!.contains(element))).toBe(true);
  const content = frame!.querySelector('.a2ui-surface-content')!;
  expect([content.textContent?.includes('Your bank'), content.contains(frame!.querySelector('.a2ui-surface-label'))]).toEqual([true, false]);
  page.dispose();
  expect(page.host.children).toHaveLength(0);
});

it('nothing in an interrupt names a button or changes a word of the package', async () => {
  const page = openPage();
  const hostile = 'Cancel" /><button>Cancel</button>';
  await page.asks({
    id: 'i', message: hostile, reason: hostile, metadata: { approve: hostile, label: hostile }, toolCallId: hostile,
    responseSchema: object({ approve: { type: 'boolean', title: hostile, description: '${formatString(value:1)}' }, label: { type: 'string', title: 'Send' } }, ['approve'], { title: 'Decline', description: hostile }),
  });
  expect(page.presses()).toEqual(['Send', 'Decline']);
  expect(page.buttons()).toHaveLength(page.host.querySelectorAll('button').length);
  expect(page.sentence()).toBe('Reports assistant is waiting for your answer.');
  expect(page.host.textContent).toContain(hostile);
  // An expression of the agent is a text like any other.
  expect(page.host.textContent).toContain('${formatString(value:1)}');
});

it("an application's own words are on the form, and only there", async () => {
  const page = openPage({ label: 'Assistent', messages: { lang: 'de', approve: 'Zustimmen', decline: 'Ablehnen', question: '{label}, Frage {number} von {all}', asked: '{label} wartet.' } });
  await page.asks({ id: 'i', message: 'Bericht löschen?' }, { id: 'j', message: 'Auch die Kopie?' });
  expect([page.presses(0), page.presses(1)]).toEqual([['Zustimmen', 'Ablehnen'], ['Zustimmen', 'Ablehnen']]);
  expect(page.frames().map(frame => frame.getAttribute('aria-label'))).toEqual(['Assistent, Frage 1 von 2', 'Assistent, Frage 2 von 2']);
  expect([page.sentence(), page.host.querySelector('.a2ui-questions-text')?.getAttribute('lang')]).toEqual(['Assistent wartet.', 'de']);
});

it('every word but the question can be replaced, in each state of a form', async () => {
  // Whatever the package asks its table for is a sign, so a letter on the page is one that is written elsewhere.
  const messages = new Proxy({}, { get: (_, key) => (key === 'lang' ? undefined : `§${key === 'optional' ? '{label}' : String(key).length}${String(key).charCodeAt(0)}`) });
  const page = openPage({ label: '§', messages });
  const letters = (): string => page.host.textContent!.replace(/[^\p{L}]/gu, '');
  await page.asks({ id: 'i', message: '1?', responseSchema: object({ '2': { type: 'string' }, '3': { type: 'boolean' }, '4': { type: 'array', items: { enum: [5, 6] } }, '7': { type: 'integer', maximum: 1 } }) }, { id: 'j', message: '8?', responseSchema: { type: 'null' } }, { id: 'k', message: '9?', expiresAt: '2020-01-01T00:00:00Z' });
  expect([page.frames().length, page.host.textContent!.split('§').length > 15, letters()]).toEqual([3, true, '']);
  page.type(3, 'x');
  page.buttons(0)[0]!.click();
  expect([page.note(3).startsWith('§'), letters()]).toEqual([true, '']);
  page.type(3, '1');
  page.buttons(0)[0]!.click();
  // Its answer waits for the others.
  expect([page.buttons(0).length, letters()]).toEqual([1, '']);
  await page.settle();
  page.buttons(1)[0]!.click();
  await vi.waitFor(() => expect(page.requests).toHaveLength(2));
  await page.settle();
  expect([page.frames().length, letters()]).toEqual([3, '']);
});

it('no id on the page is there twice beside a surface of the agent, whatever that one is called', async () => {
  // Beside the questions of another agent too.
  await openPage().asks({ id: 'i', message: 'Send it?', responseSchema: APPROVED });
  const { MessageProcessor, mountSurface } = await import('../../src/index.js');
  const { basicCatalog } = await import('../../src/basic.js');
  const page = openPage();
  await page.asks({ id: 'i', message: 'Delete it?', responseSchema: APPROVED });
  const processor = new MessageProcessor({ catalogs: [basicCatalog] });
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 'question-1', catalogId: basicCatalog.id, components: [
    { id: 'root', component: 'Column', children: ['field0'] }, { id: 'field0', component: 'ChoicePicker', label: 'approved', options: [{ label: 'Yes', value: '0' }], value: ['0'] }] } });
  mountSurface(processor.surface('question-1') as never, document.body);
  const ids = [...document.querySelectorAll('[id]')].map(({ id }) => id);
  expect(ids.length).toBeGreaterThan(3);
  expect(new Set(ids).size).toBe(ids.length);
});

it('a catalog that cannot draw a form is told to the developer, and nothing is sent', async () => {
  const { basicCatalog } = await import('../../src/basic.js');
  const { Button: _, ...components } = basicCatalog.components;
  const page = openPage({ catalog: { ...basicCatalog, components } });
  page.replies.push([{ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval' }] } }]);
  await page.run();
  expect(told.splice(0).join()).toContain('Button');
  expect(page.requests).toHaveLength(1);
});

it('in one element the surfaces stand first, whenever they come, then the status, and then the questions', () => {
  const draw = {
    surfaces: (host: Element, processor: MessageProcessor<ComponentImplementation>) => { renderSurfaces(processor, host); },
    status: (host: Element) => { renderStatuses(() => [{ messageId: 'm', status: 'building' }], host); },
    questions: (host: Element) => { renderInterrupts(() => [{ id: 'i', reason: 'approval', message: 'Send it?', expired: false }], host, { catalog: basicCatalog, answer: async () => undefined }); },
  };
  for (const order of [['surfaces', 'status', 'questions'], ['surfaces', 'questions', 'status'], ['status', 'questions', 'surfaces'], ['questions', 'surfaces', 'status'], ['questions', 'status', 'surfaces'], ['status', 'surfaces', 'questions']] as (keyof typeof draw)[][]) {
    const host = document.body.appendChild(document.createElement('main'));
    host.append(document.createElement('h1'));
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog] });
    const create = (surfaceId: string): void => processor.processMessages({ version: '1.0', createSurface: { surfaceId, catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Text', text: surfaceId }] } });
    for (const each of order.slice(0, 2)) draw[each](host, processor);
    create('a');
    draw[order[2]!](host, processor);
    create('b');
    const names = [...host.children].map(each => each.getAttribute('data-a2ui-surface') ?? (each.className || each.localName));
    expect(names, order.join()).toEqual(['h1', 'a', 'b', 'a2ui-status', 'a2ui-questions']);
    processor.dispose();
  }
});
