// The inspector beside a page with an agent: what it says of what went wrong, what a replay draws, and that the page is
// the same with it and without it.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test as base, type Download, type Locator, type Page } from '@playwright/test';
import type { AxeResults } from 'axe-core';
import type { Bench } from './pages/inspector.js';
import { ENTRIES } from './support/gallery.js';
import { open } from './support/page.js';
declare const bench: Bench;
declare global { var desk: ReturnType<Bench['page']>; var takeAway: () => void; var gone: WeakRef<Element>[] }

const { expect } = base;
const GALLERY = ENTRIES as (typeof ENTRIES[number] & { messages: Record<string, unknown>[] })[];

/** A page under the policy of a forma-server page, with the published stylesheet. It fails if the page reports a problem. */
const test = base.extend<{ problems: string[]; bench: void }>({
  problems: async ({}, use) => { await use([]); },
  bench: [async ({ page, problems }, use) => {
    await open(page, 'inspector.ts', problems);
    await page.evaluate(() => new Promise(resolve => {
      const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/basic.css', onload: resolve });
      document.head.append(link);
    }));
    await use();
    expect(problems).toEqual([]);
  }, { auto: true }],
});

/** A run that paints a report with a list, a sum and a field, and two that change it. */
async function converse(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { messages: m, events: e } = bench;
    await globalThis.desk.run([
      { type: 'TEXT_MESSAGE_START', messageId: 'm', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'Here is the report.' }, { type: 'TEXT_MESSAGE_END', messageId: 'm' },
      e.paint('a', m.create('s', { sendDataModel: true, dataModel: { title: 'Sales', total: 1200, rows: [{ n: 'North' }, { n: 'South' }], name: '' } }), m.components('s', [
        { id: 'root', component: 'Column', children: ['title', 'list', 'card', 'name'] }, { id: 'title', component: 'Text', text: { '@path': '/title' } },
        { id: 'list', component: 'List', children: { componentId: 'row', path: '/rows' } }, { id: 'row', component: 'Text', text: { '@path': 'n' } },
        { id: 'card', component: 'Card', child: 'sum' }, { id: 'sum', component: 'Text', text: { '@path': '/total' } }, { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/name' } }])),
      e.add('a', m.data('s', '/title', 'Sales, all regions')),
      e.add('a', m.components('s', [{ id: 'sum', component: 'CheckBox', label: 'Paid', value: true }])),
    ]);
  });
}

const start = (page: Page, isInspected = true): Promise<void> => page.evaluate(isInspected => {
  globalThis.desk = bench.page();
  if (isInspected) globalThis.takeAway = globalThis.desk.inspect();
}, isInspected);
const show = (page: Page): Promise<void> => page.getByRole('button', { name: /^Inspector/ }).click();
const tab = (page: Page, name: string): Promise<void> => page.getByRole('tab', { name }).click();
const list = (page: Page, name: string): Locator => page.getByRole('listbox', { name, exact: true }).or(page.getByRole('tree', { name, exact: true }));
const side = (page: Page): Locator => page.getByRole('tabpanel').getByRole('region');
const textOf = async (download: Download): Promise<string> => readFileSync(await download.path(), 'utf8');
/** Exports everything that is kept. */
async function exported(page: Page, isWhole: boolean): Promise<string> {
  await tab(page, 'Runs');
  await list(page, 'Runs').getByRole('option', { name: 'Everything that is kept' }).click();
  await page.getByLabel('Leave everything in').setChecked(isWhole);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export to a file' }).click()]);
  return textOf(download);
}
const surfaces = (page: Page): Promise<string[]> => page.evaluate(() => bench.drawn(document));

test('says what each message built anew, changed in place and left alone', async ({ page }) => {
  await start(page);
  await converse(page);
  await show(page);
  await tab(page, 'Messages');
  const rows = list(page, 'Messages').getByRole('option');
  await expect(rows).toHaveCount(5);
  // The two messages of the first paint came in one call. A column, a title, a list with two rows, a card, its sum and a field.
  await expect(rows.nth(0)).toContainText('drawn at once with the next');
  await expect(rows.nth(1)).toContainText('built 8, changed 0, left alone 0');
  await expect(rows.nth(2)).toContainText('built 0, changed 1, left alone 7');
  await expect(rows.nth(3)).toContainText('built 1, changed 0, left alone 7, gone 1');
  await expect(rows.nth(4)).toContainText('built 0, changed 0, left alone 8');
  await rows.nth(2).click();
  await expect(side(page)).toContainText('Changed in placetitle');
  // A row that stays where it is, is not changed. What a secret field holds is in no attribute, and is a change too.
  await page.evaluate(() => {
    const { messages: m } = bench;
    for (const message of [m.data('s', '/rows/2', { n: 'West' }), m.components('s', [{ id: 'name', component: 'TextField', label: 'Name', variant: 'obscured', value: { '@path': '/name' } }]), m.data('s', '/name', 'Ada')]) globalThis.desk.send(message);
  });
  await expect(rows.nth(5)).toContainText('built 1, changed 0, left alone 8');
  await expect(rows.nth(6)).toContainText('built 0, changed 1, left alone 8');
  await expect(rows.nth(7)).toContainText('built 0, changed 1, left alone 8');
  await tab(page, 'Runs');
  await list(page, 'Runs').getByRole('option', { name: /run-1/ }).click();
  await expect(side(page)).toContainText('Built anew10');
});

test('looks at nothing for a tab that is not in sight', async ({ page }) => {
  await start(page);
  await converse(page);
  // How often the panel reads what the surface shows, which only one of its tabs does.
  await page.evaluate(() => {
    const { desk } = globalThis;
    const view = desk.views.view('s')!;
    let reads = 0;
    Object.assign(globalThis, { reads: () => reads });
    desk.views.view = () => ({ ...view, get instances() { reads += 1; return view.instances; } });
  });
  const reads = async (): Promise<number> => {
    await page.evaluate(async () => { for (let time = 0; time < 3; time += 1) { globalThis.desk.send(bench.messages.data('s', '/title', `${Math.random()}`)); await new Promise(resolve => setTimeout(resolve, 250)); } });
    return page.evaluate(() => (globalThis as unknown as { reads(): number }).reads());
  };
  const rowsIn = (): Promise<number> => page.evaluate(() => document.querySelector('forma-a2ui-inspector')!.shadowRoot!.querySelectorAll('.row').length);
  expect([await reads(), await rowsIn()]).toEqual([0, 0]);
  await show(page);
  expect(await reads()).toBe(0);
  await tab(page, 'Surfaces');
  const seen = await reads();
  expect(seen).toBeGreaterThan(2);
  await tab(page, 'Events');
  expect(await reads()).toBe(seen);
  await page.getByRole('button', { name: 'Close' }).click();
  expect(await reads()).toBe(seen);
});

test('leads from the button to the cause of what went wrong', async ({ page }) => {
  await start(page);
  await converse(page);
  await page.evaluate(async () => {
    const { messages: m, events: e } = bench;
    await globalThis.desk.run([e.add('a', m.components('s', [{ id: 'title', component: 'Text', text: 42 }]))]);
    await globalThis.desk.run([e.paint('b', m.create('t'), m.components('t', [{ id: 'root', component: 'Column', children: ['chart', 'total'] }, { id: 'total', component: 'Text', text: { '@path': '/totl' } }]), m.data('t', '/total', 7))]);
    await globalThis.desk.run([], { end: null });
    await globalThis.desk.run([], { response: { status: 409, body: { error: 'It was answered.', code: 'INTERRUPT_ANSWERED' } } });
    await globalThis.desk.run([{ type: 'STEP_STARTED', stepName: 'look' }, { type: 'STEP_FINISHED', stepName: 'look' }]);
  });
  const opener = page.getByRole('button', { name: /^Inspector/ });
  await expect(opener).toHaveText('Inspector: 5 errors');
  await opener.click();
  // It opens at the first problem: a value of the wrong type, with the value.
  await expect(side(page)).toContainText('Error: VALIDATION_FAILED');
  await expect(side(page)).toContainText('Place/components/0/text');
  await expect(side(page)).toContainText('The message has there42');
  await side(page).getByRole('button', { name: 'The message' }).click();
  await expect(side(page)).toContainText('The page refused this message, so it changed nothing.');
  await side(page).getByRole('button', { name: 'The event that carried it' }).click();
  await expect(side(page).getByRole('heading')).toHaveText('ACTIVITY_DELTA');
  // A component that never came.
  await tab(page, 'Problems');
  const rows = list(page, 'Problems').getByRole('option');
  await rows.filter({ hasText: 'INTEGRITY_ERROR' }).first().click();
  await expect(side(page)).toContainText("non-existent component 'chart'");
  // A run that was cut, an answer that was refused, and events that nothing reads.
  await rows.filter({ hasText: 'run truncated' }).click();
  await expect(side(page)).toContainText('The stream ended before the run did.');
  await rows.filter({ hasText: 'run rejected' }).click();
  await expect(side(page)).toContainText('The question was answered already');
  await rows.filter({ hasText: 'unreduced-event:STEP_STARTED' }).click();
  await expect(side(page)).toContainText('Add its family to createAgUiClient');
  // A value that goes nowhere is no error. The component says where it looks and what is there, and the data who reads it.
  await tab(page, 'Surfaces');
  await page.getByRole('combobox', { name: 'Surface' }).selectOption('t');
  await list(page, 'Components').getByRole('treeitem', { name: 'Text total nothing at /totl' }).click();
  await expect(side(page)).toContainText('Reads /totlNothing is there. / has "total".');
  await expect(list(page, 'Components').getByRole('treeitem', { name: /chart unresolved-reference/ })).toBeVisible();
  await tab(page, 'Data');
  await page.getByRole('combobox', { name: 'Surface' }).selectOption('t');
  await list(page, 'Data').getByRole('treeitem', { name: 'total: 7' }).click();
  await expect(side(page)).toContainText('No component reads it.');
});

test('shows an error of the drawing under the message that it was drawn for', async ({ page }) => {
  await start(page);
  await page.evaluate(async () => {
    const { messages: m, events: e } = bench;
    await globalThis.desk.run([
      e.paint('b', m.create('b'), m.components('b', [{ id: 'root', component: 'Text', text: { '@call': 'formatString', args: { value: '${nofn(1)}' } } }])),
      e.paint('c', m.create('c'), m.components('c', [{ id: 'root', component: 'Text', text: 'Fine' }])), e.add('c', m.data('c', '/x', 1)),
    ]);
  });
  await show(page);
  await expect(side(page)).toContainText('Error: EXPRESSION_ERROR');
  await side(page).getByRole('button', { name: 'The message before it' }).click();
  await expect(side(page).getByRole('heading').first()).toHaveText('updateComponents b');
  await expect(side(page)).toContainText('Error: EXPRESSION_ERROR');
  const rows = list(page, 'Messages').getByRole('option');
  await rows.filter({ hasText: 'updateDataModel' }).click();
  await expect(side(page).getByRole('heading').first()).toHaveText('updateDataModel c');
  await expect(side(page)).not.toContainText('EXPRESSION_ERROR');
});

test('a recorded run replays to the same DOM', async ({ page }) => {
  await start(page);
  const live: string[][] = [];
  const note = async (): Promise<void> => { live.push(await surfaces(page)); };
  await converse(page);
  await note();
  await page.getByLabel('Name').fill('Ada');
  // Where the focus is, the recording does not say.
  await page.getByLabel('Name').blur();
  await note();
  // A second surface, a new paint of the first one, which stays in front of it, and one that is taken away.
  for (const kind of ['second', 'again', 'change', 'complete', 'arrive', 'remove'] as const) {
    await page.evaluate(async kind => {
      const { messages: m, events: e } = bench;
      const paint = (text: string) => [m.create(kind === 'second' ? 't' : 's'), m.components(kind === 'second' ? 't' : 's', [{ id: 'root', component: 'Text', text }, ...(kind === 'again' ? [{ id: 'other', component: 'Text', text: 'x' }] : [])])];
      if (kind === 'second') await globalThis.desk.run([e.paint('b', ...paint('Second'))]);
      else if (kind === 'again') await globalThis.desk.run([e.paint('a', ...paint('First, once more'))]);
      else if (kind === 'change') globalThis.desk.send(m.components('s', [{ id: 'root', component: 'Column', children: ['other', 'never'] }]));
      // The sentence that says that something is missing goes when it comes after all.
      else if (kind === 'complete') globalThis.desk.processor.complete();
      else if (kind === 'arrive') globalThis.desk.send(m.components('s', [{ id: 'never', component: 'Text', text: 'Here it is' }]));
      else globalThis.desk.send(m.remove('t'));
      await new Promise(resolve => setTimeout(resolve));
    }, kind);
    await note();
  }
  await show(page);
  const text = await exported(page, true);
  const replayed = await page.evaluate(async text => {
    const recording = bench.readRecording(text);
    globalThis.desk.host.remove();
    const host = document.createElement('div');
    document.body.append(host);
    const player = bench.replay(recording, host, { catalogs: [bench.basicCatalog] });
    const at = async (position: number): Promise<string[]> => {
      await player.go(position);
      return bench.drawn(host);
    };
    const [all, back]: string[][][] = [[], []];
    for (let position = 0; position <= player.length; position += 1) all!.push(await at(position));
    for (let position = player.length; position >= 0; position -= 1) back!.unshift(await at(position));
    return { all: all!, back: back!, events: recording.runs[0]!.events.length };
  }, text);
  // One way and the other.
  expect(replayed.back).toEqual(replayed.all);
  // What the page showed is there, in this order, and at the end is the page as it was.
  let from = 0;
  for (const shown of live) {
    const found = replayed.all.findIndex((each, index) => index >= from && JSON.stringify(each) === JSON.stringify(shown));
    expect(found, JSON.stringify([shown, replayed.all.slice(from)], null, 1)).toBeGreaterThanOrEqual(0);
    from = found;
  }
  expect(replayed.all.at(-1)).toEqual(live.at(-1));
  expect(new Set(live.map(each => JSON.stringify(each))).size).toBe(live.length);
  expect(replayed.events).toBe(8);
});

test('a run that reads more than one turn of a page may is replayed whole', async ({ page }) => {
  await start(page);
  // What the functions of a surface may read counts for each turn of the page: ten million characters. This is more.
  await page.evaluate(async () => {
    const { messages: m } = bench;
    const box = (id: string) => ({ id, component: 'CheckBox', label: id, value: { '@call': 'length', args: { value: { '@path': '/long' }, min: 5 } } });
    globalThis.desk.send(m.create('s', { dataModel: { long: 'x'.repeat(200_000) }, components: [{ id: 'root', component: 'Column', children: ['a'] }, box('a'), box('b')] }));
    for (let time = 0; time < 120; time += 1) {
      await new Promise(resolve => setTimeout(resolve));
      globalThis.desk.send(m.components('s', [{ id: 'root', component: 'Column', children: [time % 2 ? 'a' : 'b'] }]));
    }
  });
  const shown = await surfaces(page);
  await expect(page.getByLabel('a', { exact: true })).toBeChecked();
  await show(page);
  const text = await exported(page, true);
  const drawn = await page.evaluate(async text => {
    const host = document.createElement('div');
    document.body.append(host);
    const player = bench.replay(bench.readRecording(text), host, { catalogs: [bench.basicCatalog] });
    void player.go(60);
    await player.go(player.length);
    return [player.position, player.length, bench.drawn(host)[0], host.querySelector('input')!.checked] as const;
  }, text);
  expect(drawn).toEqual([121, 121, shown[0], true]);
});

test('every entry of the gallery replays to the same DOM after each message', async ({ page, problems }) => {
  test.setTimeout(120_000);
  const { wrong, compared } = await page.evaluate(async entries => {
    const wrong: string[] = [];
    let compared = 0;
    /** Until each picture is there or is not. */
    const turn = async (): Promise<void> => {
      do await new Promise(resolve => setTimeout(resolve)); while (document.querySelector('[data-state=loading]'));
    };
    for (const { id, messages, ended } of entries) {
      const set = bench.page();
      const html = (host: Element): string => bench.drawn(host).join('\n');
      let text = '';
      // The file as the button gives it, without the browser's download.
      const { createObjectURL } = URL;
      URL.createObjectURL = blob => { text = blob as unknown as string; return createObjectURL(blob); };
      const stop = set.inspect();
      const live = [html(set.host)];
      for (const message of messages) { set.send(message); await turn(); live.push(html(set.host)); }
      if (ended) { set.processor.complete(); await turn(); live.push(html(set.host)); }
      const panel = document.querySelector('forma-a2ui-inspector')!.shadowRoot!;
      const press = (name: string): void => [...panel.querySelectorAll('button')].find(({ textContent }) => textContent!.startsWith(name))!.click();
      press('Inspector');
      press('Runs');
      panel.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
      panel.addEventListener('click', event => { if ((event.target as Element).tagName === 'A') event.preventDefault(); }, { capture: true });
      press('Export');
      const recording = bench.readRecording(await (text as unknown as Blob).text());
      URL.createObjectURL = createObjectURL;
      stop();
      set.views.dispose();
      set.host.remove();
      const host = document.createElement('div');
      document.body.append(host);
      const player = bench.replay(recording, host, { catalogs: [bench.basicCatalog] });
      for (const [position, expected] of live.entries()) {
        await player.go(position);
        await turn();
        compared += 1;
        if (html(host) !== expected) wrong.push(`${id} step ${position}`);
      }
      // And at once.
      void player.go(0);
      await player.go(live.length - 1);
      await turn();
      if (html(host) !== live.at(-1)) wrong.push(`${id} at once`);
      player.dispose();
      if (host.childNodes.length > 0) wrong.push(`${id} leaves something`);
      host.remove();
    }
    return { wrong, compared };
  }, GALLERY.map(({ id, messages, ended }) => ({ id, messages, ended })));
  // Pictures that the policy of this page does not let in.
  problems.splice(0, Infinity, ...problems.filter(problem => !/Content Security Policy/.test(problem)));
  expect(wrong).toEqual([]);
  expect(compared).toBeGreaterThan(200);
});

test('the replay stands in a page of its own, forwards and back, and a file opens there', async ({ page }) => {
  await start(page);
  await converse(page);
  await show(page);
  const shown = await surfaces(page);
  await tab(page, 'Runs');
  await list(page, 'Runs').getByRole('option', { name: /run-1/ }).click();
  await page.getByRole('button', { name: 'Replay' }).click();
  const frame = page.frameLocator('iframe[title="The replay"]');
  const inFrame = (): Promise<string[]> => page.evaluate(() => bench.drawn(document.querySelector('forma-a2ui-inspector')!.shadowRoot!.querySelector('iframe')!.contentDocument!));
  const status = page.getByRole('tabpanel').getByRole('status');
  await expect(status).toHaveText('Step 5 of 5');
  expect(await inFrame()).toEqual(shown);
  // The page's stylesheet is in it, which the policy lets in as an object only.
  expect(await frame.locator('.a2ui-column').evaluate(element => getComputedStyle(element).display)).toBe('flex');
  // One by one, with the keyboard: now the first message has its own count.
  await list(page, 'Steps').focus();
  await page.keyboard.press('Home');
  await expect(status).toHaveText('Step 0 of 5');
  expect(await inFrame()).toEqual([]);
  await page.keyboard.press('ArrowDown');
  await expect(status).toHaveText('Step 1 of 5: built 0, changed 0, left alone 0');
  await page.keyboard.press('ArrowDown');
  await expect(status).toHaveText('Step 2 of 5: built 8, changed 0, left alone 0');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(status).toHaveText('Step 3 of 5: built 0, changed 1, left alone 7');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(frame.locator('.a2ui-text').first()).toHaveText('Sales');
  await page.getByRole('button', { name: 'Last' }).click();
  await expect(frame.locator('.a2ui-text').first()).toHaveText('Sales, all regions');
  expect(await surfaces(page)).toEqual(shown);

  // A file that was exported as it comes, with stand-ins, draws the same components.
  const text = await exported(page, false);
  expect(text).not.toMatch(/Sales|North|report\./);
  await tab(page, 'Replay');
  await page.getByLabel('Open a file').setInputFiles({ name: 'run.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(status).toHaveText('Step 5 of 5. With stand-ins for what was written');
  const shape = (html: string): string => html.replace(/>[^<]+</g, '>·<').replace(/ (data-a2ui-id|data-a2ui-surface|id|for|aria-label|aria-labelledby|aria-describedby)="[^"]*"/g, '');
  expect((await inFrame()).map(shape)).toEqual(shown.map(shape));
  await page.getByLabel('Open a file').setInputFiles({ name: 'run.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"another"}') });
  await expect(status).toContainText('This is no recording that can be read');
  expect(await frame.locator('body').count()).toBe(0);
});

test('a page behaves the same with the inspector and without it', async ({ page }) => {
  test.setTimeout(120_000);
  /** All that a page, a server and a screen reader can tell of a conversation, in its order. */
  const behaviour = (inspected: '' | 'closed' | 'Messages' | 'Surfaces'): Promise<string[]> => page.evaluate(async inspected => {
    const { messages: m, events: e } = bench;
    const log: string[] = [];
    const set = bench.page();
    const { client, processor, bridge, host } = set;
    /** How many microtasks the end of a run takes to reach the page. */
    let turns: number | undefined;
    client.store.subscribe(() => {
      log.push(`store ${client.store.status()} ${client.store.conversation().length}`);
      if (client.store.status() === 'running') return;
      turns = 0;
      void (async () => { for (let count = 0; count < 100 && turns !== undefined; count += 1) { await undefined; if (turns !== undefined) turns += 1; } })();
    });
    processor.onReport(({ code, message }) => log.push(`report ${code} ${message}`));
    processor.onAction(({ name, context }) => log.push(`action ${name} ${JSON.stringify(context)}`));
    processor.onSurfaceCreated(({ id, dataModel }) => { log.push(`created ${id}`); dataModel.subscribe('/name', value => log.push(`name ${String(value)}`)); });
    processor.onSurfaceDeleted(id => log.push(`deleted ${id}`));
    const nameOf = (node: Node): string => (node instanceof Element ? `${node.localName}${node.getAttribute('data-a2ui-id') ?? ''}` : node.nodeName);
    const observer = new MutationObserver(records => {
      for (const { type, target, attributeName, addedNodes, removedNodes } of records) log.push(`dom ${type} ${nameOf(target)} ${attributeName ?? ''} ${[...addedNodes].map(nameOf)} ${[...removedNodes].map(nameOf)} ${type === 'characterData' ? target.nodeValue : ''}`);
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    const failed = (event: PromiseRejectionEvent): void => { log.push(`rejected ${String(event.reason)}`); event.preventDefault(); };
    addEventListener('unhandledrejection', failed);
    const keys = (event: Event): void => { log.push(`${event.type} ${nameOf(event.target as Node)}`); };
    for (const type of ['focusin', 'input', 'change', 'click']) document.addEventListener(type, keys);

    const stop = inspected ? set.inspect() : undefined;
    // The panel stands beside the body. That it comes is all that the page can see of it.
    await null;
    log.splice(0);
    const panel = document.querySelector('forma-a2ui-inspector')?.shadowRoot;
    const press = (name: string): void => [...panel?.querySelectorAll('button') ?? []].find(({ textContent }) => textContent!.startsWith(name))?.click();
    if (inspected && inspected !== 'closed') { press('Inspector'); press(inspected); (document.activeElement as HTMLElement | null)?.blur(); }
    log.splice(0);

    const hooks = bridge.hooks(client.store);
    const answers = new Map<string, () => Response>();
    const send = (events: object[], runId: string) => {
      answers.set(runId, () => new Response([{ type: 'RUN_STARTED', threadId: 'thread', runId }, ...events, { type: 'RUN_FINISHED', threadId: 'thread', runId }].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } }));
      return client.run({ threadId: 'thread', runId, messages: [] }, {
        onRequest(input) { log.push(`request ${JSON.stringify(input)}`); hooks.onRequest(input); },
        onEvent(event) { hooks.onEvent(event); log.push(`event ${event.type}`); if (event.type === 'STATE_SNAPSHOT') throw new Error('a hook of the page'); },
        onBytes: total => log.push(`bytes ${total}`),
      });
    };
    set.answerWith(({ runId }) => answers.get(runId)!());
    const { reportError } = globalThis;
    globalThis.reportError = error => void log.push(`error ${String(error)}`);
    const run = async (events: object[], runId: string): Promise<void> => {
      const promise = send(events, runId);
      // One while the other is open, which nobody handles.
      void send([], `${runId}-late`);
      const result = await promise;
      log.push(`settled ${JSON.stringify(result)} after ${turns}`);
      turns = undefined;
      bridge.settled(result);
    };
    await run([
      { type: 'STATE_SNAPSHOT', snapshot: { a: 1 } },
      e.paint('a', m.create('s', { dataModel: { name: 'Ada', rows: [1, 2] } }), m.components('s', [
        { id: 'root', component: 'Column', children: ['name', 'list', 'go', 'late'] }, { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/name' } }, { id: 'go', component: 'Button', child: 'word', action: { event: { name: 'go', context: { name: { '@path': '/name' } } } } },
        { id: 'word', component: 'Text', text: 'Go' }, { id: 'list', component: 'List', children: { componentId: 'row', path: '/rows' } }, { id: 'row', component: 'Text', text: { '@path': '.' } }])),
      e.add('a', m.components('s', [{ id: 'word', component: 'Text', text: 7 }]), m.data('s', '/rows/2', 3), { version: '1.0', other: {} }),
    ], 'one');
    const field = host.querySelector('input')!;
    field.focus();
    field.value = 'Bo';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    host.querySelector('button')!.click();
    await new Promise(resolve => setTimeout(resolve, 300));
    await run([e.paint('a', m.create('s', { dataModel: { name: 'Cy', rows: [2] } }), m.components('s', [{ id: 'root', component: 'Column', children: ['name'] }, { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/name' } }]))], 'two');
    log.push(`focus ${nameOf(document.activeElement!)}`, `subscriptions ${processor.activeSubscriptions()}`, `keys ${[client, processor, processor.surface('s')!.dataModel].map(each => Object.keys(each).length)}`, host.innerHTML);
    // Long enough for what is said after a while.
    await new Promise(resolve => setTimeout(resolve, 1_500));
    stop?.();
    log.push(`own ${[client, processor, processor.surface('s')!.dataModel].map(each => Object.getOwnPropertyNames(each).length)}`);
    globalThis.reportError = reportError;
    observer.disconnect();
    removeEventListener('unhandledrejection', failed);
    for (const type of ['focusin', 'input', 'change', 'click']) document.removeEventListener(type, keys);
    client.dispose();
    set.views.dispose();
    host.remove();
    return log.filter(line => !line.includes('FORMA-A2UI-INSPECTOR') && !line.includes('forma-a2ui-inspector'));
  }, inspected);
  const without = await behaviour('');
  expect(without.length).toBeGreaterThan(50);
  for (const kind of ['report', 'action', 'dom', 'rejected', 'error', 'bytes', 'settled', 'name']) expect(without.some(line => line.startsWith(`${kind} `)), kind).toBe(true);
  // Twice without it, so that what differs by itself would show.
  expect(await behaviour('')).toEqual(without);
  for (const inspected of ['closed', 'Messages', 'Surfaces'] as const) expect(await behaviour(inspected), inspected).toEqual(without);
});

test('holds on to no surface and no run that is gone, and leaves nothing after a hundred times', async ({ page }) => {
  await start(page);
  await converse(page);
  await show(page);
  // It has looked at everything there is of the surface.
  for (const name of ['Messages', 'Surfaces', 'Data', 'Events']) {
    await tab(page, name);
    await page.getByRole('tabpanel').locator('.row').nth(1).click();
  }
  await page.evaluate(async () => {
    const { desk } = globalThis;
    const { processor, host } = desk;
    const surface = processor.surface('s')!;
    globalThis.gone = [surface, surface.dataModel, desk.views.view('s')!, host.querySelector('.a2ui-surface')!, host.querySelector('.a2ui-checkbox')!].map(each => new WeakRef(each) as WeakRef<Element>);
    desk.send(bench.messages.remove('s'));
    desk.reports.length = 0;
    await new Promise(resolve => setTimeout(resolve, 500));
  });
  const session = await page.context().newCDPSession(page);
  const collect = async (): Promise<Record<string, number>> => {
    await session.send('HeapProfiler.collectGarbage');
    const { metrics } = await session.send('Performance.getMetrics');
    return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
  };
  await session.send('Performance.enable');
  await collect();
  expect(await page.evaluate(() => globalThis.gone.map(each => each.deref() === undefined))).toEqual([true, true, true, true, true]);

  await page.evaluate(() => globalThis.takeAway());
  await converse(page);
  const cycle = (times: number): Promise<number> => page.evaluate(async times => {
    globalThis.gone = [];
    for (let time = 0; time < times; time += 1) {
      const stop = globalThis.desk.inspect();
      const host = document.querySelector('forma-a2ui-inspector')!;
      host.shadowRoot!.querySelector('button.open')!.dispatchEvent(new Event('click'));
      globalThis.desk.send(bench.messages.data('s', '/title', `${time}`));
      globalThis.gone.push(new WeakRef(host));
      stop();
      stop();
    }
    await new Promise(resolve => setTimeout(resolve, 100));
    return document.querySelectorAll('forma-a2ui-inspector').length;
  }, times);
  // What the first times make once and for all is no leak.
  expect(await cycle(5)).toBe(0);
  const before = await collect();
  await cycle(100);
  const after = await collect();
  expect(await page.evaluate(() => globalThis.gone.filter(each => each.deref()).length)).toBe(0);
  expect(after.JSEventListeners).toBe(before.JSEventListeners);
  expect(after.Nodes! - before.Nodes!).toBeLessThan(20);
  expect(after.JSHeapUsedSize! - before.JSHeapUsedSize!).toBeLessThan(1_000_000);
  expect(await page.evaluate(() => [globalThis.desk.client, globalThis.desk.processor, globalThis.desk.processor.surface('s')!.dataModel].map(each => Object.getOwnPropertyNames(each)))).toEqual([['store', 'run', 'stop', 'dispose'], [], ['watches']]);
});

test('a hostile run stays text, and a long one stays quick', async ({ page }) => {
  test.setTimeout(180_000);
  await start(page);
  const evil = '<img src=x onerror="globalThis.owned=1"><script>globalThis.owned=1</script>\u202e';
  await page.evaluate(async evil => {
    const { messages: m, events: e } = bench;
    await globalThis.desk.run([
      { type: 'CUSTOM', name: evil, value: { [evil]: evil, ['__proto__x']: 1 } },
      e.paint(evil, m.create('s', { dataModel: JSON.parse(`{"${'k'.repeat(300)}": 1, "evil": ${JSON.stringify(evil)}}`) as object }), m.components('s', [{ id: 'root', component: 'Text', text: { '@path': '/evil' } }])),
      e.add(evil, m.components('s', [{ id: 'root', component: evil }]), m.data(evil, `/${evil}`, evil), JSON.parse('{"version":"1.0","updateDataModel":{"surfaceId":"s","path":"/a","value":{"__proto__":{"owned":1}}}}') as Record<string, unknown>),
    ], { end: { type: 'RUN_ERROR', message: evil, code: evil } });
    // No JSON, and one that is live.
    const circle: Record<string, unknown> = { version: '1.0' };
    circle.self = circle;
    globalThis.desk.send(circle);
    globalThis.desk.send({ get version(): string { throw new Error(evil); } });
  }, evil);
  await show(page);
  for (const name of ['Problems', 'Runs', 'Events', 'Messages', 'Surfaces', 'Data']) {
    await tab(page, name);
    const rows = page.getByRole('tabpanel').locator('.split > .list .row');
    const count = await rows.count();
    expect(count, name).toBeGreaterThan(0);
    // A press on a row of a tree also closes what is below it.
    for (let index = 0; index < Math.min(count, await rows.count()); index += 1) await rows.nth(index).click();
    await expect(page.getByRole('tabpanel').locator('img, script, b')).toHaveCount(0);
  }
  await tab(page, 'Messages');
  await expect(list(page, 'Messages').getByRole('option', { name: /REFUSED/ })).toHaveCount(5);
  const text = await exported(page, true);
  await tab(page, 'Replay');
  await page.getByLabel('Open a file').setInputFiles({ name: 'run.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByRole('tabpanel').getByRole('status')).toContainText(/^Step \d+ of/);
  expect(await page.evaluate(() => [(globalThis as { owned?: number }).owned, ({} as { owned?: number }).owned])).toEqual([undefined, undefined]);

  // A hundred thousand small events. The last ten thousand are kept, and a row is made only for what is in sight.
  await tab(page, 'Events');
  await page.evaluate(async () => {
    const events = Array.from({ length: 99_998 }, (_, index) => ({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: `${index} ` }));
    await globalThis.desk.run([{ type: 'TEXT_MESSAGE_START', messageId: 'm', role: 'assistant' }, ...events, { type: 'TEXT_MESSAGE_END', messageId: 'm' }]);
  });
  const events = list(page, 'Events');
  await expect(page.getByRole('tabpanel')).toContainText(/earlier events not kept\./);
  await expect.poll(async () => Number(await events.getByRole('option').first().getAttribute('aria-setsize'))).toBeGreaterThanOrEqual(10_000);
  expect(Number(await events.getByRole('option').first().getAttribute('aria-setsize'))).toBeLessThanOrEqual(11_000);
  await events.focus();
  for (const key of ['End', 'PageUp', 'Home', 'End']) {
    await page.keyboard.press(key);
    expect(await events.getByRole('option').count()).toBeLessThan(60);
  }
  // The panel looks five times a second, so the end may be a moment away.
  await expect(async () => {
    await page.keyboard.press('End');
    await expect(side(page).getByRole('heading')).toHaveText('RUN_FINISHED', { timeout: 100 });
  }).toPass();

  // And a surface of ten thousand components, in which one changes.
  await page.evaluate(() => {
    const { messages: m } = bench;
    globalThis.desk.send(m.create('large', { dataModel: { v: 'before' }, components: [{ id: 'root', component: 'Column', children: Array.from({ length: 9_999 }, (_, index) => `t${index}`) }, ...Array.from({ length: 9_999 }, (_, index) => ({ id: `t${index}`, component: 'Text', text: index === 5 ? { '@path': '/v' } : `${index}` }))] }));
    globalThis.desk.send(m.data('large', '/v', 'after'));
  });
  await tab(page, 'Messages');
  await expect(list(page, 'Messages').getByRole('option').last()).toContainText('built 0, changed 1, left alone 10000');
  await tab(page, 'Surfaces');
  await page.getByRole('combobox', { name: 'Surface' }).selectOption('large');
  await expect(list(page, 'Components').getByRole('treeitem').first()).toHaveAttribute('aria-setsize', '10000');
  expect(await list(page, 'Components').getByRole('treeitem').count()).toBeLessThan(60);
  await list(page, 'Components').focus();
  await page.keyboard.press('End');
  await expect(side(page).getByRole('heading')).toHaveText('Text t9998');
});

for (const colorScheme of ['light', 'dark'] as const) test(`can be used with the keyboard, and read, in ${colorScheme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  await start(page);
  await converse(page);
  await page.evaluate(() => globalThis.desk.send(bench.messages.components('s', [{ id: 'title', component: 'Text', text: 42 }])));
  await expect(page.getByRole('button', { name: 'Inspector: 1 error' })).toBeVisible();
  await page.getByRole('button', { name: 'Inspector: 1 error' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Problems (1)' })).toBeFocused();
  const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  const session = await page.context().newCDPSession(page);
  await session.send('Runtime.evaluate', { expression: `${axe}; 0` });
  const seen: string[] = [];
  for (let index = 0; index < 7; index += 1) {
    const name = (await page.locator('[role=tab]:focus').textContent()) ?? '';
    seen.push(name);
    await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    const { wrong, checked, least } = await page.evaluate(async () => {
      const { axe } = globalThis as unknown as { axe: { run(where: object): Promise<AxeResults> } };
      const { violations, passes } = await axe.run({ include: [{ fromShadowDom: ['forma-a2ui-inspector', '.panel'] }] });
      // The audit cannot tell the contrast of what is written in system colours. So each text is measured as it is painted.
      const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      const lightOf = (...colors: string[]): number => {
        for (const color of colors) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); }
        const [r = 0, g = 0, b = 0] = [...context.getImageData(0, 0, 1, 1).data].map(value => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const texts = [...document.querySelector('forma-a2ui-inspector')!.shadowRoot!.querySelectorAll('.panel *')].filter(element => element.checkVisibility() && !element.matches(':disabled') && [...element.childNodes].some(node => node instanceof Text && node.data.trim() !== ''));
      const ratios = texts.map(element => {
        const behind: string[] = [];
        for (let at: Element | null = element; at; at = at.parentElement) behind.unshift(getComputedStyle(at).backgroundColor);
        const [text, back] = [lightOf(...behind, getComputedStyle(element).color), lightOf(...behind)];
        return (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
      });
      return { wrong: violations.map(({ id, nodes }) => `${id} ${nodes.map(({ html }) => html.slice(0, 160)).join(' ')}`), checked: passes.length, least: Math.min(...ratios) };
    });
    expect(wrong, name).toEqual([]);
    expect(checked).toBeGreaterThan(10);
    expect(least, name).toBeGreaterThanOrEqual(4.5);
    expect(least, name).toBeLessThan(21);
    await page.keyboard.press('ArrowRight');
  }
  expect(seen).toEqual(['Problems (1)', 'Replay', 'Runs', 'Events', 'Messages', 'Surfaces', 'Data']);
  // Back at the problems. A row is chosen with the arrows and says what it is by a word, and Escape closes the panel.
  await list(page, 'Problems').focus();
  await page.keyboard.press('ArrowDown');
  const chosen = list(page, 'Problems').getByRole('option', { selected: true });
  await expect(chosen).toContainText('ERROR');
  await expect(list(page, 'Problems')).toHaveAttribute('aria-activedescendant', (await chosen.getAttribute('id'))!);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Inspector: 1 error' })).toBeFocused();
  await expect(page.getByRole('tablist')).toHaveCount(0);
});
