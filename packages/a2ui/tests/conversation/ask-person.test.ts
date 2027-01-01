// `askPerson` of `@getforma/a2ui/conversation`: every kind of question of an agent in one call, as forms that are a
// file of their own (src/approvals/forms.ts), which a page asks for with its first question. Each test here starts
// from modules of its own, as tests/functions/late-file.test.ts does, and decides how that file comes: at once, later,
// or not at all.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Answer, ScriptStep } from '../../../ag-ui/src/testing.js';
import type { AskOptions as Options, Outcome } from '../../src/conversation.js';
import { create, label, snapshot, type Fields } from '../bridge/support.js';

type Basic = typeof import('../../src/basic.js');

const FORMS = '../../src/approvals/forms.js';
/** How long the forms' own sentence stands empty before it says something: `LIVE` of src/conversation/person.ts. */
const LIVE = 150;
const steps = (...events: Fields[]): ScriptStep[] => events as unknown as ScriptStep[];
const EMPTY: ScriptStep[] = [];
const asks = (...interrupts: Fields[]): ScriptStep[] => steps({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: interrupts.map(each => ({ reason: 'input', ...each })) } });
/** A question with three fields: a text, a whole number, and a yes or a no. */
const SEATS = {
  id: 'q1', message: 'Who is the table for?',
  responseSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name' }, seats: { type: 'integer', title: 'Seats', minimum: 1 }, window: { type: 'boolean', title: 'By the window' } }, required: ['name', 'seats', 'window'] },
};
const YES = { id: 'q1', message: 'Clear the list?' };
/** A place as a server leaves it: the thread, and that the thread has more than the document shows, which is the question. */
const MARKUP = '<main><div data-forma-place="list"><template data-forma-thread="shopping.1f" data-label="Assistant" data-more></template></div><div id="question" role="group" aria-label="The assistant asks"></div><p id="notice" role="status"></p></main>';

/** What the page told its developer. */
const reported: string[] = [];

/**
 * A page whose agent is the script, with `askPerson` in the element of the question. `file` says how the forms come:
 * at once, after `arrive()`, or never because the page cannot get them.
 */
async function open(file: 'there' | 'held' | 'gone', answers: Answer[], options?: Options, catalogsOf?: (all: Basic) => unknown[]) {
  vi.resetModules();
  let arrive = (): void => {};
  const held = new Promise<void>(resolve => { arrive = resolve; });
  let read = (): void => {};
  const wasRead = new Promise<void>(resolve => { read = resolve; });
  const requested = vi.fn();
  vi.doMock(FORMS, async () => {
    requested();
    try {
      if (file === 'gone') throw new TypeError('Failed to fetch dynamically imported module');
      if (file === 'held') await held;
      return await vi.importActual(FORMS);
    } finally {
      read();
    }
  });
  const { askPerson, conversation, tellPerson } = await import('../../src/conversation.js');
  const basic: Basic = await import('../../src/basic.js');
  const { scriptAgent } = await import('../../../ag-ui/src/testing.js');
  document.body.innerHTML = MARKUP;
  const agent = scriptAgent(...answers);
  vi.stubGlobal('fetch', agent.fetch);
  vi.stubGlobal('reportError', (error: unknown) => { reported.push(String((error as Error).message ?? error)); });
  const question = document.querySelector<HTMLElement>('#question')!;
  const shown = vi.spyOn(question, 'scrollIntoView');
  const told: Outcome[] = [];
  const say = tellPerson(document.querySelector('#notice')!);
  const catalogs = (catalogsOf?.(basic) ?? [basic.basicCatalog]) as Parameters<typeof conversation>[0]['catalogs'];
  const talk = conversation({ url: '/agent', catalogs, place: document.querySelector('[data-forma-place]'), tell: outcome => { told.push(outcome); say(outcome); } });
  const stop = askPerson(talk, question, options);
  /** Until every turn that the file's arrival takes is over. The test runner brings a module in several of them. */
  const settled = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
  /** Until the file has come, or has failed to, if it was asked for, and `bare` leaves out the moment that the forms' sentence stands empty. */
  const came = async (bare = false): Promise<void> => {
    await settled();
    const comes = requested.mock.calls.length > 0 && (file !== 'held' || isArriving);
    if (comes) await wasRead;
    await settled();
    if (bare || !comes) return;
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(LIVE);
    else await new Promise(resolve => setTimeout(resolve, LIVE + 20));
    await settled();
  };
  let isArriving = false;
  const frames = (): HTMLElement[] => [...question.querySelectorAll<HTMLElement>('.a2ui-surface')];
  const buttons = (): HTMLButtonElement[] => [...question.querySelectorAll<HTMLButtonElement>('.a2ui-button')];
  const page = {
    agent, talk, question, shown, told, stop, requested, settled, came, frames, basic, askPerson,
    arrive: async (bare = false): Promise<void> => { isArriving = true; arrive(); await came(bare); },
    /** What the page says in the place of the forms, and the form's own sentence. */
    sentence: (): string => question.querySelector(':scope > [role=status]')?.textContent ?? '',
    asked: (): string => question.querySelector('.a2ui-questions-text')?.textContent ?? '',
    presses: (): string[] => buttons().map(button => button.textContent ?? ''),
    press(words: string): void {
      const button = buttons().find(each => each.textContent === words);
      if (!button) throw new Error(`no button "${words}" in ${page.presses().join()}`);
      button.click();
    },
    field: (index: number): HTMLElement => question.querySelector<HTMLElement>(`[data-a2ui-id=field${index}]`)!,
    type(index: number, words: string): void {
      const input = page.field(index).querySelector<HTMLInputElement>('input, textarea')!;
      input.value = words;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
    pick(index: number, words: string): void {
      const input = [...page.field(index).querySelectorAll('.a2ui-options label')].find(each => each.textContent === words)!.querySelector('input')!;
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    /** As a person who has read the form: none takes a press for half a second after it came. */
    read: (): Promise<void> => new Promise(resolve => setTimeout(resolve, 600)),
    answers: (): unknown[] => agent.requests.flatMap(({ resume }) => (resume === undefined ? [] : [resume])),
  };
  await talk.opened;
  await came();
  return page;
}

afterEach(() => {
  vi.doUnmock(FORMS);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  expect(reported.splice(0)).toEqual([]);
});

describe('any question of an agent, in one call', () => {
  it('draws a question with three fields as a form, in the place that the page gave, and sends what the person entered', async () => {
    let finish!: () => void;
    const works = new Promise<void>(resolve => { finish = resolve; });
    const page = await open('there', [asks(SEATS), async function* () { await works; yield* EMPTY; }]);
    expect(page.requested).toHaveBeenCalledTimes(1);
    expect([page.sentence(), page.asked(), page.frames().length]).toEqual(['', 'Assistant is waiting for your answer.', 1]);
    expect(page.frames()[0]!.textContent).toContain('Who is the table for?');
    expect(page.presses()).toEqual(['Send', 'Decline']);
    page.type(0, 'Ada');
    page.type(1, '4');
    page.pick(2, 'Yes');
    await page.read();
    page.press('Send');
    await vi.waitFor(() => expect(page.frames()).toHaveLength(0));
    expect(page.answers()).toEqual([[{ interruptId: 'q1', status: 'resolved', payload: { name: 'Ada', seats: 4, window: true } }]]);
    await vi.waitFor(() => expect(page.asked()).toBe('Your answer was sent.'));
    // For as long as the agent works on it, and no longer.
    finish();
    await vi.waitFor(() => expect(page.asked()).toBe(''));
    page.talk.dispose();
  });

  it('a yes or a no is a form with two buttons, and a no is sent as one', async () => {
    const page = await open('there', [asks(YES), EMPTY]);
    expect(page.presses()).toEqual(['Approve', 'Decline']);
    await page.read();
    page.press('Decline');
    await vi.waitFor(() => expect(page.frames()).toHaveLength(0));
    expect(page.answers()).toEqual([[{ interruptId: 'q1', status: 'cancelled' }]]);
    page.talk.dispose();
  });

  it('a page that is never asked asks for no file, whatever else it does', async () => {
    const page = await open('there', [EMPTY, EMPTY, EMPTY]);
    expect((await page.talk.say('Milk')).kind).toBe('done');
    await page.settled();
    expect(page.requested).not.toHaveBeenCalled();
    // What it keeps on the page says nothing and has no size of its own.
    expect([page.question.textContent, page.question.children.length]).toEqual(['', 1]);
    page.stop();
    expect(page.question.children.length).toBe(0);
    page.talk.dispose();
  });

  it('takes no press for half a second after a form came, so a double click never answers the next question', async () => {
    const page = await open('there', [asks(YES), asks({ id: 'q2', message: 'Delete every list?' }), EMPTY]);
    page.press('Approve');
    expect(page.answers()).toEqual([]);
    await page.read();
    page.press('Approve');
    await vi.waitFor(() => expect(page.frames()[0]?.textContent).toContain('Delete every list?'));
    page.press('Approve');
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(page.answers()).toEqual([[{ interruptId: 'q1', status: 'resolved' }]]);
    page.talk.dispose();
  });

  it('a question whose time is over can only be left without an answer', async () => {
    const page = await open('there', [asks({ ...YES, expiresAt: new Date(Date.now() - 1_000).toISOString() }), EMPTY]);
    expect(page.presses()).toEqual(['Continue without an answer']);
    expect(page.frames()[0]!.textContent).toContain('The time to answer this is over.');
    await page.read();
    page.press('Continue without an answer');
    await vi.waitFor(() => expect(page.frames()).toHaveLength(0));
    expect(page.answers()).toEqual([[{ interruptId: 'q1', status: 'cancelled' }]]);
    page.talk.dispose();
  });

  it('the label, the words of the forms and the words of the wait are what the page chooses', async () => {
    const page = await open('held', [asks(YES)], { label: 'Einkaufshilfe', messages: { lang: 'de', approve: 'Ja', decline: 'Nein', asked: '{label} wartet auf Ihre Antwort.' }, words: { coming: 'Eine Frage kommt.' } });
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(page.sentence()).toBe('Eine Frage kommt.');
    await page.arrive();
    expect([page.sentence(), page.asked(), page.presses()]).toEqual(['', 'Einkaufshilfe wartet auf Ihre Antwort.', ['Ja', 'Nein']]);
    expect(page.frames()[0]!.getAttribute('aria-label')).toContain('Einkaufshilfe');
    page.talk.dispose();
  });
});

describe('the file of the forms', () => {
  it('says nothing for half a second, then that the assistant has a question, and the form takes its place', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const page = await open('held', [asks(SEATS)]);
    expect(page.requested).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(page.question.textContent).toBe('');
    await vi.advanceTimersByTimeAsync(150);
    expect([page.sentence(), page.question.querySelector('button')]).toEqual(['The assistant has a question.', null]);
    await page.arrive();
    expect([page.sentence(), page.asked(), page.frames().length]).toEqual(['', 'Assistant is waiting for your answer.', 1]);
    // The timer that would give the file up is gone with its arrival.
    await vi.advanceTimersByTimeAsync(20_000);
    expect([page.sentence(), page.frames().length]).toEqual(['', 1]);
    page.talk.dispose();
  });

  it('that does not come: the person reads that the question cannot be shown, with the button that loads the page again, nothing is answered, and nothing asks a second time', async () => {
    const page = await open('gone', [asks(YES), asks({ id: 'q2', message: 'Sort the list?' })]);
    expect(page.sentence()).toBe('The question cannot be shown right now.Load the page again');
    expect(page.question.querySelectorAll('button')).toHaveLength(1);
    expect(page.question.querySelector('button')!.textContent).toBe('Load the page again');
    // The developer hears of it, as of a file that a browser could not get.
    expect(reported.splice(0)).toHaveLength(1);
    expect(page.answers()).toEqual([]);
    // The question is open still: the page is told so, and sends nothing else.
    expect((await page.talk.say('Milk')).kind).toBe('asked');
    // An application answers it by itself, and the next question finds the file there. A browser may keep a failed import, so it is not asked for.
    vi.doMock(FORMS, () => vi.importActual(FORMS));
    await page.talk.answer([{ interruptId: 'q1', status: 'cancelled' }]);
    await page.settled();
    expect([page.agent.requests.length, page.sentence(), page.frames().length]).toEqual([2, 'The question cannot be shown right now.Load the page again', 0]);
    expect(page.requested).toHaveBeenCalledTimes(1);
    page.talk.dispose();
  });

  it('is given ten seconds, and one that comes later is still used', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const page = await open('held', [asks(YES)]);
    await vi.advanceTimersByTimeAsync(9_900);
    expect(page.sentence()).toBe('The assistant has a question.');
    await vi.advanceTimersByTimeAsync(200);
    expect(page.sentence()).toBe('The question cannot be shown right now.Load the page again');
    await page.arrive();
    expect([page.sentence(), page.presses()]).toEqual(['', ['Approve', 'Decline']]);
    page.talk.dispose();
  });

  it('a question that is gone before the file came leaves nothing behind, and the file is kept for the next one', async () => {
    const page = await open('held', [asks(YES), EMPTY, asks({ id: 'q2', message: 'Sort the list?' })]);
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(page.sentence()).toBe('The assistant has a question.');
    // Another part of the page answers it.
    await page.talk.answer([{ interruptId: 'q1', status: 'cancelled' }]);
    expect(page.question.textContent).toBe('');
    await page.arrive();
    expect([page.question.textContent, page.frames().length]).toEqual(['', 0]);
    await page.talk.say('sort it');
    expect([page.sentence(), page.frames()[0]?.textContent.includes('Sort the list?'), page.requested.mock.calls.length]).toEqual(['', true, 1]);
    expect(page.answers()).toHaveLength(1);
    page.talk.dispose();
  });

  it('that comes fast: the sentence that is read out is on the page empty for a moment, and then says what is asked now', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const page = await open('held', [asks(YES), EMPTY, asks({ id: 'q2', message: 'Sort the list?' })]);
    // Near the half second, whose sentence would stand there for the rest of that moment and be cut off.
    await vi.advanceTimersByTimeAsync(400);
    await page.arrive(true);
    const live = page.question.querySelector('.a2ui-questions-text')!;
    expect([live.getAttribute('role'), live.isConnected, live.textContent, page.frames().length]).toEqual(['status', true, '', 0]);
    // The question may change in that moment.
    await page.talk.answer([{ interruptId: 'q1', status: 'cancelled' }]);
    await page.talk.say('sort it');
    await vi.advanceTimersByTimeAsync(LIVE - 10);
    expect(page.question.textContent).toBe('');
    await vi.advanceTimersByTimeAsync(10);
    expect(page.question.querySelector('.a2ui-questions-text')).toBe(live);
    expect([live.textContent, page.frames().length, page.frames()[0]?.textContent.includes('Sort the list?')]).toEqual(['Assistant is waiting for your answer.', 1, true]);
    page.talk.dispose();
  });

  it('that cannot come without a network: the person is offered no button that would load the page until the network is back', async () => {
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const added = vi.spyOn(globalThis, 'addEventListener');
    const removed = vi.spyOn(globalThis, 'removeEventListener');
    const page = await open('gone', [asks(YES)]);
    reported.splice(0);
    expect([page.sentence(), page.question.querySelector('button')]).toEqual(['The question cannot be shown right now.', null]);
    network.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(page.sentence()).toBe('The question cannot be shown right now.Load the page again');
    expect(page.question.querySelectorAll('button')).toHaveLength(1);
    const listeners = added.mock.calls.filter(([type]) => type === 'online');
    expect(listeners).toHaveLength(1);
    expect(removed.mock.calls.filter(([type]) => type === 'online')).toEqual([]);
    page.stop();
    expect(page.question.childNodes).toHaveLength(0);
    // The sentence is off the page by now, so a listener left behind would show nowhere else.
    const letGo = removed.mock.calls.filter(([type]) => type === 'online');
    expect(letGo).toHaveLength(1);
    expect(letGo[0]?.[1]).toBe(listeners[0]?.[1]);
    page.talk.dispose();
  });

  it('is let go of with the way to stop, also in the moment before the form and while one is there', async () => {
    const before = await open('held', [asks(YES)]);
    await before.arrive(true);
    expect(before.question.querySelector('.a2ui-questions-text')).not.toBeNull();
    before.stop();
    expect(before.question.childNodes).toHaveLength(0);
    await before.came();
    expect([before.question.childNodes.length, before.shown.mock.calls.length]).toEqual([0, 1]);
    before.talk.dispose();
    vi.doUnmock(FORMS);

    const page = await open('there', [asks(SEATS)]);
    expect(page.frames()).toHaveLength(1);
    page.stop();
    expect(page.question.childNodes).toHaveLength(0);
    expect(page.answers()).toEqual([]);
    page.talk.dispose();
  });

  it('that comes after the page stopped asking draws nothing', async () => {
    const page = await open('held', [asks(YES)]);
    page.stop();
    await page.arrive();
    expect([page.question.childNodes.length, page.question.textContent]).toEqual([0, '']);
    page.talk.dispose();
  });
});

describe('the catalog of the forms', () => {
  it('is the first one of the conversation that has what a form is made of, whatever it is called, and not one before it that has not', async () => {
    const drawn: string[] = [];
    const page = await open('there', [asks(YES)], undefined, ({ basicCatalog, createBasicCatalog }) => {
      const { Button, ...others } = basicCatalog.components;
      const noted = createBasicCatalog();
      const own = { ...noted, id: 'https://shop.example/catalog.json', components: { ...noted.components, Button: { ...Button!, impl: { render: (context: never) => { drawn.push('own'); return Button!.impl!.render(context); } } } } };
      return [{ ...basicCatalog, id: 'https://shop.example/no-button.json', components: others }, own, basicCatalog];
    });
    expect(page.presses()).toEqual(['Approve', 'Decline']);
    expect(drawn).toEqual(['own', 'own']);
    page.talk.dispose();
  });

  it('that the page names is taken, also when another one stands first', async () => {
    const drawn: string[] = [];
    const page = await open('held', [asks(YES)]);
    page.stop();
    const { basicCatalog } = page.basic;
    const { Button } = basicCatalog.components;
    const own = { ...basicCatalog, components: { ...basicCatalog.components, Button: { ...Button!, impl: { render: (context: never) => { drawn.push('own'); return Button!.impl!.render(context); } } } } };
    page.askPerson(page.talk, page.question, { catalog: own });
    await page.arrive();
    expect([page.presses(), drawn]).toEqual([['Approve', 'Decline'], ['own', 'own']]);
    page.talk.dispose();
  });

  it('tells the developer when no catalog of the conversation can draw a form, and the person that the question cannot be shown', async () => {
    const page = await open('there', [asks(YES)], undefined, ({ basicCatalog }) => {
      const { Button, ...others } = basicCatalog.components;
      return [{ ...basicCatalog, components: others }];
    });
    expect(reported.splice(0)).toEqual(['askPerson: no catalog of the conversation has Column, Row, Text, Button, TextField, ChoicePicker, DateTimeInput. Pass `catalog`.']);
    expect([page.sentence(), page.frames().length, page.answers()]).toEqual(['The question cannot be shown right now.Load the page again', 0, []]);
    page.talk.dispose();
  });
});

describe('the focus and a form', () => {
  const BUTTON = snapshot([create('shopping', { components: [{ id: 'root', component: 'Button', child: 'text', action: { event: { name: 'add' } } }, label('text', 'Add')] })], 'a2ui-surface-shopping');
  const PRESS = { name: 'add', surfaceId: 'shopping', sourceComponentId: 'add', timestamp: '2026-12-25T10:00:00Z', context: {} };
  /** A page with a button on a surface, whose agent asks after a press. */
  async function withSurface(...answers: Answer[]) {
    // The thread as the server has it, and then the screen as it is, which brings nothing new.
    const page = await open('there', [steps(BUTTON), EMPTY, ...answers]);
    const button = document.querySelector<HTMLElement>('[data-forma-place] .a2ui-button')!;
    return { ...page, button };
  }

  it('goes to the question from nowhere and is brought into view, once for each question', async () => {
    const page = await open('there', [asks(YES)]);
    expect(document.activeElement).toBe(page.question);
    expect(page.shown.mock.calls).toEqual([[{ block: 'nearest' }], [{ block: 'nearest' }]]);
    // It can be left like any other part of the page, and a click in it later takes no focus.
    page.question.querySelector<HTMLElement>('.a2ui-button')!.focus();
    await new Promise(resolve => setTimeout(resolve));
    expect(page.question.hasAttribute('tabindex')).toBe(false);
    page.talk.dispose();
  });

  it('goes to the question from a button of a surface, stays where the form stood between two questions, and goes back when the agent is done', async () => {
    let go = (): void => {};
    const waits = new Promise<void>(resolve => { go = resolve; });
    async function* last(): AsyncGenerator<ScriptStep> { await waits; yield* steps({ type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'Done.' }, { type: 'TEXT_MESSAGE_END', messageId: 'm1' }); }
    const page = await withSurface(asks(YES), asks({ id: 'q2', message: 'Delete every list?' }), last());
    page.button.focus();
    await page.talk.send({ action: PRESS });
    // At once, before the forms are there.
    expect(document.activeElement).toBe(page.question);
    await page.came();
    expect([document.activeElement === page.question, page.presses()]).toEqual([true, ['Approve', 'Decline']]);
    const answer = async (): Promise<void> => {
      await page.read();
      const approve = [...page.question.querySelectorAll<HTMLElement>('.a2ui-button')].find(each => each.textContent === 'Approve')!;
      approve.focus();
      approve.click();
    };
    await answer();
    await vi.waitFor(() => expect(page.frames()[0]?.textContent).toContain('Delete every list?'));
    // The forms keep the focus where the last one stood, and never on a button of the next.
    expect(page.question.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.matches('button, .a2ui-button')).toBe(false);
    await answer();
    await vi.waitFor(() => expect(page.frames()).toHaveLength(0));
    // The agent may ask again. Until it is done the person keeps the place where the question stood.
    expect([page.talk.client.store.status(), page.question.contains(document.activeElement)]).toEqual(['running', true]);
    go();
    await vi.waitFor(() => expect(document.activeElement).toBe(page.button));
    page.talk.dispose();
  });

  it('stays in a field of the page and on a button outside the surfaces, and is not taken when the file comes late', async () => {
    for (const markup of ['<input>', '<textarea></textarea>', '<button>Other</button>']) {
      const page = await open('held', [EMPTY, EMPTY, asks(YES)]);
      const holder = document.body.appendChild(document.createElement('div'));
      holder.innerHTML = markup;
      const own = holder.querySelector<HTMLElement>('input, textarea, button')!;
      own.focus();
      await page.talk.say('clear it');
      expect(document.activeElement, markup).toBe(own);
      await page.arrive();
      expect([page.presses(), document.activeElement === own], markup).toEqual([['Approve', 'Decline'], true]);
      page.talk.dispose();
      vi.doUnmock(FORMS);
    }
  });

  it('stays with the place of the question when the button that loads the page again goes because the file came', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const page = await open('held', [asks(YES)]);
    await vi.advanceTimersByTimeAsync(10_100);
    page.question.querySelector('button')!.focus();
    await page.arrive();
    expect([page.presses(), document.activeElement === page.question]).toEqual([['Approve', 'Decline'], true]);
    page.talk.dispose();
  });
});
