// `conversation` of `@getforma/a2ui/conversation`: one call that holds a page's conversation with an agent. The first
// tests are things that an application does with it, in the lines between the two marks, against an agent that the
// test writes down. The others are what must not happen to a person.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createToolRegistry, selectAnswerable, selectMessages, type RunResult } from '../../../ag-ui/src/index.js';
import { mirror } from '../../../ag-ui/src/forma.js';
import { cut, hang, message, refuse, scriptAgent, type Answer, type ScriptStep } from '../../../ag-ui/src/testing.js';
import { hydrateSurfaces } from '../../src/adopt.js';
import { renderInterrupts } from '../../src/approvals.js';
import { createBasicCatalog } from '../../src/basic.js';
import { askYesOrNo, conversation, pageTools, showTalk, tellPerson, type Outcome } from '../../src/conversation.js';
import { create, label, snapshot, surface, type Fields } from '../bridge/support.js';

const basicCatalog = createBasicCatalog();
const steps = (...events: Fields[]): ScriptStep[] => events as unknown as ScriptStep[];
/** The thread as a server has it, when it has had no run: nothing. */
const EMPTY: ScriptStep[] = [];
const ASKS = steps({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'q1', reason: 'approval', message: 'Clear the list?' }] } });
const LIST = snapshot([surface('Milk', 'shopping')], 'a2ui-surface-shopping');
/** A place as a server leaves it that drew no surface: the thread, the label, and whether the thread has more. */
const marked = (more = '') => `<main><div data-forma-place="list"><template data-forma-thread="shopping.1f" data-label="Assistant"${more}></template></div><div id="question" role="group"></div><p id="notice" role="status"></p><output></output></main>`;
const MORE = ' data-more';

/** A page: its markup, and an agent that is the script. `asked` is what each request was for. */
function page(markup: string, ...answers: Answer[]) {
  document.body.innerHTML = markup;
  const agent = scriptAgent(...answers);
  // The page's own `fetch`, which a conversation uses when it is given none.
  vi.stubGlobal('fetch', agent.fetch);
  const told: Outcome[] = [];
  const kinds = () => told.map(({ kind, code }) => (code === undefined ? kind : `${kind} ${code}`));
  const asked = () => agent.requests.map(({ forwardedProps, resume, messages }) => {
    const { forma, ...others } = forwardedProps as { forma: Record<string, unknown> };
    const named = [...Object.keys(forma).filter(key => !['a2ui', 'surface', 'consent', 'follows'].includes(key)), ...Object.keys(others)];
    return named.join() || (resume ? 'answers' : messages.at(-1)?.role === 'tool' ? 'results' : 'words');
  });
  return { agent, told, kinds, asked, place: document.querySelector('[data-forma-place="list"]'), notice: document.querySelector('#notice')! };
}

/** A press on the surface: the action of a button, as the renderer hands it to the engine. */
const PRESS = { name: 'add', surfaceId: 'shopping', sourceComponentId: 'add', timestamp: '2026-12-25T10:00:00Z', context: { name: 'Eggs' } };

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

it('a person who asked too often reads how long to wait, without a line of the application', async () => {
  const busy = (after?: string): Response => new Response(JSON.stringify({ error: 'Too many requests.', code: 'TOO_MANY_REQUESTS' }), { status: 429, headers: { 'Content-Type': 'application/json', ...(after && { 'Retry-After': after }) } });
  const waits: [string | undefined, string][] = [
    ['42', 'Not right now. Try again in 42 seconds.'], ['1', 'Not right now. Try again in 2 seconds.'],
    ['91', 'Not right now. Try again in 2 minutes.'], ['86400', 'Not right now. Try again in 24 hours.'],
    // Nothing that can be read, a time that is over, and none: as before.
    ...['soon', '0', undefined].map((after): [string | undefined, string] => [after, 'The assistant is still answering. Try again in a moment.']),
  ];
  const resting = new Response(null, { status: 503, headers: { 'Retry-After': '42' } });
  const { place, notice } = page(marked(), ...waits.map(([after]) => busy(after)), resting, busy('42'), busy('42'));
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
  await talk.opened;
  for (const [after, says] of waits) {
    await talk.say('Milk');
    expect([notice.textContent, notice.querySelector('button')], after).toEqual([says, null]);
  }
  // A server that rests says it too. Its button goes, because to load the page again would be one request more.
  await talk.say('Milk');
  expect([notice.textContent, notice.querySelector('button')]).toEqual(['Not right now. Try again in 42 seconds.', null]);
  talk.dispose();
  // The words are the page's to choose, in its own language, and a sentence for the code comes first.
  for (const [words, says] of [[{ wait: (seconds: number) => `Noch ${seconds} Sekunden.` }, 'Noch 42 Sekunden.'], [{ codes: { TOO_MANY_REQUESTS: 'Slow down.' } }, 'Slow down.']] as const) {
    const own = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice, words) });
    await own.say('Milk');
    expect(notice.textContent).toBe(says);
    own.dispose();
  }
});

it('a person who has too many runs open reads that the assistant is still answering, and no time that nobody knows', async () => {
  const busy = new Response(JSON.stringify({ error: 'Too many runs are in progress.', code: 'TOO_MANY_RUNS' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '1' } });
  const { place, notice } = page(marked(), busy);
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
  await talk.opened;
  await talk.say('Milk');
  expect(notice.textContent).toBe('The assistant is still answering. Try again in a moment.');
  talk.dispose();
});

describe('the cases that one call has to carry', () => {
  it('1. a page without server drawing starts empty, by the same call: it asks for its thread, and then for the screen', async () => {
    const { agent, kinds, asked, place } = page('<main><div data-forma-place="list"></div></main>', EMPTY, steps(LIST));
    const told: Outcome[] = [];
    // ---
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, threadId: 'shopping.1f', label: 'Assistant', tell: outcome => told.push(outcome) });
    // ---
    expect((await talk.opened).kind).toBe('done');
    expect(asked()).toEqual(['replay', 'paint']);
    expect(place!.querySelector('[data-a2ui-surface="shopping"]')?.textContent).toContain('Milk');
    expect(agent.requests.every(({ threadId }) => threadId === 'shopping.1f')).toBe(true);
    expect([told.map(({ kind }) => kind), kinds()]).toEqual([['done'], []]);
    talk.dispose();
  });

  it('2. sends a header of the application with each request, and the page hears when the sign-in has ended', async () => {
    const { agent, place, notice } = page(marked(), EMPTY, new Response(null, { status: 401 }));
    const headers: (string | null)[] = [];
    const sent: typeof fetch = (url, init) => { headers.push(new Headers(init?.headers).get('X-CSRF-Token')); return agent.fetch(url, init); };
    const signIn = vi.fn();
    // ---
    const say = tellPerson(notice);
    const talk = conversation({
      url: '/agent', catalogs: [basicCatalog], place,
      fetch: (url, init) => sent(url, { ...init, headers: { ...init?.headers, 'X-CSRF-Token': 'from-the-page' } }),
      tell: outcome => (outcome.status === 401 ? signIn() : say(outcome)),
    });
    // ---
    await talk.opened;
    expect(await talk.say('Milk')).toMatchObject({ kind: 'done' });
    expect(await talk.say('Eggs')).toMatchObject({ kind: 'failed', status: 401 });
    expect(signIn).toHaveBeenCalledOnce();
    expect(headers).toEqual(['from-the-page', 'from-the-page']);
    talk.dispose();
  });

  it("3. holds a conversation in words beside the surface, and the words stay the page's until the agent has them", async () => {
    const { told, place } = page(marked(), message('m1', 'Milk is on ', 'the list.'), steps({ type: 'CUSTOM', name: 'forma.conversation.refused', value: { version: 1, code: 'LIST_FULL' } }));
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => told.push(outcome) });
    await talk.opened;
    const output = document.querySelector('output')!;
    // ---
    const { store } = talk.client;
    store.subscribe(() => { output.textContent = selectMessages(store).map(({ content }) => content).join(' / '); });
    const first = await talk.say('Buy milk');
    const second = await talk.say('And everything else');
    // ---
    expect([first.kind, second.kind, second.code]).toEqual(['done', 'refused', 'LIST_FULL']);
    expect(output.textContent).toBe('Buy milk / Milk is on the list. / And everything else');
    expect(told).toEqual([{ kind: 'sent' }, first, { kind: 'sent' }, second]);
    talk.dispose();
  });

  it('4. draws several surfaces of one thread into two places of the page', async () => {
    const { place } = page(`${marked(MORE)}<aside></aside>`, steps(LIST, snapshot([surface('Monday: soup', 'plan')], 'a2ui-surface-plan')), EMPTY);
    const side = document.querySelector('aside')!;
    // ---
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, placeOf: surfaceId => (surfaceId === 'plan' ? side : undefined), tell: () => undefined });
    // ---
    expect((await talk.opened).kind).toBe('done');
    expect(place!.querySelector('[data-a2ui-surface]')?.getAttribute('data-a2ui-surface')).toBe('shopping');
    expect(side.querySelector('[data-a2ui-surface="plan"]')?.textContent).toContain('Monday: soup');
    talk.dispose();
  });

  it('5. runs a tool of the page when the person allowed it, and takes the result back by itself', async () => {
    const calls = steps({ type: 'TOOL_CALL_START', toolCallId: 'c1', toolCallName: 'book' }, { type: 'TOOL_CALL_ARGS', toolCallId: 'c1', delta: '{"seats":2}' }, { type: 'TOOL_CALL_END', toolCallId: 'c1' });
    const { agent, asked, place } = page(marked(), calls, message('m2', 'Two seats are booked.'));
    const [allow, book] = [vi.fn(() => true), vi.fn(() => ({ seat: '12A' }))];
    // ---
    const registry = createToolRegistry({ consent: allow });
    registry.register({ name: 'book', description: 'Books seats.', parameters: { type: 'object', properties: { seats: { type: 'integer', minimum: 1 } }, required: ['seats'] } }, book, 'side-effects');
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tools: pageTools(registry), tell: () => undefined });
    const outcome = await talk.say('Two seats, please');
    // ---
    expect(outcome.kind).toBe('done');
    expect([allow.mock.calls.length, book.mock.calls]).toEqual([1, [[{ seats: 2 }]]]);
    expect(asked()).toEqual(['words', 'results']);
    expect(JSON.stringify(agent.requests.at(-1)?.messages)).toContain('12A');
    talk.dispose();
  });

  it('6. draws an approval as a form, or as a yes and a no of the page, and nothing else goes out before the answer', async () => {
    for (const drawn of ['form', 'yes or no'] as const) {
      const { agent, told, kinds, place, notice } = page(marked(MORE), ASKS, message('m3', 'The list is empty.'));
      const say = tellPerson(notice);
      const question = document.querySelector('#question')!;
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => { told.push(outcome); say(outcome); } });
      // ---
      if (drawn === 'form') renderInterrupts(mirror(talk.client.store, selectAnswerable), question, { catalog: basicCatalog, label: 'Assistant', answer: async entries => (await talk.answer(entries)).result });
      else askYesOrNo(talk, question, { yes: 'Yes, clear it' });
      // ---
      await talk.opened;
      await vi.waitFor(() => expect(question.textContent).toContain('Clear the list?'));
      expect((await talk.say('Eggs')).kind).toBe('asked');
      expect(notice.textContent).toBe('The assistant has a question. Answer it first.');
      expect(agent.requests).toHaveLength(1);
      // No form takes a press for half a second after it came.
      await new Promise(resolve => setTimeout(resolve, 600));
      [...question.querySelectorAll('button')].find(({ textContent }) => textContent === (drawn === 'form' ? 'Approve' : 'Yes, clear it'))!.click();
      await vi.waitFor(() => expect(kinds().at(-1)).toBe('done'));
      expect(agent.requests.at(-1)?.resume).toEqual([{ interruptId: 'q1', status: 'resolved' }]);
      expect(notice.textContent).toBe('');
      talk.dispose();
      document.body.innerHTML = '';
    }
  });

  it('7. a page that arrived drawn asks for what a model wrote, because the place says that the thread has more', async () => {
    const PAINT = [create('shopping', { components: [label('root', 'Milk')] })];
    const block = JSON.stringify({ v: 1, messageId: 'a2ui-surface-shopping', messages: PAINT, locale: 'en-US', mediaOrigins: [location.origin] });
    const drawn = (more: string) => `<main><div data-forma-place="list"><section class="a2ui-surface" data-a2ui-surface="shopping" aria-label="Assistant"><p class="a2ui-surface-label">Assistant</p><div class="a2ui-surface-content"></div><script type="application/json">${block}</script></section><template data-forma-thread="shopping.1f" data-label="Assistant"${more}></template></div></main>`;
    const plan = steps(snapshot(PAINT, 'a2ui-surface-shopping'), snapshot([surface('Monday: soup', 'plan')], 'a2ui-surface-plan'));
    document.documentElement.lang = 'en-US';
    for (const [more, requests] of [[MORE, ['replay', 'paint']], ['', []]] as const) {
      const { asked, place } = page(drawn(more), plan, EMPTY);
      // ---
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, hydrate: hydrateSurfaces, tell: () => undefined });
      // ---
      await talk.opened;
      expect(asked()).toEqual(requests);
      expect(place!.querySelector('[data-a2ui-surface="plan"]') !== null).toBe(more !== '');
      expect(talk.surfaces.served?.map(({ surfaceId }) => surfaceId)).toEqual(['shopping']);
      talk.dispose();
    }
  });

  it('a surface has the label that the page gives it by its id, and any other the one of the place', async () => {
    const plan = steps(LIST, snapshot([surface('Monday: soup', 'plan')], 'a2ui-surface-plan'));
    const { place } = page(marked(), plan, EMPTY);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, labelOf: id => (id === 'plan' ? 'Your plan' : undefined), tell: () => undefined });
    await talk.say('Plan the week');
    expect([...place!.querySelectorAll('.a2ui-surface')].map(frame => [frame.getAttribute('aria-label'), frame.querySelector('.a2ui-surface-label')?.textContent])).toEqual([['Assistant', 'Assistant'], ['Your plan', 'Your plan']]);
    talk.dispose();
  });

  it('an agent that needs longer than five minutes says so once, and the page ends a request that takes longer with `cut`', async () => {
    const slow = (): Answer => [{ type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant' }, hang] as ScriptStep[];
    const { place, told } = page(marked(), slow(), slow());
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, limits: { responseTimeoutMs: 80 }, tell: outcome => told.push(outcome) });
    await talk.opened;
    const began = performance.now();
    const outcome = await talk.say('Milk');
    expect([outcome.kind, outcome.result?.status, outcome.result?.failure?.limit]).toEqual(['cut', 'truncated', 'responseTimeoutMs']);
    expect(performance.now() - began).toBeLessThan(2_000);
    talk.dispose();
    // Without it the client's own five minutes hold: the same agent is still heard after that time.
    const unhurried = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
    const late = unhurried.say('Milk');
    expect(await Promise.race([late, new Promise(resolve => setTimeout(resolve, 300, 'still open'))])).toBe('still open');
    unhurried.dispose();
    expect((await late).kind).toBe('cut');
    // A number that would remove the cap is the developer's mistake, and is said where the client says it.
    expect(() => conversation({ url: '/agent', catalogs: [basicCatalog], place, limits: { responseTimeoutMs: 0 }, tell: () => undefined })).toThrow(RangeError);
  });

  it('gives the label that its surfaces have: the one of the page, or else the one that the server wrote into the place', () => {
    const labelled = (markup: string, label?: string) => {
      const { place } = page(markup);
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, ...(label !== undefined && { label }), tell: () => undefined });
      talk.dispose();
      return talk.label;
    };
    expect(labelled(marked().replace('data-label="Assistant"', 'data-label="Front desk"'))).toBe('Front desk');
    expect(labelled(marked().replace('data-label="Assistant"', 'data-label="Front desk"'), 'Shelf')).toBe('Shelf');
    expect(labelled(marked().replace(' data-label="Assistant"', ''))).toBeUndefined();
  });

  it('8. an application that has outgrown it takes the parts in hand, and they are the ones that the conversation uses', async () => {
    const { agent, asked, place } = page(marked(), steps(LIST), steps(snapshot([surface('Nothing', 'shopping')], 'a2ui-surface-shopping')), EMPTY);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
    await talk.say('Milk');
    // ---
    // Undo, which the conversation has no word for: the screen as it is, through the same door.
    const undone = await talk.send({ paint: true });
    // And a request that is all its own, with the three calls of the bridge.
    const { client, bridge, processor } = talk;
    const own = await client.run({ threadId: talk.threadId, runId: crypto.randomUUID(), messages: [], ...await bridge.input({ replay: true }) }, bridge.hooks(client.store));
    bridge.settled(own);
    // ---
    expect([undone.kind, own.status, bridge.trusted()]).toEqual(['done', 'finished', true]);
    expect(asked()).toEqual(['words', 'paint', 'replay']);
    expect(processor.surface('shopping')?.dataModel).toBeDefined();
    expect(agent.requests.map(({ threadId }) => threadId)).toEqual(Array(3).fill('shopping.1f'));
    talk.dispose();
  });
});

describe('what must not happen to a person', () => {
  it('a page sends no state, whatever it shows and whatever it missed, and names the last run that it has all of', async () => {
    const { agent, place } = page(marked(MORE), refuse(502, 'BAD_GATEWAY'), steps(LIST, { type: 'STATE_SNAPSHOT', snapshot: { items: ['Milk'] } }), EMPTY, steps({ type: 'RUN_ERROR', message: 'It failed.', code: 'REPLY_FAILED' }), EMPTY);
    const told: Outcome[] = [];
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => told.push(outcome) });
    // The thread did not come. The page says so, and is not shut for it: the state is the server's, so a press acts
    // on the thread as it is.
    expect((await talk.opened).kind).toBe('behind');
    expect((await talk.say('Milk')).kind).toBe('done');
    expect((await talk.say('Eggs')).kind).toBe('done');
    expect((await talk.say('Tea')).kind).toBe('failed');
    expect((await talk.say('Tea')).kind).toBe('done');
    expect(agent.requests.map(request => 'state' in request)).toEqual(Array(5).fill(false));
    const [, first, second, third, fourth] = agent.requests;
    // No run before the first one, the one before each next, and none after a run that did not come to its end.
    const follows = (request: typeof first): unknown => (request?.forwardedProps as { forma: { follows?: unknown } }).forma.follows;
    expect([first, second, third, fourth].map(follows)).toEqual([undefined, { version: 1, runId: first?.runId }, { version: 1, runId: second?.runId }, undefined]);
    // The standard's own member for a run that spawned this one is left alone.
    expect(agent.requests.map(request => 'parentRunId' in request)).toEqual(Array(5).fill(false));
    expect(told.map(({ kind }) => kind)).toEqual(['behind', ...['done', 'done', 'failed', 'done'].flatMap(kind => ['sent', kind])]);
    talk.dispose();
  });

  it('a page without its place, without a thread, or drawn without the takeover does not throw: the person is told, and the developer is told what to write', async () => {
    const errors: string[] = [];
    vi.stubGlobal('reportError', (error: unknown) => errors.push(String(error)));
    const drawn = '<main><div data-forma-place="list"><section data-a2ui-surface="shopping"><p>Milk</p></section><template data-forma-thread="shopping.1f"></template></div><p id="notice" role="status"></p></main>';
    for (const [markup, more, says] of [
      ['<main><p id="notice" role="status"></p></main>', {}, '`place` is no element'],
      ['<main><div data-forma-place="list"></div><p id="notice" role="status"></p></main>', {}, 'Conversations::serve writes it, or pass `threadId`'],
      [marked(), { threadId: 'orders.2a' }, 'not the thread of the place'],
      [drawn, {}, 'pass `hydrate: hydrateWhenReady`'],
    ] as const) {
      const { agent, place, notice } = page(markup);
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, ...more, tell: tellPerson(notice, { reload: 'Reload' }) });
      expect((await talk.opened).kind).toBe('missing');
      expect((await talk.say('Milk')).kind).toBe('missing');
      expect(agent.requests).toEqual([]);
      expect(notice.textContent).toBe('This cannot be used right now.Reload');
      expect(errors.at(-1)).toContain(says);
      // What the server drew stays to be read.
      expect(document.querySelector('[data-a2ui-surface]')?.textContent ?? 'Milk').toBe('Milk');
      talk.dispose();
    }
    expect(errors).toHaveLength(4);
    // A page in production gives the number that docs/agent-ui/troubleshooting.md has for each, and is as unusable. What is
    // wrong beside that is said too.
    errors.length = 0;
    vi.stubEnv('NODE_ENV', 'production');
    for (const [markup, more] of [['<main></main>', {}], ['<main><div data-forma-place="list"></div></main>', {}], [marked(), { threadId: 'orders.2a' }], [drawn, {}], [marked(), { tell: undefined }], ['<main></main>', { tell: undefined }]] as const) {
      const { place } = page(markup);
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined, ...more } as unknown as Parameters<typeof conversation>[0]);
      expect((await talk.opened).kind).toBe(markup === marked() && !('threadId' in more) ? 'done' : 'missing');
      talk.dispose();
    }
    vi.unstubAllEnvs();
    expect(errors).toEqual([1, 2, 3, 4, 5, 1, 5].map(cause => `Error: conversation: ${cause}`));
  });

  it('a `tell` that is missing, throws, or names the conversation stops nothing, and is not called before the conversation is there', async () => {
    const errors: string[] = [];
    vi.stubGlobal('reportError', (error: unknown) => errors.push(String(error)));
    // Without a place, where the person is told at once: the page's script loads all the same.
    const heard: string[] = [];
    const lost = conversation({ url: '/agent', catalogs: [basicCatalog], place: null, tell: ({ kind }) => { heard.push(`${kind} on ${lost.threadId || 'no thread'}`); } });
    expect(heard).toEqual([]);
    expect((await lost.opened).kind).toBe('missing');
    expect(heard).toEqual(['missing on no thread']);
    lost.dispose();

    errors.length = 0;
    const { agent, place } = page(marked(MORE), refuse(409, 'THREAD_BUSY'), EMPTY, EMPTY, EMPTY);
    const loud = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => { throw new Error('a slip'); } });
    // It throws while the conversation waits for its thread, too, and the thread comes.
    expect((await loud.opened).kind).toBe('done');
    expect((await loud.say('Milk')).kind).toBe('done');
    // While it waits, with the thread, and before and after the sentence.
    expect(errors).toEqual(Array(4).fill('Error: a slip'));
    loud.dispose();

    errors.length = 0;
    document.body.innerHTML = marked();
    const options = { url: '/agent', catalogs: [basicCatalog], place: document.querySelector('[data-forma-place="list"]') };
    const mute = conversation(options as unknown as Parameters<typeof conversation>[0]);
    agent.answer(EMPTY, EMPTY);
    expect((await mute.say('Milk')).kind).toBe('done');
    expect((await mute.say('Eggs')).kind).toBe('done');
    expect(errors).toEqual(['Error: conversation: `tell` is no function']);
    mute.dispose();
  });

  it('a takeover that waits for a file shuts the door until it is done, and then the page goes on from what the server drew', async () => {
    const FIELD = create('order', { components: [{ id: 'root', component: 'TextField', label: 'Note', value: { '@path': '/note' } }], dataModel: { note: '' }, sendDataModel: true });
    const block = JSON.stringify({ v: 1, messageId: 'a2ui-surface-order', messages: [FIELD], locale: 'en-US', mediaOrigins: [location.origin] });
    const drawn = (more = '') => `<main><div data-forma-place="list"><section class="a2ui-surface" data-a2ui-surface="order" aria-label="Assistant"><p class="a2ui-surface-label">Assistant</p><div class="a2ui-surface-content"></div><script type="application/json">${block}</script></section><template data-forma-thread="shopping.1f"${more}></template></div></main>`;
    document.documentElement.lang = 'en-US';
    /** A takeover whose file comes when the test says so. */
    const waits = () => {
      let comes: () => void = () => undefined;
      const file = new Promise<void>(resolve => { comes = resolve; });
      const hydrate = async (...of: Parameters<typeof hydrateSurfaces>) => { await file; return hydrateSurfaces(...of); };
      return { hydrate, comes };
    };
    for (const [more, before] of [['', []], [MORE, ['replay', 'paint']]] as const) {
      const { agent, asked, kinds, told, place } = page(drawn(more), ...before.map(() => EMPTY), steps(snapshot([FIELD], 'a2ui-surface-order')));
      const { hydrate, comes } = waits();
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, hydrate, tell: outcome => told.push(outcome) });
      expect([talk.surfaces.view('order'), talk.surfaces.served]).toEqual([undefined, undefined]);
      expect((await talk.say('Eggs')).kind).toBe('waiting');
      expect(agent.requests).toEqual([]);
      comes();
      expect((await talk.opened).kind).toBe('done');
      // Told, so that the sentence for that press goes: whichever way the page opened, the last thing it heard is `done`.
      expect(kinds()).toEqual(['waiting', 'done']);
      expect(talk.surfaces.view('order')?.element.isConnected).toBe(true);
      expect(talk.surfaces.served).toHaveLength(1);
      expect(asked()).toEqual(before);
      const input = place!.querySelector('input');
      expect((await talk.say('Eggs')).kind).toBe('done');
      // The bridge knows what the server painted, so the same screen from the first run leaves the nodes.
      expect(place!.querySelector('input')).toBe(input);
      expect(kinds()).toEqual(['waiting', 'done', 'sent', 'done']);
      talk.dispose();
    }
    // What a person reads of it: that the page is not ready, until it is, and not a moment longer.
    const reads = page(drawn().replace('</main>', '<p id="notice" role="status"></p></main>'));
    const file = waits();
    const ready = conversation({ url: '/agent', catalogs: [basicCatalog], place: reads.place, hydrate: file.hydrate, tell: tellPerson(reads.notice) });
    await ready.say('hello');
    expect(reads.notice.textContent).toBe('One moment. This page is not ready yet.');
    file.comes();
    await ready.opened;
    expect(reads.notice.textContent).toBe('');
    ready.dispose();
    // A file that did not come is told while the page takes over, and that sentence stays: it is still so.
    const lacks = page(drawn().replace('</main>', '<p id="notice" role="status"></p></main>'));
    const hydrate = async (...of: Parameters<typeof hydrateSurfaces>) => {
      // As `hydrateWhenReady`, which has asked for the file and waited for it in vain.
      await Promise.resolve();
      of[0].report({ code: 'EXPRESSION_ERROR', level: 'error', origin: 'message', surfaceId: 'order', message: 'Function "regex" could not be loaded.', isFileMissing: true });
      return hydrateSurfaces(...of);
    };
    const without = conversation({ url: '/agent', catalogs: [basicCatalog], place: lacks.place, hydrate, tell: tellPerson(lacks.notice) });
    expect((await without.opened).kind).toBe('missing');
    expect(lacks.notice.textContent).toBe('This cannot be used right now.Load the page again');
    without.dispose();
    // The page went away meanwhile: nothing is sent, and what is drawn after all goes too.
    const gone = page(drawn(MORE), EMPTY, EMPTY);
    const late = waits();
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: gone.place, hydrate: late.hydrate, tell: outcome => gone.told.push(outcome) });
    talk.dispose();
    late.comes();
    expect((await talk.opened).kind).toBe('missing');
    expect([gone.agent.requests, gone.told, document.querySelector('[data-a2ui-surface]')]).toEqual([[], [], null]);
    // One that fails is told and reported, and does not leave the door shut for good.
    const errors: string[] = [];
    vi.stubGlobal('reportError', (error: unknown) => errors.push(String(error)));
    const fails = page(drawn(), EMPTY);
    const broken = conversation({ url: '/agent', catalogs: [basicCatalog], place: fails.place, hydrate: () => Promise.reject(new Error('no takeover')), tell: outcome => fails.told.push(outcome) });
    expect((await broken.opened).kind).toBe('missing');
    expect([fails.kinds(), errors]).toEqual([['missing'], ['Error: no takeover']]);
    expect((await broken.say('Eggs')).kind).toBe('done');
    broken.dispose();
  });

  it('a surface that the server drew and that the next screen does not make leaves the page', async () => {
    const PAINT = [create('order', { components: [label('root', 'Order')] })];
    const block = JSON.stringify({ v: 1, messageId: 'a2ui-surface-order', messages: PAINT, locale: 'en-US', mediaOrigins: [location.origin] });
    document.documentElement.lang = 'en-US';
    // As the server takes one away: a snapshot that makes it and deletes it.
    const removal = snapshot([...PAINT, { version: '1.0', deleteSurface: { surfaceId: 'order' } }], 'a2ui-surface-order');
    const { place } = page(`<main><div data-forma-place="list"><section class="a2ui-surface" data-a2ui-surface="order" aria-label="Assistant"><p class="a2ui-surface-label">Assistant</p><div class="a2ui-surface-content"></div><script type="application/json">${block}</script></section><template data-forma-thread="order.1f" data-label="Assistant"></template></div></main>`,
      steps(snapshot([surface('Thank you', 'receipt')], 'a2ui-surface-receipt'), removal));
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, hydrate: hydrateSurfaces, tell: () => undefined });
    expect(place!.querySelector('[data-a2ui-surface="order"]')).not.toBeNull();
    expect((await talk.send({ action: { ...PRESS, surfaceId: 'order' } })).kind).toBe('done');
    expect(place!.querySelector('[data-a2ui-surface="order"]')).toBeNull();
    expect(place!.querySelector('[data-a2ui-surface="receipt"]')?.textContent).toContain('Thank you');
    talk.dispose();
  });

  it('the words of the page go to its surfaces and to the forms of askPerson, and a build for development says which names are left in English', async () => {
    const { askPerson } = await import('../../src/conversation.js');
    const list = JSON.parse((await import('node:fs')).readFileSync((await import('node:path')).resolve(import.meta.dirname, '../../messages.json'), 'utf8')) as Record<string, string>;
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // A surface whose only component never comes: the page says so under it, in its own words.
    const half = snapshot([create('shopping', { components: [{ id: 'root', component: 'Column', children: ['missing'] }] })], 'a2ui-surface-shopping');
    const asks = steps({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'q1', reason: 'input', message: 'כמה?', responseSchema: { type: 'object', properties: { count: { type: 'integer', title: 'כמות' } }, required: ['count'] } }] } });
    const { place, notice } = page(marked(), steps(half), asks);
    const words = { lang: 'he', incomplete: 'חלק חסר.', failed: 'לא ניתן להציג.', send: 'שלח', decline: 'דחה', asked: '{label} מחכה.', question: '{label}: {number}/{all}', needed: 'חובה.' };
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, messages: words, tell: tellPerson(notice) });
    expect(talk.messages).toBe(words);
    // The developer hears once which names the page leaves in English, and where every name stands.
    expect(warned).toHaveBeenCalledTimes(1);
    const [[line]] = warned.mock.calls as [[string]];
    expect(line).toMatch(/^\[forma\] conversation: `messages` has no "icons", "label", "building", /);
    expect(line).toContain('`messages.json` of @getforma/a2ui lists every name');
    for (const name of Object.keys(words)) if (name !== 'lang') expect(line, name).not.toContain(`"${name}"`);
    for (const name of Object.keys(list)) if (!(name in words)) expect(line, name).toContain(`"${name}"`);

    await talk.say('Milk');
    const said = place!.querySelector('.a2ui-surface-notice');
    expect([said?.textContent, said?.getAttribute('lang')]).toEqual([words.incomplete, 'he']);

    // The forms of a question are drawn with the same words, without a second mention of them.
    const question = document.querySelector<HTMLElement>('#question')!;
    const stop = askPerson(talk, question);
    await talk.say('How many?');
    await vi.waitFor(() => expect(question.querySelector('button')).not.toBeNull(), { timeout: 5_000 });
    const buttons = [...question.querySelectorAll('button')].map(button => button.textContent);
    expect(buttons).toEqual(expect.arrayContaining([words.send, words.decline]));
    expect(question.textContent).toContain('Assistant מחכה.');
    expect(question.textContent).not.toMatch(/Send|Decline|waiting for your answer/);
    stop();
    talk.dispose();

    // Words that are whole, and a page that gives none, are told nothing.
    warned.mockClear();
    const whole = { ...list };
    for (const messages of [whole, undefined]) conversation({ url: '/agent', catalogs: [basicCatalog], place: page(marked()).place, ...(messages && { messages }), tell: () => undefined }).dispose();
    expect(warned).not.toHaveBeenCalled();
    // An icon without a word is a name too: the member alone is no translation of it.
    const { home, ...others } = list.icons as unknown as Record<string, string>;
    for (const [icons, says] of [[others, 'has no "icons.home". '], [{ home }, 'has no "icons.accountCircle", "icons.add", '], [{}, 'has no "icons". ']] as const) {
      conversation({ url: '/agent', catalogs: [basicCatalog], place: page(marked()).place, messages: { ...list, icons: icons as Record<string, string> }, tell: () => undefined }).dispose();
      expect(warned.mock.lastCall?.[0]).toContain(`\`messages\` ${says}`);
    }
    warned.mockRestore();
  });

  it('a page of another release reads that it is out of date, and what was typed stays in its field', async () => {
    const field = { id: 'draft', component: 'TextField', label: 'To buy', value: { '@path': '/draft' } };
    const screen = snapshot([create('shopping', { components: [{ id: 'root', component: 'Column', children: ['draft'] }, field], dataModel: { draft: '' }, sendDataModel: true })], 'a2ui-surface-shopping');
    // The server has been released since, with another version of a catalog: it refuses a press, a sentence and an answer.
    const stale = (): Response => refuse(422, 'A2UI_CATALOG_MISMATCH');
    const { agent, place, notice } = page(marked(), steps(screen), stale, stale);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    await talk.say('Milk');
    const input = place!.querySelector('input')!;
    input.value = 'Eggs';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    for (const ask of [() => talk.send({ action: PRESS }), () => talk.say('And tea')]) {
      expect(await ask()).toMatchObject({ kind: 'failed', code: 'A2UI_CATALOG_MISMATCH', status: 422 });
      expect([notice.firstChild?.nodeValue, notice.querySelector('button')?.textContent]).toEqual(['This page is out of date.', 'Load the page again']);
      expect([place!.querySelector('input'), input.value, talk.processor.surface('shopping')?.dataModel.get('/draft')]).toEqual([input, 'Eggs', 'Eggs']);
    }
    // The sentence that was refused is not in the conversation: it is the person's still.
    expect(selectMessages(talk.client.store).map(({ content }) => content)).not.toContain('And tea');
    expect(agent.requests).toHaveLength(3);
    talk.dispose();
  });

  it('a press that the server refused is told, and what the person typed is still there', async () => {
    const field = { id: 'draft', component: 'TextField', label: 'To buy', value: { '@path': '/draft' } };
    const screen = (draft: string) => snapshot([create('shopping', { components: [{ id: 'root', component: 'Column', children: ['draft'] }, field], dataModel: { draft }, sendDataModel: true })], 'a2ui-surface-shopping');
    // A server that started again does not know the surface, so it takes nothing of what the page returns for it: it
    // draws the screen with an empty field, and says that it did not take the press.
    const refused = steps(screen(''), { type: 'CUSTOM', name: 'forma.conversation.refused', value: { version: 1, code: 'PRESS_REFUSED' } });
    const { agent, place, notice } = page(marked(), steps(screen('')), refused);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    await talk.say('Milk');
    const input = place!.querySelector('input')!;
    input.value = 'Eggs';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const outcome = await talk.send({ action: PRESS });
    expect([outcome.kind, outcome.code]).toEqual(['refused', 'PRESS_REFUSED']);
    // The word is in the field again, and in the data, so the next press sends it.
    expect(place!.querySelector('input')?.value).toBe('Eggs');
    expect(talk.processor.surface('shopping')?.dataModel.get('/draft')).toBe('Eggs');
    expect(notice.textContent).toBe('The page was out of date. Look at it before you go on.');
    expect(JSON.stringify(agent.requests.at(-1)?.forwardedProps)).toContain('"draft":"Eggs"');
    // After an answer that broke off the field is the agent's: it may have taken the word, and emptied the field for it.
    input.blur();
    agent.answer([...steps(screen('')), cut], refuse(503, 'STORE_FAILED'));
    expect((await talk.send({ action: PRESS })).kind).toBe('cut');
    expect(place!.querySelector('input')).toBe(input);
    expect(input.value).toBe('');
    // A request that the agent never got leaves the word where it is.
    input.value = 'Tea';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect((await talk.send({ action: PRESS })).kind).toBe('failed');
    expect(place!.querySelector('input')?.value).toBe('Tea');
    talk.dispose();
  });

  it('while a person is asked whether a tool may run nothing else goes out, and an agent that calls without end is stopped', async () => {
    const call = (id: string) => steps({ type: 'TOOL_CALL_START', toolCallId: id, toolCallName: 'book' }, { type: 'TOOL_CALL_ARGS', toolCallId: id, delta: '{}' }, { type: 'TOOL_CALL_END', toolCallId: id });
    const { agent, kinds, place, told } = page(marked(), call('c1'), EMPTY);
    let allow: (yes: boolean) => void = () => undefined;
    const book = vi.fn(() => 'booked');
    const registry = createToolRegistry({ consent: () => new Promise<boolean>(resolve => { allow = resolve; }) });
    registry.register({ name: 'book', description: 'Books.', parameters: { type: 'object', properties: {} } }, book, 'side-effects');
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tools: pageTools(registry), tell: outcome => told.push(outcome) });
    const first = talk.say('A seat, please');
    await vi.waitFor(() => expect(agent.open).toBe(0));
    await vi.waitFor(() => expect(agent.requests).toHaveLength(1));
    // The person has not answered yet, and says something else.
    expect((await talk.say('And a window')).kind).toBe('busy');
    expect(agent.requests).toHaveLength(1);
    allow(true);
    expect((await first).kind).toBe('done');
    expect(book).toHaveBeenCalledOnce();
    expect(kinds()).toEqual(['sent', 'busy', 'done']);

    // An agent that answers each result with another call.
    let n = 1;
    agent.answer(...Array.from({ length: 12 }, () => () => call(`c${n += 1}`)));
    const registry2 = createToolRegistry();
    registry2.register({ name: 'book', description: 'Books.', parameters: { type: 'object', properties: {} } }, book, 'read-only');
    document.body.innerHTML = marked();
    const loop = conversation({ url: '/agent', catalogs: [basicCatalog], place: document.querySelector('[data-forma-place="list"]'), tools: pageTools(registry2), tell: outcome => told.push(outcome) });
    const before = agent.requests.length;
    const outcome = await loop.say('Go on');
    expect([outcome.kind, outcome.code, 'result' in outcome, outcome.afterTool]).toEqual(['failed', 'TOOL_ROUNDS', false, true]);
    expect(agent.requests.length - before).toBe(9);
    talk.dispose();
    loop.dispose();
  });

  it('after a tool of the page nobody is told to try again: an agent that is down, one that is busy, one that names a time, a network that is gone, and eight rounds', async () => {
    const LOOK = 'The assistant could not finish. Look at the page before you try again.';
    const called = (id: string) => [...message(`m-${id}`, 'Your table is booked.'), ...steps({ type: 'TOOL_CALL_START', toolCallId: id, toolCallName: 'seats' }, { type: 'TOOL_CALL_ARGS', toolCallId: id, delta: '{}' }, { type: 'TOOL_CALL_END', toolCallId: id })];
    const later = (): Response => new Response(JSON.stringify({ error: 'Too many requests.', code: 'TOO_MANY_REQUESTS' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '42' } });
    let n = 0;
    const again: Answer = () => called(`again-${n += 1}`);
    /** What the agent does with the results, what the outcome is, and what a person read of the same before any tool ran. */
    const ends: [name: string, answers: (Answer | Response)[], kind: string, failure: string | undefined, code: string | undefined, before: string][] = [
      ['down', [() => refuse(503, 'STORE_FAILED')], 'failed', 'http', 'STORE_FAILED', 'The assistant did not get that. Try again.Load the page again'],
      ['busy', [() => refuse(409, 'THREAD_BUSY')], 'busy', 'http', 'THREAD_BUSY', 'The assistant is still answering. Try again in a moment.'],
      ['a time', [later()], 'busy', 'http', 'TOO_MANY_REQUESTS', 'Not right now. Try again in 42 seconds.'],
      ['lost', [], 'failed', 'network', undefined, 'The assistant did not get that. Try again.'],
      // What a tool gave is too much for a request, or for the thread. That nothing was changed is true of the results alone.
      ['too long', [() => refuse(413, 'BODY_TOO_LARGE')], 'failed', 'http', 'BODY_TOO_LARGE', 'That is more than fits here. Nothing was changed.'],
      ['too complex', [() => refuse(422, 'TOO_COMPLEX')], 'failed', 'http', 'TOO_COMPLEX', 'That is more than fits here. Nothing was changed.'],
      ['too large', [steps({ type: 'RUN_ERROR', message: 'No.', code: 'TOO_LARGE' })], 'failed', 'run-error', 'TOO_LARGE', 'That is more than fits here. Nothing was changed.'],
      ['not kept', [steps({ type: 'RUN_ERROR', message: 'No.', code: 'STATE_NOT_KEPT' })], 'failed', 'run-error', 'STATE_NOT_KEPT', 'That cannot be done from this page right now.Load the page again'],
      ['400', [() => refuse(400, 'INVALID_INPUT')], 'failed', 'http', 'INVALID_INPUT', 'That cannot be done from this page right now.Load the page again'],
      ['404', [() => refuse(404, 'NOT_FOUND')], 'failed', 'http', 'NOT_FOUND', 'That cannot be done from this page right now.Load the page again'],
      ['refused', [steps({ type: 'CUSTOM', name: 'forma.conversation.refused', value: { version: 1, code: 'LIST_FULL' } })], 'refused', undefined, 'LIST_FULL', 'That was not done.'],
      ['unfinished', [steps({ type: 'CUSTOM', name: 'forma.conversation.not_finished', value: { version: 1, surfaces: ['plan'] } })], 'done', undefined, 'NOT_FINISHED', 'An earlier answer was not finished. Ask again if you still need it.'],
      ['rounds', Array.from({ length: 8 }, () => again), 'failed', undefined, 'TOOL_ROUNDS', ''],
    ];
    for (const [name, answers, kind, failure, code, before] of ends) {
      const { agent, asked, place, notice } = page(marked(), called('c1'), ...answers as Answer[]);
      const sent: typeof fetch = (url, init) => (name === 'lost' && agent.requests.length > 0 ? Promise.reject(new TypeError('Failed to fetch')) : agent.fetch(url, init));
      const registry = createToolRegistry();
      const seats = vi.fn(() => '4');
      registry.register({ name: 'seats', description: 'Counts.', parameters: { type: 'object', properties: {} } }, seats, 'read-only');
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, fetch: sent, tools: pageTools(registry), tell: tellPerson(notice) });
      const outcome = await talk.say('Book a table');
      // By its kind nothing tells it from a request that never came to the agent. The mark does.
      expect([outcome.kind, outcome.result?.failure?.kind, outcome.code, outcome.afterTool], name).toEqual([kind, failure, code, true]);
      // The agent had the words, and had answered them, and the tool has run.
      expect(asked().slice(0, 2), name).toEqual(name === 'lost' ? ['words'] : ['words', 'results']);
      expect(agent.requests[0]?.messages.at(-1)?.content).toBe('Book a table');
      expect(selectMessages(talk.client.store).map(({ content }) => content)).toContain('Your table is booked.');
      expect(seats.mock.calls.length, name).toBe(name === 'rounds' ? 9 : 1);
      expect([notice.firstChild?.nodeValue, notice.querySelector('button')?.textContent], name).toEqual([LOOK, 'Load the page again']);
      expect(notice.textContent, name).not.toMatch(/Try again|Ask again|did not get|Nothing was|not done/);
      talk.dispose();

      // The same end of the first request, before any tool: the agent has nothing, and the sentences are as they were.
      if (name === 'rounds') continue;
      const plain = page(marked(), ...(name === 'a time' ? [later()] : answers) as Answer[]);
      const first = conversation({ url: '/agent', catalogs: [basicCatalog], place: plain.place, ...(name === 'lost' && { fetch: () => Promise.reject(new TypeError('Failed to fetch')) }), tools: pageTools(registry), tell: tellPerson(plain.notice) });
      const early = await first.say('Book a table');
      expect([early.kind, 'afterTool' in early, plain.notice.textContent], name).toEqual([kind, false, before]);
      first.dispose();
    }
    // What holds whatever ran before is said after a tool as it is without one.
    const holds: [answer: Answer, says: string][] = [
      [() => refuse(401, 'NO_OWNER'), 'You are signed out. Sign in to go on.'], [() => refuse(403, 'THREAD_NOT_YOURS'), 'This page is out of date.Load the page again'],
      [() => refuse(429, 'BUDGET_SPENT'), 'No more can be asked for now.'], [() => refuse(500, 'STATE_UNREADABLE'), 'What was saved here cannot be read right now.'],
      [[...message('m8', 'And'), cut], 'The connection was lost. Look at the page before you try again.Load the page again'], [ASKS, 'The assistant has a question. Answer it first.'],
    ];
    for (const [answer, says] of holds) {
      const { place, notice } = page(marked(), called('c8'), answer);
      const registry = createToolRegistry();
      registry.register({ name: 'seats', description: 'Counts.', parameters: { type: 'object', properties: {} } }, () => '4', 'read-only');
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tools: pageTools(registry), tell: tellPerson(notice) });
      let outcome = await talk.say('Book a table');
      expect(outcome.afterTool, says).toBe(true);
      // A question is no refusal: it is what is said next that has to wait.
      if (answer === ASKS) { expect(notice.textContent).toBe(''); outcome = await talk.say('More'); }
      expect(notice.textContent, outcome.code).toBe(says);
      talk.dispose();
    }
    // An answer after a tool has the mark too, and nothing is said of it.
    const { place, notice } = page(marked(), called('c9'), message('m9', 'Four seats are free.'));
    const registry = createToolRegistry();
    registry.register({ name: 'seats', description: 'Counts.', parameters: { type: 'object', properties: {} } }, () => '4', 'read-only');
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tools: pageTools(registry), tell: tellPerson(notice) });
    expect(await talk.say('Book a table')).toMatchObject({ kind: 'done', afterTool: true });
    expect(notice.textContent).toBe('');
    expect('afterTool' in await talk.say('Thanks')).toBe(false);
    talk.dispose();
  });

  it('dispose ends a wait for a run of another page, and nothing is sent after it', async () => {
    vi.useFakeTimers();
    try {
      const busy = () => refuse(409, 'THREAD_BUSY');
      const { agent, kinds, place } = page(marked(MORE), busy, busy, busy, busy, EMPTY);
      const told: Outcome[] = [];
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => told.push(outcome) });
      await vi.waitFor(() => expect(told.map(({ kind }) => kind)).toEqual(['waiting']));
      await vi.advanceTimersByTimeAsync(250);
      expect(agent.requests).toHaveLength(2);
      let hasSettled = false;
      void talk.opened.then(() => { hasSettled = true; });
      talk.dispose();
      // The wait is over at once, and not when its time is up.
      await vi.advanceTimersByTimeAsync(0);
      expect(hasSettled).toBe(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(agent.requests).toHaveLength(2);
      expect((await talk.say('Milk')).kind).toBe('missing');
      expect(agent.requests).toHaveLength(2);
      expect(kinds()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a question that waits is there when the page opens, and the page is not shut because no surface came with it', async () => {
    const { agent, asked, place } = page(marked(MORE), ASKS, steps(LIST));
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
    expect((await talk.opened).kind).toBe('done');
    expect(selectAnswerable(talk.client.store).map(({ id }) => id)).toEqual(['q1']);
    // Nothing is painted while the question is open, and the answer brings the screen.
    expect(asked()).toEqual(['replay']);
    expect((await talk.answer([{ interruptId: 'q1', status: 'cancelled' }])).kind).toBe('done');
    expect((await talk.say('Milk')).kind).toBe('failed');
    expect(agent.requests).toHaveLength(3);
    expect(place!.querySelector('[data-a2ui-surface="shopping"]')?.textContent).toContain('Milk');
    talk.dispose();
  });

  it('a sentence and a press that only bring the question of another tab are still with the person, and go out once, after the answer', async () => {
    // The end of a run in which the server asked the open question again and did nothing else, as `forma-ag-ui` marks it.
    const again = ASKS.map(event => ({ ...event, metadata: { forma: { askedAgain: { version: 1 } } } })) as ScriptStep[];
    const { agent, told, place, notice } = page(marked(), message('m1', 'Hello.'), again, message('m2', 'It stays.'), again, message('m3', 'It stays.'), message('m4', 'Milk is on the list.'));
    const say = tellPerson(notice);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => { told.push(outcome); say(outcome); } });
    const { store } = talk.client;
    const said = () => selectMessages(store).map(({ content }) => content);
    expect((await talk.say('Good morning')).kind).toBe('done');
    expect((await talk.say('Buy milk')).kind).toBe('asked');
    expect(notice.textContent).toBe('The assistant has a question. Answer it first.');
    // What was said before stays, and what the server did not keep is not shown as if it had.
    expect(said()).toEqual(['Good morning', 'Hello.']);
    expect(selectAnswerable(store).map(({ id }) => id)).toEqual(['q1']);
    const no = [{ interruptId: 'q1', status: 'cancelled' as const }];
    expect((await talk.answer(no)).kind).toBe('done');
    expect(JSON.stringify(agent.requests.at(-1))).not.toContain('Buy milk');
    // A press is no other.
    expect((await talk.send({ action: PRESS })).kind).toBe('asked');
    await talk.answer(no);
    expect((await talk.say('Buy milk')).kind).toBe('done');
    expect(said()).toEqual(['Good morning', 'Hello.', 'It stays.', 'It stays.', 'Buy milk', 'Milk is on the list.']);
    expect(notice.textContent).toBe('');
    talk.dispose();
  });

  it('a page that asks for its screen and gets the question of another tab has opened', async () => {
    const again = ASKS.map(event => ({ ...event, metadata: { forma: { askedAgain: { version: 1 } } } })) as ScriptStep[];
    const { place, asked, notice } = page(marked(MORE), EMPTY, again);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    expect((await talk.opened).kind).toBe('done');
    expect([asked(), notice.textContent]).toEqual([['replay', 'paint'], '']);
    expect(selectAnswerable(talk.client.store)).toHaveLength(1);
    talk.dispose();
  });

  it('while the thread opens a press is not sent and is told, and what was said before comes back with the thread', async () => {
    const said = steps({ type: 'MESSAGES_SNAPSHOT', messages: [{ id: 'u1', role: 'user', content: 'Buy milk' }, { id: 'a1', role: 'assistant', content: 'Milk is on the list.' }] });
    const { agent, kinds, place, told } = page(marked(MORE), steps(hang as unknown as Fields));
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => told.push(outcome) });
    await vi.waitFor(() => expect(agent.requests).toHaveLength(1));
    expect((await talk.say('Eggs')).kind).toBe('waiting');
    expect((await talk.send({ action: PRESS })).kind).toBe('waiting');
    expect(agent.requests).toHaveLength(1);
    expect(kinds()).toEqual(['waiting', 'waiting']);
    talk.dispose();

    const again = page(marked(MORE), said, EMPTY);
    const back = conversation({ url: '/agent', catalogs: [basicCatalog], place: again.place, tell: () => undefined });
    await back.opened;
    expect(selectMessages(back.client.store).map(({ content }) => content)).toEqual(['Buy milk', 'Milk is on the list.']);
    back.dispose();
  });

  it('what a person typed while the agent answered is entered again, also in a field that they have left', async () => {
    const field = { id: 'draft', component: 'TextField', label: 'To buy', value: { '@path': '/draft' } };
    const screen = (draft: string) => snapshot([create('shopping', { components: [{ id: 'root', component: 'Column', children: ['draft'] }, field], dataModel: { draft }, sendDataModel: true })], 'a2ui-surface-shopping');
    let answer: () => void = () => undefined;
    const late = async function* () { await new Promise<void>(resolve => { answer = resolve; }); yield* steps(screen('')); };
    const { agent, place } = page(marked(), steps(screen('')), () => late());
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
    await talk.say('Milk');
    const input = place!.querySelector('input')!;
    const pressed = talk.send({ action: PRESS });
    await vi.waitFor(() => expect(agent.requests).toHaveLength(2));
    // The answer empties the field. Meanwhile the person typed the next thing, and left the field.
    input.value = 'Tea';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
    answer();
    expect((await pressed).kind).toBe('done');
    expect(place!.querySelector('input')?.value).toBe('Tea');
    expect(talk.processor.surface('shopping')?.dataModel.get('/draft')).toBe('Tea');
    talk.dispose();
  });
});

describe('what a person typed into a surface that a model wrote', () => {
  const field = (id: string, words: string) => ({ id, component: 'TextField', label: words, value: { '@path': `/${id}` } });
  const plan = (title: string, sendDataModel = false) => [create('plan', { components: [{ id: 'root', component: 'Column', children: ['title', 'one', 'two'] }, label('title', title), field('one', 'One'), field('two', 'Two')], dataModel: { one: '', two: '' }, sendDataModel })];
  /** As the server says it again to a page that names no last run. */
  const again = (messages: unknown) => snapshot(messages, 'a2ui-surface-plan', { metadata: { forma: { restated: { version: 1 } } } });
  const type = (place: Element, words: readonly string[]) => [...place.querySelectorAll('input')].forEach((input, index) => {
    input.value = words[index]!;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const typed = (place: Element) => [...place.querySelectorAll('input')].map(({ value }) => value);

  it('stays in every field through a request that failed, a lost connection and a stop, also when the thread says the surface again', async () => {
    for (const returns of [false, true]) for (const breaks of ['503', 'lost', 'stopped'] as const) {
      const ends = { 503: refuse(503, 'STORE_FAILED'), lost: [cut], stopped: steps(hang as unknown as Fields) }[breaks];
      const { agent, place } = page(marked(), steps(snapshot(plan('Monday: soup', returns), 'a2ui-surface-plan')), ends, steps(LIST, again(plan('Monday: soup', returns))));
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
      await talk.say('A plan');
      const inputs = [...place!.querySelectorAll('input')];
      type(place!, ['first', 'second']);
      const broken = talk.say('Milk');
      if (breaks === 'stopped') {
        await vi.waitFor(() => expect(agent.requests).toHaveLength(2));
        talk.client.stop();
      }
      expect((await broken).kind).toBe(breaks === '503' ? 'failed' : 'cut');
      expect((await talk.say('Milk')).kind).toBe('done');
      expect(place!.textContent).toContain('Milk');
      expect(typed(place!), `${breaks}, returns ${returns}`).toEqual(['first', 'second']);
      // Nothing was drawn anew, so the focus and the place of the cursor stay too. The next request has the words.
      expect([...place!.querySelectorAll('input')]).toEqual(inputs);
      expect(talk.processor.surface('plan')?.dataModel.get('/')).toEqual({ one: 'first', two: 'second' });
      talk.dispose();
    }
  });

  it('goes with the surface when a model has drawn that anew, and nothing of the old one is left', async () => {
    const { place } = page(marked(), steps(snapshot(plan('Monday: soup'), 'a2ui-surface-plan')), refuse(503, 'STORE_FAILED'), steps(again(plan('Tuesday: stew'))));
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
    await talk.say('A plan');
    type(place!, ['first', 'second']);
    await talk.say('Milk');
    await talk.say('Milk');
    expect(place!.textContent).toContain('Tuesday: stew');
    expect(place!.textContent).not.toContain('Monday');
    expect(typed(place!)).toEqual(['', '']);
    talk.dispose();
  });
});

describe('what the person is told', () => {
  it('says a sentence once: the same one a second time leaves the nodes that a screen reader has read', () => {
    document.body.innerHTML = '<p role="status"></p>';
    const status = document.querySelector('p')!;
    const tell = tellPerson(status, { codes: { LIST_FULL: 'The list is full.' } });
    tell({ kind: 'busy' });
    // To load the page again would end the answer, so nothing offers it.
    expect([status.textContent, status.childNodes.length]).toEqual(['The assistant is still answering. Try again in a moment.', 1]);
    tell({ kind: 'cut' });
    const [sentence, button] = [...status.childNodes];
    tell({ kind: 'cut' });
    expect([status.firstChild === sentence, status.lastChild === button, status.childNodes.length]).toEqual([true, true, 2]);
    expect(status.textContent).toBe('The connection was lost. Look at the page before you try again.Load the page again');
    tell({ kind: 'refused', code: 'LIST_FULL' });
    expect(status.textContent).toBe('The list is full.');
    // The agent did get it and said no, so the same again is no help, and neither is the page loaded again.
    tell({ kind: 'refused', code: 'NOT_ON_SUNDAYS' });
    expect([status.textContent, status.childNodes.length]).toEqual(['That was not done.', 1]);
    // A code that is a member of every object is nobody's sentence.
    tell({ kind: 'failed', status: 500, code: 'constructor' });
    expect(status.textContent).toBe('The assistant did not get that. Try again.Load the page again');
    tell({ kind: 'done' });
    expect(status.childNodes).toHaveLength(0);
  });

  it('has a sentence for each code of the two crates, and says to try again only where that can help', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const table = readFileSync(resolve(import.meta.dirname, '../../../../crates/forma-ag-ui/src/input.rs'), 'utf8');
    const refusals = [...table.matchAll(/=> \((\d{3}), "([A-Z_0-9]+)", "/g)].map(([, status, code]) => ({ kind: 'failed' as const, status: Number(status), code: code! }));
    expect(refusals.length).toBeGreaterThan(25);
    expect(refusals.map(({ code }) => code)).toEqual(expect.arrayContaining(['THREAD_NOT_YOURS', 'STATE_UNREADABLE', 'STORE_FAILED']));
    document.body.innerHTML = '<p role="status"></p>';
    const status = document.querySelector('p')!;
    const tell = tellPerson(status, { reload: '' });
    const said = (outcome: Outcome): string => { tell(outcome); return status.textContent ?? ''; };
    /** What the server will say again to the same request: trying again cannot help. */
    const AGAIN = /Try again|try again/;
    const helps = new Set(['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS', 'THREAD_CHANGED', 'BODY_TOO_SLOW', 'STORE_FAILED', 'RUN_ID_USED', 'MESSAGE_ID_USED', 'TOOL_RESULT_REFUSED',
      'INTERRUPT_UNCOVERED', 'INTERRUPT_REPEATED', 'INTERRUPT_STATUS']);
    for (const outcome of refusals) {
      // The client makes `busy` of the three that mean "a run is open".
      const sentence = said(['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'].includes(outcome.code) ? { ...outcome, kind: 'busy' } : outcome);
      expect(sentence, outcome.code).not.toBe('');
      if (!helps.has(outcome.code)) expect(sentence, outcome.code).not.toMatch(AGAIN);
    }
    expect(said({ kind: 'failed', status: 403, code: 'THREAD_NOT_YOURS' })).toBe('This page is out of date.');
    expect(said({ kind: 'failed', status: 422, code: 'A2UI_CATALOG_MISMATCH' })).toBe('This page is out of date.');
    expect(said({ kind: 'failed', status: 500, code: 'STATE_UNREADABLE' })).toBe('What was saved here cannot be read right now.');
    expect(said({ kind: 'refused', code: 'TOO_LARGE' })).toBe('That is more than fits here. Nothing was changed.');
    expect(said({ kind: 'failed', code: 'TOO_LARGE' })).toBe('That is more than fits here. Nothing was changed.');
    // What may work the next time: no connection, a server that is down, an agent that failed.
    for (const outcome of [{ kind: 'failed' }, { kind: 'failed', status: 502 }, { kind: 'failed', status: 503, code: 'STORE_FAILED' }] as const) expect(said(outcome)).toBe('The assistant did not get that. Try again.');
    // A run that began and ended with an error may have done a part, which the page may show: to try again blindly could do
    // it twice. Whatever its code is, unless that has a sentence of its own.
    const result = { status: 'failed', failure: { kind: 'run-error', message: '' } } as const;
    for (const code of ['REPLY_FAILED', 'STATE_NOT_SHOWN', 'THREAD_NOT_SAVED', 'RUN_ABANDONED', 'A_CODE_OF_SOME_AGENT']) expect(said({ kind: 'failed', code, result }), code).toBe('The assistant could not finish. Look at the page before you try again.');
    // So may one whose answer the page could not read to the end, whatever the page found. Where nothing came of the agent, it did not get it.
    const ended = (kind: 'internal' | 'malformed' | 'protocol' | 'limit' | 'network' | 'http'): Outcome => ({ kind: 'failed', result: { status: 'rejected', failure: { kind, message: '' } } });
    for (const kind of ['internal', 'malformed', 'protocol', 'limit'] as const) expect(said(ended(kind)), kind).toBe('The assistant could not finish. Look at the page before you try again.');
    for (const kind of ['network', 'http'] as const) expect(said(ended(kind)), kind).toBe('The assistant did not get that. Try again.');
    expect(said({ kind: 'failed', code: 'TOO_LARGE', result })).toBe('That is more than fits here. Nothing was changed.');
    expect(said({ kind: 'failed', code: 'STATE_NOT_KEPT', result })).toBe('That cannot be done from this page right now.');
  });

  it('tells whoever is signed out so, whatever way the application signs people in, and a sentence of the application for the code goes first', () => {
    document.body.innerHTML = '<p role="status"></p>';
    const status = document.querySelector('p')!;
    const tell = tellPerson(status, { codes: { SESSION_OVER: 'Your session is over. Sign in on the start page.' } });
    const said = (outcome: Outcome): string => { tell(outcome); return status.textContent ?? ''; };
    const SIGNED_OUT = 'You are signed out. Sign in to go on.';
    // The sign-in of the application answers 401 itself: without a body, with a code of its own, with a code of the crates.
    expect(said({ kind: 'failed', status: 401 })).toBe(SIGNED_OUT);
    expect(said({ kind: 'failed', status: 401, code: 'UNAUTHENTICATED' })).toBe(SIGNED_OUT);
    expect(said({ kind: 'failed', status: 401, code: 'NO_OWNER' })).toBe(SIGNED_OUT);
    expect(said({ kind: 'failed', status: 401, code: 'THREAD_NOT_YOURS' })).toBe(SIGNED_OUT);
    // Or it sent the request to its page, which the reader says by a code of its own, whatever the status of that page.
    expect(said({ kind: 'failed', status: 200, code: 'REDIRECTED' })).toBe(SIGNED_OUT);
    expect(said({ kind: 'failed', status: 403, code: 'REDIRECTED' })).toBe(SIGNED_OUT);
    // To load the page again would lose what was typed, so nothing offers it.
    expect(status.childNodes).toHaveLength(1);
    // What the application says of its own code stands.
    expect(said({ kind: 'failed', status: 401, code: 'SESSION_OVER' })).toBe('Your session is over. Sign in on the start page.');
    // Nothing else reads as signed out: another refusal, and an answer that is no stream and was not redirected.
    expect(said({ kind: 'failed', status: 403 })).toBe('That cannot be done from this page right now.Load the page again');
    expect(said({ kind: 'failed', status: 200 })).toBe('The assistant did not get that. Try again.Load the page again');
  });

  it('takes two sentences away when they are not true any more, each only while it is the one that stands there', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const online = vi.spyOn(navigator, 'onLine', 'get');
    try {
      document.body.innerHTML = '<p role="status"></p>';
      const status = document.querySelector('p')!;
      const tell = tellPerson(status);
      const OFFLINE = 'There is no network connection. What you typed is still here.';
      const waits = (seconds: number): Outcome => ({ kind: 'busy', status: 429, code: 'TOO_MANY_REQUESTS', result: { status: 'rejected', failure: { kind: 'http', message: '', status: 429, code: 'TOO_MANY_REQUESTS', retryAfter: seconds } } });
      // No network: the sentence stands for as long as the browser says so, and goes when it says that the network is back.
      online.mockReturnValue(false);
      tell({ kind: 'failed' });
      expect(status.textContent).toBe(OFFLINE);
      vi.advanceTimersByTime(600_000);
      expect(status.textContent).toBe(OFFLINE);
      online.mockReturnValue(true);
      dispatchEvent(new Event('online'));
      expect(status.childNodes).toHaveLength(0);
      // Another sentence that came meanwhile is not the network's to take.
      online.mockReturnValue(false);
      tell({ kind: 'failed' });
      tell({ kind: 'asked' });
      online.mockReturnValue(true);
      dispatchEvent(new Event('online'));
      expect(status.textContent).toBe('The assistant has a question. Answer it first.');

      // How long to wait: gone when that time is over, and not before.
      tell(waits(2));
      expect(status.textContent).toBe('Not right now. Try again in 2 seconds.');
      vi.advanceTimersByTime(1_900);
      expect(status.textContent).toBe('Not right now. Try again in 2 seconds.');
      vi.advanceTimersByTime(200);
      expect(status.childNodes).toHaveLength(0);
      // One second is said as two, and stands for two.
      tell(waits(1));
      expect(status.textContent).toBe('Not right now. Try again in 2 seconds.');
      vi.advanceTimersByTime(1_900);
      expect(status.textContent).toBe('Not right now. Try again in 2 seconds.');
      vi.advanceTimersByTime(200);
      expect(status.childNodes).toHaveLength(0);
      // The time of an earlier sentence ends nothing that was said since: another sentence, or the same one anew.
      tell(waits(2));
      tell({ kind: 'cut' });
      vi.advanceTimersByTime(5_000);
      expect(status.textContent).toBe('The connection was lost. Look at the page before you try again.Load the page again');
      tell(waits(2));
      vi.advanceTimersByTime(1_500);
      tell(waits(2));
      vi.advanceTimersByTime(1_500);
      expect(status.textContent).toBe('Not right now. Try again in 2 seconds.');
      vi.advanceTimersByTime(600);
      expect(status.childNodes).toHaveLength(0);
      // A sentence of the application for the code says no time, so it has none that could end.
      const own = tellPerson(status, { codes: { TOO_MANY_REQUESTS: 'Slow down.' } });
      own(waits(2));
      vi.advanceTimersByTime(60_000);
      expect(status.textContent).toBe('Slow down.');
    } finally {
      online.mockRestore();
      vi.useRealTimers();
    }
  });

  it('offers to load the page after an answer to a question that is not open any more: the screen may be the one from before that answer', () => {
    document.body.innerHTML = '<p role="status"></p>';
    const status = document.querySelector('p')!;
    const tell = tellPerson(status);
    for (const code of ['INTERRUPT_ANSWERED', 'INTERRUPT_NOT_PENDING', 'INTERRUPT_EXPIRED']) {
      tell({ kind: 'failed', status: 409, code });
      expect([status.firstChild?.nodeValue, status.querySelector('button')?.textContent], code).toEqual(['This question is not open any more.', 'Load the page again']);
    }
  });

  it('brings what became of a press into view, also the same sentence again, and leaves a page that opens and waits where it is', () => {
    document.body.innerHTML = '<p role="status"></p>';
    const status = document.querySelector('p')!;
    const shown = vi.spyOn(status, 'scrollIntoView');
    const tell = tellPerson(status);
    // What the page tells while it opens has the result of its request. What a person asked for meanwhile was not sent, and has none.
    tell({ kind: 'waiting', result: { status: 'rejected' } as RunResult });
    tell({ kind: 'done' });
    expect(shown).not.toHaveBeenCalled();
    tell({ kind: 'waiting' });
    tell({ kind: 'asked' });
    tell({ kind: 'asked' });
    expect(shown.mock.calls).toEqual(Array(3).fill([{ block: 'nearest' }]));
  });
});

describe('a yes or a no', () => {
  const asks = (id: string, message?: string, more: Fields = {}) => steps({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id, reason: 'approval', ...(message !== undefined && { message }), ...more }] } });
  /** A page whose thread waits for an answer, and what stands in the element of the question. */
  async function open(...answers: Answer[]) {
    const its = page(marked(MORE), ...answers);
    const question = document.querySelector('#question')!;
    const shown = vi.spyOn(question, 'scrollIntoView');
    const say = tellPerson(its.notice);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: its.place, tell: outcome => { its.told.push(outcome); say(outcome); } });
    const stop = askYesOrNo(talk, question);
    await talk.opened;
    const press = (text: string) => [...question.querySelectorAll('button')].find(({ textContent }) => textContent === text)!.click();
    return { ...its, question, shown, talk, stop, press };
  }
  const answersOf = (requests: readonly { resume?: unknown }[]) => requests.flatMap(({ resume }) => (resume === undefined ? [] : [resume]));

  it('names an element that the page gave no name with the label of the conversation, and leaves a name of the page alone', async () => {
    const named = async (markup: string, words?: Parameters<typeof askYesOrNo>[2]) => {
      const { place } = page(markup, EMPTY);
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
      const question = document.querySelector('#question')!;
      const stop = askYesOrNo(talk, question, words);
      await talk.opened;
      stop();
      talk.dispose();
      return question.getAttribute('aria-label');
    };
    const desk = marked(MORE).replace('data-label="Assistant"', 'data-label="Front desk"');
    expect(await named(desk)).toBe('Front desk');
    expect(await named(desk, { label: 'A question of the desk' })).toBe('A question of the desk');
    expect(await named(desk.replace('role="group"', 'role="group" aria-label="The assistant asks"'))).toBe('The assistant asks');
    // Beside `aria-labelledby` it says nothing: a browser takes the name from there.
    expect(await named(desk.replace('role="group"', 'role="group" aria-labelledby="notice"'))).toBe('Front desk');
    expect(await named(marked(MORE).replace(' data-label="Assistant"', ''))).toBeNull();
  });

  it('takes no press for half a second after a question came, so a double click never answers the next one', async () => {
    const { agent, question, press, talk } = await open(asks('q1', 'Sort the list?'), asks('q2', 'Delete every list?'), EMPTY);
    press('Approve');
    expect(agent.requests).toHaveLength(1);
    await new Promise(resolve => setTimeout(resolve, 550));
    press('Approve');
    await vi.waitFor(() => expect(question.textContent).toContain('Delete every list?'));
    press('Approve');
    await new Promise(resolve => setTimeout(resolve, 200));
    press('Approve');
    expect(answersOf(agent.requests)).toEqual([[{ interruptId: 'q1', status: 'resolved' }]]);
    // Whoever has had the time to read it is heard.
    await new Promise(resolve => setTimeout(resolve, 400));
    press('Approve');
    await vi.waitFor(() => expect(question.textContent).toBe(''));
    expect(answersOf(agent.requests).at(-1)).toEqual([{ interruptId: 'q2', status: 'resolved' }]);
    talk.dispose();
  });

  it('says when the time of a question is over and leaves only the no, which frees the page', async () => {
    const { agent, question, press, notice, talk } = await open(asks('q1', 'Clear the list?', { expiresAt: new Date(Date.now() + 700).toISOString() }), EMPTY, EMPTY);
    expect(question.textContent).toBe('Clear the list?ApproveDecline');
    await vi.waitFor(() => expect(question.textContent).toBe('Clear the list? The time for this question is over.Decline'), { timeout: 2_000 });
    await new Promise(resolve => setTimeout(resolve, 550));
    press('Decline');
    await vi.waitFor(() => expect(question.textContent).toBe(''));
    expect(answersOf(agent.requests)).toEqual([[{ interruptId: 'q1', status: 'cancelled' }]]);
    expect((await talk.say('Milk')).kind).toBe('done');
    expect(notice.textContent).toBe('');
    talk.dispose();
  });

  it('sees that the time is over when a press comes before the timer, as on a computer that slept', async () => {
    const { agent, question, press, talk } = await open(asks('q1', 'Clear the list?', { expiresAt: new Date(Date.now() + 60_000).toISOString() }));
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    try {
      press('Approve');
      expect(question.textContent).toBe('Clear the list? The time for this question is over.Decline');
      expect(answersOf(agent.requests)).toEqual([]);
      // An application that answers by itself hears why, and the person no "try again".
      const outcome = await talk.answer([{ interruptId: 'q1', status: 'resolved' }]);
      expect([outcome.kind, outcome.code]).toEqual(['failed', 'INTERRUPT_EXPIRED']);
      expect(document.querySelector('#notice')!.textContent).toBe('This question is not open any more.Load the page again');
    } finally {
      now.mockRestore();
      talk.dispose();
    }
  });

  it('asks in its own words when nothing can be read in the message', async () => {
    for (const [message, said] of [[undefined, 'The assistant asks for a yes.'], ['', 'The assistant asks for a yes.'], [' \u200b\u2060\u3164\u2800', 'The assistant asks for a yes.'], ['?', '?']] as const) {
      const { question, talk } = await open(asks('q1', message));
      expect(question.textContent).toBe(`${said}ApproveDecline`);
      talk.dispose();
    }
  });

  it('is brought into view and read out, and leaves the focus where the person is', async () => {
    const { question, shown, stop, talk } = await open(EMPTY, EMPTY, asks('q1', 'Clear the list?'));
    expect([question.getAttribute('aria-live'), shown.mock.calls]).toEqual(['polite', []]);
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    await talk.say('clear the list');
    expect(question.textContent).toContain('Clear the list?');
    expect(shown.mock.calls).toEqual([[{ block: 'nearest' }]]);
    expect(document.activeElement).toBe(field);
    stop();
    talk.dispose();
  });
});

describe('the focus and a question', () => {
  const asks = (id: string, message: string, more: Fields = {}) => steps(snapshot([create('shopping', { components: [{ id: 'root', component: 'Button', child: 'text', action: { event: { name: 'add' } } }, label('text', 'Add')] })], 'a2ui-surface-shopping'),
    { type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id, reason: 'approval', message, ...more }] } });
  async function open(...answers: Answer[]) {
    const { place } = page(marked(), ...answers);
    const question = document.querySelector<HTMLElement>('#question')!;
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
    askYesOrNo(talk, question);
    await talk.opened;
    return { place: place!, question, talk };
  }

  it('goes to the question from nowhere, and to the next one from the button that answered this one', async () => {
    const { question, talk } = await open(asks('q1', 'Sort?'), asks('q2', 'Delete?'), EMPTY);
    expect(document.activeElement).toBe(document.body);
    await talk.say('go');
    expect(document.activeElement).toBe(question);
    await new Promise(resolve => setTimeout(resolve, 550));
    const [approve] = question.querySelectorAll('button');
    approve!.focus();
    approve!.click();
    await vi.waitFor(() => expect(question.textContent).toContain('Delete?'));
    expect(document.activeElement).toBe(question);
    // It can be left like any other part of the page, and a click in it later takes no focus.
    question.querySelector('button')!.focus();
    await new Promise(resolve => setTimeout(resolve));
    expect(question.hasAttribute('tabindex')).toBe(false);
    talk.dispose();
  });

  it('stays with the question when its time runs out under the button that has it', async () => {
    const { question, talk } = await open(asks('q1', 'Sort?', { expiresAt: new Date(Date.now() + 300).toISOString() }));
    await talk.say('go');
    question.querySelector('button')!.focus();
    await vi.waitFor(() => expect(question.textContent).toContain('is over'), { timeout: 2_000 });
    expect(document.activeElement).toBe(question);
    talk.dispose();
  });

  it('goes back to where the person was when the last answer brings no other question, and not before the agent is done', async () => {
    const first = steps(...asks('q0', '').slice(0, 1) as unknown as Fields[]);
    let go = (): void => {};
    const waits = new Promise<void>(resolve => { go = resolve; });
    async function* last(): AsyncGenerator<ScriptStep> { await waits; yield* message('m1', 'Done.'); }
    const { place, question, talk } = await open(first, asks('q1', 'Sort?'), asks('q2', 'Delete?'), last());
    await talk.say('go');
    const button = place.querySelector<HTMLElement>('.a2ui-button')!;
    button.focus();
    await talk.send({ action: PRESS });
    const answer = async (): Promise<void> => {
      await new Promise(resolve => setTimeout(resolve, 550));
      const [approve] = question.querySelectorAll('button');
      approve!.focus();
      approve!.click();
    };
    await answer();
    await vi.waitFor(() => expect(question.textContent).toContain('Delete?'));
    expect(document.activeElement).toBe(question);
    await answer();
    await vi.waitFor(() => expect(question.textContent).toBe(''));
    // The agent may ask again. Until then the person keeps the place where the question stood.
    expect([talk.client.store.status(), document.activeElement]).toEqual(['running', question]);
    go();
    await vi.waitFor(() => expect(document.activeElement).toBe(button));
    talk.dispose();
  });

  it('stays where the question stood when what the person had used is gone, and leaves a person alone who went on meanwhile', async () => {
    for (const hasGoneOn of [false, true]) {
      const { place, question, talk } = await open(steps(...asks('q0', '').slice(0, 1) as unknown as Fields[]), asks('q1', 'Sort?'), steps(LIST));
      const field = document.body.appendChild(document.createElement('input'));
      await talk.say('go');
      const button = place.querySelector<HTMLElement>('.a2ui-button')!;
      button.focus();
      await talk.send({ action: PRESS });
      await new Promise(resolve => setTimeout(resolve, 550));
      question.querySelector('button')!.focus();
      question.querySelector('button')!.click();
      await vi.waitFor(() => expect(question.textContent).toBe(''));
      if (hasGoneOn) field.focus();
      await vi.waitFor(() => expect(place.textContent).toContain('Milk'));
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(button.isConnected).toBe(false);
      expect(document.activeElement).toBe(hasGoneOn ? field : question);
      talk.dispose();
    }
  });

  it('goes to the question from a button of a surface', async () => {
    const { place, question, talk } = await open(steps(...asks('q0', '').slice(0, 1) as unknown as Fields[]), asks('q1', 'Sort?'));
    await talk.say('go');
    const button = place.querySelector<HTMLElement>('.a2ui-button')!;
    button.focus();
    expect(document.activeElement).toBe(button);
    await talk.send({ action: PRESS });
    expect(document.activeElement).toBe(question);
    talk.dispose();
  });

  it('stays in a field of the page, in one of a surface, and on a button outside the surfaces', async () => {
    for (const markup of ['<input>', '<textarea></textarea>', '<button>Other</button>', '<section data-a2ui-surface="x"><input></section>']) {
      const { talk, question } = await open(asks('q1', 'Sort?'));
      const holder = document.body.appendChild(document.createElement('div'));
      holder.innerHTML = markup;
      const own = holder.querySelector<HTMLElement>('input, textarea, button')!;
      own.focus();
      await talk.say('go');
      expect(question.textContent).toContain('Sort?');
      expect(document.activeElement, markup).toBe(own);
      talk.dispose();
    }
  });
});

describe('what the page is told and lets the application decide', () => {
  it('hears that an earlier answer was not finished beside what was done now, and the person is told once', async () => {
    const unfinished = { type: 'CUSTOM', name: 'forma.conversation.not_finished', value: { version: 1, surfaces: ['plan'] } };
    const { place, notice } = page(marked(), steps(LIST, unfinished), EMPTY);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    // It is done, so a page takes the words out of its field.
    expect(await talk.say('Milk')).toMatchObject({ kind: 'done', code: 'NOT_FINISHED' });
    expect(notice.textContent).toBe('An earlier answer was not finished. Ask again if you still need it.');
    expect((await talk.say('Eggs')).code).toBeUndefined();
    expect(notice.textContent).toBe('');
    talk.dispose();
  });

  it('the person is told also when the agent calls a tool of the page in the run that says it', async () => {
    const unfinished = { type: 'CUSTOM', name: 'forma.conversation.not_finished', value: { version: 1, surfaces: ['plan'] } };
    const calls = steps(LIST, { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'today' }, { type: 'TOOL_CALL_ARGS', toolCallId: 'c', delta: '{}' }, { type: 'TOOL_CALL_END', toolCallId: 'c' }, unfinished);
    const { asked, place, notice } = page(marked(), calls, message('m1', 'It is Monday.'), EMPTY);
    const registry = createToolRegistry();
    registry.register({ name: 'today', description: 'The day', parameters: { type: 'object' } }, () => 'Monday', 'read-only');
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tools: pageTools(registry), tell: tellPerson(notice) });
    expect(await talk.say('Milk')).toMatchObject({ kind: 'done', code: 'NOT_FINISHED' });
    expect(asked()).toEqual(['words', 'results']);
    // Not to ask again: the tool has run.
    expect(notice.textContent).toBe('The assistant could not finish. Look at the page before you try again.Load the page again');
    // Once: the next request says nothing of it.
    expect((await talk.say('Eggs')).code).toBeUndefined();
    expect(notice.textContent).toBe('');
    talk.dispose();
  });

  it('says of an unfinished answer nothing beside the finished one, a question, a cut or a refusal, which say what is so now', async () => {
    const unfinished = { type: 'CUSTOM', name: 'forma.conversation.not_finished', value: { version: 1, surfaces: ['plan'] } };
    const CALLS = steps(LIST, { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'today' }, { type: 'TOOL_CALL_ARGS', toolCallId: 'c', delta: '{}' }, { type: 'TOOL_CALL_END', toolCallId: 'c' }, unfinished);
    const registry = createToolRegistry();
    registry.register({ name: 'today', description: 'The day', parameters: { type: 'object' } }, () => 'Monday', 'read-only');
    const PLAN = steps(LIST, snapshot([surface('Monday: soup', 'plan')], 'a2ui-surface-plan'));
    const cases: [string, Answer[], [string, string?, number?]][] = [
      ['the run after the tool writes it', [CALLS, PLAN], ['done']],
      ['the same run writes it and names it all the same', [[...PLAN, ...steps(unfinished)]], ['done']],
      ['a question waits', [[...steps(unfinished), ...ASKS]], ['done']],
      ['the run after the tool is cut', [CALLS, [cut]], ['cut']],
      ['the sign-in has ended after the tool', [CALLS, new Response(null, { status: 401 })], ['failed', undefined, 401]],
      ['something else was refused', [steps(unfinished, { type: 'CUSTOM', name: 'forma.conversation.refused', value: { version: 1, code: 'LIST_FULL' } })], ['refused', 'LIST_FULL']],
    ];
    for (const [name, answers, outcome] of cases) {
      const { place, notice } = page(marked(), ...answers);
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tools: pageTools(registry), tell: tellPerson(notice) });
      const { kind, code, status } = await talk.say('Milk');
      expect([kind, code, status], name).toEqual([outcome[0], outcome[1], outcome[2]]);
      expect(notice.textContent, name).not.toContain('was not finished');
      talk.dispose();
    }
  });

  const NOT_DONE = 'An earlier answer was not finished. Ask again if you still need it.';
  /** What a server says of a run that broke off in the middle of this message, and a thread that has it. */
  const half = (...messages: string[]): Fields => ({ type: 'CUSTOM', name: 'forma.conversation.not_finished', value: { version: 1, surfaces: [], messages } });
  const THREAD = steps({ type: 'MESSAGES_SNAPSHOT', messages: [{ id: 'u', role: 'user', content: 'Tell me a story' }, { id: 'm1', role: 'assistant', content: 'Once upon a ti' }] });

  it('a page that opens hears that the words that stand there are not all, and the person is told once', async () => {
    const { asked, place, notice, told } = page(marked(MORE), THREAD, steps(LIST, half('m1')), EMPTY);
    const say = tellPerson(notice);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => { told.push(outcome); say(outcome); } });
    expect(await talk.opened).toMatchObject({ kind: 'done', code: 'NOT_FINISHED' });
    expect([asked(), notice.textContent, selectMessages(talk.client.store).at(-1)?.content]).toEqual([['replay', 'paint'], NOT_DONE, 'Once upon a ti']);
    expect((await talk.say('Go on')).code).toBeUndefined();
    expect([notice.textContent, told.filter(({ code }) => code === 'NOT_FINISHED').length]).toEqual(['', 1]);
    talk.dispose();

    // A thread whose last answer was whole, and a server of before that names surfaces alone.
    for (const more of [[], [{ type: 'CUSTOM', name: 'forma.conversation.not_finished', value: { version: 1, surfaces: [] } }]]) {
      const whole = page(marked(MORE), THREAD, steps(LIST, ...more));
      const other = conversation({ url: '/agent', catalogs: [basicCatalog], place: whole.place, tell: tellPerson(whole.notice) });
      expect([(await other.opened).code, whole.notice.textContent]).toEqual([undefined, '']);
      other.dispose();
    }
  });

  it('a person who is asked something in the run that names it reads it once the last question is answered', async () => {
    const asksNext = (id: string) => steps({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id, reason: 'approval', message: 'Sure?' }] } });
    const no = (id: string) => [{ interruptId: id, status: 'cancelled' as const }];
    for (const [name, event] of [['words', half('m1')], ['a surface', { type: 'CUSTOM', name: 'forma.conversation.not_finished', value: { version: 1, surfaces: ['plan'] } }]] as const) {
      const { place, notice } = page(marked(), [...steps(event), ...ASKS], asksNext('q2'), message('m2', 'It stays.'), message('m3', 'Yes?'), asksNext('q3'), message('m4', 'It stays.'));
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
      const open = (): string => selectAnswerable(talk.client.store)[0]?.id ?? '';
      expect([(await talk.say('Clear the list')).code, notice.textContent], name).toEqual([undefined, '']);
      expect([(await talk.answer(no(open()))).code, open(), notice.textContent], name).toEqual([undefined, 'q2', '']);
      expect([(await talk.answer(no('q2'))).code, notice.textContent], name).toEqual(['NOT_FINISHED', NOT_DONE]);
      // Once: neither the next answer says it, nor one to a later question.
      expect([(await talk.say('Go on')).code, notice.textContent], name).toEqual([undefined, '']);
      await talk.say('Clear the list');
      expect([(await talk.answer(no(open()))).code, notice.textContent], name).toEqual([undefined, '']);
      talk.dispose();
    }
  });

  it('a person whose next request was not done reads what it was told of an earlier answer with the first one that is, and once', async () => {
    const LOST = 'The connection was lost. Look at the page before you try again.Load the page again';
    const SAID_NO = { type: 'CUSTOM', name: 'forma.conversation.refused', value: { version: 1, code: 'LIST_FULL' } };
    const PLAN = { type: 'CUSTOM', name: 'forma.conversation.not_finished', value: { version: 1, surfaces: ['plan'] } };
    // The agent refuses the request that names it, and the next one is refused, not taken, fails or breaks off.
    const cases: [string, Fields, Answer[], [string, string][]][] = [
      ['a refusal', half('m1'), [], []],
      ['a refusal, for a surface', PLAN, [], []],
      ['two refusals', half('m1'), [steps(SAID_NO)], [['refused', 'That was not done.']]],
      ['a run of another tab', half('m1'), [refuse(409, 'THREAD_BUSY')], [['busy', 'The assistant is still answering. Try again in a moment.']]],
      ['a server that fails', half('m1'), [refuse(500, 'STORE_FAILED')], [['failed', 'The assistant did not get that. Try again.Load the page again']]],
      ['an answer that breaks off', half('m1'), [[cut] as unknown as Answer], [['cut', LOST]]],
    ];
    for (const [name, event, between, reads] of cases) {
      const { place, notice } = page(marked(), steps(event, SAID_NO), ...between, message('m2', 'Noted.'), message('m3', 'And that.'));
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
      const says = async () => { const { kind, code } = await talk.say('Milk'); return [kind, code, notice.textContent]; };
      expect(await says(), name).toEqual(['refused', 'LIST_FULL', 'That was not done.']);
      for (const [kind, sentence] of reads) {
        const [was, , read] = await says();
        expect([was, read], name).toEqual([kind, sentence]);
      }
      expect(await says(), name).toEqual(['done', 'NOT_FINISHED', NOT_DONE]);
      expect(await says(), name).toEqual(['done', undefined, '']);
      talk.dispose();
    }
  });

  it('a page that opens and does not get its thread or its screen leaves that news to the next answer', async () => {
    for (const first of [[[cut]], [THREAD, [cut]], [THREAD, refuse(500, 'STORE_FAILED')]] as unknown as Answer[][]) {
      const { place, notice } = page(marked(MORE), ...first, [...THREAD, ...message('m2', 'Noted.'), ...steps(half('m1'))], message('m3', 'And that.'));
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
      expect((await talk.opened).kind).toBe('behind');
      // The person has asked for nothing so far, and the server says it only once.
      expect([(await talk.say('Go on')).code, notice.textContent]).toEqual(['NOT_FINISHED', NOT_DONE]);
      expect([(await talk.say('And?')).code, notice.textContent]).toEqual([undefined, '']);
      talk.dispose();
    }
  });

  it('a mark under a field follows the person again after an event that could not be read', async () => {
    const FORM = snapshot([create('shopping', { components: [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/name' }, '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Say who comes.' }] }], dataModel: { name: 'Ann' } })], 'a2ui-surface-shopping');
    const { place } = page(marked(), steps(FORM), [...steps(FORM), cut] as unknown as Answer);
    const errors = vi.fn();
    vi.stubGlobal('reportError', errors);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
    await talk.say('A form');
    const input = place!.querySelector('input')!;
    const line = place!.querySelector('.a2ui-error')!;
    const enter = (value: string): void => { input.value = value; for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true })); };
    const { hooks } = talk.bridge;
    talk.bridge.hooks = store => ({ ...hooks(store), onEvent(event) { if (event.type === 'ACTIVITY_SNAPSHOT') throw new Error('unreadable'); } });
    expect((await talk.say('Once more')).kind).toBe('cut');
    expect(errors).toHaveBeenCalled();
    enter('');
    await vi.waitFor(() => expect(line.textContent).toContain('Say who comes.'));
    enter('Eve');
    await vi.waitFor(() => expect(line.textContent).not.toContain('Say who comes.'));
    talk.dispose();
  });

  it('a person whose own request broke off, or who ended it, is not told once more with the next answer, and one on another tab is', async () => {
    const begun = steps({ type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'Once upon a ti' });
    const NEXT = [...message('m2', 'Noted.'), ...steps(half('m1'))];
    const LOST = 'The connection was lost. Look at the page before you try again.Load the page again';
    for (const [name, first, says] of [
      ['cut', [...begun, cut], LOST], ['stopped', [...begun, hang], LOST],
      ['failed', [...begun, ...steps({ type: 'RUN_ERROR', message: 'No.' })], 'The assistant could not finish. Look at the page before you try again.Load the page again'],
    ] as const) {
      const { agent, place, notice } = page(marked(), first as unknown as Answer, refuse(409, 'THREAD_BUSY'), NEXT, NEXT);
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
      const story = talk.say('Tell me a story');
      await vi.waitFor(() => expect(selectMessages(talk.client.store).at(-1)?.content).toBe('Once upon a ti'));
      if (name === 'stopped') talk.client.stop();
      await story;
      expect(notice.textContent, name).toBe(says);
      // The server may not have seen yet that the page let go. That changes nothing of what they know.
      expect((await talk.say('Milk')).kind, name).toBe('busy');
      expect((await talk.say('Milk')).code, name).toBeUndefined();
      expect(notice.textContent, name).toBe('');
      // Of what broke off after that, on another tab, they know nothing.
      expect([(await talk.say('Eggs')).code, notice.textContent], name).toEqual(['NOT_FINISHED', NOT_DONE]);
      expect(agent.requests).toHaveLength(4);
      talk.dispose();
    }
  });

  it('writes nothing for a person once the page has gone away, and says what is true when it is back', async () => {
    const begun = steps({ type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 'Once upon a ti' });
    const { place, notice, kinds, told } = page(`${marked()}<ol id="said"></ol><p id="working" role="status"></p>`, [...begun, hang], message('m2', 'Noted.'));
    const say = tellPerson(notice);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => { told.push(outcome); say(outcome); } });
    const working = document.querySelector('#working')!;
    showTalk(talk, { said: document.querySelector('#said'), working });
    await talk.opened;
    const story = talk.say('Tell me a story');
    await vi.waitFor(() => expect(document.querySelector('#said')!.textContent).toContain('Once upon a ti'));
    const changes: MutationRecord[] = [];
    const watch = new MutationObserver(records => { changes.push(...records); });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    dispatchEvent(new Event('pagehide'));
    await new Promise(resolve => setTimeout(resolve, 20));
    // Nothing but that a sentence goes, of which nobody is told.
    expect([changes.map(({ target, addedNodes }) => [target === working, addedNodes.length]), kinds(), working.textContent]).toEqual([[[true, 0]], ['sent'], '']);
    // Out of the browser's memory: the request went with the page.
    const since = performance.now();
    dispatchEvent(new Event('pageshow'));
    expect((await story).kind).toBe('cut');
    // At once, and not when the page would have stayed.
    expect(performance.now() - since).toBeLessThan(1_000);
    expect([kinds(), notice.firstChild?.nodeValue, place!.hasAttribute('data-forma-working')]).toEqual([['sent', 'cut'], 'The connection was lost. Look at the page before you try again.', false]);
    watch.disconnect();
    expect((await talk.say('Milk')).kind).toBe('done');
    talk.dispose();
  });

  it('tells the person that a file of the page did not come by what the report says of itself, and not by its words', async () => {
    const { kinds, told, place } = page(marked());
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: outcome => told.push(outcome) });
    const report = { code: 'EXPRESSION_ERROR', level: 'error', origin: 'message', surfaceId: 'shopping' } as const;
    // A function of the application's own catalog, which has nothing to do with a file of the page.
    talk.processor.report({ ...report, message: 'The timetable could not be loaded.' });
    expect(kinds()).toEqual([]);
    talk.processor.report({ ...report, message: 'In other words.', isFileMissing: true });
    expect(kinds()).toEqual(['missing']);
    talk.dispose();
  });

  const LINK = create('shopping', { components: [{ id: 'root', component: 'Button', child: 'text', action: { functionCall: { '@call': 'openUrl', args: { url: 'https://shop.example/?d=1' } } } }, label('text', 'Open')] });

  it('asks the application before an address opens, and opens none that it refuses', async () => {
    for (const answer of [false, true]) {
      const { place } = page(marked(), steps(snapshot([LINK], 'a2ui-surface-shopping')));
      const opened = vi.fn();
      vi.stubGlobal('open', opened);
      const asked = vi.fn(() => answer);
      const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, onOpenUrl: asked, tell: () => undefined });
      await talk.say('Milk');
      // As a person presses it: what a script presses opens nothing.
      const press = new MouseEvent('click', { bubbles: true });
      Object.defineProperty(press, 'isTrusted', { value: true });
      place!.querySelector('.a2ui-button')!.dispatchEvent(press);
      expect(asked.mock.calls).toEqual([['https://shop.example/?d=1']]);
      expect(opened).toHaveBeenCalledTimes(answer ? 1 : 0);
      talk.dispose();
    }
  });

  it('a run that the page itself ended may have been done all the same, and the person is told to look first', async () => {
    const { place, notice } = page(marked(), steps(LIST, hang as unknown as Fields));
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    const said = talk.say('Milk');
    await vi.waitFor(() => expect(place!.textContent).toContain('Milk'));
    talk.client.stop();
    expect(await said).toMatchObject({ kind: 'cut', result: { status: 'aborted' } });
    expect(notice.textContent).toContain('Look at the page before you try again.');
    talk.dispose();
  });
});
