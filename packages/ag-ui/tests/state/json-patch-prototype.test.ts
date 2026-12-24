import { describe, expect, it } from 'vitest';
import { activities, selectActivities, selectState, state } from '../../src/index.js';
import { FINISHED, STARTED, frame, respond } from '../support.js';

const PATHS = ['/__proto__/isAdmin', '/constructor/prototype/isAdmin', '/a/__proto__', '/a/constructor', '/a/prototype', '/list/__proto__/isAdmin', '/list/constructor/isAdmin'];
const document = { a: {}, list: [1] };

describe('a prototype key in a patch', () => {
  it.each(PATHS)('a patch path through %s is refused and Object.prototype is unchanged', async path => {
    const before = Object.getOwnPropertyNames(Object.prototype);
    for (const operation of [{ op: 'add', path, value: true }, { op: 'replace', path, value: true }, { op: 'remove', path }, { op: 'copy', from: '/list', path }, { op: 'move', from: '/list', path },
      { op: 'copy', from: path, path: '/b' }, { op: 'move', from: path, path: '/b' }, { op: 'test', path, value: true }]) {
      const patch = [{ op: 'add', path: '/ok', value: 1 }, operation];
      const { client: { store }, result } = await respond([frame(
        STARTED, { type: 'STATE_SNAPSHOT', snapshot: document }, { type: 'STATE_DELTA', delta: patch },
        { type: 'ACTIVITY_SNAPSHOT', messageId: 'act', activityType: 'x', content: document }, { type: 'ACTIVITY_DELTA', messageId: 'act', activityType: 'x', patch }, FINISHED,
      )], { families: [state(), activities()] });
      expect(result.status).toBe('finished');
      expect([selectState(store), selectActivities(store)[0]?.content]).toEqual([document, document]);
      expect(store.warnings()).toHaveLength(2);
    }
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(before);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
    expect(([] as unknown as Record<string, unknown>).isAdmin).toBeUndefined();
  });

  // JSON.parse makes such a key an ordinary one. Copying the object around it must not turn it into the prototype.
  it('a key of that name that came inside a value stays a key when a change copies what holds it', async () => {
    const text = '{"type":"STATE_SNAPSHOT","snapshot":{"a":{"__proto__":{"isAdmin":true},"n":1}}}';
    const { client: { store } } = await respond([frame(STARTED), `data: ${text}\n\n`, frame({ type: 'STATE_DELTA', delta: [{ op: 'replace', path: '/a/n', value: 2 }] }, FINISHED)], { families: [state()] });
    const { a } = selectState(store) as { a: Record<string, unknown> };
    expect(JSON.stringify(a)).toBe('{"__proto__":{"isAdmin":true},"n":2}');
    expect([Object.getPrototypeOf(a), a.isAdmin]).toEqual([Object.prototype, undefined]);
  });
});
