// What `forma-ir`'s walker draws for components that a server arranged while it answered (FORMA-509) is what the page's
// tree takes over. The views are compiled here as a server's build compiles them, the walker draws them through its example
// (`crates/forma-ir/examples/request_time_tree`), and the HTML arrives in the document, where the browser parses it.
// The server's part is written down by hand below: which component stands where, its key and its values. FORMA-510 computes it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { collectDiagnostics, generateRealIr } from '@getforma/compiler';
import type { Counts, Rig } from './pages/rig.js';
import { HERE, expect, test } from './support/page.js';
declare const rig: Rig;

const PACKAGE = resolve(import.meta.dirname, '..');
const REPOSITORY = resolve(PACKAGE, '../..');
const dom = (counts: Partial<Counts> = {}): Counts => ({ created: 0, removed: 0, moved: 0, texts: 0, attributes: 0, ...counts });

/** What the page is sent: a card, a column in it, and in the column a text, a list from a template and tabs with a text in each. */
const SURFACE = {
  dataModel: { title: 'Orders', orders: [{ name: 'Milk', count: '2' }, { name: 'Eggs <large> & "free"', count: '' }] },
  components: [
    { id: 'root', component: 'Card', child: 'main' },
    { id: 'main', component: 'Column', children: ['title', 'orders', 'more'], align: 'center' },
    { id: 'title', component: 'Text', text: { '@path': '/title' } },
    { id: 'orders', component: 'List', children: { path: '/orders', componentId: 'order' } },
    { id: 'order', component: 'Row', children: ['name', 'count'] },
    { id: 'name', component: 'Text', text: { '@path': 'name' } },
    { id: 'count', component: 'Text', text: { '@path': 'count' }, variant: 'caption' },
    { id: 'more', component: 'Tabs', tabs: [{ title: 'Open', child: 'first' }, { title: 'Closed', child: 'second' }] },
    { id: 'first', component: 'Text', text: 'In the open tab' },
    { id: 'second', component: 'Text', text: 'In the other tab' },
  ],
};

type Placed = { view: string; key: string; attributes: string[][]; slots: Record<string, unknown>; children?: Record<string, unknown> };
/** One component as the server places it: the kernel's key (D14), the instance mark, the values in their declared types. */
const placed = (view: string, id: string, slots: Record<string, unknown>, children?: Record<string, unknown>, row = ''): Placed => (
  { view, key: `${view}:${id}${row}`, attributes: [['data-a2ui-id', id]], slots, ...(children && { children }) });
const text = (id: string, words: string, variant = 'body'): Placed => placed('Text', id, { text: words, variant });
/** A row of the template says in its key where its data is. What stands in the row is in a position of the row's own, so its key needs no more. */
const order = (index: number, name: string, count: string): Placed => (
  placed('Row', 'order', { justify: 'start', align: 'stretch' }, { children: [text('name', name), text('count', count, 'caption')] }, `:/orders/${index}`));
/** A row of the tabs, as the view gets it before the page has taken over: the ids are made in the page. */
const tab = (key: string, title: string, selected: boolean): Record<string, unknown> => (
  { key, title, child: key, selected, state: String(selected), tabindex: selected ? 0 : -1, tab: '', panel: '' });
const ARRANGEMENT = {
  views: {
    Card: { module: 'Card.ir', positions: ['child'] }, Column: { module: 'Column.ir', positions: ['children'] }, List: { module: 'List.ir', positions: ['children'] },
    Row: { module: 'Row.ir', positions: ['children'] }, Text: { module: 'Text.ir', positions: [] }, Tabs: { module: 'Tabs.ir', positions: ['tabs.child'] },
  },
  children: [placed('Card', 'root', {}, { child: [
    placed('Column', 'main', { justify: 'start', align: 'center' }, { children: [
      text('title', 'Orders'),
      placed('List', 'orders', { direction: 'vertical', align: 'stretch' }, { children: [order(0, 'Milk', '2'), order(1, 'Eggs <large> & "free"', '')] }),
      // Only the open tab's panel is in the tree, so the walker asks for that one alone.
      placed('Tabs', 'more', { tabs: [tab('0', 'Open', true), tab('1', 'Closed', false)] }, { 'tabs.child': { 0: [text('first', 'In the open tab')] } }),
      // Only the open tab's panel is in the tree, so the walker asks for that one alone.
    ] }),
  ] })],
};

/** The elements of the surface: one for each of its twelve components, and in the tabs their list, two buttons, two rows and the open panel. */
const PARSED = 12 + 6;
let html = '';
test.beforeAll(() => {
  // Beside the package's dependencies, as the tests of the views compile them (tests/basic/components.test.ts).
  mkdirSync(resolve(PACKAGE, 'node_modules'), { recursive: true });
  const scratch = mkdtempSync(resolve(PACKAGE, 'node_modules/.forma-walker-'));
  try {
    for (const name of Object.keys(ARRANGEMENT.views)) {
      const entry = join(scratch, `${name}.tsx`);
      const view = relative(scratch, resolve(PACKAGE, 'src/basic', name)).replaceAll('\\', '/');
      writeFileSync(entry, `import { h, mount } from '@getforma/core';\nimport { ${name} } from './${view}';\nmount(() => ${name}({}), '#app');\n`);
      const { result, diagnostics } = collectDiagnostics(() => generateRealIr(entry));
      if (!result || diagnostics.length > 0) throw new Error(`${name} does not compile for a server: ${JSON.stringify(diagnostics)}`);
      writeFileSync(join(scratch, `${name}.ir`), result.binary);
    }
    writeFileSync(join(scratch, 'arrangement.json'), JSON.stringify(ARRANGEMENT));
    html = execFileSync('cargo', ['run', '--quiet', '--locked', '-p', 'forma-ir', '--example', 'request_time_tree', '--', join(scratch, 'arrangement.json'), scratch],
      { cwd: REPOSITORY, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 240_000 });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
// The first run builds the walker.
test.setTimeout(300_000);

test('core adopts what the walker drew for a nested surface with a list, and no node is made or written', async ({ page }) => {
  // Each of the twelve components is one element with its key, and so is each row of the two lists that the tabs make
  // themselves. A keyed list stands at the root, in each of the six child positions that are drawn, and for those two.
  expect(html.match(/ data-forma-key="/g)).toHaveLength(12 + 4);
  expect(html.match(/<!--f:l\d+-->/g)).toHaveLength(1 + 6 + 2);
  expect(html.startsWith('<!--f:l0--><div class="a2ui-card" data-forma-key="Card:root" data-a2ui-id="root"><!--f:l0-->')).toBe(true);
  expect(html).toContain('Eggs &lt;large&gt; &amp; "free"');

  // The surface arrives in the document. The frame around it is FORMA-510's to write: here it is the content element alone.
  await page.route(`${HERE}/served`, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="en"><title>A2UI</title><body><main id="served"><div class="a2ui-surface-content">${html}</div></main><script type="module" src="/page.js"></script>`,
  }));
  await page.goto(`${HERE}/served`);

  const seen = await page.evaluate(async surface => {
    const { adopt, counter, messages } = rig;
    /** Each element with its attributes and its own text. The key is the server's alone, and an empty text has a holder. */
    const shape = (root: Element): string[] => [...root.querySelectorAll('*')].map(element => [
      element.localName,
      [...element.attributes].filter(({ name }) => name !== 'data-forma-key').map(({ name, value }) => `${name}=${value.replace(/^a2ui-s:/, 'adopted:')}`).sort().join(' '),
      [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => (node as Text).data.replaceAll('\u200b', '')).join(''),
    ].join(' | '));
    const set = rig.draw({ catalogId: rig.basicCatalog.id, ...surface });
    const mounted = shape(set.find('.a2ui-surface-content'));
    set.view.dispose();
    await null;
    const served = document.querySelector<HTMLElement>('#served > .a2ui-surface-content')!;
    const parsed = [...served.querySelectorAll('*')];
    const count = counter(served);
    const adopted = adopt(set.surface, served);
    const steps: unknown[] = [count(), [...rig.errors]];
    // The page has taken over: what is made in the page comes now, and the surface goes on from what the server drew.
    adopted.done();
    steps.push(count());
    const takenOver = shape(served);
    const step = (message: Record<string, unknown>): void => { set.send(message); steps.push(count()); };
    step(messages.data('/title', 'Orders today'));
    step(messages.data('/orders/0/count', '3'));
    step(messages.data('/orders/2', { name: 'Tea', count: '1' }));
    served.querySelectorAll<HTMLElement>('[role=tab]')[1]!.click();
    steps.push(count());
    const result = { steps, mounted, takenOver, errors: rig.errors, text: served.textContent!.replaceAll('\u200b', ''), parsed: parsed.length, kept: parsed.filter(element => element.isConnected).length };
    adopted.dispose();
    return result;
  }, SURFACE);

  expect(seen.errors).toEqual([]);
  // Taken over: nothing made, moved, removed or written.
  expect(seen.steps.slice(0, 2)).toEqual([dom(), []]);
  // What only the page can make comes when it has taken over, as attributes: the ids of the tabs. Then the served tree is
  // the tree of a page that only mounted, element for element.
  expect(seen.steps[2]).toMatchObject({ created: 0, removed: 0, moved: 0, texts: 0 });
  expect(seen.parsed).toBe(PARSED);
  expect(seen.takenOver).toHaveLength(PARSED);
  expect(seen.takenOver).toEqual(seen.mounted);
  // Each later change is the one write it is on any page: a text, a text, and a new row.
  expect(seen.steps.slice(3, 5)).toEqual([dom({ texts: 1 }), dom({ texts: 1 })]);
  expect(seen.steps[5]).toMatchObject({ removed: 0, moved: 0, texts: 0, attributes: 0 });
  expect((seen.steps[5] as Counts).created).toBeGreaterThanOrEqual(3);
  // A press on a served tab opens its panel and closes the other. The empty text keeps the holder it was served with.
  expect(seen.text).toBe('Orders todayMilk3Eggs <large> & "free"Tea1OpenClosedIn the other tab');
  expect(seen.kept).toBe(PARSED - 2);
});
