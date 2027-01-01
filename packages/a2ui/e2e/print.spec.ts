// A surface on paper: every page of the gallery as it prints, light and dark. What a person holds in their hands is
// for reading: dark on white whatever the page is, all of a row and of a list, nothing that only a press makes sense
// of, and a link with where it leads. `FORMA_PRINT_PICTURES=<folder>` also writes a picture of each page as it prints,
// and in Chromium the sheets themselves, to look at.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { COMPONENTS, RENDERER, SURFACES, arrived, openGallery, pageOf, send } from './support/gallery.js';

const PICTURES = process.env.FORMA_PRINT_PICTURES;

/** What is wrong with the page as it prints, each as a few words. Run in the page. */
function onPaper(): string[] {
  const wrong: string[] = [];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ink = canvas.getContext('2d', { willReadFrequently: true })!;
  /** A colour as a browser paints it: how light it is, from 0 to 1, and how much of it is there. */
  const painted = (colour: string): [light: number, alpha: number] => {
    ink.clearRect(0, 0, 1, 1);
    ink.fillStyle = colour;
    ink.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = ink.getImageData(0, 0, 1, 1).data;
    const alpha = a / 255;
    const [red, green, blue] = [r, g, b].map(part => (alpha ? part / alpha / 255 : 0)).map(part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return [0.2126 * red! + 0.7152 * green! + 0.0722 * blue!, alpha];
  };
  const name = (element: Element): string => `${element.localName}.${element.className}`.replace(/\.$/, '');
  for (const frame of document.querySelectorAll<HTMLElement>('.a2ui-surface, .a2ui-status, .a2ui-questions')) {
    for (const element of [frame, ...frame.querySelectorAll<HTMLElement>('*')]) {
      // A dialog that is open stands in its box as the renderer placed it, which no sheet of styles moves: see the guide.
      if (element.closest('svg, video, dialog, [hidden]') || element.getClientRects().length === 0) continue;
      const underDialog = element.matches('.a2ui-surface-label') && frame.querySelector('dialog[open]') !== null;
      const style = getComputedStyle(element);
      // Dark on white: no fill that is dark, and no words that are light.
      const [fill, there] = painted(style.backgroundColor);
      if (there > 0.5 && fill < 0.5) wrong.push(`dark behind ${name(element)}: ${style.backgroundColor}`);
      const hasWords = [...element.childNodes].some(node => node.nodeType === 3 && node.nodeValue!.trim() !== '');
      if (hasWords && painted(style.color)[0] > 0.2) wrong.push(`light words in ${name(element)}: ${style.color}`);
      // All of it: nothing is out of sight in a box that a person would have to scroll.
      const cuts = (way: string): boolean => way === 'auto' || way === 'scroll' || way === 'hidden';
      if (!(element instanceof HTMLInputElement || element instanceof HTMLImageElement) && ((cuts(style.overflowX) && element.scrollWidth > element.clientWidth + 1) || (cuts(style.overflowY) && element.scrollHeight > element.clientHeight + 1))) wrong.push(`cut off in ${name(element)}`);
      // Nothing that only a press makes sense of.
      if (element.matches('.a2ui-button, .a2ui-tab:not([aria-selected="true"]), input[type="search"], audio, .a2ui-table-more')) wrong.push(`can only be pressed: ${name(element)}`);
      if (style.position === 'sticky' && !underDialog) wrong.push(`sticks: ${name(element)}`);
    }
  }
  return wrong;
}

for (const name of [...Object.keys(COMPONENTS), ...SURFACES, ...RENDERER].map(pageOf)) {
  for (const theme of ['light', 'dark']) {
    test(`${name} prints dark on white and whole, with nothing that can only be pressed: on a ${theme} page`, async ({ page, browserName }) => {
      await openGallery(page, name, `view=sheet&theme=${theme}`);
      await arrived(page);
      // On the screen the page has what paper must not have, or this would hold of any page.
      const onScreen = await page.evaluate(onPaper);
      await page.emulateMedia({ media: 'print' });
      expect(await page.evaluate(onPaper)).toEqual([]);
      if (theme === 'dark') expect(onScreen.some(each => /^dark behind |^light words /.test(each)), 'a dark page is dark on the screen').toBe(true);
      if (PICTURES) {
        mkdirSync(join(PICTURES, browserName), { recursive: true });
        await page.locator('main').screenshot({ path: join(PICTURES, browserName, `${name}-${theme}.png`), scale: 'css' });
        if (browserName === 'chromium') await page.pdf({ path: join(PICTURES, browserName, `${name}-${theme}.pdf`) });
      }
    });
  }
}

test('on the screen the same pages have what paper does not: a button, a list that scrolls, a label that stays in sight', async ({ page }) => {
  await openGallery(page, 'list', 'view=sheet&theme=light');
  await arrived(page);
  expect(await page.evaluate(onPaper)).toEqual(expect.arrayContaining(['cut off in div.a2ui-list', 'sticks: p.a2ui-surface-label']));
  await page.goto('about:blank');
  await openGallery(page, 'button', 'view=sheet&theme=light');
  expect((await page.evaluate(onPaper)).filter(each => each.startsWith('can only be pressed')).length).toBeGreaterThan(3);
  await page.goto('about:blank');
  await openGallery(page, 'audio-player', 'view=sheet&theme=light');
  expect(await page.evaluate(onPaper)).toContain('can only be pressed: audio');
});

test('a long text that a person wrote into a field prints whole, and a sound prints its description', async ({ page }) => {
  await openGallery(page, 'text-field', 'view=sheet&theme=dark');
  await arrived(page);
  const field = page.locator('.a2ui-text-field textarea').first();
  await field.fill(Array.from({ length: 60 }, (_, line) => `Line ${line + 1} of what I want to say.`).join('\n'));
  const size = (): Promise<{ seen: number; all: number }> => field.evaluate(({ clientHeight, scrollHeight }) => ({ seen: clientHeight, all: scrollHeight }));
  // On the screen the field stops growing, and scrolls.
  const screen = await size();
  expect(screen.all).toBeGreaterThan(3 * screen.seen);
  await page.emulateMedia({ media: 'print' });
  const paper = await size();
  expect(paper.seen).toBeGreaterThanOrEqual(screen.all - 1);
  expect(paper.all).toBeLessThanOrEqual(paper.seen + 1);
  expect(await page.evaluate(onPaper)).toEqual([]);

  // So it does when they moved the handle of the field first, which a browser writes on the element as a height.
  await page.emulateMedia({ media: 'screen' });
  await field.scrollIntoViewIfNeeded();
  const box = (await field.boundingBox())!;
  const handle = { x: box.x + box.width - 5, y: box.y + box.height - 5 };
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x, handle.y - 60, { steps: 5 });
  await page.mouse.up();
  const moved = await size();
  expect(moved.seen, 'the handle was moved').toBeLessThan(screen.seen - 30);
  await page.emulateMedia({ media: 'print' });
  const paperThen = await size();
  expect(paperThen.seen).toBeGreaterThanOrEqual(screen.all - 1);
  expect(paperThen.all).toBeLessThanOrEqual(paperThen.seen + 1);
  expect(await page.evaluate(onPaper)).toEqual([]);
  // The paper has changed nothing: the field on the screen is as they left it.
  await page.emulateMedia({ media: 'screen' });
  expect((await size()).seen).toBe(moved.seen);

  await page.goto('about:blank');
  await openGallery(page, 'audio-player', 'view=sheet&theme=light');
  await arrived(page);
  const sound = page.locator('.a2ui-audio-player:has(> .a2ui-label:not(:empty)):not([data-state="absent"], [data-state="failed"])').first();
  await expect(sound.locator('audio')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(sound.locator('audio')).toBeHidden();
  await expect(sound.locator('.a2ui-label')).toBeVisible();
});

test('a link of a component of the application prints with where it leads, a long line of code wraps, and the open tab is the heading of what is under it', async ({ page }) => {
  await openGallery(page, 'text', 'view=sheet&theme=dark');
  await arrived(page);
  await send(page, 'text-default', [{ id: 'root', component: 'Text', text: `Read [the terms](https://example.com/terms) first.\n\n\`\`\`\n${'a long line of code '.repeat(40)}\n\`\`\`` }]);
  const surface = page.locator('[data-a2ui-surface="text-default"]');
  // A Text shows a link as its words, so the package draws no link. A view of the application's own may.
  await expect(surface.locator('.a2ui-text > p')).toHaveText('Read the terms first.');
  await expect(surface.locator('a')).toHaveCount(0);
  await surface.locator('.a2ui-surface-content').evaluate(content => {
    for (const address of ['https://example.com/terms', '/terms', 'mailto:desk@example.com']) content.append(Object.assign(document.createElement('a'), { href: address, textContent: 'the terms' }));
  });
  const after = (): Promise<string[]> => surface.locator('a').evaluateAll(links => links.map(link => getComputedStyle(link, '::after').content.replaceAll('" "', '').replaceAll('"', '')));
  expect(await after()).toEqual(['none', 'none', 'none']);
  await page.emulateMedia({ media: 'print' });
  // The address that a person can type. One of the page itself, or of a mail, says nothing more than its words.
  expect(await after()).toEqual([' (https://example.com/terms)', 'none', 'none']);
  const code = surface.locator('.a2ui-text > pre');
  expect(await code.evaluate(element => [getComputedStyle(element).whiteSpace.startsWith('pre-wrap'), element.scrollWidth <= element.clientWidth + 1])).toEqual([true, true]);

  await page.emulateMedia({ media: 'screen' });
  await page.goto('about:blank');
  await openGallery(page, 'tabs', 'view=sheet&theme=light');
  const tabs = page.locator('.a2ui-tabs').first().getByRole('tab');
  const shown = async (): Promise<number> => (await tabs.evaluateAll(all => all.filter(tab => tab.getClientRects().length > 0))).length;
  expect(await shown()).toBeGreaterThan(1);
  await page.emulateMedia({ media: 'print' });
  expect(await shown()).toBe(1);
  await expect(tabs.and(page.locator('[aria-selected="true"]')).first()).toBeVisible();
});
