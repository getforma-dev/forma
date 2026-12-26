// What makes a form of a schema is a file that a page loads with the first question that has one
// (src/approvals/response-schema.ts). Each test here starts from modules of its own, and decides when the file comes.
import type { PendingInterrupt, ResumeEntry } from '@getforma/ag-ui';
import { afterEach, expect, it, vi } from 'vitest';

async function start(file: 'held' | 'gone' = 'held') {
  vi.resetModules();
  let arrive = (): void => {};
  const held = new Promise<void>(resolve => { arrive = resolve; });
  let read = (): void => {};
  const wasRead = new Promise<void>(resolve => { read = resolve; });
  const asked = vi.fn();
  vi.doMock('../../src/approvals/response-schema.js', async () => {
    asked();
    if (file === 'gone') throw new TypeError('Failed to fetch dynamically imported module');
    await held;
    const actual = await vi.importActual('../../src/approvals/response-schema.js');
    read();
    return actual;
  });
  const { createSignal } = await import('@getforma/core');
  const { renderInterrupts } = await import('../../src/approvals.js');
  const { basicCatalog } = await import('../../src/basic.js');
  const host = document.body.appendChild(document.createElement('main'));
  const [questions, ask] = createSignal<readonly PendingInterrupt[]>([]);
  const answers: ResumeEntry[][] = [];
  const dispose = renderInterrupts(questions, host, { catalog: basicCatalog, label: 'Desk', answer: async entries => { answers.push(entries); return undefined; } });
  /** Until every turn that the file's arrival takes is over. The test runner brings a module in several of them. */
  const settled = async (): Promise<void> => { for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
  return {
    ask, asked, answers, dispose, settled,
    arrive: async () => { arrive(); await wasRead; await settled(); },
    /** The texts, the labels and the buttons of each form. */
    forms: () => [...host.querySelectorAll('.a2ui-surface-content')].map(form => [...form.querySelectorAll('.a2ui-text, .a2ui-label')].map(({ textContent }) => textContent)),
    sentence: () => host.querySelector('.a2ui-questions-text')?.textContent,
    press: (words: string) => [...host.querySelectorAll<HTMLElement>('.a2ui-button')].find(({ textContent }) => textContent?.includes(words))!.click(),
  };
}
const plain = (id: string): PendingInterrupt => ({ id, reason: 'approval', message: `May I, ${id}?`, expired: false });
const withSchema = (id: string): PendingInterrupt => ({ ...plain(id), responseSchema: { type: 'object', properties: { seats: { type: 'integer', title: 'Seats' } }, required: ['seats'] } });
const WAITS = 'Desk is waiting for your answer.';

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock('../../src/approvals/response-schema.js');
  document.body.replaceChildren();
});

it('a plain question stands at once and asks for no file, and the first schema asks for it once', async () => {
  const { ask, asked, forms, sentence, arrive, settled, dispose } = await start();
  ask([plain('a')]);
  expect([forms(), sentence()]).toEqual([[['May I, a?', 'Approve', 'Decline']], WAITS]);
  await settled();
  expect(asked).not.toHaveBeenCalled();
  ask([]);

  // Two questions stand there together or not at all, and nothing says meanwhile that they are there.
  ask([plain('b'), withSchema('c')]);
  await settled();
  expect([asked.mock.calls.length, forms(), sentence()]).toEqual([1, [], '']);
  await arrive();
  expect([forms(), sentence()]).toEqual([[['May I, b?', 'Approve', 'Decline'], ['May I, c?', 'Seats', 'Send', 'Decline']], WAITS]);

  // From here on a schema is as quick as any question.
  ask([withSchema('d')]);
  expect(forms()).toEqual([['May I, d?', 'Seats', 'Send', 'Decline']]);
  expect(asked).toHaveBeenCalledTimes(1);
  dispose();
});

it('a question that left while the file was on its way is not drawn, and neither is anything after the forms were taken away', async () => {
  const first = await start();
  first.ask([withSchema('a')]);
  await first.settled();
  first.ask([]);
  await first.arrive();
  expect([first.forms(), first.sentence()]).toEqual([[], '']);
  first.dispose();

  const second = await start();
  second.ask([withSchema('a')]);
  await second.settled();
  second.dispose();
  await second.arrive();
  expect([document.querySelectorAll('.a2ui-surface').length, second.sentence()]).toEqual([0, undefined]);
});

it('without its file a schema has no form: the question stands as one whose schema is outside of the subset, and a yes has no payload', async () => {
  const { ask, asked, answers, forms, press, settled, dispose } = await start('gone');
  ask([withSchema('a')]);
  await settled();
  expect(forms()).toEqual([['May I, a?', 'More was asked for than can be shown here. Your answer goes without it.', 'Approve', 'Decline']]);
  await new Promise(resolve => setTimeout(resolve, 600));
  press('Approve');
  await settled();
  expect(answers).toEqual([[{ interruptId: 'a', status: 'resolved' }]]);
  expect(asked).toHaveBeenCalledTimes(1);
  dispose();
});

it('a file that does not come is given up after ten seconds, and one that comes later leaves the question that stands and makes the next form', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { ask, forms, arrive, dispose } = await start();
  ask([withSchema('a')]);
  await vi.advanceTimersByTimeAsync(9_999);
  expect(forms()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  const plainly = [['May I, a?', 'More was asked for than can be shown here. Your answer goes without it.', 'Approve', 'Decline']];
  expect(forms()).toEqual(plainly);
  await arrive();
  expect(forms()).toEqual(plainly);
  ask([withSchema('b')]);
  expect(forms()).toEqual([['May I, b?', 'Seats', 'Send', 'Decline']]);
  dispose();
  expect(vi.getTimerCount()).toBe(0);
});
