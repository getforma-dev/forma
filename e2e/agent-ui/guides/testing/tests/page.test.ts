// tests/page.test.ts
import { afterEach, expect, it, vi } from 'vitest';
import { cut, hang, message, pause, refuse, scriptAgent, type Answer } from '@getforma/ag-ui/testing';
import { basicCatalog } from '@getforma/a2ui/basic';
import { paint } from '@getforma/a2ui/testing';
import { openTalk } from '../src/talk.js';
import { PAGE, shelf } from './shelf.js';

/** The event that carries the shelf, as the server paints it. */
const painted = (out: string) =>
  paint([{ version: '1.0', createSurface: { surfaceId: 'shelf', catalogId: basicCatalog.id, ...shelf(out) } }]);

let talk: ReturnType<typeof openTalk> | undefined;
afterEach(() => {
  talk?.dispose();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A page that opens asks for its thread, and then for the screen. The agent answers both, and then as the test says. */
async function open(...answers: Answer[]) {
  const agent = scriptAgent([], [painted('Nothing is out.')], ...answers);
  vi.stubGlobal('fetch', agent.fetch);
  document.body.innerHTML = PAGE;
  talk = openTalk(document.querySelector('main')!);
  await talk.opened;
  const part = (id: string) => document.querySelector<HTMLElement>(`[data-a2ui-id="${id}"]`)!;
  return { agent, talk, part, notice: document.querySelector('#notice')! };
}

it('a press sends what was typed, and the page draws what comes back', async () => {
  const { agent, part } = await open([...message('m1', 'Drill is yours until Friday.'), painted('Out: Drill')]);
  const field = part('tool').querySelector('input')!;
  field.value = 'Drill';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  part('borrow').click();
  await vi.waitFor(() => expect(part('out').textContent).toBe('Out: Drill'));
  const sent = agent.requests[2]?.forwardedProps;
  expect(sent).toMatchObject({ a2uiAction: { userAction: { name: 'borrow', context: { tool: 'Drill' } } } });
});

it('a person is told when the answer breaks off, and when the agent is busy', async () => {
  const { talk, notice } = await open([...message('m2', 'The saw is'), cut], refuse(409, 'THREAD_BUSY'));
  expect((await talk.say('Is the saw there?')).kind).toBe('cut');
  expect(notice.firstChild?.textContent).toBe('The connection was lost. Look at the page before you try again.');
  expect((await talk.say('Is the saw there?')).kind).toBe('busy');
  expect(notice.textContent).toBe('The assistant is still answering. Try again in a moment.');
});

it('the page waits for an agent that thinks, and not for one that is gone', async () => {
  const { agent, talk } = await open([pause(20_000), ...message('m3', 'It is there.')], [hang]);
  vi.useFakeTimers();
  const thought = talk.say('Is the ladder there?');
  await vi.advanceTimersByTimeAsync(20_100);
  expect((await thought).kind).toBe('done');
  const silence = talk.say('Hello?');
  await vi.advanceTimersByTimeAsync(30_100);
  expect((await silence).kind).toBe('cut');
  expect(agent.open).toBe(0);
});
