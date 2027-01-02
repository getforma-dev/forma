// `showTalk`: what was said, that the agent works, and the field to talk, in elements of the page's own. What a person
// with a screen reader hears is what changes in the page, so the changes are what most of these look at.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createToolRegistry, selectMessages } from '../../../ag-ui/src/index.js';
import { cut, message, refuse, scriptAgent, type Answer, type ScriptStep } from '../../../ag-ui/src/testing.js';
import { createBasicCatalog } from '../../src/basic.js';
import { conversation, pageTools, showTalk, type Conversation, type ConversationOptions } from '../../src/conversation.js';
import { whole, type Fields } from '../bridge/support.js';

const basicCatalog = createBasicCatalog();
const steps = (...events: Fields[]): ScriptStep[] => events as unknown as ScriptStep[];
const thread = (...messages: Fields[]): ScriptStep[] => steps({ type: 'MESSAGES_SNAPSHOT', messages });
const WORKS = 'The assistant is working on it.';
const open: { dispose(): void }[] = [];
afterEach(() => { for (const talk of open.splice(0)) talk.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const PARTS = '<ol id="said" role="log"></ol><p id="working" role="status"></p><form><label for="words">Say it</label><input id="words"><button disabled>Send</button></form>';
/** A page with these parts, and an agent that is the script. `more`: its thread has more than its document. */
function page({ parts = PARTS, more = false, messages, tools }: { parts?: string; more?: boolean; messages?: Record<string, string>; tools?: ConversationOptions['tools'] }, ...answers: Answer[]) {
  document.body.innerHTML = `<main><div data-forma-place="list"><template data-forma-thread="shopping.1f"${more ? ' data-more' : ''}></template></div>${parts}</main>`;
  const agent = scriptAgent(...answers);
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: document.querySelector('[data-forma-place]'), fetch: agent.fetch, tell: () => undefined, ...(messages && { messages }), ...(tools && { tools }) });
  open.push(talk);
  const [said, working, form] = [document.querySelector('#said'), document.querySelector('#working'), document.querySelector('form')];
  return { agent, talk, said, working, form, field: document.querySelector<HTMLInputElement>('#words')!, button: document.querySelector<HTMLButtonElement>('form button')!, lines: () => [...said?.children ?? []].map(({ localName, className, textContent }) => `${localName}.${className} ${textContent}`) };
}
/** An answer that goes on when the test says so: `go` lets one more of these come. */
function held(...parts: ScriptStep[][]): { answer: Answer; go(): void } {
  const gates = parts.map(() => { let open = (): void => {}; return { passed: new Promise<void>(resolve => { open = resolve; }), open: () => open() }; });
  let at = 0;
  return { answer: async function* () { for (const [index, part] of parts.entries()) { await gates[index]!.passed; yield* part; } }, go: () => gates[at++]?.open() };
}
/** Every change under an element, as one word each: a text, an attribute, or nodes that came and went. */
function changesOf(element: Element): () => string[] {
  let records: MutationRecord[] = [];
  const observer = new MutationObserver(more => { records.push(...more); });
  observer.observe(element, { childList: true, characterData: true, attributes: true, subtree: true });
  return () => {
    const all = [...records, ...observer.takeRecords()];
    records = [];
    return all.map(({ type, addedNodes, removedNodes }) => (type === 'childList' ? `+${addedNodes.length} -${removedNodes.length}` : type));
  };
}
const send = (form: HTMLFormElement | null): void => { form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); };

describe('what was said', () => {
  it('has one child for each message, in order, with its role as the class: an `li` in a list and a `p` elsewhere', async () => {
    for (const [tag, child] of [['ol', 'li'], ['ul', 'li'], ['div', 'p'], ['section', 'p']]) {
      const { talk, said, lines } = page({ parts: `<${tag} id="said"></${tag}>` }, message('m1', 'Milk is ', 'on the list.'));
      showTalk(talk, { said });
      await talk.say('Buy milk');
      expect(lines()).toEqual([`${child}.user Buy milk`, `${child}.assistant Milk is on the list.`]);
      talk.dispose();
    }
  });

  it('is text and never HTML, and a message without a text has no line', async () => {
    const attack = '<img src=x onerror="alert(1)"><b>bold</b>';
    const { talk, said, lines } = page({ more: true }, thread({ id: 'u', role: 'user', content: [{ type: 'text', text: 'Look' }] }, { id: 'a', role: 'assistant', content: attack }, { id: 'e', role: 'assistant', content: '' }, { id: 's', role: 'reasoning', content: 'hm' }, { id: 'v', role: 'user', content: 'Thanks' }), []);
    showTalk(talk, { said });
    await talk.opened;
    expect(lines()).toEqual([`li.assistant ${attack}`, 'li.user Thanks']);
    expect(said!.querySelectorAll('img, b')).toHaveLength(0);
  });

  it('is what `selectMessages` gives, whatever else stands in the conversation', async () => {
    const roles = ['developer', 'system', 'assistant', 'user'];
    const others = [{ id: 'r', role: 'reasoning', content: 'hm' }, { id: 't', role: 'tool', toolCallId: 'c', content: '2' }, { id: 'x', role: 'activity', activityType: 'note', content: {} }];
    const { talk, said, lines } = page({ more: true }, thread(...roles.flatMap((role, at) => [{ id: role, role, content: `by ${role}` }, ...others.slice(at, at + 1)])), []);
    showTalk(talk, { said });
    await talk.opened;
    expect(talk.client.store.conversation()).toHaveLength(7);
    expect(lines()).toEqual(selectMessages(talk.client.store).map(({ role, content }) => `li.${role} ${content as string}`));
    expect(lines()).toHaveLength(4);
  });

  it('changes one text while a message grows, and nothing at all for the same words, so a screen reader says each once', async () => {
    const parts = ['One ', 'two ', 'three.'].map(delta => steps({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta }));
    const answer = held(steps({ type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant' }), ...parts, steps({ type: 'TEXT_MESSAGE_END', messageId: 'm1' }, { type: 'STATE_SNAPSHOT', snapshot: {} }));
    const { talk, said } = page({}, answer.answer);
    showTalk(talk, { said });
    const done = talk.say('Count');
    // A message that has begun has no words yet, and no line.
    answer.go();
    await vi.waitFor(() => expect(talk.client.store.conversation()).toHaveLength(2));
    expect(said!.children).toHaveLength(1);
    answer.go();
    await vi.waitFor(() => expect(said!.children).toHaveLength(2));
    const line = said!.children[1]!;
    const text = line.firstChild;
    expect(line.textContent).toBe('One ');
    const changes = changesOf(said!);
    for (const words of ['One two ', 'One two three.']) {
      answer.go();
      await vi.waitFor(() => expect(line.textContent).toBe(words));
      expect(changes(), words).toEqual(['characterData']);
    }
    answer.go();
    await done;
    expect([line.firstChild === text, line.childNodes.length, changes()]).toEqual([true, 1, []]);

    // A page that asks for its thread is sent all of it again.
    const all = thread({ id: 'u', role: 'user', content: 'Count' }, { id: 'a', role: 'assistant', content: 'One.' });
    const again = page({ more: true }, all, [], all);
    showTalk(again.talk, { said: again.said });
    await again.talk.opened;
    expect(again.lines()).toEqual(['li.user Count', 'li.assistant One.']);
    const after = changesOf(again.said!);
    await again.talk.send({ replay: true });
    expect([again.agent.requests.length, after()]).toEqual([3, []]);
  });

  it('draws once for what comes at once, and a screen reader hears an answer whole that came whole', async () => {
    const words = Array.from({ length: 200 }, (_, at) => `${at} `);
    const { talk, said, lines } = page({}, whole(...words.map(delta => ({ type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', role: 'assistant', delta }))));
    const { store } = talk.client;
    const drawn = vi.fn(store.conversation);
    showTalk({ ...talk, client: { ...talk.client, store: { ...store, conversation: drawn } } }, { said });
    expect(drawn).toHaveBeenCalledTimes(1);
    let events = 0;
    store.subscribe(() => { events++; });
    const changes = changesOf(said!);
    await talk.say('Count');
    // Everything is there as soon as the answer is.
    expect(lines()).toEqual(['li.user Count', `li.assistant ${words.join('')}`]);
    expect(events).toBeGreaterThan(200);
    expect(drawn.mock.calls.length).toBeLessThan(10);
    // Two lines are made, each with its class and its text. No text changes after that, which would be read out again.
    const line = ['+1 -0', 'attributes', '+1 -0'];
    expect(changes()).toEqual([...line, ...line]);
  });

  it('is no news while the page opens: the list is a live region only after it was filled, and for every line after that', async () => {
    vi.useFakeTimers();
    try {
      const { talk, said, form, field, lines } = page({ parts: PARTS.replace(' role="log"', ''), more: true }, thread({ id: 'u', role: 'user', content: 'Count' }, { id: 'a', role: 'assistant', content: 'One.' }), [], message('m', 'Two.'));
      /** Each line that came, with what the list was by then. */
      const came: [text: string, role: string | null][] = [];
      const watch = new MutationObserver(records => { for (const { addedNodes } of records) for (const node of addedNodes) if (node instanceof HTMLLIElement) came.push([node.textContent!, said!.getAttribute('role')]); });
      watch.observe(said!, { childList: true });
      showTalk(talk, { said, form });
      await vi.advanceTimersByTimeAsync(20);
      await talk.opened;
      expect([lines(), came]).toEqual([['li.user Count', 'li.assistant One.'], [['Count', null], ['One.', null]]]);
      // A browser may tell of a change a moment after it, so the list stays silent for that long.
      await vi.advanceTimersByTimeAsync(100);
      expect(said!.hasAttribute('role')).toBe(false);
      await vi.advanceTimersByTimeAsync(100);
      expect(said!.getAttribute('role')).toBe('log');
      field.value = 'And?';
      send(form);
      await vi.advanceTimersByTimeAsync(20);
      expect(came.slice(2)).toEqual([['And?', 'log'], ['Two.', 'log']]);

      // Also where the page says something as soon as it has opened: that is a change, and the list stays silent over it.
      const soon = page({ parts: PARTS.replace(' role="log"', ''), more: true }, thread({ id: 'u', role: 'user', content: 'Count' }), [], message('m', 'Two.'));
      showTalk(soon.talk, { said: soon.said, working: soon.working });
      void soon.talk.opened.then(() => soon.talk.say('And?'));
      await vi.advanceTimersByTimeAsync(100);
      expect([soon.lines().length, soon.said!.hasAttribute('role')]).toEqual([3, false]);
      await vi.advanceTimersByTimeAsync(100);
      expect(soon.said!.getAttribute('role')).toBe('log');

      // A role that the page gave it stays.
      const own = page({ parts: '<div id="said" role="feed"></div>' });
      showTalk(own.talk, { said: own.said });
      await vi.advanceTimersByTimeAsync(300);
      expect(own.said!.getAttribute('role')).toBe('feed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('changes nothing after it was ended, also when a drawing was still to come', async () => {
    const { talk, said, working, lines } = page({}, whole(...['One ', 'two ', 'three.'].map(delta => ({ type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', role: 'assistant', delta }))));
    const stop = showTalk(talk, { said, working });
    const { store } = talk.client;
    store.subscribe(() => { if (store.conversation().at(-1)?.content === 'One ') stop(); });
    await talk.say('Count');
    expect([lines(), working!.textContent]).toEqual([['li.user Count', 'li.assistant One '], '']);
  });

  it('follows a thread that loses lines and one whose words get shorter', async () => {
    const [first, second, third] = [{ id: 'u', role: 'user', content: 'Milk' }, { id: 'a', role: 'assistant', content: 'A long answer' }, { id: 'v', role: 'user', content: 'Eggs' }];
    const { talk, said, lines } = page({ more: true }, thread(first, second, third), [], thread({ ...second, content: 'Short' }, third));
    showTalk(talk, { said });
    await talk.opened;
    expect(lines()).toEqual(['li.user Milk', 'li.assistant A long answer', 'li.user Eggs']);
    await talk.send();
    expect(lines()).toEqual(['li.assistant Short', 'li.user Eggs']);
  });

  it('shows what is there already when it is called late, and the same again in the same element changes nothing', async () => {
    const { talk, said, lines } = page({}, message('m1', 'Yes.'));
    await talk.say('Is it there?');
    const stop = showTalk(talk, { said });
    expect(lines()).toEqual(['li.user Is it there?', 'li.assistant Yes.']);
    stop();
    const changes = changesOf(said!);
    showTalk(talk, { said });
    expect(changes()).toEqual([]);
  });
});

describe('that the agent works', () => {
  it('is said from a press or a sentence until its request is done, once, and not while the page opens', async () => {
    const [thread, screen, answer] = [held([]), held([]), held(message('m1', 'One.'), message('m2', 'Two.'))];
    const { agent, talk, working } = page({ more: true }, thread.answer, screen.answer, answer.answer);
    const changes = changesOf(working!);
    showTalk(talk, { working });
    for (const [at, { go }] of [thread, screen].entries()) {
      await vi.waitFor(() => expect(agent.requests).toHaveLength(at + 1));
      expect([talk.client.store.status(), working!.textContent]).toEqual(['running', '']);
      go();
    }
    await talk.opened;
    expect(changes()).toEqual([]);
    const said = talk.say('Milk');
    await vi.waitFor(() => expect(working!.textContent).toBe(WORKS));
    expect(changes()).toHaveLength(1);
    answer.go();
    await vi.waitFor(() => expect(talk.client.store.conversation()).toHaveLength(2));
    expect([working!.textContent, changes()]).toEqual([WORKS, []]);
    answer.go();
    await said;
    expect([working!.textContent, changes().length]).toEqual(['', 1]);
  });

  it('is said again with the request that carries the results of a tool of the page, whose call has no line', async () => {
    const results = held(message('m1', 'It is 12:00.'));
    const registry = createToolRegistry();
    registry.register({ name: 'clock', description: 'The time.', parameters: { type: 'object', properties: {} } }, () => '12:00', 'read-only');
    const { agent, talk, said, working, lines } = page({ tools: pageTools(registry) }, steps({ type: 'TOOL_CALL_START', toolCallId: 'c1', toolCallName: 'clock' }, { type: 'TOOL_CALL_ARGS', toolCallId: 'c1', delta: '{}' }, { type: 'TOOL_CALL_END', toolCallId: 'c1' }), results.answer);
    showTalk(talk, { said, working });
    const changes = changesOf(working!);
    const asked = talk.say('What time is it?');
    await vi.waitFor(() => expect(agent.requests).toHaveLength(2));
    expect([working!.textContent, lines()]).toEqual([WORKS, ['li.user What time is it?']]);
    results.go();
    expect(await asked).toMatchObject({ kind: 'done', afterTool: true });
    // There, gone, there and gone.
    expect([working!.textContent, changes()]).toEqual(['', Array.from({ length: 4 }, (_, at) => (at % 2 ? '+0 -1' : '+1 -0'))]);
    expect([talk.client.store.conversation().map(({ role }) => role), lines()]).toEqual([['user', 'assistant', 'tool', 'assistant'], ['li.user What time is it?', 'li.assistant It is 12:00.']]);
  });

  it('is said at once when it is called while the agent works', async () => {
    const answer = held([]);
    const { agent, talk, working } = page({}, answer.answer);
    const said = talk.say('Milk');
    await vi.waitFor(() => expect(agent.requests).toHaveLength(1));
    showTalk(talk, { working });
    await vi.waitFor(() => expect(working!.textContent).toBe(WORKS));
    answer.go();
    await said;
    expect(working!.textContent).toBe('');
  });

  it('is said in the words of the conversation, and in those of the call before them', async () => {
    const german = { working: 'Der Assistent arbeitet daran.' };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined); // the other names of the list are left out on purpose
    for (const [messages, words, says] of [[german, undefined, german.working], [german, { working: 'Moment.' }, 'Moment.'], [undefined, { working: 'One moment.' }, 'One moment.'], [{ close: 'Zu' }, {}, WORKS]] as const) {
      const answer = held([]);
      const { talk, working } = page({ ...(messages && { messages }) }, answer.answer);
      showTalk(talk, { working }, words);
      const said = talk.say('Milch');
      await vi.waitFor(() => expect(working!.textContent).toBe(says));
      answer.go();
      await said;
    }
  });
});

describe('the field to talk', () => {
  it('sends the words with the button or Enter, and keeps them until the agent has them', async () => {
    for (const [name, field, button] of [
      ['input', '<input id="words">', '<button disabled>Send</button>'], ['textarea', '<textarea id="words"></textarea>', '<button type="submit" disabled>Send</button>'],
      ['after others', '<input type="hidden" name="token" value="t"><input type="checkbox"><button type="button">Help</button><input id="words" type="text"><input id="second">', '<input type="submit" disabled value="Send">'],
    ] as const) {
      const answer = held(message('m1', 'Good.'));
      const { agent, talk, form, field: words } = page({ parts: `<form>${field}${button}</form>` }, answer.answer, refuse(500, 'STORE_FAILED'));
      const submit = form!.querySelector<HTMLButtonElement>('[disabled]')!;
      expect(submit.disabled, name).toBe(true);
      showTalk(talk, { form });
      expect(submit.disabled, name).toBe(false);
      words.value = '  Milk ';
      submit.click();
      await vi.waitFor(() => expect(agent.requests, name).toHaveLength(1));
      expect(words.value, name).toBe('  Milk ');
      expect(agent.requests[0]!.messages.at(-1), name).toMatchObject({ role: 'user', content: 'Milk' });
      answer.go();
      await vi.waitFor(() => expect(words.value, name).toBe(''));
      // What the agent did not get stays.
      words.value = 'Eggs';
      send(form);
      await vi.waitFor(() => expect(agent.requests, name).toHaveLength(2));
      await vi.waitFor(() => expect(talk.client.store.status(), name).not.toBe('running'));
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(words.value, name).toBe('Eggs');
      talk.dispose();
    }
  });

  it('keeps what a person typed on meanwhile, and words whose answer broke off', async () => {
    const answer = held(message('m1', 'Good.'));
    const { talk, form, field } = page({}, answer.answer, [...message('m2', 'Half'), cut]);
    showTalk(talk, { form });
    const settled = vi.spyOn(talk.client, 'run');
    field.value = 'Milk';
    send(form);
    field.value = 'Milk and eggs';
    answer.go();
    await vi.waitFor(() => expect(settled.mock.settledResults[0]?.type).toBe('fulfilled'));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(field.value).toBe('Milk and eggs');
    send(form);
    await vi.waitFor(() => expect(settled.mock.settledResults[1]?.type).toBe('fulfilled'));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(field.value).toBe('Milk and eggs');
  });

  it('sends nothing without words, and no browser sends the form by itself', async () => {
    const { agent, talk, form, field } = page({});
    showTalk(talk, { form });
    for (const value of ['', '   ', '\n\t']) {
      field.value = value;
      const event = new Event('submit', { bubbles: true, cancelable: true });
      form!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(agent.requests).toHaveLength(0);
  });
});

it('what it gives ends it: the sentence goes, the button is shut, what was said stays, and nothing changes after that', async () => {
  const answer = held(message('m1', 'One.'), message('m2', 'Two.'));
  const { agent, talk, said, working, form, field, button, lines } = page({}, answer.answer);
  const stop = showTalk(talk, { said, working, form });
  const done = talk.say('Count');
  answer.go();
  await vi.waitFor(() => expect([lines().length, working!.textContent]).toEqual([2, WORKS]));
  stop();
  expect([working!.textContent, button.disabled, lines()]).toEqual(['', true, ['li.user Count', 'li.assistant One.']]);
  const watched = [said!, working!, form!].map(changesOf);
  const changes = (): string[] => watched.flatMap(each => each());
  answer.go();
  await done;
  field.value = 'Milk';
  send(form);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect([changes(), agent.requests.length, field.value]).toEqual([[], 1, 'Milk']);

  // Also when the page opens only after that: another conversation may have these elements by now.
  const thread = held(message('m1', 'Old.'));
  const late = page({ more: true }, thread.answer, []);
  showTalk(late.talk, { said: late.said, working: late.working })();
  const after = [late.said!, late.working!].map(changesOf);
  thread.go();
  await late.talk.opened;
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(after.flatMap(each => each())).toEqual([]);
});

it('each part may be left out, and two calls on one page show the same', async () => {
  const { talk, said, working, form, button } = page({ parts: `${PARTS}<div id="also"></div>` }, message('m1', 'Yes.'));
  for (const parts of [{}, { said }, { working }, { form }]) showTalk(talk, parts)();
  expect(button.disabled).toBe(true);
  const also = document.querySelector('#also')!;
  showTalk(talk, { said, form });
  showTalk(talk, { said: also });
  await talk.say('There?');
  expect([said!.textContent, also.textContent, working!.textContent]).toEqual(['There?Yes.', 'There?Yes.', '']);
});

it('an element that is missing is named by a build for development, and no page breaks over it', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const call = async (talk: Conversation, parts: Parameters<typeof showTalk>[1]): Promise<unknown[]> => {
    warned.mockClear();
    const stop = showTalk(talk, parts);
    await talk.say('Milk');
    stop();
    return warned.mock.calls.flat();
  };
  const { talk, said, working, form } = page({}, [], [], [], [], []);
  // What is left out is no mistake.
  expect(await call(talk, { said, form })).toEqual([]);
  expect(await call(talk, { said: null, working, form: null })).toEqual(['[forma] showTalk: `said` is no element, `form` is no element. The page goes without it.']);
  form!.innerHTML = '<input type="checkbox"><button type="button">Help</button>';
  expect(await call(talk, { said, working, form })).toEqual(['[forma] showTalk: `form` has no field for text, `form` has no submit button. The page goes without it.']);
  const event = new Event('submit', { bubbles: true, cancelable: true });
  showTalk(talk, { form });
  form!.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);

  // An element of the application's own that belongs to the form stands among its controls, and has no `type`.
  form!.innerHTML = '<input id="words"><button disabled>Send</button>';
  const [field, button] = [form!.querySelector('input')!, form!.querySelector('button')!];
  Object.defineProperty(form, 'elements', { configurable: true, value: [document.createElement('my-rating'), field, button] });
  warned.mockClear();
  showTalk(talk, { form });
  expect([button.disabled, warned.mock.calls]).toEqual([false, []]);
  field.value = 'Eggs';
  send(form);
  await vi.waitFor(() => expect(talk.client.store.conversation().at(-1)).toMatchObject({ content: 'Eggs' }));
  await vi.waitFor(() => expect(field.value).toBe(''));

  vi.stubEnv('NODE_ENV', 'production');
  try { expect(await call(talk, { said: null, working: null, form: null })).toEqual([]); } finally { vi.unstubAllEnvs(); }
});
