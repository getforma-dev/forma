// `servedPlace` of `@getforma/a2ui/testing`: the place of a page as a server writes it, for a test that opens a whole
// page. What it writes is what the design shows (docs/design/agent-ui/SSR.md), and a conversation reads it as it reads a
// server's.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { scriptAgent } from '../../../ag-ui/src/testing.js';
import { createBasicCatalog } from '../../src/basic.js';
import { conversation, tellPerson } from '../../src/conversation.js';
import { paint, refused, servedPlace } from '../../src/testing.js';

const basicCatalog = createBasicCatalog();
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

it('writes the mark that the design shows for a server, in the element that a page names as its place', () => {
  const design = readFileSync(resolve(import.meta.dirname, '../../../../docs/design/agent-ui/SSR.md'), 'utf8');
  const [mark, threadId] = /^<template data-forma-thread="([^"]+)" data-label="Assistant" data-more><\/template>$/m.exec(design) ?? [];
  expect(threadId).toMatch(/^shopping\.[0-9a-f]{32}$/);
  expect(servedPlace('shopping', { threadId: threadId! })).toBe(`<div data-forma-place="shopping">${mark}</div>`);
  // And as the server's own code writes it: the three pieces of `Conversations::serve`.
  const server = readFileSync(resolve(import.meta.dirname, '../../../../crates/forma-a2ui/src/conversation.rs'), 'utf8');
  for (const piece of ['"<template data-forma-thread=\\""', '"\\" data-label=\\""', '"\\" data-more></template>"', '"\\"></template>"']) expect(server, piece).toContain(piece);
  // Without a thread of the test's own the id is one that a server could have made of the name, and the label is the package's.
  expect(servedPlace('shelf')).toBe('<div data-forma-place="shelf"><template data-forma-thread="shelf.1f" data-label="Assistant" data-more></template></div>');
  expect(servedPlace('shelf', { label: 'Shed', screen: false })).toBe('<div data-forma-place="shelf"><template data-forma-thread="shelf.1f" data-label="Shed"></template></div>');
  // What a test names is text in an attribute, and cannot end it.
  const hostile = servedPlace('a"b', { label: '"><script>x</script>&', threadId: '<t>' });
  expect(hostile).toBe('<div data-forma-place="a&quot;b"><template data-forma-thread="&lt;t&gt;" data-label="&quot;&gt;&lt;script&gt;x&lt;/script&gt;&amp;"></template></div>'.replace('"></template>', '" data-more></template>'));
  document.body.innerHTML = hostile;
  expect([document.querySelectorAll('script').length, document.querySelector('template')?.getAttribute('data-label')]).toEqual([0, '"><script>x</script>&']);
});

it('a conversation reads it as the place of a server: the thread, the label, and whether it has a screen to ask for', async () => {
  const screen = { version: '1.0', createSurface: { surfaceId: 'shelf', catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Text', text: 'Nothing is out.' }] } } as const;
  const open = (markup: string, ...answers: Parameters<typeof scriptAgent>) => {
    document.body.innerHTML = `<main>${markup}</main>`;
    const agent = scriptAgent(...answers);
    vi.stubGlobal('fetch', agent.fetch);
    const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: document.querySelector('[data-forma-place]'), tell: () => undefined });
    return { agent, talk };
  };
  // A thread with a screen: the page asks for the thread and then for the screen, and draws it under the label.
  const asked = open(servedPlace('shelf', { label: 'Shed' }), [], [paint([screen])]);
  expect((await asked.talk.opened).kind).toBe('done');
  expect([asked.talk.threadId, asked.agent.requests.length]).toEqual(['shelf.1f', 2]);
  const frame = document.querySelector('section[data-a2ui-surface="shelf"]');
  expect([frame?.getAttribute('aria-label'), frame?.querySelector('[data-a2ui-id="root"]')?.textContent]).toEqual(['Shed', 'Nothing is out.']);
  asked.talk.dispose();

  // A thread with nothing to ask for: the page is open at once, and no request went out.
  const quiet = open(servedPlace('shelf', { screen: false }));
  expect((await quiet.talk.opened).kind).toBe('done');
  expect([quiet.talk.threadId, quiet.agent.requests.length]).toEqual(['shelf.1f', 0]);
  quiet.talk.dispose();
});

it('`refused` is what `turn.refuse` of the server sends: the outcome of the page has the code, and the person reads the sentence for it', async () => {
  // The name and the shape, as the server's own code has them.
  const server = readFileSync(resolve(import.meta.dirname, '../../../../crates/forma-a2ui/src/conversation.rs'), 'utf8');
  const event = refused('SHELF_FULL');
  expect(event).toEqual({ type: 'CUSTOM', name: 'forma.conversation.refused', value: { version: 1, code: 'SHELF_FULL' } });
  expect(server).toContain(`pub const REFUSED: &str = "${event.name}";`);
  expect(server).toContain('json!({ "version": 1, "code": code })');

  document.body.innerHTML = `<main>${servedPlace('shelf', { screen: false })}<p id="notice" role="status"></p></main>`;
  const agent = scriptAgent([refused('SHELF_FULL')], [refused('NOT_ON_SUNDAYS')], []);
  vi.stubGlobal('fetch', agent.fetch);
  const notice = document.querySelector('#notice')!;
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: document.querySelector('[data-forma-place]'), tell: tellPerson(notice, { codes: { SHELF_FULL: 'The shelf is full. Take one off first.' } }) });
  expect(await talk.say('one more')).toMatchObject({ kind: 'refused', code: 'SHELF_FULL' });
  expect(notice.textContent).toBe('The shelf is full. Take one off first.');
  // A code that the page has no sentence for, and a run that refused nothing.
  expect(await talk.say('one more')).toMatchObject({ kind: 'refused', code: 'NOT_ON_SUNDAYS' });
  expect(notice.textContent).toBe('That was not done.');
  expect((await talk.say('one more')).kind).toBe('done');
  expect(notice.textContent).toBe('');
  talk.dispose();
});
