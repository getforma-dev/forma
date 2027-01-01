// What a person sees while a request of the page is on its way: `conversation` marks its place, and the stylesheet of
// the Basic Catalog draws a line along the top of each frame in it, after half a second. And what they read when the
// browser has no network. The page is one that an application builds, with the published files and the published
// stylesheet, under the policy of a `forma-server` page.
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import { assertBuilt, expect, HERE, test } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';

/** What the page of these tests keeps for them. */
interface App {
  told: string[];
  /** While the place has the mark, at each frame: how long it has had it, in milliseconds, and how strong the line is. */
  seen: [since: number, opacity: number][];
}
declare const app: App;

const SCRIPT = `
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { conversation, tellPerson } from '@getforma/a2ui/conversation';
  const main = document.querySelector('main');
  const place = main.querySelector('[data-forma-place]');
  const app = globalThis.app = { told: [], seen: [] };
  const say = tellPerson(main.querySelector('#notice'));
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, tell(outcome) { app.told.push(outcome.kind); say(outcome); } });
  talk.processor.onReport(({ code, message }) => app.told.push(code + ': ' + message));
  const form = main.querySelector('form');
  const field = form.querySelector('input');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const words = field.value;
    if ((await talk.say(words)).kind === 'done' && field.value === words) field.value = '';
  });
  let since;
  new MutationObserver(() => { since = place.hasAttribute('data-forma-working') ? performance.now() : undefined; }).observe(place, { attributes: true, attributeFilter: ['data-forma-working'] });
  const look = () => {
    const label = place.querySelector('.a2ui-surface-label');
    if (since !== undefined && label) app.seen.push([performance.now() - since, Number(getComputedStyle(label, '::after').opacity)]);
    requestAnimationFrame(look);
  };
  look();
  talk.opened.then(({ kind }) => { document.body.dataset.opened = kind; });`;

const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const LIST = { version: '1.0', createSurface: { surfaceId: 'list', catalogId: BASIC, sendDataModel: true, dataModel: { draft: '' }, components: [
  { id: 'root', component: 'Column', children: ['title', 'draft', 'add'] },
  { id: 'title', component: 'Text', text: 'Milk, eggs and bread' },
  { id: 'draft', component: 'TextField', label: 'Something else', value: { '@path': '/draft' } },
  { id: 'add', component: 'Button', child: 'label', action: { event: { name: 'add' } } },
  { id: 'label', component: 'Text', text: 'Add' },
] } };
const documentOf = (theme: string): string => `<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><link rel="stylesheet" href="/basic.css"><body><h1>Shopping</h1><main><div data-forma-place="list" class="${theme}"><template data-forma-thread="shopping.1f" data-label="Assistant" data-more></template></div><form><input id="words" aria-label="Say it in words"><button>Send</button></form><p id="notice" role="status"></p><p id="after">What stands below the list.</p></main><script type="module" src="/app/main.js"></script>`;

let files: Promise<Map<string, string>> | undefined;
/** As an application's bundler builds it. */
const built = (): Promise<Map<string, string>> => files ??= build({
  stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
  conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
}).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));

interface Line {
  /** Lets the answer to the next press or sentence come. Until it is called, the agent takes its time. */
  answer(): void;
  /** From now on no request leaves the page: the network is gone. */
  cut(): void;
  requests: number;
}

/** Goes to the page, whose list is there when it has opened. `theme` is a class of the stylesheet on the place. */
async function visit(page: Page, theme = ''): Promise<Line> {
  const own = await built();
  let release = (): void => {};
  let isCut = false;
  const line: Line = { answer: () => release(), cut: () => { isCut = true; }, requests: 0 };
  await page.route(`${HERE}/agent`, async route => {
    if (isCut) return route.abort('internetdisconnected');
    const { threadId, runId, forwardedProps } = JSON.parse(route.request().postData() ?? '{}') as { threadId: string; runId: string; forwardedProps?: { forma?: Record<string, unknown> } };
    const isOpening = forwardedProps?.forma?.replay !== undefined || forwardedProps?.forma?.paint !== undefined;
    line.requests += 1;
    // A press and a sentence wait for the test. What the page asks for while it opens comes at once.
    if (!isOpening) await new Promise<void>(done => { release = done; });
    const events = [{ type: 'RUN_STARTED', threadId, runId }, ...(forwardedProps?.forma?.replay !== undefined ? [{ type: 'ACTIVITY_SNAPSHOT', messageId: 'a2ui-surface-list', activityType: 'a2ui-surface', replace: true, content: { a2ui_operations: [LIST] } }] : []), { type: 'RUN_FINISHED', threadId, runId }];
    return route.fulfill({ contentType: 'text/event-stream', body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') }).catch(() => {});
  });
  await page.route(`${HERE}/app/**`, route => {
    const name = new URL(route.request().url()).pathname.replace('/app/', '');
    return name === ''
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }, body: documentOf(theme) })
      : route.fulfill({ contentType: 'text/javascript', body: own.get(name) ?? '' });
  });
  await page.goto(`${HERE}/app/`);
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'done');
  await expect(page.getByRole('button', { name: 'Add' }), JSON.stringify(await page.evaluate(() => app.told))).toBeVisible();
  return line;
}

const place = (page: Page) => page.locator('[data-forma-place]');
const label = (page: Page) => page.locator('[data-forma-place] > .a2ui-surface > .a2ui-surface-label');
/** The line of the label, as the browser has it now. */
const sign = (page: Page): Promise<{ opacity: number; width: string; style: string; color: string; presses: string; position: string; animation: string }> => label(page).evaluate(element => {
  const { opacity, borderTopWidth, borderTopStyle, borderTopColor, pointerEvents, position, animationName } = getComputedStyle(element, '::after');
  return { opacity: Number(opacity), width: borderTopWidth, style: borderTopStyle, color: borderTopColor, presses: pointerEvents, position, animation: animationName };
});
/**
 * Where every element of the page stands, and every line of its words: of those that were there at the first call.
 * The renderer adds one element of a pixel when a person presses, for what a screen reader is told later.
 */
const layout = (page: Page): Promise<string[]> => page.evaluate(() => {
  const held = globalThis as unknown as { there?: { elements: Element[]; texts: Node[] } };
  if (!held.there) {
    const texts: Node[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) texts.push(text);
    held.there = { elements: [...document.querySelectorAll('body *')], texts };
  }
  const box = ({ x, y, width, height }: DOMRect): string => [x, y, width, height].map(value => Math.round(value * 100) / 100).join(' ');
  const lines = (text: Node): string => {
    const words = document.createRange();
    words.selectNodeContents(text);
    return `"${text.nodeValue}" ${text.isConnected} ${[...words.getClientRects()].map(box).join(', ')}`;
  };
  return [...held.there.elements.map(element => `${element.localName} ${element.isConnected} ${box(element.getBoundingClientRect())}`), ...held.there.texts.map(lines)];
});

test.describe('the sign that the assistant is working', () => {
  test.beforeAll(assertBuilt);

  test('a press on a slow line: the sign is there after half a second and gone with the answer, and nothing on the page moves', async ({ page, problems }) => {
    const line = await visit(page);
    expect(await place(page).getAttribute('data-forma-working')).toBeNull();
    expect((await sign(page)).opacity).toBe(0);
    const before = await layout(page);

    await page.getByRole('button', { name: 'Add' }).click();
    await expect(place(page)).toHaveAttribute('data-forma-working', '');
    // A line of two pixels along the top of the frame, when it has stood for more than half a second.
    await expect.poll(async () => (await sign(page)).opacity, { timeout: 5_000 }).toBeGreaterThanOrEqual(0.55);
    expect(await sign(page)).toMatchObject({ width: '2px', style: 'solid', presses: 'none', position: 'absolute' });
    const seen = await page.evaluate(() => app.seen);
    expect(seen.filter(([since]) => since < 400).length).toBeGreaterThan(3);
    expect(seen.filter(([since, opacity]) => since < 400 && opacity !== 0)).toEqual([]);
    expect(seen.filter(([since, opacity]) => since > 700 && opacity < 0.55)).toEqual([]);
    // Nothing has moved by a pixel, and no word has another place.
    expect(await layout(page)).toEqual(before);
    // The line lies in the label's own padding, above its words, and a press there goes where it went before.
    const covered = await label(page).evaluate(element => {
      const { top, left, right } = element.getBoundingClientRect();
      // Each line of each text of the page, and whether it reaches into the two pixels of the line.
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let under = 0;
      let lines = 0;
      for (let text = texts.nextNode(); text; text = texts.nextNode()) {
        // Not the line that is only heard: the renderer keeps it out of sight, in one pixel at the corner of the frame.
        if ((text.parentElement?.getBoundingClientRect().width ?? 0) <= 1) continue;
        const words = document.createRange();
        words.selectNodeContents(text);
        for (const each of words.getClientRects()) {
          lines += 1;
          if (each.top < top + 2 && each.bottom > top && each.left < right && each.right > left) under += 1;
        }
      }
      return [lines > 5, under, document.elementFromPoint((left + right) / 2, top + 1) === element];
    });
    expect(covered).toEqual([true, 0, true]);
    // A second press meanwhile is told, and is not a second request.
    await page.getByRole('button', { name: 'Add' }).click();
    await expect(page.locator('#notice')).toHaveText('The assistant is still answering. Try again in a moment.');
    expect(line.requests).toBe(3);

    line.answer();
    await expect(place(page)).not.toHaveAttribute('data-forma-working');
    // Gone at once, without a second in which it fades.
    expect((await sign(page)).opacity).toBe(0);
    expect(await layout(page)).toEqual(before);
    // What the page was told: that it had opened, that a press went out, that the second one was not sent, and that the first one was done.
    expect(await page.evaluate(() => app.told)).toEqual(['done', 'sent', 'busy', 'done']);
    expect(problems).toEqual([]);
  });

  test('an answer that comes within half a second shows nothing', async ({ page, problems }) => {
    const line = await visit(page);
    await page.locator('#words').fill('Tea');
    await page.locator('#words').press('Enter');
    await expect(place(page)).toHaveAttribute('data-forma-working', '');
    await page.waitForTimeout(150);
    line.answer();
    await expect(place(page)).not.toHaveAttribute('data-forma-working');
    await expect(page.locator('#words')).toHaveValue('');
    const seen = await page.evaluate(() => app.seen);
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.filter(([, opacity]) => opacity !== 0)).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('breathes as the room that is kept does, and holds still for a person who asked for less motion', async ({ page, problems }) => {
    const line = await visit(page);
    await page.getByRole('button', { name: 'Add' }).click();
    await expect.poll(async () => (await sign(page)).opacity, { timeout: 5_000 }).toBeGreaterThan(0);
    expect((await sign(page)).animation).toBe('a2ui-wait');
    await expect.poll(async () => (await sign(page)).opacity, { timeout: 5_000 }).toBeLessThan(0.9);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await sign(page)).toMatchObject({ animation: 'none', opacity: 1 });
    line.answer();
    await expect(place(page)).not.toHaveAttribute('data-forma-working');

    // And from the start, for a person who has it set: there after half a second, whole and still.
    await page.evaluate(() => { app.seen.length = 0; });
    await page.getByRole('button', { name: 'Add' }).click();
    await expect.poll(async () => (await sign(page)).opacity, { timeout: 5_000 }).toBe(1);
    const seen = await page.evaluate(() => app.seen);
    expect(seen.filter(([since, opacity]) => (since < 400 && opacity !== 0) || (opacity !== 0 && opacity !== 1))).toEqual([]);
    line.answer();
    await expect(place(page)).not.toHaveAttribute('data-forma-working');
    expect(problems).toEqual([]);
  });

  for (const theme of ['a2ui-light', 'a2ui-dark']) test(`contrasts 3 to 1 with the label that it lies on, also where it is weakest: ${theme}`, async ({ page, problems }) => {
    await visit(page, theme);
    await page.getByRole('button', { name: 'Add' }).click();
    await expect.poll(async () => (await sign(page)).opacity, { timeout: 5_000 }).toBeGreaterThan(0);
    const ratio = await label(page).evaluate(element => {
      // What the label is painted with: a fill of one colour over its background colour.
      const probe = element.appendChild(document.createElement('span'));
      probe.style.backgroundColor = 'var(--_a2ui-surface)';
      const behind = [getComputedStyle(element).backgroundColor, getComputedStyle(probe).backgroundColor];
      probe.remove();
      const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
      const light = (colors: string[], strength = 1): number => {
        pen.globalAlpha = 1;
        pen.clearRect(0, 0, 1, 1);
        colors.forEach((each, at) => { pen.globalAlpha = at === colors.length - 1 ? strength : 1; pen.fillStyle = each; pen.fillRect(0, 0, 1, 1); });
        const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      // The weakest that the animation makes it: `a2ui-wait` ends at 0.55.
      const [line, ground] = [light(['#fff', ...behind, getComputedStyle(element, '::after').borderTopColor], 0.55), light(['#fff', ...behind, behind[1]!])];
      return (Math.max(line, ground) + 0.05) / (Math.min(line, ground) + 0.05);
    });
    expect(ratio).toBeGreaterThanOrEqual(3);
    expect(problems).toEqual([]);
  });

  test('a forced palette draws it, in a colour of its own', async ({ page, browserName, problems }) => {
    test.skip(browserName === 'webkit', 'WebKit has no forced palette: a test can say that the person has one, and nothing is painted with it');
    await page.emulateMedia({ forcedColors: 'active' });
    await visit(page);
    await page.getByRole('button', { name: 'Add' }).click();
    await expect.poll(async () => (await sign(page)).opacity, { timeout: 5_000 }).toBeGreaterThan(0);
    const { width, style, color } = await sign(page);
    const ground = await label(page).evaluate(element => getComputedStyle(element).backgroundColor);
    expect([width, style]).toEqual(['2px', 'solid']);
    expect(color).not.toBe(ground);
    expect(color).not.toMatch(/rgba\(.*, 0\)|transparent/);
    expect(problems).toEqual([]);
  });
});

test.describe('a person whose browser has no network', () => {
  test.beforeAll(assertBuilt);

  test('reads that, keeps what they typed, and is offered no button that would load the page', async ({ page, context, problems }) => {
    const line = await visit(page);
    await page.getByLabel('Something else').fill('Tea');
    await page.locator('#words').fill('and two lemons');
    await context.setOffline(true);
    line.cut();
    expect(await page.evaluate(() => navigator.onLine)).toBe(false);
    await page.locator('#words').press('Enter');
    await expect(page.locator('#notice')).toHaveText('There is no network connection. What you typed is still here.');
    await expect(page.locator('#notice button')).toHaveCount(0);
    await expect(page.locator('#words')).toHaveValue('and two lemons');
    await expect(page.getByLabel('Something else')).toHaveValue('Tea');
    await expect(place(page)).not.toHaveAttribute('data-forma-working');
    // The browser says of a request that did not leave what it says of every such request.
    problems.length = 0;
  });
});
