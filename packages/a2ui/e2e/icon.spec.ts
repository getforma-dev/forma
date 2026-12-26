// Icon of the Basic Catalog: where its drawing comes from, and when a screen reader hears of it.
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import type { Rig } from './pages/rig.js';
import { heard } from './support/basic.js';
import { assertBuilt, at, data, draw, expect, HERE, send, test, type Body } from './support/page.js';
declare const rig: Rig;

/** What is drawn in an icon: the path of the agent or of the application, and that of the default set. */
const drawn = (page: Page, id = 'icon'): Promise<(string | null)[]> => page.locator(`[data-a2ui-id=${id}] path`).evaluateAll(paths => paths.map(path => path.getAttribute('d') || null));
const press = { event: { name: 'press' } };
const CHECK = 'M5 12.5l4.5 4.5L19 7.5';

test('an update that arrives while the person is on the button gives it another picture and another name, and leaves them there', async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Button', child: 'icon', action: press }, { id: 'icon', component: 'Icon', name: at('/icon') }], { icon: 'play' });
  await page.getByRole('button', { name: 'play' }).focus();
  await data(page, '/icon', 'pause');
  await expect(page.getByRole('button', { name: 'pause', exact: true })).toBeFocused();
  await expect.poll(() => drawn(page)).toEqual([null, 'M8 5v14M16 5v14']);
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => globalThis.stage.actions.map(({ name }) => name))).toEqual(['press']);
});

test('a name is drawn from the default set, a path of the agent as it is, and what is neither leaves its place empty', async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Row', children: ['icon', 'own'] }, { id: 'icon', component: 'Icon', name: at('/icon') }, { id: 'own', component: 'Icon', name: { svgPath: at('/path') } }], { icon: 'check', path: 'M1 1h2v2z' });
  await expect.poll(() => drawn(page)).toEqual([null, CHECK]);
  expect(await drawn(page, 'own')).toEqual(['M1 1h2v2z', null]);
  const box = await page.locator('[data-a2ui-id=icon]').boundingBox();
  for (const name of ['constructor', '__proto__', 'nothing', 7, null, 'check ']) {
    await data(page, '/icon', name);
    expect(await drawn(page), String(name)).toEqual([null, null]);
    expect(await page.locator('[data-a2ui-id=icon]').boundingBox()).toEqual(box);
  }
  // Two in one turn: only the last one is drawn.
  await page.evaluate(() => { for (const name of ['close', 'check']) globalThis.stage.send(rig.messages.data('/icon', name)); });
  await expect.poll(() => drawn(page)).toEqual([null, CHECK]);
  await page.evaluate(() => { for (const name of ['close', null]) globalThis.stage.send(rig.messages.data('/icon', name)); });
  await page.waitForTimeout(50);
  expect(await drawn(page)).toEqual([null, null]);
  // From one form to the other.
  await send(page, { id: 'icon', component: 'Icon', name: { svgPath: 'M2 2z' } }, { id: 'own', component: 'Icon', name: 'check' });
  await expect.poll(() => drawn(page, 'own')).toEqual([null, CHECK]);
  expect(await drawn(page)).toEqual(['M2 2z', null]);
});

test('is as large as the text around it, and has its colour', async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Icon', name: 'check' }]);
  const icon = page.locator('.a2ui-icon');
  // To a thousandth of a point: Firefox counts in sixtieths of one.
  const size = async (): Promise<number[]> => { const box = await icon.boundingBox(); return [box!.width, box!.height].map(side => Math.round(side * 1000) / 1000); };
  expect(await size()).toEqual([24, 24]);
  await page.evaluate(() => { document.body.style.cssText = 'font-size: 200%; color: rgb(1, 2, 3)'; });
  expect(await size()).toEqual([48, 48]);
  expect(await page.locator('.a2ui-icon path').last().evaluate(path => [getComputedStyle(path).stroke, getComputedStyle(path.parentElement!).fill])).toEqual(['rgb(1, 2, 3)', 'rgb(1, 2, 3)']);
});

test.describe('for a screen reader', () => {
  const button = (...inside: Body[]): Body[] => [{ id: 'root', component: 'Column', children: ['button'] }, { id: 'button', component: 'Button', child: inside[0]!.id, action: press }, ...inside];
  const row = (...children: string[]): Body => ({ id: 'row', component: 'Row', children });

  test('it is decoration beside words, and in a button without words it says its name', async ({ page }) => {
    await draw(page, button(row('icon', 'words'), { id: 'icon', component: 'Icon', name: 'shoppingCart' }, { id: 'words', component: 'Text', text: at('/words') }), { words: 'Buy' });
    await expect.poll(() => heard(page)).toEqual(['button: Buy', 'StaticText: Buy']);
    // The words come with the data, and so they may be late, or go.
    await data(page, '/words', '');
    await expect.poll(() => heard(page)).toEqual(['button: shopping cart', 'image: shopping cart']);
    await data(page, '/words', 'Order');
    await expect.poll(() => heard(page)).toEqual(['button: Order', 'StaticText: Order']);
    await send(page, row('icon'));
    await expect.poll(() => heard(page)).toEqual(['button: shopping cart', 'image: shopping cart']);
  });

  for (const [name, words] of [['moreVert', 'more'], ['accountCircle', 'account'], ['calendarToday', 'calendar'], ['locationOn', 'location'], ['notificationsOff', 'notifications off'], ['volumeDown', 'volume down'], ['send', 'send']]) {
    test(`the name of ${name} is "${words}"`, async ({ page }) => {
      await draw(page, button({ id: 'icon', component: 'Icon', name }));
      await expect.poll(() => heard(page)).toEqual([`button: ${words}`, `image: ${words}`]);
    });
  }

  test('each icon of a button without words says its name, and goes on doing so when others come, go or change', async ({ page }) => {
    await draw(page, button(row('a', 'b'), { id: 'a', component: 'Icon', name: 'calendarToday' }, { id: 'b', component: 'Icon', name: at('/icon') }), { icon: 'add' });
    await expect.poll(() => heard(page)).toEqual(['button: calendar add', 'image: calendar', 'image: add']);
    await send(page, row('b'));
    await expect.poll(() => heard(page)).toEqual(['button: add', 'image: add']);
    await data(page, '/icon', 'check');
    await expect.poll(() => heard(page)).toEqual(['button: check', 'image: check']);
    await send(page, { id: 'words', component: 'Text', text: 'Done' }, row('b', 'words'));
    await expect.poll(() => heard(page)).toEqual(['button: Done', 'StaticText: Done']);
    // For a while there is none.
    await send(page, row('words'));
    await send(page, row());
    await expect.poll(() => heard(page)).toEqual(['button: ']);
    await send(page, row('b'));
    await expect.poll(() => heard(page)).toEqual(['button: check', 'image: check']);
    // A path has no name.
    await send(page, { id: 'b', component: 'Icon', name: { svgPath: 'M1 1z' } });
    await expect.poll(() => heard(page)).toEqual(['button: ']);
  });

  test('a button inside another is asked for its own words', async ({ page }) => {
    await draw(page, button(row('icon', 'words', 'inner'), { id: 'icon', component: 'Icon', name: 'home' }, { id: 'words', component: 'Text', text: at('/words') }, { id: 'inner', component: 'Button', child: 'own', action: press }, { id: 'own', component: 'Icon', name: 'close' }), { words: 'Go' });
    const labels = (): Promise<(string | null)[]> => page.locator('.a2ui-icon').evaluateAll(icons => icons.map(icon => icon.getAttribute('aria-label')));
    await expect.poll(labels).toEqual([null, 'close']);
    await data(page, '/words', 'Went');
    await page.waitForTimeout(50);
    expect(await labels()).toEqual([null, 'close']);
  });

  test('thousands of icons in one button cost what they cost anywhere, when they are drawn and when its words change', async ({ page }) => {
    const { times, labels, shown, codes } = await page.evaluate(async () => {
      const many = <T>(value: T): T[] => Array.from({ length: 4_000 }, () => value);
      const times: number[] = [];
      const timed = async (work: () => void): Promise<void> => {
        const start = performance.now();
        work();
        // Behind what waits for the end of the turn.
        await new Promise(resolve => setTimeout(resolve));
        times.push(performance.now() - start);
      };
      const list = (id: string): object => ({ id, component: 'Row', children: { componentId: `${id}_row`, path: `/${id}` } });
      await timed(() => {
        globalThis.stage = rig.draw({
          catalogId: rig.basicCatalog.id,
          components: [
            { id: 'root', component: 'Button', child: 'row', action: { event: { name: 'press' } } }, { id: 'row', component: 'Row', children: ['words', 'icons'] },
            list('words'), { id: 'words_row', component: 'Text', text: { '@path': '' } }, list('icons'), { id: 'icons_row', component: 'Icon', name: { '@path': '' } },
          ],
          dataModel: { words: many('a'), icons: many('check') },
        });
      });
      const { send, findAll, codes } = globalThis.stage;
      await timed(() => send(rig.messages.data('/words/0', 'b')));
      await timed(() => send(rig.messages.data('/words', many('c'))));
      const labels = [findAll('.a2ui-icon[aria-label]').length];
      await timed(() => send(rig.messages.data('/words', [])));
      labels.push(findAll('[aria-label=check]').length);
      return { times, labels, shown: findAll('.a2ui-icon').length, codes: codes() };
    });
    expect({ labels, shown, codes }).toEqual({ labels: [0, 4_000], shown: 4_000, codes: [] });
    // Under 0.3 seconds on a laptop. If every icon looked for itself it would be a minute, so there is room for a slow machine.
    for (const time of times) expect(time, times.join(', ')).toBeLessThan(5_000);
  });

  for (const isLate of [false, true]) test(`it is the name of what opens a dialog, and of the dialog: ${isLate ? 'also when it comes later' : 'when all comes together'}`, async ({ page }) => {
    const modal = [{ id: 'root', component: 'Modal', trigger: 'gear', content: 'inside' }, { id: 'inside', component: 'Text', text: 'Of the report' }];
    const gear = { id: 'gear', component: 'Icon', name: 'settings' };
    await draw(page, isLate ? modal : [...modal, gear]);
    if (isLate) await send(page, gear);
    await expect.poll(() => heard(page)).toEqual(['button: settings', 'image: settings']);
    await page.getByRole('button', { name: 'settings' }).click();
    await expect(page.getByRole('dialog', { name: 'settings' })).toBeVisible();
    await page.keyboard.press('Escape');
    // A button of its own has the name then, and what is around it is none.
    await send(page, { id: 'gear', component: 'Button', child: 'own', action: press }, { id: 'own', component: 'Icon', name: 'edit' });
    await expect.poll(() => heard(page)).toEqual(['button: edit', 'image: edit']);
  });

  test('outside a button it is decoration', async ({ page }) => {
    await draw(page, [{ id: 'root', component: 'Row', children: ['icon', 'words'] }, { id: 'icon', component: 'Icon', name: 'check' }, { id: 'words', component: 'Text', text: 'Paid' }]);
    await expect.poll(() => drawn(page)).toEqual([null, CHECK]);
    expect(await heard(page)).toEqual(['StaticText: Paid']);
  });
});

test("an application's own icon comes first, and the default set has the rest", async ({ page }) => {
  await draw(page, [{ id: 'root', component: 'Icon', name: at('/icon') }], { icon: 'home' }, 'replaced');
  expect(await drawn(page, 'root')).toEqual(['M4 4h16v16H4z', null]);
  await data(page, '/icon', 'check');
  await expect.poll(() => drawn(page, 'root')).toEqual([null, CHECK]);
});

test('is taken over from what a server drew, and drawn then', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { adopt, basicCatalog, draw, serve } = rig;
    const set = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Icon', name: 'check' }] });
    const served = serve(set.view, () => undefined);
    set.view.dispose();
    set.host.append(served);
    const icon = served.querySelector('svg')!;
    const adopted = adopt(set.surface, served);
    adopted.done();
    await new Promise(resolve => setTimeout(resolve, 50));
    return [icon.isConnected, set.host.querySelectorAll('svg').length, [...icon.querySelectorAll('path')].map(path => path.getAttribute('d')), rig.errors];
  });
  expect(seen).toEqual([true, 1, ['', CHECK], []]);
});

test.describe('the default set', () => {
  test.beforeAll(assertBuilt);

  /** A page with the published files, in the chunks that an application's bundler makes of them. */
  async function open(page: Page, own: boolean): Promise<string[]> {
    const contents = `
      import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
      import { basicCatalog, createBasicCatalog } from '@getforma/a2ui/basic';
      const catalog = ${own ? "createBasicCatalog({ components: { Icon: { later: { path: () => 'M0 0z' } } } })" : 'basicCatalog'};
      const processor = new MessageProcessor({ catalogs: [catalog] });
      renderSurfaces(processor, document.body);
      globalThis.draw = components => processor.processMessages([{ version: '1.0', createSurface: { surfaceId: String(Math.random()), catalogId: catalog.id, components } }]);`;
    const { outputFiles } = await build({ stdin: { contents, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022', conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' });
    const asked: string[] = [];
    await page.route(`${HERE}/app/**`, route => {
      const { pathname } = new URL(route.request().url());
      asked.push(pathname.replace('/app/', '').split('-')[0]!);
      return route.fulfill({ contentType: 'text/javascript', body: outputFiles.find(({ path }) => path.endsWith(pathname))?.text ?? '' });
    });
    await page.evaluate(() => import(`${location.origin}/app/main.js`));
    asked.length = 0;
    return asked;
  }
  const put = (page: Page, components: Body[]): Promise<void> => page.evaluate(components => (globalThis as unknown as { draw(components: Body[]): void }).draw(components), components);

  test('is a file of its own that the first icon asks for, and no other does; its place is there before', async ({ page, browserName }) => {
    const asked = await open(page, false);
    await put(page, [{ id: 'root', component: 'Text', text: 'No icon' }]);
    await put(page, [{ id: 'root', component: 'Icon', name: { svgPath: 'M1 1z' } }]);
    expect(asked).toEqual([]);
    const before = await page.evaluate(() => {
      (globalThis as unknown as { draw(components: object[]): void }).draw([{ id: 'root', component: 'Row', children: ['a', 'b'] }, { id: 'a', component: 'Icon', name: 'check' }, { id: 'b', component: 'Icon', name: 'close' }]);
      return [...document.querySelectorAll('.a2ui-row svg')].map(icon => icon.getBoundingClientRect().width);
    });
    expect(before).toEqual([24, 24]);
    await expect(page.locator('.a2ui-row svg').first().locator('path').last()).toHaveAttribute('d', CHECK);
    await put(page, [{ id: 'root', component: 'Icon', name: 'home' }]);
    await expect(page.locator('svg[data-name=home] path').last()).toHaveAttribute('d', /^M/);
    // A test's route in WebKit is asked once by each icon that waits: a server is asked once, as in the other two.
    expect(browserName === 'webkit' ? [...new Set(asked)] : asked).toEqual(['icons']);
  });

  test('is never asked for by a page that has a path for every name', async ({ page }) => {
    const asked = await open(page, true);
    await put(page, [{ id: 'root', component: 'Icon', name: 'check' }]);
    await expect(page.locator('svg path').first()).toHaveAttribute('d', 'M0 0z');
    await page.waitForTimeout(100);
    expect(asked).toEqual([]);
  });
});
