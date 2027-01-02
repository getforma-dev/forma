// What a person sees and reads while a request of the page is on its way, and when it could not leave the page: the
// mark that `conversation` puts on its place (`data-forma-working`), and the sentence of `tellPerson` without a network.
// The look of the mark is the stylesheet's: packages/a2ui/e2e/working.spec.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createToolRegistry } from '../../../ag-ui/src/index.js';
import { cut, refuse, scriptAgent, type Answer, type ScriptStep } from '../../../ag-ui/src/testing.js';
import { createBasicCatalog } from '../../src/basic.js';
import { conversation, pageTools, tellPerson, type Outcome } from '../../src/conversation.js';
import { snapshot, surface, type Fields } from '../bridge/support.js';

const basicCatalog = createBasicCatalog();
const steps = (...events: Fields[]): ScriptStep[] => events as unknown as ScriptStep[];
const EMPTY: ScriptStep[] = [];
const LIST = snapshot([surface('Milk', 'shopping')], 'a2ui-surface-shopping');
/** A place as a server leaves it that drew no surface. `more` says that the thread has more than the document shows. */
const marked = (more = ''): string => `<main><div data-forma-place="list"><template data-forma-thread="shopping.1f" data-label="Assistant"${more}></template></div><p id="notice" role="status"></p></main>`;
const PRESS = { name: 'add', surfaceId: 'shopping', sourceComponentId: 'add', timestamp: '2026-12-25T10:00:00Z', context: { name: 'Eggs' } };

/** A page whose agent is the script. `marks` is every change of the mark on its place, in order. */
function page(markup: string, ...answers: Answer[]) {
  document.body.innerHTML = markup;
  const agent = scriptAgent(...answers);
  vi.stubGlobal('fetch', agent.fetch);
  const place = document.querySelector<HTMLElement>('[data-forma-place="list"]')!;
  const marks: boolean[] = [];
  const isMarked = (): boolean => place.hasAttribute('data-forma-working');
  const set = place.setAttribute.bind(place);
  const remove = place.removeAttribute.bind(place);
  place.setAttribute = (name, value) => { set(name, value); if (name === 'data-forma-working') marks.push(true); };
  place.removeAttribute = name => { const had = place.hasAttribute(name); remove(name); if (name === 'data-forma-working' && had) marks.push(false); };
  return { agent, place, marks, isMarked, notice: document.querySelector('#notice')! };
}
/** An answer that comes when the test says so. */
function held(events: ScriptStep[] = EMPTY): { answer: Answer; go(): void } {
  let go = (): void => {};
  const waits = new Promise<void>(resolve => { go = resolve; });
  return { answer: async function* () { await waits; yield* events; }, go: () => go() };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); document.body.innerHTML = ''; });

describe('the mark on the place while a request of the page is on its way', () => {
  it('is there from a press, a sentence and an answer until the agent is done, and gone before the application is asked again', async () => {
    const [press, words] = [held(steps(LIST)), held()];
    const { place, marks, isMarked } = page(marked(), press.answer, words.answer);
    const told: boolean[] = [];
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => told.push(isMarked()) });
    await talk.opened;
    expect([isMarked(), marks]).toEqual([false, []]);

    const sent = talk.send({ action: PRESS });
    expect(isMarked()).toBe(true);
    // The mark is the attribute alone. A screen reader may leave out what is under `aria-busy`.
    expect(place.getAttributeNames().filter(name => name !== 'data-forma-place')).toEqual(['data-forma-working']);
    press.go();
    expect((await sent).kind).toBe('done');
    expect([isMarked(), place.textContent]).toEqual([false, 'AssistantMilk']);

    const said = talk.say('Eggs');
    expect(isMarked()).toBe(true);
    words.go();
    await said;
    expect([isMarked(), marks]).toEqual([false, [true, false, true, false]]);
    talk.dispose();
  });

  it('stays through the rounds of the tools that the page runs, also while a person is asked whether one may run', async () => {
    const call = steps({ type: 'TOOL_CALL_START', toolCallId: 'c1', toolCallName: 'book' }, { type: 'TOOL_CALL_ARGS', toolCallId: 'c1', delta: '{}' }, { type: 'TOOL_CALL_END', toolCallId: 'c1' });
    const results = held();
    const { agent, place, marks, isMarked } = page(marked(), call, results.answer);
    let allow: (yes: boolean) => void = () => undefined;
    const during: boolean[] = [];
    const registry = createToolRegistry({ consent: () => new Promise<boolean>(resolve => { allow = resolve; }) });
    registry.register({ name: 'book', description: 'Books.', parameters: { type: 'object', properties: {} } }, () => { during.push(isMarked()); return 'booked'; }, 'side-effects');
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tools: pageTools(registry), tell: () => undefined });
    const said = talk.say('A seat, please');
    await vi.waitFor(() => expect(agent.requests).toHaveLength(1));
    await vi.waitFor(() => expect(agent.open).toBe(0));
    expect(isMarked()).toBe(true);
    allow(true);
    // And while the results are on their way back to the agent.
    await vi.waitFor(() => expect(agent.requests).toHaveLength(2));
    expect([isMarked(), marks]).toEqual([true, [true]]);
    results.go();
    expect((await said).kind).toBe('done');
    expect([agent.requests.length, during, marks]).toEqual([2, [true], [true, false]]);
    talk.dispose();
  });

  it('goes after a request that failed, an answer that broke off, and when the page lets go of everything', async () => {
    const open = held();
    const { place, marks, isMarked } = page(marked(), refuse(500, 'REPLY_FAILED'), [...steps({ type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant' }), cut], open.answer);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: () => undefined });
    expect((await talk.say('Milk')).kind).toBe('failed');
    expect(isMarked()).toBe(false);
    expect((await talk.say('Milk')).kind).toBe('cut');
    expect([isMarked(), marks]).toEqual([false, [true, false, true, false]]);
    const last = talk.say('Milk');
    expect(isMarked()).toBe(true);
    talk.dispose();
    expect(isMarked()).toBe(false);
    open.go();
    await last;
    expect([isMarked(), marks]).toEqual([false, [true, false, true, false, true, false]]);
  });

  it('is not there while the page opens and waits for a run of another page, nor for what was not sent', async () => {
    vi.useFakeTimers();
    const busy = (): Response => new Response(JSON.stringify({ error: 'A run is open.', code: 'THREAD_BUSY' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    const press = held();
    const { place, marks, isMarked } = page(marked(' data-more'), busy(), busy(), steps(LIST), EMPTY, press.answer);
    const kinds: string[] = [];
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: ({ kind }) => kinds.push(kind) });
    // While it opens the door is shut: the press is told, and nothing is marked.
    expect((await talk.send({ action: PRESS })).kind).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await talk.opened).kind).toBe('done');
    expect([kinds, marks]).toEqual([['waiting', 'waiting', 'waiting', 'done'], []]);

    const first = talk.send({ action: PRESS });
    expect((await talk.say('Eggs')).kind).toBe('busy');
    expect(isMarked()).toBe(true);
    press.go();
    await first;
    expect(marks).toEqual([true, false]);
    talk.dispose();
  });
});

describe('the sentence about the last request', () => {
  it('goes with its button when the next one goes out, and not only when that is answered', async () => {
    const next = held();
    const { place, notice, isMarked } = page(marked(), refuse(500, 'REPLY_FAILED'), next.answer);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    await talk.say('Milk');
    expect([notice.firstChild?.nodeValue, notice.querySelector('button')?.textContent]).toEqual(['The assistant did not get that. Try again.', 'Load the page again']);
    const said = talk.say('Milk');
    expect([isMarked(), notice.childNodes.length]).toEqual([true, 0]);
    next.go();
    expect((await said).kind).toBe('done');
    talk.dispose();
  });
});

describe('a person without a network', () => {
  const lost = (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'));
  const online = (is: boolean): void => { vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(is); };

  it('reads that there is none and that what they typed is still here, and is offered no button that would load the page', async () => {
    const { place, notice } = page(marked());
    vi.stubGlobal('fetch', lost);
    online(false);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    const outcome = await talk.say('Milk');
    expect([outcome.kind, outcome.code, outcome.status]).toEqual(['failed', undefined, undefined]);
    expect([notice.textContent, notice.querySelector('button')]).toEqual(['There is no network connection. What you typed is still here.', null]);
    expect(place.hasAttribute('data-forma-working')).toBe(false);

    // The sentence is the page's to choose, as every other one.
    const own = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice, { offline: 'Kein Netz. Ihre Eingabe ist noch da.' }) });
    await own.say('Milk');
    expect(notice.textContent).toBe('Kein Netz. Ihre Eingabe ist noch da.');
    talk.dispose();
    own.dispose();
  });

  it('is not told that nothing was sent when the agent had begun and the page could not read the rest', async () => {
    // The agent has done something, and then sends what no page can read.
    const { place, notice } = page(marked(), [{ type: 'RUN_STARTED', threadId: 'list.1f', runId: 'r' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'nobody', delta: 'x' }]);
    online(false);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    const { kind, result } = await talk.say('Book a table');
    expect([kind, result?.status, result?.failure?.kind]).toEqual(['failed', 'rejected', 'protocol']);
    expect([notice.textContent, notice.querySelector('button')]).toEqual(['The assistant could not finish. Look at the page before you try again.', null]);
    talk.dispose();
  });

  it('with a browser that says it has a network, reads that the agent did not get it, and is offered no button: no server answered, and loading the page would lose what was typed', async () => {
    const { place, notice } = page(marked());
    vi.stubGlobal('fetch', lost);
    online(true);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell: tellPerson(notice) });
    const { kind, status } = await talk.say('Milk');
    expect([kind, status]).toEqual(['failed', undefined]);
    expect([notice.textContent, notice.querySelector('button')]).toEqual(['The assistant did not get that. Try again.', null]);
    talk.dispose();
    // A server that answered is there, also with an error: the page can be loaded from it.
    tellPerson(notice)({ kind: 'failed', status: 503 });
    expect([notice.firstChild?.nodeValue, notice.querySelector('button')?.textContent]).toEqual(['The assistant did not get that. Try again.', 'Load the page again']);
  });

  it('is offered no button that would load the page after anything else either, and is again when the network is back', () => {
    const notice = document.body.appendChild(document.createElement('p'));
    const say = tellPerson(notice);
    const offered = (): number => ([
      { kind: 'cut' }, { kind: 'behind' }, { kind: 'missing' }, { kind: 'failed', status: 503 }, { kind: 'failed', status: 403 },
      { kind: 'failed', code: 'THREAD_NOT_YOURS' }, { kind: 'failed', code: 'REPLY_FAILED', result: { status: 'failed' } },
    ] as Outcome[]).filter(outcome => {
      say(outcome);
      expect(notice.textContent).not.toBe('');
      return notice.querySelector('button') !== null;
    }).length;
    online(false);
    expect(offered()).toBe(0);
    online(true);
    expect(offered()).toBe(7);
  });

  it('is told of nothing else by that word: an answer of the server, a run that stopped, and a code of the agent keep their sentences', async () => {
    const say = tellPerson(document.body.appendChild(document.createElement('p')));
    const notice = document.body.lastElementChild!;
    online(false);
    const sentences = ([
      [{ kind: 'failed', status: 503 }, 'The assistant did not get that. Try again.'],
      [{ kind: 'failed', status: 403 }, 'That cannot be done from this page right now.'],
      [{ kind: 'failed', code: 'REPLY_FAILED', result: { status: 'failed' } }, 'The assistant could not finish. Look at the page before you try again.'],
      [{ kind: 'failed', code: 'TOOL_ROUNDS', afterTool: true }, 'The assistant could not finish. Look at the page before you try again.'],
      [{ kind: 'failed', afterTool: true }, 'The assistant could not finish. Look at the page before you try again.'],
      [{ kind: 'cut' }, 'The connection was lost. Look at the page before you try again.'],
      [{ kind: 'busy' }, 'The assistant is still answering. Try again in a moment.'],
      [{ kind: 'failed' }, 'There is no network connection. What you typed is still here.'],
    ] as [Outcome, string][]).map(([outcome, expected]) => { say(outcome); return [notice.firstChild?.nodeValue, expected]; });
    for (const [said, expected] of sentences) expect(said).toBe(expected);
  });
});
