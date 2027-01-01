import { describe, expect, it } from 'vitest';
import { createAgUiClient, metadata, selectMessages, selectPendingToolCalls, selectToolCalls, snapshots, text, tools, type Message } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, message, respond } from '../support.js';

const start = (id: string, more: object = {}) => ({ type: 'TOOL_CALL_START', toolCallId: id, toolCallName: 'f', ...more });
const args = (id: string, delta: string) => ({ type: 'TOOL_CALL_ARGS', toolCallId: id, delta });
const end = (id: string) => ({ type: 'TOOL_CALL_END', toolCallId: id });
/** One call, whole. */
const call = (id: string, json: string, more?: object) => [start(id, more), ...(json ? [args(id, json)] : []), end(id)];
const result = (id: string, more: object = {}) => ({ type: 'TOOL_CALL_RESULT', messageId: `r-${id}`, toolCallId: id, content: 'done', ...more });
const run = async (...events: unknown[]) => (await respond([frame(STARTED, ...events)], { families: [text(), tools()] })).client.store;
const made = (id: string, text: string) => ({ id, type: 'function', function: { name: 'f', arguments: text } });

describe('where a call is kept', () => {
  it('on its parent, on a message of its own without one, and the text around it stands', async () => {
    const store = await run(...message('m', 'hi'), ...call('a', '1', { parentMessageId: 'm' }), ...call('b', '2', { parentMessageId: 'm' }), ...call('c', '3'), ...call('d', '4', { parentMessageId: 'new', subagentRunId: 's' }), ...message('new', 'after'), FINISHED);
    expect(store.conversation()).toEqual([
      { id: 'm', role: 'assistant', content: 'hi', toolCalls: [made('a', '1'), made('b', '2')] },
      { id: 'c', role: 'assistant', toolCalls: [made('c', '3')] },
      { id: 'new', role: 'assistant', subagentRunId: 's', content: 'after', toolCalls: [made('d', '4')] },
    ]);
    expect(store.warnings()).toEqual([]);
  });

  it('never on a message that somebody else wrote', async () => {
    const USER: Message = { id: 'u', role: 'user', content: 'mine' };
    const client = createAgUiClient({ url: '/run', families: [tools()], fetch: scriptAgent([STARTED, ...call('c', '1', { parentMessageId: 'u' }), ...call('u', '2'), FINISHED]).fetch });
    expect((await client.run({ ...REQUEST, messages: [USER] })).status).toBe('finished');
    expect(client.store.conversation()).toEqual([USER, { id: 'c', role: 'assistant', toolCalls: [made('c', '1')] }]);
    // The second call has no message that could hold it, so there is nothing to answer.
    expect(client.store.warnings()).toEqual(['not-an-assistant-message:u', 'tool-call-not-kept:u']);
    expect(selectPendingToolCalls(client.store).map(({ id }) => id)).toEqual(['c']);
  });

  it('a result becomes a tool message, and may take the place of no other message', async () => {
    const store = await run(...message('m', 'hi'), ...call('a', ''), ...call('b', ''), result('a', { subagentRunId: 's' }), result('b', { messageId: 'm' }), result('b', { messageId: 'r-a', content: 'forged' }), FINISHED);
    expect(store.conversation().filter(({ role }) => role !== 'assistant')).toEqual([{ id: 'r-a', role: 'tool', toolCallId: 'a', content: 'done', subagentRunId: 's' }]);
    expect(selectMessages(store)[0]).toMatchObject({ id: 'm', content: 'hi' });
    expect(store.warnings()).toEqual(['not-the-result-of:b: m', 'not-the-result-of:b: r-a']);
    // The call has no answer, so it waits for one.
    expect(selectPendingToolCalls(store).map(({ id }) => id)).toEqual(['b']);
  });

  it('a call has one answer: the first stands, and the agent may write only that one again', async () => {
    const store = await run(...call('a', ''), result('a'), result('a', { messageId: 'other', content: 'second' }), result('a', { content: 'again' }), FINISHED);
    expect(store.conversation().filter(({ role }) => role === 'tool')).toEqual([{ id: 'r-a', role: 'tool', toolCallId: 'a', content: 'again' }]);
    expect([store.warnings(), selectPendingToolCalls(store)]).toEqual([['already-answered:a'], []]);
  });

  it('a result for a call that nobody made is kept, with a warning', async () => {
    const store = await run(...call('a', ''), result('a'), result('nope'), FINISHED);
    expect(store.conversation().at(-1)).toEqual({ id: 'r-nope', role: 'tool', toolCallId: 'nope', content: 'done' });
    expect(store.warnings()).toEqual(['result-without-a-call:nope']);
  });

  it('a call that is opened again keeps its name and its message, also in a later run', async () => {
    const first = call('c', '1', { parentMessageId: 'm' });
    const kept = [{ id: 'm', role: 'assistant', toolCalls: [made('c', '12')] }];
    for (const between of [[], [FINISHED, STARTED]]) {
      const alike = await run(...first, ...between, ...call('c', '2', { parentMessageId: 'm' }), FINISHED);
      expect([alike.conversation(), alike.warnings()]).toEqual([kept, []]);
      for (const more of [{ toolCallName: 'g', parentMessageId: 'm' }, { parentMessageId: 'n' }, {}]) {
        const store = await run(...first, ...between, ...call('c', '2', more), FINISHED);
        expect([store.conversation(), store.warnings()], JSON.stringify(more)).toEqual([kept, ['reopened-otherwise:c']]);
        expect(selectPendingToolCalls(store)).toMatchObject([{ id: 'c', args: 12, function: { name: 'f' } }]);
      }
    }
  });

  it('a call that is opened again after its answer does not wait for another', async () => {
    const store = await run(...call('c', '1'), result('c'), FINISHED, STARTED, ...call('c', '2'), ...call('d', ''), FINISHED);
    expect(selectPendingToolCalls(store).map(({ id }) => id)).toEqual(['d']);
  });
});

describe('the arguments', () => {
  it('are a value once the call has ended, and only text before that', async () => {
    const client = createAgUiClient({ url: '/run', families: [tools()], fetch: scriptAgent([STARTED, start('c'), args('c', '{"a":'), args('c', '1}'), end('c'), result('c'), FINISHED]).fetch });
    const seen = new Set<unknown>();
    client.store.subscribe(() => { for (const each of selectToolCalls(client.store)) seen.add(each); });
    await client.run(REQUEST);
    const whole = { ...made('c', '{"a":1}'), open: false, args: { a: 1 } };
    expect([...seen]).toEqual([
      { ...made('c', ''), open: true }, { ...made('c', '{"a":'), open: true }, { ...made('c', '{"a":1}'), open: true },
      whole, { ...whole, result: { id: 'r-c', role: 'tool', toolCallId: 'c', content: 'done' } },
    ]);
    // Read once: what the result was added to is the same value.
    const [before, after] = [...seen].slice(3) as { args: unknown }[];
    expect(after?.args).toBe(before?.args);
  });

  it.each<[string, string, object]>([
    ['not JSON', '{"a":', { problem: 'the arguments are not JSON' }],
    ['two values', '{}{}', { problem: 'the arguments are not JSON' }],
    ['nested too deep', '['.repeat(65) + ']'.repeat(65), { problem: 'the arguments nest too deep' }],
    ['nested without end', '['.repeat(500_000), { problem: 'the arguments are not JSON' }],
    ['as deep as allowed', '['.repeat(64) + ']'.repeat(64), { args: expect.any(Array) }],
    ['no text', '', { args: {} }],
    ['only space', ' \n', { args: {} }],
    ['null', 'null', { args: null }],
  ])('%s: the page can see it and the run goes on', async (_name, json, wanted) => {
    const { client, result: settled } = await respond([frame(STARTED, ...call('c', json), ...message('m', 'on'), FINISHED)], { families: [text(), tools()] });
    expect(settled.status).toBe('finished');
    const [view] = selectToolCalls(client.store);
    expect({ ...('args' in (view ?? {}) && { args: view?.args }), ...(view?.problem && { problem: view.problem }) }).toEqual(wanted);
    expect(view?.function.arguments).toBe(json);
  });

  it('a member named __proto__ is left out, and the others stay', async () => {
    const store = await run(...call('c', '{"__proto__":{"polluted":true},"a":{"\\u005f_proto__":1,"constructor":2}}'), FINISHED);
    const value = selectToolCalls(store)[0]?.args as Record<string, unknown>;
    expect(JSON.stringify(value)).toBe('{"a":{"constructor":2}}');
    expect([Object.getPrototypeOf(value), value.polluted]).toEqual([Object.prototype, undefined]);
  });

  it('of a call that was cut off are never a value, not even when what came of them is JSON', async () => {
    const ERROR = { type: 'RUN_ERROR', message: 'x' };
    const cut = [{ open: false, problem: 'the arguments were cut off' }];
    const failed = selectToolCalls(await run(start('c'), args('c', '1'), ERROR));
    expect(failed).toMatchObject(cut);
    expect(failed[0]).not.toHaveProperty('args');
    // A cut stream leaves it open, until the next request.
    const client = createAgUiClient({ url: '/run', families: [tools()], fetch: scriptAgent([STARTED, start('c'), args('c', '1')], [STARTED, start('c'), args('c', '2'), end('c'), FINISHED]).fetch });
    await client.run(REQUEST);
    expect(selectToolCalls(client.store)).toMatchObject([{ open: true }]);
    const next = client.run({ ...REQUEST, runId: 'r2' });
    await Promise.resolve();
    await Promise.resolve();
    expect(selectToolCalls(client.store)).toMatchObject(cut);
    await next;
    // The agent opened it again and ended it.
    expect(selectToolCalls(client.store)).toMatchObject([{ open: false, args: 12 }]);
    const again = await run(start('c'), args('c', '1'), ERROR, STARTED, start('c'), end('c'), FINISHED);
    expect(selectToolCalls(again)).toMatchObject([{ args: 1 }]);
  });
});

describe('the calls that wait for the page', () => {
  const pending = async (...events: unknown[]) => selectPendingToolCalls(await run(...events)).map(({ id }) => id);

  it('are those without a result, in the order they were made, once the run has finished', async () => {
    const calls = [...call('b', '', { parentMessageId: 'p' }), ...call('a', '', { parentMessageId: 'q' }), ...call('c', '', { parentMessageId: 'p' }), result('a')];
    expect(await pending(...calls)).toEqual([]);
    expect(await pending(...calls, FINISHED)).toEqual(['b', 'c']);
    expect(await pending(...calls, { ...FINISHED, outcome: { type: 'success', pendingToolCallIds: ['b', 'c'] } })).toEqual(['b', 'c']);
  });

  it('are not those of a run that failed, also when it had finished first', async () => {
    const ERROR = { type: 'RUN_ERROR', message: 'x' };
    expect(await pending(...call('a', ''), ERROR)).toEqual([]);
    expect(await pending(...call('a', ''), FINISHED, ERROR)).toEqual([]);
  });

  it('are not those of an earlier run in the same response', async () => {
    expect(await pending(...call('a', ''), FINISHED, STARTED, ...call('b', ''), FINISHED)).toEqual(['b']);
  });

  it('are not those an interrupt asks about: the resume entry answers them', async () => {
    const outcome = { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval', toolCallId: 'a' }] };
    expect(await pending(...call('a', ''), ...call('b', ''), { ...FINISHED, outcome })).toEqual(['b']);
  });
});

it('a result whose parts nest deeper than a request can carry becomes text, so the conversation goes on', async () => {
  const nested = (levels: number): unknown => (levels === 0 ? 1 : [nested(levels - 1)]);
  // The list and the part are two levels. Around them stand the request, its messages and the message.
  for (const [levels, warnings] of [[59, []], [60, ['content-too-deep:c']], [61, ['content-too-deep:c']]] as const) {
    const content = [{ type: 'text', text: 'x', metadata: nested(levels) }];
    const replay = scriptAgent([STARTED, ...call('c', '1'), result('c', { content }), FINISHED], [STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [tools()], fetch: replay.fetch });
    await client.run(REQUEST);
    expect(client.store.warnings(), String(levels)).toEqual(warnings);
    expect(await client.run({ ...REQUEST, runId: 'r2', messages: client.store.conversation() }), String(levels)).toEqual({ status: 'finished' });
    expect(replay.requests[1]?.messages.at(-1)).toMatchObject({ content: warnings.length ? JSON.stringify(content) : content });
  }
});

describe('a message snapshot between the events of a call', () => {
  const FAMILIES = [text(), tools(), snapshots()];
  const holding = (json: string) => ({ id: 'm', role: 'assistant', toolCalls: [made('c', json)] });
  const restated = (...messages: object[]) => ({ type: 'MESSAGES_SNAPSHOT', messages });

  it('may move the call to another message, and the rest of its arguments follow', async () => {
    const { client } = await respond([frame(STARTED, start('c'), args('c', '[1'), restated(holding('[1')), args('c', ',2]'), end('c'), FINISHED)], { families: FAMILIES });
    expect(client.store.conversation()).toEqual([holding('[1,2]')]);
    expect(selectToolCalls(client.store)).toMatchObject([{ id: 'c', args: [1, 2] }]);
    expect(client.store.warnings()).toEqual([]);
  });

  it('may name one call in two messages, and the rest goes to the last, which is the one that waits for the page', async () => {
    const twice = restated({ ...holding('[1'), id: 'first' }, { ...holding('[1'), id: 'last' });
    const { client } = await respond([frame(STARTED, start('c'), args('c', '[1'), twice, { ...args('c', ',2]'), metadata: { a: 1 } }, end('c'), FINISHED)], { families: [...FAMILIES, metadata()] });
    expect(client.store.conversation()).toEqual([{ ...holding('[1'), id: 'first' }, { id: 'last', role: 'assistant', toolCalls: [{ ...made('c', '[1,2]'), metadata: { a: 1 } }] }]);
    expect(selectPendingToolCalls(client.store)).toMatchObject([{ id: 'c', args: [1, 2] }]);
  });

  it('may leave out the result, and then the call shows none', async () => {
    const client = createAgUiClient({ url: '/run', families: FAMILIES, fetch: scriptAgent([STARTED, ...call('c', '1'), result('c'), restated({ ...holding('1'), id: 'c' }), FINISHED]).fetch });
    const seen: boolean[] = [];
    client.store.subscribe(() => { for (const { result: answer } of selectToolCalls(client.store)) seen.push(answer !== undefined); });
    await client.run(REQUEST);
    expect(new Set(seen)).toEqual(new Set([false, true]));
    expect(seen.at(-1)).toBe(false);
  });
});
