import { describe, expect, it } from 'vitest';
import { createChunkExpander } from '../../src/chunks.js';
import { selectMessages, text, type Event as AgUiEvent } from '../../src/index.js';
import { STARTED, frame, respond } from '../support.js';

const chunk = (fields: object): object => ({ type: 'TEXT_MESSAGE_CHUNK', ...fields });
const call = (fields: object): object => ({ type: 'TOOL_CALL_CHUNK', ...fields });
const expandAll = (...events: object[]): AgUiEvent[] => {
  const expand = createChunkExpander();
  return events.flatMap(event => expand(event as AgUiEvent));
};
/** What came out, in short: the last word of the type, the item and what it carries. */
const short = (...events: object[]): string[] => expandAll(...events).map(event => {
  const { type, messageId, toolCallId, delta, subagentRunId } = event as unknown as Record<string, string | undefined>;
  return [type?.replace(/^(TEXT_MESSAGE|TOOL_CALL)_/, ''), toolCallId ?? messageId, delta, subagentRunId && `@${subagentRunId}`].filter(Boolean).join(' ');
});
const refusal = (...events: object[]): unknown => {
  try {
    return expandAll(...events);
  } catch (error) {
    return error;
  }
};
const OPEN = chunk({ messageId: 'm', delta: 'a' });

describe('what an item is made of', () => {
  it('the start has what describes the item, the content only its text, and the end only its id', () => {
    const rawEvent = { from: 'provider' };
    expect(expandAll(
      chunk({ messageId: 'm', role: 'user', name: 'Ann', delta: 'a', subagentRunId: 's', metadata: { k: 1 }, rawEvent, timestamp: 1 }),
      call({ toolCallId: 'c', toolCallName: 'f', parentMessageId: 'm', delta: '{', subagentRunId: 's' }),
      { type: 'STEP_STARTED', stepName: 'x', subagentRunId: 's' },
    )).toEqual([
      { type: 'TEXT_MESSAGE_START', messageId: 'm', role: 'user', name: 'Ann', subagentRunId: 's', metadata: { k: 1 }, rawEvent },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'a', subagentRunId: 's', metadata: { k: 1 }, rawEvent },
      { type: 'TEXT_MESSAGE_END', messageId: 'm', subagentRunId: 's' },
      { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'f', parentMessageId: 'm', subagentRunId: 's' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'c', delta: '{', subagentRunId: 's' },
      { type: 'TOOL_CALL_END', toolCallId: 'c', subagentRunId: 's' },
      { type: 'STEP_STARTED', stepName: 'x', subagentRunId: 's' },
    ]);
  });

  it('a first chunk without text only opens, a last one with only metadata still brings it, and an empty one is nothing', () => {
    expect(expandAll(chunk({ messageId: 'm', metadata: { a: 1 } }), chunk({}), chunk({ metadata: { finish: 'stop' } }))).toEqual([
      { type: 'TEXT_MESSAGE_START', messageId: 'm', metadata: { a: 1 } },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: '', metadata: { finish: 'stop' } },
    ]);
  });

  it('a subscriber still hears of a chunk that gives no event, because it may have left a warning', async () => {
    let heard = 0;
    const { client } = await respond([frame(STARTED, OPEN)], { families: [text()] });
    client.store.subscribe(() => heard++);
    expect(heard).toBe(0);
    const { client: other } = await respond([frame(STARTED, OPEN, chunk({ extra: 1 }))], { families: [text()], store: client.store }, { threadId: 't', runId: 'r2', messages: [] });
    // The start of the request, RUN_STARTED, two for the first chunk, one for the second, and the end.
    expect(heard).toBe(6);
    expect(other.store.warnings()).toEqual(['stripped:TEXT_MESSAGE_CHUNK/extra']);
  });

  it('a stream that is cut leaves the item open, because its end never came', async () => {
    const { client, result } = await respond([frame(STARTED, OPEN)], { families: [text()] });
    expect([result.status, selectMessages(client.store)]).toEqual(['truncated', [{ id: 'm', role: 'assistant', content: 'a', open: true }]]);
  });
});

describe('what closes a chunk stream', () => {
  const EVENTS: [string, object, 'closes' | 'stands aside'][] = [
    ['a tool call chunk', call({ toolCallId: 'c', toolCallName: 'f' }), 'closes'],
    ['an explicit message', { type: 'TEXT_MESSAGE_START', messageId: 'n' }, 'closes'], ['a tool call', { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'f' }, 'closes'],
    ['a tool result', { type: 'TOOL_CALL_RESULT', messageId: 'r', toolCallId: 'c', content: '' }, 'closes'],
    ['a step', { type: 'STEP_STARTED', stepName: 's' }, 'closes'], ['a state snapshot', { type: 'STATE_SNAPSHOT', snapshot: 1 }, 'closes'],
    ['a state change', { type: 'STATE_DELTA', delta: [] }, 'closes'], ['a custom event', { type: 'CUSTOM', name: 'x', value: 1 }, 'closes'],
    ['reasoning', { type: 'REASONING_START', messageId: 'q' }, 'closes'], ['a reasoning chunk', { type: 'REASONING_MESSAGE_CHUNK', messageId: 'q', delta: 'z' }, 'closes'],
    ['the start of a run', STARTED, 'closes'], ['the end of a run', { type: 'RUN_FINISHED' }, 'closes'], ['an error', { type: 'RUN_ERROR', message: 'x' }, 'closes'],
    ['a message snapshot', { type: 'MESSAGES_SNAPSHOT', messages: [] }, 'closes'],
    ['a raw event', { type: 'RAW', event: 1 }, 'stands aside'], ['an activity snapshot', { type: 'ACTIVITY_SNAPSHOT', messageId: 'act', activityType: 'x', content: {} }, 'stands aside'],
    ['an activity change', { type: 'ACTIVITY_DELTA', messageId: 'act', activityType: 'x', patch: [] }, 'stands aside'],
    ['an encrypted value', { type: 'REASONING_ENCRYPTED_VALUE', subtype: 'message', entityId: 'm', encryptedValue: 'v' }, 'stands aside'],
    ['the start of a subagent', { type: 'SUBAGENT_STARTED', subagentRunId: 's', name: 'x' }, 'stands aside'],
  ];
  it.each(EVENTS)('%s', (_name, event, does) => {
    const [first, second, next, after] = expandAll(OPEN, event);
    expect([first?.type, second?.type]).toEqual(['TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);
    if (does === 'closes') {
      expect(next).toEqual({ type: 'TEXT_MESSAGE_END', messageId: 'm' });
      expect(after).toBeDefined();
      expect(refusal(OPEN, event, chunk({ delta: 'b' }))).toMatchObject({ rule: 'incomplete-chunk' });
    } else {
      expect([next, after]).toEqual([event, undefined]);
      expect(short(OPEN, event, chunk({ delta: 'b' })).at(-1)).toBe('CONTENT m b');
    }
  });
});

describe('what a later chunk may say', () => {
  it('another id opens another item, and the one before closes first', () => {
    expect(short(OPEN, chunk({ messageId: 'n', delta: '1' }), chunk({ delta: '2' }), chunk({ messageId: 'm', delta: 'b' }))).toEqual([
      'START m', 'CONTENT m a', 'END m', 'START n', 'CONTENT n 1', 'CONTENT n 2', 'END n', 'START m', 'CONTENT m b',
    ]);
  });

  it.each<[string, object, object, string | undefined]>([
    ['the role left out was assistant', OPEN, { role: 'assistant' }, undefined],
    ['another role than the one left out', OPEN, { role: 'user' }, 'role'],
    ['the same name', chunk({ messageId: 'm', name: 'Ann' }), { name: 'Ann' }, undefined],
    ['another name', chunk({ messageId: 'm', name: 'Ann' }), { name: 'Bob' }, 'name'],
    ['a name the first chunk did not give', OPEN, { name: 'Bob' }, 'name'],
  ])('%s', (_name, first, more, conflict) => {
    const seen = refusal(first, chunk({ ...more, delta: 'b' }));
    if (conflict) expect(seen).toMatchObject({ rule: 'conflicting-chunk', message: `TEXT_MESSAGE_CHUNK: not the ${conflict} that m was opened with` });
    else expect((seen as AgUiEvent[]).at(-1)).toEqual({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'b' });
  });

  it('another parent for a call is refused, and the same one is not', () => {
    const first = call({ toolCallId: 'c', toolCallName: 'f', parentMessageId: 'p' });
    expect(refusal(first, call({ parentMessageId: 'q' }))).toMatchObject({ rule: 'conflicting-chunk' });
    expect(short(first, call({ toolCallId: 'c', toolCallName: 'f', parentMessageId: 'p', delta: '1' }))).toEqual(['START c', 'ARGS c 1']);
  });

  it('a chunk of the other kind does not go on with the item, so it needs an id of its own', () => {
    expect(refusal(OPEN, call({ delta: '{' }))).toMatchObject({ rule: 'incomplete-chunk', message: 'TOOL_CALL_CHUNK: an item opens with a toolCallId' });
    // A message and a call may have the same id.
    expect(short(OPEN, call({ toolCallId: 'm', toolCallName: 'f', delta: '1' }))).toEqual(['START m', 'CONTENT m a', 'END m', 'START m', 'ARGS m 1']);
  });
});

describe('the lane of each subagent', () => {
  const mine = (lane: string, fields: object = {}) => chunk({ messageId: lane, delta: lane, subagentRunId: lane, ...fields });

  it('two subagents and the agent stream at once, and each goes on with its own', () => {
    expect(short(OPEN, mine('s'), mine('t'), chunk({ delta: 'b' }), chunk({ delta: '1', subagentRunId: 's' }), chunk({ delta: '2', messageId: 't' }), { type: 'RUN_FINISHED' })).toEqual([
      'START m', 'CONTENT m a', 'START s @s', 'CONTENT s s @s', 'START t @t', 'CONTENT t t @t',
      'CONTENT m b', 'CONTENT s 1 @s', 'CONTENT t 2 @t', 'END m', 'END s @s', 'END t @t', 'RUN_FINISHED',
    ]);
  });

  it('an event of one lane closes nothing in another, also when it leaves its owner out', () => {
    const START = { type: 'TEXT_MESSAGE_START', messageId: 'x', subagentRunId: 's' };
    const untagged = { type: 'TEXT_MESSAGE_CONTENT', messageId: 'x', delta: 'y' };
    expect(short(OPEN, START, untagged, { type: 'STEP_STARTED', stepName: 'q', subagentRunId: 's' }, chunk({ delta: 'b' })).at(-1)).toBe('CONTENT m b');
    // The tag of a step says nothing about the events after it.
    expect(short(OPEN, { type: 'STEP_STARTED', stepName: 'q', subagentRunId: 's' }, { type: 'CUSTOM', name: 'x', value: 1 })).toContain('END m');
    expect(short(OPEN, { ...START, messageId: 'undefined' }, { type: 'CUSTOM', name: 'x', value: 1 })).toContain('END m');
  });

  it('a call on the message of a subagent is in its lane, also when it leaves its owner out', () => {
    const CALL = { toolCallId: 'c', toolCallName: 'f', parentMessageId: 's' };
    for (const opener of [call({ ...CALL, delta: '1' }), { type: 'TOOL_CALL_START', ...CALL }]) {
      const seen = short(OPEN, mine('s'), opener, chunk({ delta: 'b' }));
      expect(seen.slice(4, 6)).toEqual(['END s @s', expect.stringMatching(/^START c/)]);
      expect(seen.at(-1)).toBe('CONTENT m b');
    }
    expect(expandAll(mine('s'), call(CALL)).at(-1)).toEqual({ type: 'TOOL_CALL_START', ...CALL, subagentRunId: 's' });
    // The message may be one that only another call has named.
    expect(short(OPEN, call({ ...CALL, parentMessageId: 'new', subagentRunId: 's' }), call({ ...CALL, toolCallId: 'd', parentMessageId: 'new' }), chunk({ delta: 'b' }))).toEqual([
      'START m', 'CONTENT m a', 'START c @s', 'END c @s', 'START d @s', 'CONTENT m b',
    ]);
    // On the agent's own message it is the agent's.
    expect(short(OPEN, mine('s'), call({ ...CALL, parentMessageId: 'm' })).slice(4)).toEqual(['END m', 'START c']);
  });

  it('whoever opens an item keeps it, the agent too, whatever tag a later event brings', () => {
    const more = { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'b' };
    const theirs = call({ toolCallId: 'c', toolCallName: 'f', subagentRunId: 's' });
    const goesOn = call({ toolCallId: 'c', delta: '1', subagentRunId: 's' });
    for (const owner of [undefined, 't']) {
      const START = { type: 'TEXT_MESSAGE_START', messageId: 'm', subagentRunId: owner };
      // A call on the message, and an event of the message itself.
      expect(short(START, call({ ...theirs, parentMessageId: 'm' }), more, goesOn).slice(1), `${owner}`).toEqual(['START c @s', 'CONTENT m b', 'ARGS c 1 @s']);
      expect(short(START, { ...more, subagentRunId: 's' }, theirs, more, goesOn).slice(2), `${owner}`).toEqual(['START c @s', 'CONTENT m b', 'ARGS c 1 @s']);
    }
  });

  it('an event of the whole run closes every lane', () => {
    for (const type of ['RUN_STARTED', 'RUN_FINISHED', 'RUN_ERROR', 'MESSAGES_SNAPSHOT']) {
      expect(short(OPEN, mine('s'), { type }).slice(4), type).toEqual(['END m', 'END s @s', type]);
    }
  });

  it('the end of a subagent closes its lane only', () => {
    for (const type of ['SUBAGENT_FINISHED', 'SUBAGENT_ERROR']) {
      expect(short(OPEN, mine('s'), { type, subagentRunId: 's' }, chunk({ delta: 'b' })).slice(4)).toEqual(['END s @s', `${type} @s`, 'CONTENT m b']);
    }
  });

  it('a chunk without an id or an owner goes on with the only open item of its kind, and more than one is refused', () => {
    expect(short(mine('s'), chunk({ delta: 'b' })).at(-1)).toBe('CONTENT s b @s');
    expect(short(call({ toolCallId: 'c', toolCallName: 'f' }), mine('s'), chunk({ delta: 'b' })).at(-1)).toBe('CONTENT s b @s');
    expect(refusal(mine('s'), mine('t'), chunk({ delta: 'b' }))).toMatchObject({ rule: 'incomplete-chunk', message: 'TEXT_MESSAGE_CHUNK: no messageId, and several are open' });
  });

  it('a chunk that gives an open item another owner is refused', () => {
    expect(refusal(OPEN, chunk({ messageId: 'm', subagentRunId: 's', delta: 'b' }))).toMatchObject({ rule: 'conflicting-chunk' });
    expect(refusal(mine('s'), chunk({ messageId: 's', subagentRunId: 't', delta: 'b' }))).toMatchObject({ rule: 'conflicting-chunk' });
  });
});
