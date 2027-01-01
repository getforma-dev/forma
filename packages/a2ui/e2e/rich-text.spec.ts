// Text of the Basic Catalog: with its Markdown drawn, and as it is written for a page that names `plainText`.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { at, data, draw, expect, reports, test, type Body } from './support/page.js';
import { arrive, write } from './support/served.js';
declare const rig: Rig;

const BASIC_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

const TEXT: Body[] = [{ id: 'root', component: 'Column', children: ['text', 'other'] }, { id: 'text', component: 'Text', text: at('/text') }, { id: 'other', component: 'Text', text: at('/other') }];
/** Selects all of the first paragraph, or of the plain text. */
const select = (page: Page): Promise<void> => page.evaluate(() => {
  const text = document.querySelector('[data-a2ui-id=text]')!;
  getSelection()!.selectAllChildren(text.querySelector('p') ?? text);
});
const selected = (page: Page): Promise<string> => page.evaluate(() => getSelection()!.toString());

test('an update that arrives while the person selects leaves what they selected: plain, another text; rich, also one that grows', async ({ page }) => {
  await draw(page, TEXT, { text: 'First', other: '' }, 'replaced');
  await select(page);
  await data(page, '/other', 'Second');
  expect(await selected(page)).toBe('First');
  await page.evaluate(() => globalThis.stage.view.dispose());

  await draw(page, TEXT, { text: 'First\n\nSec', other: '' });
  await select(page);
  for (const more of ['First\n\nSecond', 'First\n\nSecond **part**', 'First\n\nSecond **part**\n\n- one\n- two']) {
    await data(page, '/text', more);
    expect(await selected(page), more).toBe('First');
  }
  expect(await page.locator('[data-a2ui-id=text]').innerHTML()).toContain('<p>First</p><p>Second <strong>part</strong></p><ul><li>one</li><li>two</li></ul>');
});

test('in the paragraph that grows a person keeps what they selected, also when marks in it open and close', async ({ page }) => {
  await draw(page, TEXT, { text: '# Title\n\nFirst words', other: '' });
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
  await draw(page, TEXT, { text: '## Orders\n\n1. Tea\n2. Cake\n\n`code`' });
  await expect(page.getByRole('heading', { level: 2, name: 'Orders' })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveText(['Tea', 'Cake']);
  await expect(page.locator('code')).toHaveText('code');
});

/** What stands in an element, without the marks that a server writes around a bound text. */
const SHOWN = (element: Element): string => element.innerHTML.replace(/<!--.*?-->/g, '');

test('a page takes over the heading that a server wrote, node for node, and goes on from those nodes while the text grows', async ({ page }) => {
  const TEXT = '# One\n\n*two* and `three`\n\n3. four';
  const paint = [{ version: '1.0', createSurface: { surfaceId: 's', catalogId: BASIC_ID, dataModel: { text: TEXT, plain: 'words' }, components: [
    { id: 'root', component: 'Column', children: ['rich', 'plain', 'none', 'go'] },
    { id: 'rich', component: 'Text', text: at('/text'), variant: 'caption' }, { id: 'plain', component: 'Text', text: at('/plain') }, { id: 'none', component: 'Text', text: at('/nothing') },
    { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } } }, { id: 'label', component: 'Text', text: '## Save *now*' },
  ] } }];
  await arrive(page, await write(page, [paint]));
  const seen = await page.evaluate(TEXT => {
    const set = (path: string, value: string): Record<string, unknown> => ({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } });
    const at = (id: string): Element => document.querySelector(`[data-a2ui-id=${id}]`)!;
    const all = ['rich', 'plain', 'none', 'label'];
    const served = Object.fromEntries(all.map(id => [id, at(id).innerHTML]));
    const [heading, paragraph, list] = at('rich').children;
    const words = [at('plain').childNodes[1], heading!.firstChild, paragraph!.firstChild];
    const taken = rig.take();
    const first = taken.first;
    const kept = [taken.kept()];
    // Without the marks around a bound text, and without the space of no width that stands for an empty one.
    const texts = (): string[] => all.map(id => at(id).innerHTML.replace(/<!--.*?-->|\u200b/g, ''));
    const steps = [texts()];
    // The text grows, as while a model writes it: each node that is still what it was stays the node of the server.
    taken.send(set('/text', `${TEXT}\n4. five\n\nlast`), set('/plain', 'words and **more**'), set('/nothing', '- now'));
    const counted = taken.count();
    kept.push(taken.kept(), taken.nodes);
    steps.push(texts());
    const same = [at('rich').children[0] === heading, at('rich').children[1] === paragraph, at('rich').children[2] === list, heading!.firstChild === words[1], paragraph!.firstChild === words[2], at('plain').childNodes[1] === words[0]];
    // And back to words alone.
    taken.send(set('/text', 'only words'), set('/plain', 'words'));
    steps.push(texts());
    return { served, refusals: taken.served.map(({ refusal }) => refusal ?? null), first, kept, counted, same, steps, errors: rig.errors, reports: taken.codes() };
  }, TEXT);
  // What a server writes: the elements as they stand, one text between its marks, and in a button the words of a block.
  expect(seen.served).toEqual({
    rich: '<h1>One</h1><p><em>two</em> and <code>three</code></p><ol start="3"><li>four</li></ol>', plain: '<!--f:t0-->words<!--/f:t0-->', none: '<!--f:t0-->\u200b<!--/f:t0-->', label: 'Save <em>now</em>',
  });
  expect(seen.refusals).toEqual([null]);
  // Nothing is made, removed or moved, and no text is written, when the page takes over.
  expect(seen.first).toMatchObject({ created: 0, removed: 0, moved: 0, texts: 0 });
  // Every node of the server is on the page, also when the text has grown.
  expect(seen.kept[0]).toBe(seen.kept[2]);
  expect(seen.kept[1]).toBe(seen.kept[2]);
  const [taken, grown, back] = seen.steps as [string[], string[], string[]];
  expect(taken).toEqual(['<h1>One</h1><p><em>two</em> and <code>three</code></p><ol start="3"><li>four</li></ol>', 'words', '', 'Save <em>now</em>']);
  expect(grown).toEqual(['<h1>One</h1><p><em>two</em> and <code>three</code></p><ol start="3"><li>four</li><li>five</li></ol><p>last</p>', '<p>words and <strong>more</strong></p>', '<ul><li>now</li></ul>', 'Save <em>now</em>']);
  expect(seen.same).toEqual([true, true, true, true, true, true]);
  // Only what is new is made, and nothing that stood there leaves or moves.
  expect(seen.counted).toMatchObject({ removed: 0, moved: 0 });
  expect(back).toEqual(['only words', 'words', '<ul><li>now</li></ul>', 'Save <em>now</em>']);
  expect([seen.errors, seen.reports]).toEqual([[], []]);
});

test('in a Button a text is its words with their emphasis, and no heading or list stands in the button', async ({ page }) => {
  const label = (id: string, words: string): Body => ({ id, component: 'Text', text: words });
  await draw(page, [
    { id: 'root', component: 'Column', children: ['go', 'deep', 'beside'] },
    { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } } }, label('label', '## Save *now*\n\n- one\n- `two`'),
    { id: 'deep', component: 'Button', child: 'row', action: { event: { name: 'deep' } } }, { id: 'row', component: 'Row', children: ['inner'] }, label('inner', '# Deep'),
    label('beside', '# Beside'),
  ]);
  const inside = (id: string): Promise<string> => page.locator(`[data-a2ui-id=${id}]`).evaluate(SHOWN);
  expect(await inside('label')).toBe('Save <em>now</em>\none\n<code>two</code>');
  expect(await inside('inner')).toBe('Deep');
  expect(await inside('beside')).toBe('<h1>Beside</h1>');
  expect(await page.locator('button :is(h1, h2, h3, h4, h5, h6, p, ul, ol, li, pre)').count()).toBe(0);
  // The button is called by its words, each line of them, and a reader finds one heading on the page.
  await expect(page.getByRole('button', { name: 'Save now one two' })).toBeVisible();
  await expect(page.getByRole('heading')).toHaveText(['Beside']);
  // A text that changes stays in its place.
  await data(page, '/nothing', 1);
  await page.evaluate(() => globalThis.stage.send(rig.messages.components([{ id: 'label', component: 'Text', text: '**Send**' }])));
  expect(await inside('label')).toBe('<strong>Send</strong>');
});

test('with plainText a page shows the text as it is written, and takes over what a server wrote for it', async ({ page }) => {
  await draw(page, TEXT, { text: '# One\n\n*two*', other: '- a' }, 'replaced');
  expect(await page.locator('[data-a2ui-id=text]').evaluate(SHOWN)).toBe('# One\n\n*two*');
  expect(await page.locator('[data-a2ui-id=text] *').count()).toBe(0);
  const seen = await page.evaluate(() => {
    const { adopt, draw, replaced, serve } = rig;
    const body = { dataModel: { text: '# One\n\n*two*' }, components: [{ id: 'root', component: 'Text', text: { '@path': '/text' }, variant: 'caption' }] };
    const shown = draw({ catalogId: replaced.id, ...body });
    const served = serve(shown.view, () => undefined);
    shown.view.dispose();
    const { surface, view, host } = draw({ catalogId: replaced.id, ...body });
    view.dispose();
    host.append(served);
    const text = served.querySelector('.a2ui-text')!;
    const adopted = adopt(surface, served);
    adopted.done();
    surface.dataModel.set('/text', '## three');
    return [text.isConnected, host.querySelectorAll('.a2ui-text').length, text.textContent, rig.errors];
  });
  expect(seen).toEqual([true, 1, '## three', []]);
});

test('a surface has room for as many elements of rich text as it has for components', async ({ page }) => {
  // Each row is a list and an item.
  const list = (rows: number): string => '- a\n'.repeat(rows);
  await draw(page, TEXT, { text: list(9_000), other: 'still here' });
  await expect(page.locator('li')).toHaveCount(9_000);
  await data(page, '/other', `**${'x'.repeat(10)}** `.repeat(2_000));
  await expect.poll(() => reports(page)).toEqual(['RECURSION_LIMIT_EXCEEDED other']);
  await expect(page.locator('li')).toHaveCount(9_000);
  await data(page, '/text', 'short');
  await data(page, '/other', '**back**');
  await expect(page.locator('strong')).toHaveText(['back']);
});

test('marks without measure, and a text that is too long to read, are drawn at once and as they were written', async ({ page }) => {
  await draw(page, TEXT, { text: '' });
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
