// What two guides say of `conversation`, held to what it does: the outcomes that docs/agent-ui/troubleshooting.md gives
// for a refusal and for a run that ends with an error, and the script of the section of docs/agent-ui/conversation.md
// that has the less common options.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { message, refuse, scriptAgent, type Answer, type ScriptStep } from '../../../ag-ui/src/testing.js';
import { createBasicCatalog } from '../../src/basic.js';
import * as agUi from '../../../ag-ui/src/index.js';
import * as talking from '../../src/conversation.js';
import { snapshot, surface, whole } from '../bridge/support.js';

const { conversation, tellPerson } = talking;
const guide = (name: string): string => readFileSync(resolve(import.meta.dirname, `../../../../docs/agent-ui/${name}`), 'utf8');
const basicCatalog = createBasicCatalog();
const open: { dispose(): void }[] = [];
afterEach(() => { for (const talk of open.splice(0)) talk.dispose(); vi.unstubAllGlobals(); vi.useRealTimers(); document.body.innerHTML = ''; });

const marked = (more = ''): string => `<div data-forma-place="list"><template data-forma-thread="t.1f"${more}></template></div><p id="notice"></p>`;
/** A page whose agent is the script, and the sentence that its person reads. */
function page(markup: string, ...answers: Answer[]) {
  document.body.innerHTML = markup;
  const agent = scriptAgent(...answers);
  vi.stubGlobal('fetch', agent.fetch);
  const notice = document.querySelector('#notice')!;
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: document.querySelector('[data-forma-place]'), tell: tellPerson(notice) });
  open.push(talk);
  return { agent, talk, reads: () => notice.firstChild?.textContent ?? '' };
}

describe('troubleshooting.md', () => {
  const text = guide('troubleshooting.md');
  const refused = text.split('\n## A request that the server refuses\n')[1]!.split('\n## ')[0]!;
  const ended = text.split('\n## A run that ends with an error\n')[1]!.split('\n## ')[0]!;
  const rowsOf = (section: string): string[] => section.split('\n').filter(line => line.startsWith('| `'));
  const codeOf = (row: string): string => /`(\w+)`/.exec(row)![1]!;
  /** The codes that the first paragraph says are `busy`. */
  const BUSY = [.../It is `busy` for (.+?), and `failed` for every other code/.exec(refused.replaceAll('\n', ' '))![1]!.matchAll(/\w{4,}/g)].map(([code]) => code);
  // What a page makes of an answer that came from another address is no refusal with a code.
  const REFUSALS = rowsOf(refused).filter(row => codeOf(row) !== 'REDIRECTED').map(row => [codeOf(row), Number(row.split(' | ')[1]), row] as const);

  it('says of every refusal whether it is busy or failed, and what a page that opens makes of it', async () => {
    expect(REFUSALS.length).toBeGreaterThan(25);
    expect(BUSY).toHaveLength(3);
    const said = refused.replaceAll('\n', ' ');
    expect(said).toContain('When either is refused with one of those three codes, the page waits and asks again.');
    expect(said).toContain('After `THREAD_CHANGED` it waits too, and begins again with the thread, up to five times. After any other code it does not ask again: the outcome is `behind`');
    for (const [code, status] of REFUSALS) {
      const { talk } = page(marked(), refuse(status, code));
      await talk.opened;
      expect((await talk.say('Milk')).kind, code).toBe(BUSY.includes(code) ? 'busy' : 'failed');
      talk.dispose();
      // A page that opens: for its thread it asks again after those three and when the thread has changed, and after no other.
      const again = BUSY.includes(code) || code === 'THREAD_CHANGED';
      vi.useFakeTimers();
      const opening = page(marked(' data-more'), refuse(status, code), [], [snapshot([surface('Milk')]) as unknown as ScriptStep]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect([(await opening.talk.opened).kind, opening.agent.requests.length], code).toEqual(again ? ['done', 3] : ['behind', 1]);
      opening.talk.dispose();
      // For the screen, once the thread has come, it is the same. When the thread has changed it asks for that first.
      const isChanged = code === 'THREAD_CHANGED';
      const painting = page(marked(' data-more'), [], refuse(status, code), ...(isChanged ? [[]] : []), [snapshot([surface('Milk')]) as unknown as ScriptStep]);
      await vi.advanceTimersByTimeAsync(20_000);
      expect([(await painting.talk.opened).kind, painting.agent.requests.length], code).toEqual(again ? ['done', isChanged ? 4 : 3] : ['behind', 2]);
      painting.talk.dispose();
      vi.useRealTimers();
    }
  });

  it('gives each code that means not now the words that are true of it, also where two read alike', async () => {
    const rows = REFUSALS.filter(([,, row]) => refused.split('\n### Not now\n')[1]!.split('\n### ')[0]!.includes(row));
    expect(rows.map(([code]) => code)).toEqual(expect.arrayContaining([...BUSY, 'THREAD_CHANGED', 'BUDGET_SPENT']));
    for (const [code, status, row] of rows) {
      const todo = row.split(' | ').at(-1)!;
      // A cell that speaks of an outcome or of a page that opens speaks of this code's.
      for (const [, kind] of todo.matchAll(/`(busy|failed|behind)`/g)) expect(BUSY.includes(code) ? ['busy'] : ['failed', 'behind'], code).toContain(kind);
      expect(todo, code).not.toMatch(/^The same/);
      const { talk, reads } = page(marked(), refuse(status, code));
      await talk.opened;
      await talk.say('Milk');
      for (const [, quoted] of todo.matchAll(/person reads `([^`]+)`/g)) expect(reads(), code).toBe(quoted);
    }
    const changed = rows.find(([code]) => code === 'THREAD_CHANGED')![2];
    for (const words of ['`failed`', '`behind`', 'person reads `']) expect(changed).toContain(words);
  });

  it('says what the person reads after each error that ends a run', async () => {
    const [, usual] = /person reads `([^`]+)`/.exec(ended.replaceAll('\n', ' '))!;
    const rows = rowsOf(ended);
    expect(rows.length).toBeGreaterThanOrEqual(7);
    const own: string[] = [];
    for (const row of rows) {
      const code = codeOf(row);
      const { talk, reads } = page(marked(), [{ type: 'RUN_ERROR', message: 'It failed.', code } as unknown as ScriptStep]);
      await talk.opened;
      expect((await talk.say('Milk')).kind, code).toBe('failed');
      const [, quoted] = /person reads `([^`]+)`/.exec(row) ?? [];
      if (quoted) own.push(code);
      expect(reads(), code).toBe(quoted ?? usual);
    }
    const [, named = ''] = /and after ((?:`\w+`(?: and )?)+) the sentence that the row of each has/.exec(ended.replaceAll('\n', ' ')) ?? [];
    expect([...named.matchAll(/\w{4,}/g)].map(([code]) => code).sort()).toEqual(own.sort());
  });
});

/** The blocks of TypeScript of a guide whose first line names this file, as the module that they are. */
function run<T>(file: string): T {
  const code = new RegExp(`^\x60\x60\x60ts\\n(// ${file}\\n.*?)^\x60\x60\x60$`, 'ms').exec(guide('conversation.md'))![1]!;
  const { outputText } = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {} as T;
  new Function('require', 'exports', outputText)((name: string) => (name.endsWith('/basic') ? { basicCatalog } : name === '@getforma/ag-ui' ? agUi : talking), exports);
  return exports;
}

it('lines of your own in place of `showTalk` show who says what, as text and once, and the field keeps its words until the agent has them', async () => {
  const { showLines } = run<{ showLines(talk: talking.Conversation, said: Element, form: HTMLFormElement): void }>('lines.ts');
  const { agent, talk } = page(`${marked()}<ol></ol><form><input><button disabled></button></form>`, [...[{ type: 'TEXT_MESSAGE_START', messageId: 'e', role: 'assistant' }, { type: 'TEXT_MESSAGE_END', messageId: 'e' }] as unknown as ScriptStep[], ...message('m', 'On the ', '<b>list</b>.')], refuse(503, 'STORE_FAILED'));
  const [said, form, field] = [document.querySelector('ol')!, document.querySelector('form')!, document.querySelector('input')!];
  showLines(talk, said, form);
  for (const [words, left] of [[' Milk ', ''], ['Eggs', 'Eggs']]) {
    const before = agent.requests.length;
    field.value = words!;
    form.querySelector('button')!.click();
    await vi.waitFor(() => expect(agent.requests).toHaveLength(before + 1));
    await vi.waitFor(() => expect(talk.client.store.status()).not.toBe('running'));
    await vi.waitFor(() => expect(field.value).toBe(left));
  }
  // The list is no live region before the page has opened, or the whole talk is read out at each load.
  await vi.waitFor(() => expect(said.getAttribute('role')).toBe('log'));
  // A message without words has no line.
  expect([...said.children].slice(0, 2).map(({ textContent, childElementCount }) => [textContent, childElementCount])).toEqual([['You: Milk', 0], ['Assistant: On the <b>list</b>.', 0]]);
});

it('lines of your own are drawn once for what comes at once, and are there as soon as the answer is', async () => {
  const { showLines } = run<{ showLines(talk: talking.Conversation, said: Element, form: HTMLFormElement): void }>('lines.ts');
  const words = Array.from({ length: 200 }, (_, at) => `${at} `);
  const { talk } = page(`${marked()}<ol></ol><form><input><button disabled></button></form>`, whole(...words.map(delta => ({ type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', role: 'assistant', delta }))));
  const { store } = talk.client;
  const drawn = vi.fn(store.conversation);
  const said = document.querySelector('ol')!;
  showLines({ ...talk, client: { ...talk.client, store: { ...store, conversation: drawn } } }, said, document.querySelector('form')!);
  let events = 0;
  store.subscribe(() => { events++; });
  await talk.say('Count');
  expect([...said.children].map(({ textContent }) => textContent)).toEqual(['You: Count', `Assistant: ${words.join('')}`]);
  expect(events).toBeGreaterThan(200);
  expect(drawn.mock.calls.length).toBeLessThan(10);
});

it('Enter in a `textarea` sends with the three lines of the guide, and Shift with Enter and the Enter of an input method do not', async () => {
  const { agent, talk } = page(`${marked()}<form><textarea></textarea><button disabled></button></form>`, []);
  const field = document.querySelector('textarea')!;
  run('enter.ts');
  const press = (init: KeyboardEventInit = {}): boolean => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
  field.value = 'Milk';
  // Before the script of the conversation listens the button is disabled, and nothing goes out.
  press();
  talking.showTalk(talk, { form: document.querySelector('form') });
  expect([press({ shiftKey: true }), press({ isComposing: true }), press({ key: 'a' })]).toEqual([true, true, true]);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(agent.requests).toHaveLength(0);
  expect(press()).toBe(false);
  await vi.waitFor(() => expect(agent.requests).toHaveLength(1));
});

it('the script for the rest of `conversation` opens a thread that no server wrote, sends its header, and leaves nothing when it is closed', async () => {
  const exports = run<{ openPacking(panel: Element, threadId: string, token: string): { talk: talking.Conversation; close(): void } }>('panel.ts');

  const question = { type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'q', reason: 'approval', message: 'Clear the list?' }] } } as unknown as ScriptStep;
  const agent = scriptAgent([], [snapshot([surface('Socks')]) as unknown as ScriptStep], [...message('m', 'May I?'), question]);
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => { sent.push(new Headers(init.headers).get('X-CSRF-Token')); return agent.fetch(url, init); });
  document.body.innerHTML = '<section><div class="screen"></div><p class="notice"></p><div class="question"></div></section>';
  const panel = document.querySelector('section')!;
  const { talk, close } = exports.openPacking(panel, 'packing.1f', 'token-1');
  // Until it has opened nothing goes out, and the person's words are still theirs.
  expect((await talk.say('Map')).kind).toBe('waiting');
  expect(await talk.opened).toMatchObject({ kind: 'done' });
  expect([talk.threadId, panel.querySelector('.screen')!.textContent]).toEqual(['packing.1f', expect.stringContaining('Socks')]);
  await talk.say('Clear it');
  await vi.waitFor(() => expect(panel.querySelector('.question')!.textContent).toContain('Clear the list?'));
  expect(sent).toEqual(['token-1', 'token-1', 'token-1']);
  expect(agent.requests.map(({ threadId }) => threadId)).toEqual(['packing.1f', 'packing.1f', 'packing.1f']);
  close();
  expect([panel.querySelector('.screen')!.textContent, panel.querySelector('.question')!.textContent]).toEqual(['', '']);
  expect((await talk.say('Map')).kind).toBe('missing');
  expect(sent).toHaveLength(3);
});
