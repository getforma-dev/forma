import { describe, expect, it } from 'vitest';
import { activities, selectActivities, selectState, state } from '../../src/index.js';
import { countValues } from '../../../shared/json.js';
import { FINISHED, STARTED, frame, respond } from '../support.js';

const TARGETS = {
  state: {
    events: (document: object, ...patches: object[][]) => [{ type: 'STATE_SNAPSHOT', snapshot: document }, ...patches.map(delta => ({ type: 'STATE_DELTA', delta }))],
    read: selectState,
  },
  'activity content': {
    events: (document: object, ...patches: object[][]) => [{ type: 'ACTIVITY_SNAPSHOT', messageId: 'a', activityType: 'x', content: document }, ...patches.map(patch => ({ type: 'ACTIVITY_DELTA', messageId: 'a', activityType: 'x', patch }))],
    read: (store: Parameters<typeof selectActivities>[0]) => selectActivities(store)[0]?.content,
  },
};

describe.each(Object.entries(TARGETS))('the caps on a patch of %s', (name, { events, read }) => {
  const run = async (document: object, ...patches: object[][]) => {
    const { result, client } = await respond([frame(STARTED, ...events(document, ...patches), FINISHED)], { families: [state(), activities()] });
    return { result, value: read(client.store) };
  };
  const refused = (limit: string) => ({ status: 'rejected', failure: { kind: 'limit', limit, message: expect.stringContaining(limit) as string } });

  it('a patch of 1,001 operations is refused whole', async () => {
    const add = (length: number) => Array.from({ length }, () => ({ op: 'add', path: '/n', value: 1 }));
    expect(await run({ n: 0 }, add(1_000))).toEqual({ result: { status: 'finished' }, value: { n: 1 } });
    expect(await run({ n: 0 }, add(1_001))).toEqual({ result: refused('maxPatchOperations'), value: { n: 0 } });
  });

  it(`thirty copy operations that double ${name} stop at 100,000 values`, async () => {
    const copies = Array.from({ length: 30 }, () => ({ op: 'copy', from: '/a', path: '/a/-' }));
    // In one patch, and one in each patch, where nothing counts the document again.
    for (const patches of [[copies], copies.map(copy => [copy])]) {
      const { result, value } = await run({ a: [1] }, ...patches);
      expect(result).toEqual(refused('maxPatchedValues'));
      // Sixteen doublings of the list hold 65,535 + 65,536 values and one more is over.
      expect(JSON.stringify(value).length).toBeLessThan(400_000);
    }
  });

  it('a document that grows by many patches passes at 100,000 values and is refused at one more', async () => {
    const list = Array.from({ length: 99_990 }, () => 0);
    const add = [{ op: 'add', path: '/a/-', value: 0 }];
    // The object, the list and its items.
    const full = await run({ a: list }, ...Array.from({ length: 8 }, () => add));
    expect([full.result.status, (full.value as { a: unknown[] }).a.length]).toEqual(['finished', 99_998]);
    const over = await run({ a: list }, ...Array.from({ length: 9 }, () => add));
    expect([over.result, (over.value as { a: unknown[] }).a.length]).toEqual([refused('maxPatchedValues'), 99_998]);
    // What is removed or replaced gives its room back, in a later patch too.
    const adds = (length: number) => Array.from({ length }, () => add);
    const freed = [...adds(4), [{ op: 'replace', path: '/b', value: 0 }], ...adds(3), [{ op: 'remove', path: '/a/0' }], add];
    const again = await run({ a: list, b: [1, 2, 3] }, ...freed);
    expect([again.result.status, (again.value as { a: unknown[] }).a.length]).toEqual(['finished', 99_997]);
    expect((await run({ a: list, b: [1, 2, 3] }, ...freed, add)).result).toEqual(refused('maxPatchedValues'));
  });
});

describe('a state that goes back with every request', () => {
  const run = async (...events: object[]) => {
    const { result, client } = await respond([frame(STARTED, ...events, FINISHED)], { families: [state()] });
    return { result, value: selectState(client.store) as unknown[] | undefined };
  };
  const over = { status: 'rejected', failure: { kind: 'limit', limit: 'maxPatchedValues', message: 'over maxPatchedValues (100000)' } };

  it('is taken with 100,000 values from a snapshot too, and refused with one more', async () => {
    const list = (length: number) => ({ type: 'STATE_SNAPSHOT', snapshot: Array.from({ length }, () => 0) });
    const full = await run(list(99_999));
    expect([full.result.status, full.value?.length]).toEqual(['finished', 99_999]);
    expect(await run(list(100_000))).toEqual({ result: over, value: undefined });
  });

  it('is counted as the server counts it: a text is one more for every 16 characters', () => {
    // `values_are_counted_as_a_page_counts_them` in crates/forma-ag-ui/tests/builder.rs has the same value.
    expect(countValues({ a: ['x'.repeat(15), 'é'.repeat(16), '\u{1F600}'.repeat(8), null, true, 1.5], ['k'.repeat(99)]: {} })).toBe(11);
  });

  it('holds the copies of a long text to a bound as well', async () => {
    const copy = { op: 'copy', from: '/0', path: '/-' };
    const text = { type: 'STATE_SNAPSHOT', snapshot: ['x'.repeat(100_000)] };
    const { result, value } = await run(text, ...Array.from({ length: 50 }, () => ({ type: 'STATE_DELTA', delta: [copy] })));
    expect(result).toEqual(over);
    // 6,251 for each text of 100,000 characters.
    expect(value).toHaveLength(15);
    // The largest text of one event is taken.
    expect((await run({ type: 'STATE_SNAPSHOT', snapshot: 'x'.repeat(1_048_000) })).result.status).toBe('finished');
  });
});
