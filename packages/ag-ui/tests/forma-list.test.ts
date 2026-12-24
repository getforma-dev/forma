// @vitest-environment happy-dom
import { createComputed, createList, createRoot, defineComponent, disposeComponent, h } from '@getforma/core';
import { expect, it } from 'vitest';
import { mirror } from '../src/forma.js';
import { createAgUiClient, createRunStore, selectMessages, snapshots, text } from '../src/index.js';
import { replayFetch } from '../src/testing.js';
import { FINISHED, REQUEST, STARTED, message } from './support.js';

it('a page that draws a list of messages runs a row again only when its own message changed', async () => {
  const restated = { type: 'MESSAGES_SNAPSHOT', messages: [{ id: 'b', role: 'assistant', content: 'xy' }, { id: 'a', role: 'assistant', content: 'one' }, { id: 'c', role: 'user', content: 'new' }] };
  const client = createAgUiClient({ url: '/run', families: [text(), snapshots()], fetch: replayFetch([STARTED, ...message('a', '1'), ...message('b', 'x', 'y'), restated, FINISHED]).fetch });
  const runs: string[] = [];
  const parent = document.createElement('ul');
  let first: Element | null = null;
  const dispose = createRoot(stop => {
    const messages = mirror(client.store, selectMessages);
    parent.append(createList(mirror(client.store, store => selectMessages(store).map(({ id }) => id)), id => id, id => {
      const own = createComputed(() => messages().find(item => item.id === id));
      return h('li', null, () => {
        const content = String(own()?.content);
        runs.push(`${own()?.id ?? ''} ${content}${own()?.open ? '…' : '.'}`);
        return content;
      }) as HTMLElement;
    }));
    return stop;
  });
  await client.run(REQUEST, { onEvent: () => { first ??= parent.firstElementChild; } });
  expect([...parent.children].map(row => row.textContent)).toEqual(['one', 'xy', 'new']);
  expect(parent.firstElementChild).toBe(first);
  // The first row did not run while the second one was written, nor the second when the snapshot changed the first.
  expect(runs).toEqual(['a …', 'a 1…', 'a 1.', 'b …', 'b x…', 'b xy…', 'b xy.', 'a one.', 'c new.']);
  dispose();
});

it('a mirror made in a component goes with it', async () => {
  const store = createRunStore();
  const reads: string[] = [];
  const Status = defineComponent(() => {
    const status = mirror(store, from => from.status());
    return h('p', null, () => { reads.push(status()); return status(); }) as HTMLElement;
  });
  const node = Status() as HTMLElement;
  const run = (runId: string) => createAgUiClient({ url: '/run', families: [], store, fetch: replayFetch([STARTED, FINISHED]).fetch }).run({ ...REQUEST, runId });
  await run('1');
  expect([node.textContent, reads]).toEqual(['finished', ['idle', 'running', 'finished']]);
  disposeComponent(node);
  await run('2');
  expect(reads).toHaveLength(3);
});
