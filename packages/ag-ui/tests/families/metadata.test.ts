import { describe, expect, it } from 'vitest';
import { activities, createAgUiClient, metadata, snapshots, text, tools, type EventFamily, type Message } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, message, respond } from '../support.js';

const run = async (events: unknown[], families: EventFamily[] = [text(), activities(), snapshots(), metadata()]) => {
  const { client, result } = await respond([frame(STARTED, ...events, FINISHED)], { families });
  expect(result.status).toBe('finished');
  return { messages: client.store.conversation(), warnings: client.store.warnings() };
};
const call = (id: string, more = {}) => ({ id, type: 'function' as const, function: { name: 'f', arguments: '{}' }, ...more });

describe('metadata', () => {
  it('gathers key by key over a message, the last write wins, a value is never merged into, and null is a value', async () => {
    const [start, , end] = message('m', 'x') as object[];
    const { messages, warnings } = await run([
      { ...start, metadata: { a: 1, deep: { x: 1 }, gone: 'text' } }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'x', metadata: { deep: { y: 2 }, gone: null } }, { ...end, metadata: { 'acme/end': true } },
    ]);
    expect(messages).toEqual([{ id: 'm', role: 'assistant', content: 'x', metadata: { a: 1, deep: { y: 2 }, gone: null, 'acme/end': true } }]);
    expect(warnings).toEqual([]);
  });

  it('goes on over a message that is opened again, and over an activity whose content is replaced or changed', async () => {
    const activity = { messageId: 'act', activityType: 'x' };
    const { messages } = await run([
      { type: 'ACTIVITY_SNAPSHOT', ...activity, content: { n: 1 }, metadata: { a: 1, b: 1 } }, { type: 'ACTIVITY_SNAPSHOT', ...activity, content: { n: 2 }, metadata: { b: 2 } },
      { type: 'ACTIVITY_DELTA', ...activity, patch: [{ op: 'replace', path: '/n', value: 3 }], metadata: { c: 3 } },
      { type: 'TEXT_MESSAGE_START', messageId: 'm', metadata: { a: 1 } }, { type: 'TEXT_MESSAGE_END', messageId: 'm' }, { type: 'TEXT_MESSAGE_START', messageId: 'm', metadata: { b: 2 } }, { type: 'TEXT_MESSAGE_END', messageId: 'm' },
    ]);
    expect(messages).toEqual([
      { id: 'act', role: 'activity', activityType: 'x', content: { n: 3 }, metadata: { a: 1, b: 2, c: 3 } }, { id: 'm', role: 'assistant', content: '', metadata: { a: 1, b: 2 } },
    ]);
  });

  // The calls come from a snapshot here, so that this holds without the family that reads tool calls.
  it('of a tool call lands on that call, not on the message or its neighbour', async () => {
    const held = { id: 'a', role: 'assistant', toolCalls: [call('one'), call('two', { metadata: { old: 1, attempt: 1 } })] } as Message;
    const { messages, warnings } = await run([{ type: 'MESSAGES_SNAPSHOT', messages: [held] }, { type: 'TOOL_CALL_ARGS', toolCallId: 'two', delta: '', metadata: { attempt: 2 } }]);
    expect(messages).toEqual([{ id: 'a', role: 'assistant', toolCalls: [call('one'), call('two', { metadata: { old: 1, attempt: 2 } })] }]);
    // No family here reads tool calls, and this one does not claim to.
    expect(warnings).toEqual(['unreduced-event:TOOL_CALL_ARGS']);
  });

  describe.each([
    ['message', { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a', delta: 'x' }, (item?: Message) => item?.metadata],
    ['tool call', { type: 'TOOL_CALL_ARGS', toolCallId: 'one', delta: '' }, (item?: Message) => (item?.role === 'assistant' ? item.toolCalls?.[0]?.metadata : undefined)],
  ] as const)('the cap', (name, event, read) => {
    it(`on one ${name} passes at 1,000 keys and ends the run at one more`, async () => {
      const keys = (from: number, length: number) => Object.fromEntries(Array.from({ length }, (_, index) => [`k${from + index}`, 0]));
      const gather = async (...added: object[]) => {
        const held = { type: 'MESSAGES_SNAPSHOT', messages: [{ id: 'a', role: 'assistant', content: '', toolCalls: [call('one')] }] };
        const { client, result } = await respond([frame(STARTED, held, { type: 'TEXT_MESSAGE_START', messageId: 'a' }, ...added.map(value => ({ ...event, metadata: value })), { type: 'TEXT_MESSAGE_END', messageId: 'a' }, FINISHED)], { families: [text(), snapshots(), metadata()] });
        return { result, size: Object.keys(read(client.store.conversation()[0]) ?? {}).length };
      };
      // A key that is written again is not one more.
      expect(await gather(keys(0, 600), keys(600, 400), keys(0, 500))).toEqual({ result: { status: 'finished' }, size: 1_000 });
      expect(await gather(keys(0, 600), keys(600, 400), keys(1_000, 1))).toEqual({ result: { status: 'rejected', failure: { kind: 'limit', limit: 'maxMetadataKeys', message: 'over maxMetadataKeys (1000)' } }, size: 1_000 });
    });
  });

  it('that nests deeper than a request can carry is left out with a warning, so the conversation goes on', async () => {
    const nested = (levels: number): Record<string, unknown> => (levels === 1 ? {} : { a: nested(levels - 1) });
    const [start, , end] = message('m', 'x') as object[];
    const deep = (event: object, levels: number) => ({ ...event, metadata: { ...nested(levels), kept: true } });
    const toolCall = { toolCallId: 'c', toolCallName: 'f' };
    for (const [events, deepest, warning] of [
      [(levels: number) => [deep(start!, levels), end], 61, 'metadata-too-deep:TEXT_MESSAGE_START'],
      [(levels: number) => [deep({ type: 'TOOL_CALL_START', ...toolCall }, levels), { type: 'TOOL_CALL_END', toolCallId: 'c' }], 59, 'metadata-too-deep:TOOL_CALL_START'],
      [(levels: number) => [deep({ type: 'TOOL_CALL_RESULT', messageId: 'r', toolCallId: 'c', content: '' }, levels)], 61, 'metadata-too-deep:TOOL_CALL_RESULT'],
    ] as const) for (const [levels, warnings] of [[deepest, []], [deepest + 1, [warning]], [63, [warning]]] as const) {
      const replay = scriptAgent([STARTED, ...(warning.endsWith('RESULT') ? [{ type: 'TOOL_CALL_START', ...toolCall }, { type: 'TOOL_CALL_END', toolCallId: 'c' }] : []), ...events(levels), FINISHED], [STARTED, FINISHED]);
      const client = createAgUiClient({ url: '/run', families: [text(), tools(), metadata()], fetch: replay.fetch });
      expect((await client.run(REQUEST)).status).toBe('finished');
      expect(client.store.warnings(), `${warning} ${levels}`).toEqual(warnings);
      expect(await client.run({ ...REQUEST, runId: 'r2', messages: client.store.conversation() }), `${warning} ${levels}`).toEqual({ status: 'finished' });
      expect(JSON.stringify(replay.requests[1]).includes('"kept":true')).toBe(warnings.length === 0);
    }
  });

  it('of an event that builds nothing goes nowhere, without a warning', async () => {
    const { messages, warnings } = await run([...message('m', 'x'), { type: 'CUSTOM', name: 'n', value: 1, metadata: { a: 1 } }, { type: 'MESSAGES_SNAPSHOT', messages: [{ id: 'm', role: 'assistant', content: 'x' }], metadata: { a: 1 } }]);
    expect(messages).toEqual([{ id: 'm', role: 'assistant', content: 'x' }]);
    expect(warnings).toEqual([]);
  });

  it('never lands on a message of another kind, and says so when there is nothing to land on', async () => {
    const wrong = { type: 'ACTIVITY_DELTA', messageId: 'm', activityType: 'x', patch: [], metadata: { a: 1 } };
    const skipped = await run([...message('m', 'x'), wrong]);
    expect(skipped.messages).toEqual([{ id: 'm', role: 'assistant', content: 'x' }]);
    expect(skipped.warnings).toEqual(['not-an-activity:m', 'metadata-not-placed:ACTIVITY_DELTA']);
    const activity = { type: 'ACTIVITY_SNAPSHOT', messageId: 'act', activityType: 'x', content: { n: 1 } };
    const drawn = await run([activity, { type: 'TEXT_MESSAGE_START', messageId: 'act', metadata: { a: 1 } }, { type: 'TEXT_MESSAGE_END', messageId: 'act' }]);
    expect(drawn.messages).toEqual([{ id: 'act', role: 'activity', activityType: 'x', content: { n: 1 } }]);
    expect(drawn.warnings).toEqual(['metadata-not-placed:TEXT_MESSAGE_START']);
    // Named before the family that makes the message, it comes too early for the first event.
    const early = await run([{ type: 'TEXT_MESSAGE_START', messageId: 'm', metadata: { a: 1 } }, { type: 'TEXT_MESSAGE_END', messageId: 'm' }], [metadata(), text()]);
    expect(early.warnings).toEqual(['metadata-not-placed:TEXT_MESSAGE_START']);
  });

  it('a key named __proto__ stays a key', async () => {
    const start = '{"type":"TEXT_MESSAGE_START","messageId":"m","metadata":{"__proto__":{"isAdmin":true}}}';
    const { client } = await respond([frame(STARTED), `data: ${start}\n\n`, frame({ type: 'TEXT_MESSAGE_END', messageId: 'm', metadata: { a: 1 } }, FINISHED)], { families: [text(), metadata()] });
    const held = client.store.conversation()[0]?.metadata as Record<string, unknown>;
    expect([Object.keys(held), held.isAdmin, Object.getPrototypeOf(held)]).toEqual([['__proto__', 'a'], undefined, Object.prototype]);
  });
});
