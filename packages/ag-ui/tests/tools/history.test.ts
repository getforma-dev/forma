import { expect, it } from 'vitest';
import { createAgUiClient, createToolRegistry, selectPendingToolCalls, text, tools, type Message } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, STARTED, message } from '../support.js';

it("the third request still carries the first user message and the page tool's result", async () => {
  const registry = createToolRegistry();
  registry.register({ name: 'where', description: 'Says where the person is.' }, () => 'Lima', 'read-only');
  const replay = scriptAgent(
    [STARTED, { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'where', parentMessageId: 'a1' }, { type: 'TOOL_CALL_END', toolCallId: 'c' }, { ...FINISHED, outcome: { type: 'success', pendingToolCallIds: ['c'] } }],
    [STARTED, ...message('a2', 'It is 20 degrees.'), FINISHED],
    [STARTED, ...message('a3', 'Rain.'), FINISHED],
  );
  const client = createAgUiClient({ url: '/run', families: [text(), tools(registry)], fetch: replay.fetch });
  const user = (id: string, content: string): Message => ({ id, role: 'user', content });
  const ask = (runId: string, ...added: Message[]) => client.run({ threadId: 't', runId, messages: [...client.store.conversation(), ...added] });

  await ask('r1', user('u1', 'How warm is it?'));
  await Promise.all(selectPendingToolCalls(client.store).map(registry.run));
  await ask('r2');
  expect(await ask('r3', user('u2', 'And tomorrow?'))).toEqual({ status: 'finished' });

  const asked = [
    user('u1', 'How warm is it?'),
    { id: 'a1', role: 'assistant', toolCalls: [{ id: 'c', type: 'function', function: { name: 'where', arguments: '' } }] },
    { id: 'c-result', role: 'tool', toolCallId: 'c', content: 'Lima' },
  ];
  expect(replay.requests.map(({ messages }) => messages)).toEqual([
    asked.slice(0, 1), asked, [...asked, { id: 'a2', role: 'assistant', content: 'It is 20 degrees.' }, user('u2', 'And tomorrow?')],
  ]);
  expect(client.store.conversation().map(({ id }) => id)).toEqual(['u1', 'a1', 'c-result', 'a2', 'u2', 'a3']);
});
