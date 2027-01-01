import { expect, it } from 'vitest';
import { selectMessages, selectToolCalls, text, tools } from '../../src/index.js';
import { FINISHED, STARTED, frame, respond } from '../support.js';

it('middleware sees an unexpanded chunk and the application does not', async () => {
  const seen: unknown[] = [];
  const chunks = [{ type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', delta: 'a' }, { type: 'TOOL_CALL_CHUNK', toolCallId: 'c', toolCallName: 'f', delta: '{}' }];
  const { events, client } = await respond([frame(STARTED, ...chunks, FINISHED)], { families: [text(), tools()], middleware: [payload => { seen.push(payload); return payload; }] });
  expect(seen).toEqual([STARTED, ...chunks, FINISHED]);
  expect(events).toEqual([
    STARTED,
    { type: 'TEXT_MESSAGE_START', messageId: 'm' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'a' }, { type: 'TEXT_MESSAGE_END', messageId: 'm' },
    { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'f' }, { type: 'TOOL_CALL_ARGS', toolCallId: 'c', delta: '{}' }, { type: 'TOOL_CALL_END', toolCallId: 'c' },
    FINISHED,
  ]);
  expect(client.store.warnings()).toEqual([]);
  expect([selectMessages(client.store)[0]?.content, selectToolCalls(client.store)[0]?.args]).toEqual(['a', {}]);
});

it('what a chunk stands for is held to the order like events that were sent', async () => {
  // An explicit event for the item a chunk opened ends the shorthand, and then the item is closed.
  for (const explicit of [{ type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'b' }, { type: 'TEXT_MESSAGE_END', messageId: 'm' }]) {
    const { result, client } = await respond([frame(STARTED, { type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', delta: 'a' }, explicit)], { families: [text()] });
    expect(result.failure).toMatchObject({ kind: 'protocol', rule: 'not-open' });
    expect(selectMessages(client.store)).toMatchObject([{ content: 'a', open: false }]);
  }
  // A chunk may not open an item that an explicit start has open.
  const { result } = await respond([frame(STARTED, { type: 'TEXT_MESSAGE_START', messageId: 'm' }, { type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', delta: 'a' })], { families: [text()] });
  expect(result.failure?.rule).toBe('already-open');
});
