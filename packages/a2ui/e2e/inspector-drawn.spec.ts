// The inspector beside a page that a server drew: a surface that was taken over is shown like one that the page drew.
import { expect, test as base } from './support/engine.js';
import type { hydrateWhenReady as HydrateWhenReady } from '../src/adopt.js';
import type { conversation as Converse, Conversation } from '../src/conversation.js';
import type { inspect as Inspect } from '../src/inspector.js';
import type { Rig } from './pages/rig.js';
import { open } from './support/page.js';
import { arrive, write } from './support/served.js';
declare const rig: Rig;
declare const inspect: typeof Inspect;
declare const conversation: typeof Converse;
declare const hydrateWhenReady: typeof HydrateWhenReady;
declare global { var sent: (...messages: object[]) => void; var talk: Conversation }

const PAINT = [
  { version: '1.0', createSurface: { surfaceId: 's', catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', dataModel: { title: 'Sales', name: '', rows: [{ n: 'North' }, { n: 'South' }] }, components: [
    { id: 'root', component: 'Column', children: ['title', 'list', 'name'] }, { id: 'title', component: 'Text', text: { '@path': '/title' } },
    { id: 'list', component: 'List', children: { componentId: 'row', path: '/rows' } }, { id: 'row', component: 'Text', text: { '@path': 'n' } }, { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/name' } }] } },
];

const test = base.extend<{ problems: string[] }>({ problems: async ({}, use) => { const problems: string[] = []; await use(problems); expect(problems).toEqual([]); } });

test('a surface that was taken over has its components, its readers and its counts', async ({ page, problems }) => {
  await open(page, 'inspected.ts', problems);
  await arrive(page, await write(page, [PAINT]));
  const refused = await page.evaluate(() => {
    const host = document.querySelector('main')!, title = host.querySelector('.a2ui-text');
    const taken = rig.take(host);
    inspect({ processor: taken.processor, views: taken });
    globalThis.sent = (...messages) => taken.processor.processMessages(messages as never);
    // It is the server's own element that is inspected.
    return [taken.served.map(({ refusal }) => refusal), host.querySelector('.a2ui-text') === title];
  });
  expect(refused).toEqual([[undefined], true]);

  await page.getByRole('button', { name: /^Inspector/ }).click();
  const tab = (name: string): Promise<void> => page.getByRole('tab', { name }).click();
  const rows = page.getByRole('tabpanel').locator('[role=option], [role=treeitem]');
  await tab('Surfaces');
  // A column, a title, a list with two rows, and a field.
  await expect(rows).toHaveCount(6);
  await tab('Messages');
  await page.evaluate(() => globalThis.sent({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/title', value: 'Sales, all regions' } }));
  await expect(rows.last()).toContainText('built 0, changed 1, left alone 5');
  await page.evaluate(() => globalThis.sent({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/rows/2', value: { n: 'West' } } }));
  await expect(rows.last()).toContainText('built 1, changed 0, left alone 6');
  await expect(page.locator('main')).toContainText('Sales, all regionsNorthSouthWest');
});

test('a conversation is inspected as it is, from the line after it on: what the server drew counts before anything was sent', async ({ page, problems }) => {
  await open(page, 'inspected.ts', problems);
  await arrive(page, await write(page, [PAINT]), { body: '<main><div data-forma-place="s"><template data-forma-thread="s.1f"></template>{surfaces}</div></main>' });
  // The policy of this page lets nothing be sent, and the test would hear of it.
  const early = await page.evaluate(() => {
    globalThis.talk = conversation({ url: '/agent', catalogs: [rig.basicCatalog], place: document.querySelector('[data-forma-place]'), hydrate: hydrateWhenReady, tell() {} });
    inspect(talk);
    return talk.surfaces.view('s') === undefined;
  });
  expect(early, 'the page has no surface yet when the panel is made').toBe(true);
  await page.evaluate(() => talk.opened);

  await page.getByRole('button', { name: /^Inspector/ }).click();
  const tab = (name: string): Promise<void> => page.getByRole('tab', { name }).click();
  await tab('Surfaces');
  await expect(page.getByRole('tabpanel')).toContainText('6 components, 0 not on the page');
  await tab('Messages');
  const rows = page.getByRole('tabpanel').locator('[role=option]');
  // The paint that came with the document: the page took over what the server built.
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('built 0, changed 0, left alone 6');
  await page.evaluate(() => talk.processor.processMessages([{ version: '1.0', updateDataModel: { surfaceId: 's', path: '/title', value: 'Sales, all regions' } }]));
  await expect(rows.last()).toContainText('built 0, changed 1, left alone 5');
});
