import { expect, it } from 'vitest';
import { selectMessages, text } from '../../src/index.js';
import { STARTED, frame, respond } from '../support.js';

it.each<[string, Record<string, unknown>, string]>([
  ['a delta that is no text', { type: 'TEXT_MESSAGE_CHUNK', messageId: 'm', delta: 5 }, 'TEXT_MESSAGE_CHUNK/delta'],
  ['a null id', { type: 'TEXT_MESSAGE_CHUNK', messageId: null, delta: 'x' }, 'TEXT_MESSAGE_CHUNK/messageId'],
  ['a null delta on the chunk that goes on', { type: 'TEXT_MESSAGE_CHUNK', delta: null }, 'TEXT_MESSAGE_CHUNK/delta'],
  ['a name that is a list', { type: 'TOOL_CALL_CHUNK', toolCallId: 'c', toolCallName: ['f'] }, 'TOOL_CALL_CHUNK/toolCallName'],
])('a chunk with a malformed known field fails the run before expansion: %s', async (_name, chunk, place) => {
  const { result, events, client } = await respond([frame(STARTED, { type: 'TEXT_MESSAGE_CHUNK', messageId: 'first', delta: 'kept' }, chunk)], { families: [text()] });
  expect(result.failure).toMatchObject({ kind: 'malformed', message: expect.stringContaining(`${place}: `) as string });
  // Nothing came of it, not even the end of the item before.
  expect(events.map(({ type }) => type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);
  expect(selectMessages(client.store)).toMatchObject([{ content: 'kept', open: true }]);
});
