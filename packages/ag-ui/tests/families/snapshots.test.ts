import { describe, expect, it } from 'vitest';
import { activities, createAgUiClient, selectActivities, selectMessages, snapshots, text, type Message } from '../../src/index.js';
import { replayFetch } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, message, respond } from '../support.js';

const FAMILIES = [text(), activities(), snapshots()];
const snapshot = (...messages: Message[]) => ({ type: 'MESSAGES_SNAPSHOT', messages });
const user = (id: string, content = id): Message => ({ id, role: 'user', content });
const activity = (id: string, content = {}): Message => ({ id, role: 'activity', activityType: 'x', content });
const reasoning = (id: string): Message => ({ id, role: 'reasoning', content: id });
const ids = (messages: readonly Message[]) => messages.map(({ id }) => id).join(' ');

/** The conversation a page holds, then what it holds after the snapshot. */
async function restate(held: Message[], ...given: Message[]): Promise<{ before: Message[]; after: Message[] }> {
  let before: Message[] = [];
  const client = createAgUiClient({ url: '/run', families: FAMILIES, fetch: replayFetch([STARTED, snapshot(...held), { type: 'CUSTOM', name: 'now', value: 0 }, snapshot(...given), FINISHED]).fetch });
  const { status } = await client.run(REQUEST, { onEvent: event => { if (event.type === 'CUSTOM') before = client.store.conversation(); } });
  expect([status, client.store.warnings()]).toEqual(['finished', []]);
  expect(before).toEqual(held);
  return { before, after: client.store.conversation() };
}

describe('a message snapshot', () => {
  it('keeps the place of a message the page holds, drops one it leaves out, and puts a new one at the end', async () => {
    const { after } = await restate([user('a'), user('b'), user('c')], user('new'), user('c', 'changed'), user('newer'), user('a'));
    expect(after).toEqual([user('a'), user('c', 'changed'), user('new'), user('newer')]);
  });

  it('a message that did not change is the same object, whatever the order of its keys, and so is what is drawn of it', async () => {
    const parts: Message = { id: 'p', role: 'user', content: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }], metadata: { a: 1, b: 2 } };
    const { before, after } = await restate([user('a'), parts, user('c')], user('a'), { metadata: { b: 2, a: 1 }, role: 'user', content: parts.content, id: 'p' } as Message, user('c', 'other'));
    expect(after.map((message, index) => message === before[index])).toEqual([true, true, false]);

    const views: unknown[] = [];
    const client = createAgUiClient({ url: '/run', families: FAMILIES, fetch: replayFetch([STARTED, ...message('m', 'x'), snapshot({ id: 'm', role: 'assistant', content: 'x' }), FINISHED]).fetch });
    await client.run(REQUEST, { onEvent: ({ type }) => { if (type === 'TEXT_MESSAGE_END' || type === 'MESSAGES_SNAPSHOT') views.push(selectMessages(client.store)[0]); } });
    expect(views).toHaveLength(2);
    expect(views[1]).toBe(views[0]);
  });

  it('keeps activities and reasoning that it says nothing of, and once it carries one of a kind it declares that kind', async () => {
    const held = [user('u'), activity('a1', { n: 1 }), reasoning('r1'), activity('a2'), reasoning('r2')];
    const quiet = await restate(held, user('u'));
    expect(ids(quiet.after)).toBe('u a1 r1 a2 r2');
    expect(quiet.after.every((message, index) => message === quiet.before[index])).toBe(true);
    // Each kind by itself.
    expect(ids((await restate(held, user('u'), activity('a2'))).after)).toBe('u r1 a2 r2');
    expect(ids((await restate(held, user('u'), reasoning('r3'))).after)).toBe('u a1 a2 r3');
    expect(ids((await restate(held)).after)).toBe('a1 r1 a2 r2');
  });

  it('an activity it dropped is gone from selectActivities, one it kept is the same object, and a later change still finds it', async () => {
    const later = { type: 'ACTIVITY_DELTA', messageId: 'keep', activityType: 'x', patch: [{ op: 'add', path: '/m', value: 2 }] };
    const seen: Message[][] = [];
    const client = createAgUiClient({ url: '/run', families: FAMILIES, fetch: replayFetch([STARTED, snapshot(activity('drop'), activity('keep', { n: 1 })), snapshot(activity('keep', { n: 1 })), later, { ...later, messageId: 'drop' }, FINISHED]).fetch });
    await client.run(REQUEST, { onEvent: () => seen.push(selectActivities(client.store)) });
    expect(seen.map(ids)).toEqual(['', 'drop keep', 'keep', 'keep', 'keep', 'keep']);
    expect(seen[2]?.[0]).toBe(seen[1]?.[1]);
    expect(seen[5]).toEqual([activity('keep', { n: 1, m: 2 })]);
    expect(client.store.warnings()).toEqual(['not-an-activity:drop']);
  });

  it('restates history before a new run without a second copy of it, and an open message goes on from what it says', async () => {
    const restored = [user('q', 'question'), { id: 'a', role: 'assistant', content: 'answer' } as Message];
    const events = [STARTED, snapshot(...restored), FINISHED, { ...STARTED, runId: 'r2' }, snapshot(...restored), { type: 'TEXT_MESSAGE_START', messageId: 'b' },
      snapshot(...restored, { id: 'b', role: 'assistant', content: 'so far' }), { type: 'TEXT_MESSAGE_CONTENT', messageId: 'b', delta: ', and on' }, { type: 'TEXT_MESSAGE_END', messageId: 'b' }, { ...FINISHED, runId: 'r2' }];
    const { client, result } = await respond([frame(...events)], { families: FAMILIES }, { ...REQUEST, runId: 'r2', messages: [user('q', 'question')] });
    expect(result.status).toBe('finished');
    expect(client.store.conversation()).toEqual([...restored, { id: 'b', role: 'assistant', content: 'so far, and on' }]);
  });

  it('holds one message for each id, also when the snapshot repeats one', async () => {
    expect((await restate([user('a')], user('a', '1'), user('n', '1'), user('a', '2'), user('n', '2'))).after).toEqual([user('a', '2'), user('n', '2')]);
  });
});
