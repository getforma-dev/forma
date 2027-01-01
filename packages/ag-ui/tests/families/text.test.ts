import { describe, expect, it } from 'vitest';
import { activities, createAgUiClient, selectMessages, text, type Message } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, message, respond, wire } from '../support.js';

const START = { type: 'TEXT_MESSAGE_START', messageId: 'm' };
const run = (...events: unknown[]) => respond([frame(STARTED, ...events)], { families: [text(), activities()] });

describe('text messages', () => {
  it('keeps the role, the name and the owner of the start, and assistant is the role that is left out', async () => {
    const { client } = await run({ ...START, role: 'developer', name: 'n', subagentRunId: 's' }, { ...START, messageId: 'm2' });
    expect(client.store.conversation()).toEqual([{ id: 'm', role: 'developer', name: 'n', subagentRunId: 's', content: '' }, { id: 'm2', role: 'assistant', content: '' }]);
  });

  it('puts messages that arrive together each in its own place', async () => {
    const delta = (id: string, text: string) => ({ type: 'TEXT_MESSAGE_CONTENT', messageId: id, delta: text });
    const { client } = await run(START, { ...START, messageId: 'n' }, delta('n', '1'), delta('m', 'a'), delta('n', '2'), { type: 'TEXT_MESSAGE_END', messageId: 'n' }, delta('m', 'b'));
    expect(selectMessages(client.store)).toEqual([{ id: 'm', role: 'assistant', content: 'ab', open: true }, { id: 'n', role: 'assistant', content: '12', open: false }]);
  });

  it('a message goes on when it is opened again, in the same run or a later one, as what it was', async () => {
    const { client } = await run(...message('m', 'a'), { ...START, role: 'system' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'b' }, { type: 'TEXT_MESSAGE_END', messageId: 'm' }, FINISHED, STARTED, ...message('m', 'c'));
    expect(client.store.conversation()).toEqual([{ id: 'm', role: 'assistant', content: 'abc' }]);
  });

  it('an error closes what is open, a cut leaves it open, and the next request closes it', async () => {
    const open = async (...last: unknown[]) => selectMessages((await run(START, ...last)).client.store).map(each => each.open);
    expect(await open({ type: 'RUN_ERROR', message: 'x' })).toEqual([false]);
    expect(await open()).toEqual([true]);
    const client = createAgUiClient({ url: '/run', families: [text()], fetch: scriptAgent([STARTED, START], wire()).fetch });
    await client.run(REQUEST);
    await client.run({ ...REQUEST, runId: 'r2' });
    expect(selectMessages(client.store).map(each => each.open)).toEqual([false]);
  });

  it('text for an id that is no text message is skipped with a warning, and the other message stands', async () => {
    const { client, result } = await run({ type: 'ACTIVITY_SNAPSHOT', messageId: 'm', activityType: 'x', content: { a: 1 } }, ...message('m', 'overwrite'), FINISHED);
    expect(result.status).toBe('finished');
    expect(client.store.conversation()).toEqual([{ id: 'm', role: 'activity', activityType: 'x', content: { a: 1 } }]);
    expect(client.store.warnings()).toEqual(['not-a-text-message:m']);
    expect(selectMessages(client.store)).toEqual([]);
  });

  it('shows what the page sent beside the answer, content parts included', async () => {
    const parts: Message = { id: 'u', role: 'user', content: [{ type: 'text', text: 'hi' }] };
    const client = createAgUiClient({ url: '/run', families: [text()], fetch: scriptAgent([STARTED, ...message('m', 'hello'), FINISHED]).fetch });
    await client.run({ ...REQUEST, messages: [parts] });
    expect(selectMessages(client.store)).toEqual([{ ...parts, open: false }, { id: 'm', role: 'assistant', content: 'hello', open: false }]);
  });

  it('replaces a message that changes and leaves the others as they are', async () => {
    const client = createAgUiClient({ url: '/run', families: [text()], fetch: scriptAgent([STARTED, ...message('a', '1'), ...message('b', '1'), FINISHED]).fetch });
    const seen: Message[][] = [];
    client.store.subscribe(() => seen.push(client.store.conversation()));
    await client.run(REQUEST);
    const first = seen.map(([message]) => message).filter(Boolean);
    expect(first[0]).toMatchObject({ content: '' });
    expect(first.at(-1)).toMatchObject({ content: '1' });
    expect(new Set(first).size).toBe(2);
  });

  it('selectMessages gives the same object again for a message that did not change, and a new one when it closes', async () => {
    const client = createAgUiClient({ url: '/run', families: [text()], fetch: scriptAgent([STARTED, ...message('a', '1'), ...message('b', '1', '2'), FINISHED]).fetch });
    const seen = new Set<unknown>();
    client.store.subscribe(() => { for (const each of selectMessages(client.store)) seen.add(each); });
    await client.run(REQUEST);
    expect([...seen]).toEqual([
      { id: 'a', role: 'assistant', content: '', open: true }, { id: 'a', role: 'assistant', content: '1', open: true }, { id: 'a', role: 'assistant', content: '1', open: false },
      { id: 'b', role: 'assistant', content: '', open: true }, { id: 'b', role: 'assistant', content: '1', open: true }, { id: 'b', role: 'assistant', content: '12', open: true }, { id: 'b', role: 'assistant', content: '12', open: false },
    ]);
  });
});
