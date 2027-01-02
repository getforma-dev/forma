// A page that opens asks twice: for its thread, and then for its screen. Whatever stands in the way of either, the page
// gets its screen without anybody doing anything, or the person reads what is true, with the button that loads the page
// again. The same with a real server and two tabs: e2e/agent-ui/served.test.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cut, hang, refuse, scriptAgent, type Answer, type ScriptStep } from '../../../ag-ui/src/testing.js';
import { createBasicCatalog } from '../../src/basic.js';
import { conversation, tellPerson, type Outcome } from '../../src/conversation.js';
import { create, snapshot, surface, type Fields } from '../bridge/support.js';

const basicCatalog = createBasicCatalog();
const EMPTY: ScriptStep[] = [];
const steps = (...events: Fields[]): ScriptStep[] => events as unknown as ScriptStep[];
const LIST = steps(snapshot([surface('Milk', 'shopping')], 'a2ui-surface-shopping'));
/** A screen with two fields that a person types into, and that says again that they are empty. */
const DRAFT = steps(snapshot([create('shopping', { components: [{ id: 'root', component: 'Column', children: ['what', 'how'] }, ...['what', 'how'].map(id => ({ id, component: 'TextField', label: id, value: { '@path': `/${id}` } }))], dataModel: { what: '', how: '' } })], 'a2ui-surface-shopping'));
const WAITING = 'One moment. This page is not ready yet.';
const BEHIND = 'This may not be everything. Load the page again to see all of it.';
const PRESS = { name: 'add', surfaceId: 'shopping', sourceComponentId: 'add', timestamp: '2026-12-25T10:00:00Z', context: {} };

const busy = (): Response => refuse(409, 'THREAD_BUSY');
const changed = (): Response => refuse(409, 'THREAD_CHANGED');
/** Too many requests, with what the server names as the time to wait. */
const resting = (after: string) => (): Response => new Response(JSON.stringify({ error: 'Not now.', code: 'TOO_MANY_REQUESTS' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': after } });

const open: { dispose(): void }[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const talk of open.splice(0)) talk.dispose(); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

/** A page whose thread has more than its document, and an agent that is the script. `asked` is each request: what it was for, and how long after the one before it went out. `most` is how many were ever open at once. */
function page(...answers: Answer[]) {
  document.body.innerHTML = '<main><div data-forma-place="list"><template data-forma-thread="shopping.1f" data-more></template></div><p id="notice" role="status"></p><input id="words"></main>';
  const agent = scriptAgent(...answers);
  const asked: [what: string, after: number][] = [];
  let last = Date.now();
  let most = 0;
  const notice = document.querySelector('#notice')!;
  const told: Outcome[] = [];
  const say = tellPerson(notice);
  const talk = conversation({
    url: '/agent', catalogs: [basicCatalog], place: document.querySelector('[data-forma-place]'),
    fetch(url, init) {
      const { forwardedProps: { forma, a2uiAction }, messages } = JSON.parse(String(init?.body)) as { forwardedProps: { forma: Fields; a2uiAction?: unknown }; messages: unknown[] };
      asked.push([forma.replay ? 'replay' : forma.paint ? 'paint' : a2uiAction ? 'press' : `words ${messages.length}`, Date.now() - last]);
      last = Date.now();
      // Those whose answer has not ended, and this one.
      most = Math.max(most, agent.open + 1);
      return agent.fetch(url, init);
    },
    tell(outcome) { told.push(outcome); say(outcome); },
  });
  open.push(talk);
  return { agent, talk, asked, told, notice, most: () => most, kinds: () => told.map(({ kind }) => kind), shown: () => document.querySelector('[data-a2ui-surface="shopping"]')?.textContent ?? '' };
}

describe('either of the two requests', () => {
  it('goes out again while another run is open, 200 milliseconds later and then twice as long each time, at most five seconds', async () => {
    for (const code of ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS']) {
      const no = (): Response => refuse(409, code);
      const first = page(no, no, EMPTY, LIST);
      await vi.advanceTimersByTimeAsync(600);
      expect([await first.talk.opened, first.asked, first.kinds()], code).toMatchObject([{ kind: 'done' }, [['replay', 0], ['replay', 200], ['replay', 400], ['paint', 0]], ['waiting', 'waiting', 'done']]);

      const second = page(EMPTY, no, no, no, no, no, no, no, LIST);
      await vi.advanceTimersByTimeAsync(200);
      expect([second.notice.textContent, second.notice.querySelector('button')], code).toEqual([WAITING, null]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect([await second.talk.opened, second.shown(), second.notice.textContent], code).toMatchObject([{ kind: 'done' }, expect.stringContaining('Milk'), '']);
      expect(second.asked, code).toEqual([['replay', 0], ['paint', 0], ...[200, 400, 800, 1_600, 3_200, 5_000, 5_000].map(after => ['paint', after])]);
      expect([first.most(), second.most()]).toEqual([1, 1]);
      for (const { talk } of [first, second]) talk.dispose();
    }
  });

  it('has no end to its wait while the other run is open', async () => {
    const { agent, talk, asked, kinds } = page(EMPTY, ...Array.from({ length: 400 }, () => busy), LIST);
    await vi.advanceTimersByTimeAsync(1_800_000);
    expect(new Set(kinds())).toEqual(new Set(['waiting']));
    expect(asked.length).toBeGreaterThan(360);
    await vi.advanceTimersByTimeAsync(600_000);
    expect((await talk.opened).kind).toBe('done');
    expect(agent.requests).toHaveLength(402);
  });

  it('waits as long as the server says, up to thirty seconds, and never shorter than by itself', async () => {
    for (const [after, wait] of [['2', 2_000], ['30', 30_000], ['600', 30_000], ['0', 200], ['soon', 200], ['-5', 200]] as const) {
      const first = page(resting(after), EMPTY, LIST);
      await vi.advanceTimersByTimeAsync(60_000);
      expect([(await first.talk.opened).kind, first.asked], after).toEqual(['done', [['replay', 0], ['replay', wait], ['paint', 0]]]);
      first.talk.dispose();
      const second = page(EMPTY, resting(after), LIST);
      await vi.advanceTimersByTimeAsync(60_000);
      expect([(await second.talk.opened).kind, second.asked], after).toEqual(['done', [['replay', 0], ['paint', 0], ['paint', wait]]]);
      second.talk.dispose();
    }
  });

  it('ends its wait with the conversation, and nothing goes out after that', async () => {
    for (const answers of [[busy, busy], [EMPTY, busy, busy], [EMPTY, changed, EMPTY], [EMPTY, resting('20'), LIST]]) {
      const { talk, asked, kinds } = page(...answers);
      await vi.advanceTimersByTimeAsync(100);
      expect(kinds()).toEqual(['waiting']);
      const before = asked.length;
      let hasSettled = false;
      void talk.opened.then(() => { hasSettled = true; });
      talk.dispose();
      await vi.advanceTimersByTimeAsync(0);
      expect(hasSettled).toBe(true);
      await vi.advanceTimersByTimeAsync(120_000);
      expect([asked.length, kinds()]).toEqual([before, ['waiting']]);
    }
  });
});

describe('a thread that somebody wrote to between the two', () => {
  it('is asked for again from the start, and the page gets its screen', async () => {
    for (const count of [1, 4]) {
      const { talk, asked, notice, shown, most } = page(...Array.from({ length: count }, () => [EMPTY, changed]).flat(), EMPTY, LIST);
      await vi.advanceTimersByTimeAsync(3_000);
      expect([(await talk.opened).kind, shown(), notice.textContent]).toEqual(['done', expect.stringContaining('Milk'), '']);
      expect(asked).toEqual([['replay', 0], ['paint', 0], ...[200, 400, 800, 1_600].slice(0, count).flatMap(after => [['replay', after], ['paint', 0]])]);
      expect(most()).toBe(1);
      talk.dispose();
    }
    // At the first of the two it is the same.
    const first = page(changed, EMPTY, LIST);
    await vi.advanceTimersByTimeAsync(3_000);
    expect([(await first.talk.opened).kind, first.asked]).toEqual(['done', [['replay', 0], ['replay', 200], ['paint', 0]]]);
  });

  it('and changes the fifth time too, is told with the button that loads the page again, and the page can be used', async () => {
    const { agent, talk, asked, notice, kinds } = page(...Array.from({ length: 5 }, () => [EMPTY, changed]).flat(), LIST, LIST);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(await talk.opened).toMatchObject({ kind: 'behind', code: 'THREAD_CHANGED', status: 409 });
    expect([notice.firstChild?.textContent, notice.querySelector('button')?.textContent]).toEqual([BEHIND, 'Load the page again']);
    expect(kinds()).toEqual(['waiting', 'waiting', 'waiting', 'waiting', 'behind']);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(asked).toHaveLength(10);
    // The door is open: what the person says goes out, and the page is sent what it missed.
    expect((await talk.say('Eggs')).kind).toBe('done');
    expect(agent.requests).toHaveLength(11);
  });
});

it('a surface that an earlier run left half is reported once for each run that ends, and a refused request for the screen adds no report', async () => {
  const half = create('half', { components: [{ id: 'root', component: 'Column', children: ['never'] }] });
  for (const no of [busy, resting('0'), changed]) {
    const thread = [...LIST, ...steps(snapshot([half], 'half'))];
    const { agent, talk, notice } = page(thread, no, ...(no === changed ? [EMPTY] : [no, no, no]), LIST);
    const reports: string[] = [];
    talk.processor.onReport(({ code, level, surfaceId }) => { reports.push(`${level} ${code} ${surfaceId}`); });
    await vi.advanceTimersByTimeAsync(10_000);
    expect([(await talk.opened).kind, notice.textContent]).toEqual(['done', '']);
    const carried = agent.requests.map(({ forwardedProps }) => ((forwardedProps as { forma: { a2ui: { messages?: unknown[] } } }).forma.a2ui.messages ?? []).length);
    // One for each run that came to its end, the last one included. A refusal is no run, and adds none.
    const runs = no === changed ? 3 : 2;
    expect([reports, carried]).toEqual([Array.from({ length: runs }, () => 'error INTEGRITY_ERROR half'), [0, ...carried.slice(1).map(() => 1)]]);
    expect(agent.requests).toHaveLength(no === changed ? 4 : 6);
    talk.dispose();
  }
});

it('a press and a sentence while the page waits are not sent, now or later, and what a person typed stays theirs', async () => {
  for (const no of [busy, changed]) {
    const { talk, asked, agent, notice, told } = page(DRAFT, no, ...(no === busy ? [] : [DRAFT]), DRAFT);
    await vi.advanceTimersByTimeAsync(50);
    const fields = (): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>('[data-a2ui-surface] input')];
    const words = document.querySelector<HTMLInputElement>('#words')!;
    const nodes = fields();
    for (const [index, value] of ['Tea', 'green'].entries()) {
      fields()[index]!.value = value;
      fields()[index]!.dispatchEvent(new Event('input', { bubbles: true }));
    }
    words.value = 'and bread';
    // What the page is told by itself has a result, and what a person asked for has none: only that is brought into view.
    const shown = vi.spyOn(notice, 'scrollIntoView');
    expect([await talk.say('Eggs'), await talk.send({ action: PRESS })]).toEqual([{ kind: 'waiting' }, { kind: 'waiting' }]);
    expect([notice.textContent, shown.mock.calls.length, told.map(({ kind, result }) => [kind, result?.status])]).toEqual([WAITING, 2, [['waiting', 'rejected'], ['waiting', undefined], ['waiting', undefined]]]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await talk.opened).kind).toBe('done');
    expect(asked.map(([what]) => what)).toEqual(no === busy ? ['replay', 'paint', 'paint'] : ['replay', 'paint', 'replay', 'paint']);
    expect(JSON.stringify(agent.requests)).not.toMatch(/Eggs|and bread|a2uiAction/);
    expect([...fields(), words].map(({ value }) => value)).toEqual(['Tea', 'green', 'and bread']);
    // In the same nodes, so a person who is typing goes on.
    expect(fields().map((field, index) => field === nodes[index])).toEqual([true, true]);
    talk.dispose();
  }
});

it('a request that has no answer is not asked beside itself', async () => {
  const { asked } = page(EMPTY, steps(hang as unknown as Fields));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked.map(([what]) => what)).toEqual(['replay', 'paint']);
});

it('a page that did not get all of it says so with the button, whatever code came, but where the code leads somewhere else', () => {
  document.body.innerHTML = '<p role="status"></p>';
  const status = document.querySelector('p')!;
  const tell = tellPerson(status);
  const reads = (outcome: Outcome): [string, boolean] => { tell(outcome); return [status.firstChild?.textContent ?? '', status.querySelector('button') !== null]; };
  for (const [kind, sentence] of [['behind', BEHIND], ['missing', 'This cannot be used right now.']] as const) {
    for (const code of ['THREAD_CHANGED', 'STATE_NOT_KEPT', 'PRESS_REFUSED', 'NOT_FINISHED', 'INTERRUPT_EXPIRED', 'STORE_FAILED', 'A_CODE_OF_SOME_AGENT', undefined]) {
      expect(reads({ kind, ...(code && { code }), status: 409 }), `${kind} ${code}`).toEqual([sentence, true]);
    }
    for (const [code, says, hasButton] of [
      ['NO_OWNER', 'You are signed out. Sign in to go on.', false], ['REDIRECTED', 'You are signed out. Sign in to go on.', false],
      ['THREAD_NOT_YOURS', 'This page is out of date.', true], ['A2UI_CATALOG_MISMATCH', 'This page is out of date.', true], ['BUDGET_SPENT', 'No more can be asked for now.', false],
      ['STATE_UNREADABLE', 'What was saved here cannot be read right now.', false], ['TOO_LARGE', 'That is more than fits here. Nothing was changed.', false],
    ] as const) expect(reads({ kind, code }), `${kind} ${code}`).toEqual([says, hasButton]);
    expect(reads({ kind, status: 401 })).toEqual(['You are signed out. Sign in to go on.', false]);
  }
  // After a sentence or a press nothing was done, and no run is open: another tab was faster.
  expect(reads({ kind: 'failed', code: 'THREAD_CHANGED', status: 409 })).toEqual(['The assistant did not get that. Try again.', true]);
});

it('the button that only a missing network held back comes when the network is back, and no other sentence gets one', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const back = (): void => { online.mockReturnValue(true); dispatchEvent(new Event('online')); };
  try {
    const { talk, notice } = page(() => { throw new TypeError('Failed to fetch'); });
    await vi.advanceTimersByTimeAsync(10);
    expect([(await talk.opened).kind, notice.textContent]).toEqual(['behind', BEHIND]);
    back();
    expect([notice.textContent, notice.querySelector('button')?.textContent]).toEqual([`${BEHIND}Load the page again`, 'Load the page again']);

    const tell = tellPerson(notice);
    // Where the button is not for the sentence, where the sentence has gone, and where another one has come since.
    for (const [outcomes, says] of [
      [[{ kind: 'busy' }], 'The assistant is still answering. Try again in a moment.'],
      [[{ kind: 'failed' }], ''],
      [[{ kind: 'behind' }, { kind: 'done' }], ''],
      [[{ kind: 'behind' }, { kind: 'asked' }], 'The assistant has a question. Answer it first.'],
    ] as [Outcome[], string][]) {
      online.mockReturnValue(false);
      for (const outcome of outcomes) tell(outcome);
      back();
      expect([notice.textContent, notice.querySelector('button')], JSON.stringify(outcomes)).toEqual([says, null]);
    }
    // It says so again without a network, and with it nothing is written a second time.
    online.mockReturnValue(false);
    tell({ kind: 'behind' });
    back();
    const button = notice.querySelector('button');
    dispatchEvent(new Event('online'));
    expect([notice.querySelector('button') === button, button !== null]).toEqual([true, true]);
  } finally {
    online.mockRestore();
  }
});

it('a sentence that stands there when the network comes back is not written again, however often it was told', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get');
  document.body.innerHTML = '<p role="status"></p>';
  const notice = document.querySelector('p')!;
  const tell = tellPerson(notice);
  const watch = new MutationObserver(() => undefined);
  watch.observe(notice, { childList: true, characterData: true, subtree: true });
  /** How often the element was written while this ran. */
  const writes = (act: () => void): number => { watch.takeRecords(); act(); return new Set(watch.takeRecords().flatMap(({ addedNodes }) => [...addedNodes]).filter(({ nodeType }) => nodeType === Node.TEXT_NODE)).size; };
  const back = (): void => { online.mockReturnValue(true); dispatchEvent(new Event('online')); };
  const say = (...outcomes: Outcome[]) => (): void => { for (const outcome of outcomes) tell(outcome); };
  try {
    for (const outcome of [{ kind: 'busy' }, { kind: 'asked' }, { kind: 'refused' }, { kind: 'waiting' }, { kind: 'done', code: 'NOT_FINISHED' }] as Outcome[]) {
      online.mockReturnValue(false);
      tell({ kind: 'done' });
      expect([writes(say(outcome, outcome, outcome)), writes(back), notice.childNodes.length], JSON.stringify(outcome)).toEqual([1, 0, 1]);
    }
    // One that waits for its button is written once more, with it.
    online.mockReturnValue(false);
    const behind: Outcome = { kind: 'behind' };
    expect([writes(say(behind, behind, behind)), writes(back), notice.querySelectorAll('button').length]).toEqual([1, 1, 1]);
    // That there is no network goes, and is not written.
    tell({ kind: 'done' });
    online.mockReturnValue(false);
    const offline: Outcome = { kind: 'failed' };
    expect([writes(say(offline, offline, offline)), notice.textContent]).toEqual([1, 'There is no network connection. What you typed is still here.']);
    expect([writes(back), notice.textContent]).toEqual([0, '']);
    // The same words, first with a button and then without: what was told last holds.
    online.mockReturnValue(false);
    say({ kind: 'failed', status: 500 }, { kind: 'failed', code: 'A_CODE_OF_SOME_AGENT' })();
    expect([writes(back), notice.textContent]).toEqual([0, 'The assistant did not get that. Try again.']);
    // And with a network all the while, also one that no server answered.
    for (const outcome of [offline, { kind: 'failed', status: 500 }, behind] as Outcome[]) {
      tell({ kind: 'done' });
      expect(writes(say(outcome, outcome, outcome)), JSON.stringify(outcome)).toBe(1);
    }
  } finally {
    watch.disconnect();
    online.mockRestore();
  }
});

it('a page that opened without a network says again that it may lack something when the network is back, whatever was pressed meanwhile, until an answer came to its end', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
  const turn = (isOn: boolean): void => { online.mockReturnValue(isOn); dispatchEvent(new Event(isOn ? 'online' : 'offline')); };
  const OFFLINE = 'There is no network connection. What you typed is still here.';
  const AGAIN = `${BEHIND}Load the page again`;
  const lost = (): never => { throw new TypeError('Failed to fetch'); };
  try {
    const { talk, notice } = page(lost, lost, lost, LIST, lost);
    await vi.advanceTimersByTimeAsync(10);
    await talk.opened;
    for (const ask of [() => talk.send({ action: PRESS }), () => talk.say('Milk')]) {
      await ask();
      expect(notice.textContent).toBe(OFFLINE);
      scrolled.mockClear();
      turn(true);
      // Nobody has pressed anything now, so the page stays where the person reads.
      expect([notice.textContent, notice.querySelectorAll('button').length, scrolled.mock.calls.length]).toEqual([AGAIN, 1, 0]);
      turn(false);
    }
    // An answer came to its end: that there is no network goes, and nothing stands in its place.
    turn(true);
    expect((await talk.say('Milk')).kind).toBe('done');
    turn(false);
    await talk.say('Eggs');
    expect(notice.textContent).toBe(OFFLINE);
    turn(true);
    expect(notice.textContent).toBe('');

    // Nor did a page get all of it that has a surface of the server which is not live.
    const tell = tellPerson(notice);
    turn(false);
    for (const outcome of [{ kind: 'missing' }, { kind: 'sent' }, { kind: 'failed' }] as Outcome[]) tell(outcome);
    expect(notice.textContent).toBe(OFFLINE);
    turn(true);
    expect(notice.textContent).toBe('This cannot be used right now.Load the page again');
    turn(false);
    for (const outcome of [{ kind: 'done' }, { kind: 'failed' }] as Outcome[]) tell(outcome);
    turn(true);
    expect(notice.textContent).toBe('');

    // Whatever else the person is being told then stays, and so does the silence while a request is on its way.
    for (const [outcome, says] of [[{ kind: 'asked' }, 'The assistant has a question. Answer it first.'], [{ kind: 'cut' }, 'The connection was lost. Look at the page before you try again.Load the page again'], [{ kind: 'sent' }, '']] as [Outcome, string][]) {
      turn(false);
      tell({ kind: 'behind' });
      tell(outcome);
      turn(true);
      expect(notice.textContent, outcome.kind).toBe(says);
    }
    // How long to wait is over by itself too, and then it is said as well.
    tell({ kind: 'behind' });
    tell({ kind: 'failed', status: 429, result: { failure: { retryAfter: 3 } } as unknown as Outcome['result'] });
    expect(notice.textContent).toBe('Not right now. Try again in 3 seconds.');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(notice.textContent).toBe(AGAIN);
  } finally {
    online.mockRestore();
    scrolled.mockRestore();
  }
});

it('an answer that breaks off because the page is asked to leave is told when the page has stayed, and not before', async () => {
  let breaks = (): void => {};
  const { talk, notice, kinds } = page(EMPTY, LIST, async function* () { await new Promise<void>(resolve => { breaks = resolve; }); yield cut; }, [cut]);
  await vi.advanceTimersByTimeAsync(10);
  const before = kinds().length;
  const LOST = 'The connection was lost. Look at the page before you try again.';
  void talk.say('Milk');
  // As in Firefox and WebKit, which end the answer then. What the person pressed may be a link to a file that is saved.
  await vi.advanceTimersByTimeAsync(10);
  dispatchEvent(new Event('beforeunload'));
  breaks();
  await vi.advanceTimersByTimeAsync(4_900);
  expect([kinds().slice(before), notice.textContent]).toEqual([['sent'], '']);
  await vi.advanceTimersByTimeAsync(200);
  expect([kinds().slice(before), notice.firstChild?.nodeValue]).toEqual([['sent', 'cut'], LOST]);
  // And from then on at once.
  void talk.say('Milk');
  await vi.advanceTimersByTimeAsync(10);
  expect(kinds().slice(before)).toEqual(['sent', 'cut', 'sent', 'cut']);
  // Without a request nobody listens, so a browser may keep the page.
  const added = vi.spyOn(globalThis, 'addEventListener');
  dispatchEvent(new Event('beforeunload'));
  expect(added).not.toHaveBeenCalled();
  added.mockRestore();
});
