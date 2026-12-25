import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { activities, selectState, state, steps, text, type EventFamily, type Middleware } from '../../src/index.js';
import { worked } from '../processor-time.js';
import { FINISHED, REQUEST, STARTED, frame, message, respond } from '../support.js';

const FIXTURES = new URL('../../../../spec/vendor/ag-ui/upstream/spec/1.0/fixtures/', import.meta.url);
type Json = Record<string, unknown> & { type: string };

/** Every valid event document of upstream's schema fixtures. */
const VALID = readdirSync(FIXTURES).filter(name => name.endsWith('Event') && existsSync(new URL(`${name}/valid/`, FIXTURES))).flatMap(name =>
  readdirSync(new URL(`${name}/valid/`, FIXTURES)).filter(file => file.endsWith('.json')).map(file => ({
    name: `${name}/${file}`, event: JSON.parse(readFileSync(new URL(`${name}/valid/${file}`, FIXTURES), 'utf8')) as Json,
  })));

const FAMILIES = [text(), steps(), activities(), state()];
const CHUNK = { type: 'TEXT_MESSAGE_CHUNK', messageId: 'c', role: 'assistant', delta: 'x' };
const EXPANDED = [{ type: 'TEXT_MESSAGE_START', messageId: 'c', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'c', delta: 'x' }, { type: 'TEXT_MESSAGE_END', messageId: 'c' }];
const STATE = { type: 'STATE_SNAPSHOT', snapshot: 1 };

describe('what passes the reader', () => {
  it('every valid event of every type passes a client that lists no family', async () => {
    expect(new Set(VALID.map(({ event }) => event.type)).size).toBe(31);
    for (const { name, event } of VALID) {
      const stream = event.type === 'RUN_STARTED' ? [event, FINISHED] : event.type === 'RUN_FINISHED' || event.type === 'RUN_ERROR' ? [STARTED, event] : [STARTED, event, FINISHED];
      const { events, result } = await respond([frame(...stream)]);
      if (event.type === 'TEXT_MESSAGE_CHUNK' || event.type === 'TOOL_CALL_CHUNK') {
        // The schema asks a chunk for nothing, and the standard asks the first one for what opens its item.
        const kind = event.type.slice(0, -'CHUNK'.length);
        const opens = event.type === 'TEXT_MESSAGE_CHUNK' ? 'messageId' in event : 'toolCallId' in event && 'toolCallName' in event;
        expect(result.failure?.rule, name).toBe(opens ? undefined : 'incomplete-chunk');
        expect(events.map(({ type }) => type), name).toEqual(opens
          ? ['RUN_STARTED', `${kind}START`, ...('delta' in event ? [kind === 'TOOL_CALL_' ? 'TOOL_CALL_ARGS' : `${kind}CONTENT`] : []), `${kind}END`, 'RUN_FINISHED'] : ['RUN_STARTED']);
        continue;
      }
      expect(result.failure?.kind, name).toBe(event.type === 'RUN_ERROR' ? 'run-error' : undefined);
      expect(events, name).toEqual(stream);
    }
  });

  it('an event no family reduces is handed on as it is, with one warning for its type', async () => {
    const { events, client } = await respond([frame(STARTED, STATE, STATE, { type: 'RAW', event: 1 }, { type: 'CUSTOM', name: 'n', value: 1 }, ...message('m', 'x'), FINISHED)], { families: [text()] });
    expect(events.filter(({ type }) => type === STATE.type)).toEqual([STATE, STATE]);
    expect(client.store.warnings()).toEqual(['unreduced-event:STATE_SNAPSHOT']);
  });

  it('a family that looks at every event does not count as reducing it', async () => {
    const seen: string[] = [];
    const all: EventFamily<undefined> = { name: 'all', types: 'all', init: () => undefined, reduce: event => void seen.push(event.type) };
    const { client } = await respond([frame(STARTED, STATE, FINISHED)], { families: [all] });
    expect(seen).toEqual(['RUN_STARTED', 'STATE_SNAPSHOT', 'RUN_FINISHED']);
    expect(client.store.warnings()).toEqual(['unreduced-event:STATE_SNAPSHOT']);
  });
});

describe('the order of the stages', () => {
  it('middleware sees an unknown event and an unexpanded chunk before anything is checked', async () => {
    const seen: unknown[] = [];
    const future = { type: 'FUTURE_EVENT', more: [1] };
    const watch: Middleware = payload => { seen.push(payload); return payload; };
    const { events, client } = await respond([frame(STARTED, future, { ...CHUNK, extra: true }, FINISHED)], { middleware: [watch] });
    expect(seen).toEqual([STARTED, future, { ...CHUNK, extra: true }, FINISHED]);
    expect(events).toEqual([STARTED, ...EXPANDED, FINISHED]);
    expect(client.store.warnings()).toEqual(['dropped-event:FUTURE_EVENT', 'stripped:TEXT_MESSAGE_CHUNK/extra', ...EXPANDED.map(({ type }) => `unreduced-event:${type}`)]);
  });

  it('middleware translates a shape, one after the other, and null drops an event', async () => {
    const rename: Middleware = payload => ((payload as Json).type === 'OLD_STATE' ? { type: 'STATE_SNAPSHOT', snapshot: (payload as Json).value } : payload);
    const double: Middleware = payload => ((payload as Json).type === 'STATE_SNAPSHOT' ? { type: 'STATE_SNAPSHOT', snapshot: Number((payload as Json).snapshot) * 2 } : payload);
    const quiet: Middleware = payload => ((payload as Json).type === 'RAW' ? null : payload);
    const { events, client } = await respond([frame(STARTED, { type: 'OLD_STATE', value: 21 }, { type: 'RAW', event: 1 }, FINISHED)], { families: [state()], middleware: [rename, quiet, double] });
    expect(selectState(client.store)).toBe(42);
    expect(events.map(({ type }) => type)).toEqual(['RUN_STARTED', 'STATE_SNAPSHOT', 'RUN_FINISHED']);
    expect(client.store.warnings()).toEqual([]);
  });

  it('what middleware makes is checked like anything else, and it cannot hide a broken order', async () => {
    const spoil: Middleware = payload => ((payload as Json).type === 'RAW' ? { type: 'STATE_SNAPSHOT' } : payload);
    expect((await respond([frame(STARTED, { type: 'RAW', event: 1 })], { middleware: [spoil] })).result.failure).toEqual({ kind: 'malformed', message: 'STATE_SNAPSHOT/snapshot: missing' });
    const skipFirst: Middleware = payload => ((payload as Json).type === 'RUN_STARTED' ? null : payload);
    expect((await respond([frame(STARTED, FINISHED)], { middleware: [skipFirst] })).result.failure?.rule).toBe('first-event');
  });

  it('middleware that throws ends the run as an internal failure, not as a malformed event', async () => {
    const { result } = await respond([frame(STARTED, FINISHED)], { middleware: [() => { throw new Error('a bug in the page'); }] });
    expect(result).toEqual({ status: 'rejected', failure: { kind: 'internal', message: 'a bug in the page' } });
  });

  it('a replayed stream passes the same stages', async () => {
    let seen = 0;
    const history = [STARTED, { type: 'FUTURE_EVENT' }, { type: 'STATE_SNAPSHOT', snapshot: 1, extra: 1 }, FINISHED];
    const { events, client } = await respond([frame(...history, { ...STARTED, runId: 'now' }, { ...FINISHED, runId: 'now' })], { families: [state()], middleware: [payload => { seen++; return payload; }] });
    expect(seen).toBe(6);
    expect(events).toEqual([STARTED, { type: 'STATE_SNAPSHOT', snapshot: 1 }, FINISHED, { ...STARTED, runId: 'now' }, { ...FINISHED, runId: 'now' }]);
    expect(client.store.warnings()).toEqual(['dropped-event:FUTURE_EVENT', 'stripped:STATE_SNAPSHOT/extra']);
    expect((await respond([frame(...history.slice(0, 3), { type: 'STEP_FINISHED', stepName: 's' })], { families: [steps()] })).result.failure?.rule).toBe('not-open');
  });
});

describe('enforcement', () => {
  const failure = async (event: unknown) => (await respond([frame(STARTED, event)])).result.failure;

  it.each<[string, string, string]>([
    ['text that is not JSON', 'data: {no\n\n', 'an event is not JSON'],
    ['a list', 'data: [1]\n\n', 'event: type, expected object'],
    ['null', 'data: null\n\n', 'event: type, expected object'],
    ['an event without a type', 'data: {}\n\n', 'event/type: missing'],
    ['a type that is not a string', 'data: {"type":7}\n\n', 'event/type: type, expected string'],
  ])('%s is malformed', async (_name, data, problem) => {
    expect((await respond([frame(STARTED), data])).result).toEqual({ status: 'rejected', failure: { kind: 'malformed', message: problem } });
  });

  it('names the place of a malformed value and never repeats the value', async () => {
    expect(await failure({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: { secret: 'hunter2' } })).toEqual({ kind: 'malformed', message: 'TEXT_MESSAGE_CONTENT/delta: type, expected string' });
    expect((await failure({ type: 'STATE_DELTA', delta: [{ op: 'add', path: 'no-slash', value: 1 }] }))?.message).toMatch(/^STATE_DELTA\/delta\/0\/path: pattern/);
  });

  it('an unknown value takes along the closest thing that can go without it', async () => {
    const part = (type: string) => ({ type: 'image', source: { type, value: 'https://example.com/a.png' } });
    const { events, client, result } = await respond([frame(STARTED,
      { type: 'TEXT_MESSAGE_START', messageId: 'm', role: 'narrator' }, { type: 'TEXT_MESSAGE_END', messageId: 'm' },
      { type: 'MESSAGES_SNAPSHOT', messages: [{ id: '0', role: 'ghost' }, { id: '1', role: 'user', content: [part('smell'), part('url'), { type: 'hologram' }] }, { id: '2', role: 'user', content: 'x' }] },
      { type: 'STATE_DELTA', delta: [{ op: 'increment', path: '/a' }, { op: 'test', path: '/a', value: 1, note: 'kept' }] },
      { type: 'REASONING_ENCRYPTED_VALUE', subtype: 'tea-leaf', entityId: 'e', encryptedValue: 'v' },
      { ...FINISHED, outcome: { type: 'paused' } })]);
    expect(result).toEqual({ status: 'finished' });
    expect(events.slice(1)).toEqual([
      { type: 'TEXT_MESSAGE_START', messageId: 'm' }, { type: 'TEXT_MESSAGE_END', messageId: 'm' },
      { type: 'MESSAGES_SNAPSHOT', messages: [{ id: '1', role: 'user', content: [part('url')] }, { id: '2', role: 'user', content: 'x' }] },
      { type: 'STATE_DELTA', delta: [{ op: 'test', path: '/a', value: 1, note: 'kept' }] },
      // A closed set in a required place of the event itself: the event goes.
      FINISHED,
    ]);
    // Places are those of the event as it came.
    expect(client.store.warnings()).toEqual(expect.arrayContaining([
      'stripped:TEXT_MESSAGE_START/role', 'stripped:MESSAGES_SNAPSHOT/messages/0', 'stripped:MESSAGES_SNAPSHOT/messages/1/content/0', 'stripped:MESSAGES_SNAPSHOT/messages/1/content/2',
      'stripped:STATE_DELTA/delta/0', 'dropped-event:REASONING_ENCRYPTED_VALUE', 'stripped:RUN_FINISHED/outcome',
    ]));
  });

  // The checker's answer is bounded (packages/shared/check.ts, MAX_ISSUES), so an event has room for ten thousand unknown things.
  const unknowns = (inList: number, asKeys: number) => ({
    type: 'MESSAGES_SNAPSHOT', messages: Array.from({ length: inList }, () => ({ role: 'ghost' })),
    ...Object.fromEntries(Array.from({ length: asKeys }, (_, index) => [`x${index}`, 1])),
  });

  it('strips ten thousand unknown things in one pass each', async () => {
    const began = worked();
    const { events, client, result } = await respond([frame(STARTED, unknowns(5_000, 5_000), FINISHED)]);
    expect(result.status).toBe('finished');
    expect(events[1]).toEqual({ type: 'MESSAGES_SNAPSHOT', messages: [] });
    expect(client.store.warnings()).toHaveLength(100);
    // Well under a second. One pass for each of them would take minutes.
    expect(worked() - began).toBeLessThan(20_000);
  }, 30_000);

  it('an event with more unknown things than that is refused, and nothing of it is seen', async () => {
    const { events, result } = await respond([frame(STARTED, unknowns(5_000, 5_001), FINISHED)]);
    expect([result.status, result.failure?.kind]).toEqual(['rejected', 'malformed']);
    expect(events.map(({ type }) => type)).toEqual(['RUN_STARTED']);
  });

  it('a key or a type named after a built-in member is unknown, and touches no prototype', async () => {
    const names = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'];
    // As text: `__proto__` in an object literal would set the prototype instead.
    const { events, result, client } = await respond([
      frame(STARTED), ...names.map(name => `data: {"type":"${name}"}\n\n`),
      `data: {"type":"STATE_SNAPSHOT",${names.map(name => `"${name}":{"polluted":true}`).join()},"snapshot":{"__proto__":{"polluted":true}}}\n\n`, frame(FINISHED),
    ], { families: [state()] });
    expect(result).toEqual({ status: 'finished' });
    expect(events.map(({ type }) => type)).toEqual(['RUN_STARTED', 'STATE_SNAPSHOT', 'RUN_FINISHED']);
    expect(Object.keys(events[1] ?? {})).toEqual(['type', 'snapshot']);
    for (const name of names) expect(client.store.warnings()).toEqual(expect.arrayContaining([`dropped-event:${name}`, `stripped:STATE_SNAPSHOT/${name}`]));
    // In an open value it is data, and stays what it was: a key.
    const held = selectState(client.store) as object;
    expect([Object.keys(held), Object.getPrototypeOf(held)]).toEqual([['__proto__'], Object.prototype]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('what decides nothing', () => {
  it('a run gives the same result with timestamps reversed, raw events changed and every id replaced', async () => {
    const stream = (id: (name: string) => string, time: (index: number) => number, rawEvent: unknown) => [
      { ...STARTED, threadId: id('t'), runId: id('r') }, { type: 'TEXT_MESSAGE_START', messageId: id('m') }, { type: 'TEXT_MESSAGE_CONTENT', messageId: id('m'), delta: 'a' },
      { type: 'ACTIVITY_SNAPSHOT', messageId: id('act'), activityType: 'x', content: { n: 1 } }, { type: 'TEXT_MESSAGE_CONTENT', messageId: id('m'), delta: 'b' },
      { type: 'TEXT_MESSAGE_END', messageId: id('m') }, { ...FINISHED, threadId: id('t'), runId: id('r') },
    ].map((event, index) => ({ ...event, timestamp: time(index), rawEvent }));
    const read = async (events: unknown[], id: (name: string) => string) => {
      const { result, client } = await respond([frame(...events)], { families: FAMILIES }, { ...REQUEST, runId: 'other' });
      expect(client.store.conversation().map(each => each.id)).toEqual([id('m'), id('act')]);
      return { result, conversation: client.store.conversation().map(({ id: _id, ...rest }) => rest), warnings: client.store.warnings() };
    };
    const plain = (name: string) => name;
    const strange = (name: string) => `RUN_ERROR/${[...name].reverse().join('')}:__proto__ 0`;
    const first = await read(stream(plain, index => index, { type: 'x' }), plain);
    expect(first).toEqual({ result: { status: 'finished' }, conversation: [{ role: 'assistant', content: 'ab' }, { role: 'activity', activityType: 'x', content: { n: 1 } }], warnings: [] });
    expect(await read(stream(strange, index => -index, { type: 'RUN_ERROR', message: 'no' }), strange)).toEqual(first);
  });
});
