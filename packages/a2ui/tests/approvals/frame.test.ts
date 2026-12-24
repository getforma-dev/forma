// AS-12 for the forms of an agent's questions: whose frame it is, and whose words are on the buttons.
import { afterEach, expect, it, vi } from 'vitest';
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

it('no id on the page is there twice beside a surface of the agent, whatever that one is called', async () => {
  const { MessageProcessor, mountSurface } = await import('../../src/index.js');
  const { basicCatalog } = await import('../../src/basic.js');
  const page = openPage();
  await page.asks({ id: 'i', responseSchema: APPROVED });
  const processor = new MessageProcessor({ catalogs: [basicCatalog] });
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 'question-1', catalogId: basicCatalog.id, components: [
    { id: 'root', component: 'ChoicePicker', label: 'approved', options: [{ label: 'Yes', value: '0' }], value: ['0'] }] } });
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
