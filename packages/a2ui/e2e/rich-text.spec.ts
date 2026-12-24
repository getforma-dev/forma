// Text of the Basic Catalog, plain and with its Markdown drawn.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { at, data, draw, reports, type Body } from './support/display.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;

const TEXT: Body[] = [{ id: 'root', component: 'Column', children: ['text', 'other'] }, { id: 'text', component: 'Text', text: at('/text') }, { id: 'other', component: 'Text', text: at('/other') }];
/** Selects all of the first paragraph, or of the plain text. */
const select = (page: Page): Promise<void> => page.evaluate(() => {
  const text = document.querySelector('[data-a2ui-id=text]')!;
  getSelection()!.selectAllChildren(text.querySelector('p') ?? text);
});
const selected = (page: Page): Promise<string> => page.evaluate(() => getSelection()!.toString());

test('an update that arrives while the person selects leaves what they selected: plain, another text; rich, also one that grows', async ({ page }) => {
  await draw(page, TEXT, { text: 'First', other: '' });
  await select(page);
  await data(page, '/other', 'Second');
  expect(await selected(page)).toBe('First');
  await page.evaluate(() => globalThis.stage.view.dispose());

  await draw(page, TEXT, { text: 'First\n\nSec', other: '' }, 'replaced');
  await select(page);
  for (const more of ['First\n\nSecond', 'First\n\nSecond **part**', 'First\n\nSecond **part**\n\n- one\n- two']) {
    await data(page, '/text', more);
    expect(await selected(page), more).toBe('First');
  }
  expect(await page.locator('[data-a2ui-id=text]').innerHTML()).toContain('<p>First</p><p>Second <strong>part</strong></p><ul><li>one</li><li>two</li></ul>');
});

test('in the paragraph that grows a person keeps what they selected, also when marks in it open and close', async ({ page }) => {
  await draw(page, TEXT, { text: '# Title\n\nFirst words', other: '' }, 'replaced');
  await page.evaluate(() => {
    const words = document.querySelector('[data-a2ui-id=text] p')!.firstChild!;
    getSelection()!.setBaseAndExtent(words, 0, words, 5);
  });
  for (const [more, html] of [['First words and', 'First words and'], ['First words and **mo', 'First words and **mo'], ['First words and **more**', 'First words and <strong>more</strong>'], ['First words and **more** of `it`\n\n3. x', 'First words and <strong>more</strong> of <code>it</code></p><ol start="3"><li>x</li></ol>']]) {
    await data(page, '/text', `# Title\n\n${more}`);
    expect(await selected(page), more).toBe('First');
    expect(await page.locator('[data-a2ui-id=text]').innerHTML(), more).toContain(`<h1>Title</h1><p>${html}`);
  }
  // Another number or another kind of list is another element, and what is gone is gone.
  for (const [text, html] of [['First\n\n4. x\n5. y', '<p>First</p><ol start="4"><li>x</li><li>y</li></ol>'], ['First\n\n1. x', '<p>First</p><ol><li>x</li></ol>'], ['- a', '<ul><li>a</li></ul>'], ['', '']]) {
    await data(page, '/text', text!);
    expect((await page.locator('[data-a2ui-id=text]').innerHTML()).replace(/<!--.*?-->/g, '')).toBe(html);
  }
});

test('a heading is a heading and a list is a list, for a screen reader too', async ({ page }) => {
  await draw(page, TEXT, { text: '## Orders\n\n1. Tea\n2. Cake\n\n`code`' }, 'replaced');
  await expect(page.getByRole('heading', { level: 2, name: 'Orders' })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveText(['Tea', 'Cake']);
  await expect(page.locator('code')).toHaveText('code');
});

test('the plain text of a server stands until the page has taken it over, and then the same element is rich', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { adopt, basicCatalog, draw, replaced, serve } = rig;
    const body = { dataModel: { text: '# One\n\n*two*' }, components: [{ id: 'root', component: 'Text', text: { '@path': '/text' }, variant: 'caption' }] };
    // A server draws the generated Text.
    const plain = draw({ catalogId: basicCatalog.id, ...body });
    const served = serve(plain.view, () => undefined);
    plain.view.dispose();
    const { surface, view, host } = draw({ catalogId: replaced.id, ...body });
    view.dispose();
    host.append(served);
    const text = served.querySelector('.a2ui-text')!;
    const adopted = adopt(surface, served);
    const steps = [text.textContent];
    adopted.done();
    steps.push(text.innerHTML.replace(/<!--.*?-->/g, ''));
    surface.dataModel.set('/text', 'three');
    steps.push(text.innerHTML.replace(/<!--.*?-->/g, ''));
    return [text.isConnected, host.querySelectorAll('.a2ui-text').length, steps, rig.errors];
  });
  expect(seen).toEqual([true, 1, ['# One\n\n*two*', '<h1>One</h1><p><em>two</em></p>', '<p>three</p>'], []]);
});

test('a surface has room for as many elements of rich text as it has for components', async ({ page }) => {
  // Each row is a list and an item.
  const list = (rows: number): string => '- a\n'.repeat(rows);
  await draw(page, TEXT, { text: list(9_000), other: 'still here' }, 'replaced');
  await expect(page.locator('li')).toHaveCount(9_000);
  await data(page, '/other', `**${'x'.repeat(10)}** `.repeat(2_000));
  await expect.poll(() => reports(page)).toEqual(['RECURSION_LIMIT_EXCEEDED other']);
  await expect(page.locator('li')).toHaveCount(9_000);
  await data(page, '/text', 'short');
  await data(page, '/other', '**back**');
  await expect(page.locator('strong')).toHaveText(['back']);
});

test('marks without measure, and a text that is too long to read, are drawn at once and as they were written', async ({ page }) => {
  await draw(page, TEXT, { text: '' }, 'replaced');
  const took = await page.evaluate(() => {
    const longest = [];
    for (const text of ['*'.repeat(1_000_000), '*a '.repeat(33_000), '['.repeat(100_000), '**a '.repeat(25_000), '**a** '.repeat(17_000)]) {
      const start = performance.now();
      globalThis.stage.send(rig.messages.data('/text', text));
      longest.push([Math.round(performance.now() - start), document.querySelector('[data-a2ui-id=text]')!.textContent!.trimEnd() === text.trimEnd()]);
    }
    return longest;
  });
  expect(took.map(([, same]) => same)).toEqual([true, true, true, true, true]);
  for (const [time] of took) expect(time).toBeLessThan(1_000);
});
