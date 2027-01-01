import { createEffect, createRoot, createSignal } from '@getforma/core';
import { describe, expect, it } from 'vitest';
import { mirror } from '../src/forma.js';
import { createAgUiClient, createRunStore, selectMessages, selectState, state, text, type RunStore } from '../src/index.js';
import { scriptAgent } from '../src/testing.js';
import { FINISHED, REQUEST, STARTED, message } from './support.js';

/** A store that knows how many listen to it. */
function counted(): { store: RunStore; listeners: () => number } {
  const store = createRunStore();
  const subscribe = store.subscribe.bind(store);
  let listeners = 0;
  store.subscribe = listener => {
    const leave = subscribe(listener);
    listeners++;
    return () => { listeners--; leave(); };
  };
  return { store, listeners: () => listeners };
}
const play = (store: RunStore, ...events: unknown[]) => createAgUiClient({ url: '/run', families: [text(), state()], store, fetch: scriptAgent([STARTED, ...events, FINISHED]).fetch }).run(REQUEST);
const contentOf = (id: string) => (store: RunStore) => selectMessages(store).find(item => item.id === id);

describe('mirror', () => {
  it('a reader of one message does not run again when another changes', async () => {
    const { store } = counted();
    const seen: Record<string, unknown[]> = { a: [], b: [], count: [] };
    const dispose = createRoot(stop => {
      const a = mirror(store, contentOf('a'));
      const b = mirror(store, contentOf('b'));
      const count = mirror(store, from => selectMessages(from).length);
      createEffect(() => { seen.a?.push(a()?.content); });
      createEffect(() => { seen.b?.push(b()?.content); });
      createEffect(() => { seen.count?.push(count()); });
      return stop;
    });
    await play(store, ...message('a', '1', '2'), ...message('b', 'x', 'y', 'z'));
    dispose();
    // Its start, each piece, and its end, which changes `open`.
    expect(seen).toEqual({ a: [undefined, '', '1', '12', '12'], b: [undefined, '', 'x', 'xy', 'xyz', 'xyz'], count: [0, 1, 2] });
  });

  it('a list whose items are the same objects is no change, and neither is a part of the state that stayed', async () => {
    const { store } = counted();
    const lists: number[] = [];
    const parts: unknown[] = [];
    const dispose = createRoot(stop => {
      const messages = mirror(store, selectMessages);
      const plan = mirror(store, from => (selectState(from) as { plan?: unknown } | undefined)?.plan);
      createEffect(() => { lists.push(messages().length); });
      createEffect(() => { parts.push(plan()); });
      return stop;
    });
    const change = (path: string, value: unknown) => ({ type: 'STATE_DELTA', delta: [{ op: 'replace', path, value }] });
    await play(store, { type: 'STATE_SNAPSHOT', snapshot: { plan: ['one'], tick: 0 } }, change('/tick', 1), change('/tick', 2), change('/plan/0', 'two'));
    dispose();
    expect(lists).toEqual([0]);
    expect(parts).toEqual([undefined, ['one'], ['two']]);
  });

  it('a reader of a part of the state does not run again because another run began', async () => {
    const store = createRunStore();
    const snapshot = { type: 'STATE_SNAPSHOT', snapshot: { plan: { a: 1 } } };
    const change = { type: 'STATE_DELTA', delta: [{ op: 'replace', path: '/plan/a', value: 2 }] };
    const client = createAgUiClient({ url: '/run', families: [state()], store, fetch: scriptAgent([STARTED, snapshot, FINISHED], [STARTED, FINISHED], [STARTED, change, FINISHED]).fetch });
    const seen: unknown[] = [];
    const dispose = createRoot(stop => {
      const plan = mirror(store, from => (selectState(from) as { plan?: unknown } | undefined)?.plan);
      createEffect(() => { seen.push(plan()); });
      return stop;
    });
    for (const runId of ['1', '2', '3']) await client.run({ ...REQUEST, runId });
    dispose();
    expect(seen).toEqual([undefined, { a: 1 }, { a: 2 }]);
  });

  it('follows the signals its selector reads', async () => {
    const { store } = counted();
    await play(store, ...message('a', 'first'), ...message('b', 'second'));
    const [chosen, choose] = createSignal('a');
    createRoot(stop => {
      const content = mirror(store, from => contentOf(chosen())(from)?.content);
      expect(content()).toBe('first');
      choose('b');
      expect(content()).toBe('second');
      stop();
    });
  });

  it('lives and dies with its owner, a root or one run of an effect, and leaves nothing behind', async () => {
    const { store, listeners } = counted();
    const [round, setRound] = createSignal(0);
    const reads: string[] = [];
    const dispose = createRoot(stop => {
      const status = mirror(store, from => from.status());
      createEffect(() => { reads.push(status()); });
      createEffect(() => {
        round();
        const inner = mirror(store, from => from.status());
        createEffect(() => { reads.push(inner()); });
      });
      return stop;
    });
    expect(listeners()).toBe(2);
    setRound(1);
    setRound(2);
    expect(listeners()).toBe(2);
    dispose();
    expect(listeners()).toBe(0);
    reads.length = 0;
    await play(store);
    expect(store.status()).toBe('finished');
    expect(reads).toEqual([]);
  });
});
