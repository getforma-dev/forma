import { describe, expect, it } from 'vitest';
import { activities, createAgUiClient, metadata, selectActivities, text, type ActivityMessage } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, message, respond } from '../support.js';

const snapshot = (content: unknown, more = {}) => ({ type: 'ACTIVITY_SNAPSHOT', messageId: 'act', activityType: 'search', content, ...more });
const delta = (patch: unknown[], more = {}) => ({ type: 'ACTIVITY_DELTA', messageId: 'act', activityType: 'search', patch, ...more });
const run = (...events: unknown[]) => respond([frame(STARTED, ...events, FINISHED)], { families: [activities(), text()] });
const ACTIVITY = { id: 'act', role: 'activity', activityType: 'search' };

describe('activities', () => {
  it('an activity of an unknown type is kept and nothing fails', async () => {
    const { result, client } = await run(snapshot({ a: 1 }, { activityType: 'from-the-future' }));
    expect(result.status).toBe('finished');
    expect(selectActivities(client.store)).toEqual([{ ...ACTIVITY, activityType: 'from-the-future', content: { a: 1 } }]);
    expect(client.store.warnings()).toEqual([]);
  });

  it('a snapshot replaces the content, the type and the owner in place, and replace: false leaves all three', async () => {
    const later = { activityType: 'other', subagentRunId: 'two' };
    const first = snapshot({ a: 1 }, { subagentRunId: 'one' });
    const replaced = await run(first, ...message('m', 'x'), snapshot({ b: 2 }, later));
    expect(replaced.client.store.conversation()).toEqual([{ ...ACTIVITY, ...later, content: { b: 2 } }, { id: 'm', role: 'assistant', content: 'x' }]);
    expect(selectActivities((await run(first, snapshot({ b: 2 }))).client.store)).toEqual([{ ...ACTIVITY, content: { b: 2 } }]);
    expect(selectActivities((await run(first, snapshot({ b: 2 }, { ...later, replace: false }))).client.store)).toEqual([{ ...ACTIVITY, subagentRunId: 'one', content: { a: 1 } }]);
  });

  it('a change patches the content and may change the type', async () => {
    const { client } = await run(snapshot({ log: [1] }), delta([{ op: 'add', path: '/log/-', value: 2 }], { activityType: 'other' }));
    expect(selectActivities(client.store)).toEqual([{ ...ACTIVITY, activityType: 'other', content: { log: [1, 2] } }]);
  });

  it('one that is restated, or changed to what it was, stays the same object, and one that differs is taken', async () => {
    const event = { subagentRunId: 'one', metadata: { m: { x: 1 } } };
    const first = snapshot({ a: { b: 1 }, c: 2 }, event);
    const events = [first, snapshot({ c: 2, a: { b: 1 } }, event), delta([{ op: 'replace', path: '/c', value: 2 }], { metadata: { m: { x: 1 } } }), delta([]),
      snapshot({ a: { b: 1 }, c: 3 }, event), snapshot({ a: { b: 1 }, c: 3 }), snapshot({ a: { b: 1 }, c: 3 }, { ...event, metadata: { m: { x: 2 } } }), delta([], { activityType: 'other' })];
    const seen: (ActivityMessage | undefined)[] = [];
    const client = createAgUiClient({ url: '/run', families: [activities(), metadata()], fetch: scriptAgent([STARTED, ...events, FINISHED]).fetch });
    await client.run(REQUEST, { onEvent: ({ type }) => { if (type.startsWith('ACTIVITY')) seen.push(selectActivities(client.store)[0]); } });
    expect(seen.map((activity, index) => index > 0 && activity === seen[index - 1])).toEqual([false, true, true, true, false, false, false, false]);
    const last = { id: 'act', role: 'activity', content: { a: { b: 1 }, c: 3 } };
    expect(seen.slice(4)).toEqual([
      { ...last, activityType: 'search', ...event },
      { ...last, activityType: 'search', metadata: event.metadata },
      { ...last, activityType: 'search', subagentRunId: 'one', metadata: { m: { x: 2 } } },
      { ...last, activityType: 'other', subagentRunId: 'one', metadata: { m: { x: 2 } } },
    ]);
    expect(client.store.warnings()).toEqual([]);
  });

  it('a change aimed at a text message is skipped', async () => {
    const { client, result } = await run(...message('act', 'text'), delta([{ op: 'add', path: '/a', value: 1 }]), snapshot({ a: 1 }), delta([], { messageId: 'nobody' }));
    expect(result.status).toBe('finished');
    expect(client.store.conversation()).toEqual([{ id: 'act', role: 'assistant', content: 'text' }]);
    expect(client.store.warnings()).toEqual(['not-an-activity:act', 'not-an-activity:nobody']);
  });

  it('an activity patch that fails half way leaves the content as it was and warns', async () => {
    const { client, result } = await run(snapshot({ a: 1 }), delta([{ op: 'replace', path: '/a', value: 2 }, { op: 'remove', path: '/missing' }], { activityType: 'other' }));
    expect(result.status).toBe('finished');
    expect(selectActivities(client.store)).toEqual([{ ...ACTIVITY, content: { a: 1 } }]);
    expect(client.store.warnings()).toEqual(['patch-not-applied:ACTIVITY_DELTA:act: /missing does not resolve']);
  });

  it('a patch may not turn the content into something else than an object', async () => {
    for (const value of [null, [1], 'x']) {
      const { client } = await run(snapshot({ a: 1 }), delta([{ op: 'replace', path: '', value }]));
      expect(selectActivities(client.store)).toEqual([{ ...ACTIVITY, content: { a: 1 } }]);
      expect(client.store.warnings()).toEqual(['patch-not-applied:ACTIVITY_DELTA:act: the content must stay an object']);
    }
  });
});
