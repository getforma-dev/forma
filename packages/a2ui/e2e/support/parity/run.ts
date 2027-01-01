// Runs surfaces through the server and a browser for gate G5.
import type { Page } from '@playwright/test';
// @ts-expect-error The gallery's files are plain modules for Node, without types.
import { fileAt } from '../../../gallery/files.mjs';
import type { Surface, Taken } from '../../pages/parity.js';
import type { Rig } from '../../pages/rig.js';
import type { Plain } from '../../pages/plain.js';
import { readings } from '../accessibility.js';
import { isChromium } from '../engine.js';
import { HERE } from '../page.js';
import { SERVER_POLICY, arrive } from '../served.js';
import { differences, unlikePaint, type Compared } from './compare.js';
import type { Drawn } from './server.js';
declare const rig: Rig;

/** What `served_surface` draws with. */
export const SETTINGS = { locale: 'en-US', timeZone: 'UTC' };
const POLICY = `${SERVER_POLICY}; img-src 'self'; media-src 'self'`;
const BODY = '<link rel="stylesheet" href="/basic.css"><main>{surfaces}</main>';
/**
 * What would make the third comparison ask something else than whether the two pages are the same.
 *
 * A picture without an address has no size of its own, and what Chrome draws in its place hangs on how the element came
 * to be, in any page. It makes no room for words that come later than the picture, as the `alt` that the page works out
 * does. And it makes room for its sign of a broken picture when the element was in another document before, as one in a
 * row that core copies from a template. Its words also have a line that the rest of a line stands on. So here such a
 * picture has a size and no line, and everything around it is held to that.
 *
 * And the page says that something new is there when it was quiet for a second, so that hangs on how fast the machine
 * is. e2e/announce.spec.ts has the tests of it.
 */
const SIZED = '{ display: block !important; box-sizing: border-box !important; inline-size: 6rem !important; min-inline-size: 0 !important; max-inline-size: none !important; block-size: 4rem !important; contain: layout !important; }';
const EVENED = `img:not([src]) ${SIZED}
.a2ui-surface-news { display: none; }`;
/**
 * In Firefox and WebKit a picture whose address failed is as large as its description was at that moment, where its
 * place is as large as what is in it: the server's document has none yet, and a page that mounts has it. So there such
 * a picture has a size too, and so has one of an own component, which says nothing of whether it is there. In Chromium
 * those are compared as they are.
 */
const FAILED_TOO = `img[data-state=failed], img:not([data-state]) ${SIZED}`;
/** An engine holds as many surfaces. */
const MOST = 32;

/** Answers for the media and the stylesheet, as the gallery's own server does. */
export async function answer(page: Page): Promise<void> {
  await page.route(`${HERE}/evened.css`, route => route.fulfill({ contentType: 'text/css', body: isChromium(page) ? EVENED : `${EVENED}\n${FAILED_TOO}` }));
  await page.route(url => url.origin === HERE && /^\/(?:media\/|basic\.css$)/.test(url.pathname), async route => {
    const file = await fileAt(new URL(route.request().url()).pathname) as { type: string; body: string | Buffer } | 'never' | undefined;
    if (file === 'never') return;
    await (file === undefined ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: file.type, body: file.body }));
  });
}

export const go = (page: Page, html: string, script = true, body = BODY): Promise<void> => arrive(page, html, { policy: POLICY, body, script });

/** Each pair of lines that is not the same. `spaces: false` is for `SPACE_BESIDE_A_MARK`: a line of spaces alone is none then. */
export function unlike(one: readonly string[], other: readonly string[], spaces = true): (readonly [string, string])[] {
  const [lines, others] = [one, other].map(all => (spaces ? all : all.map(line => line.replace(/\s/g, '')).filter(line => line !== 'StaticText""'))) as [string[], string[]];
  return Array.from({ length: Math.max(lines.length, others.length) }, (_, at) => [lines[at] ?? '', others[at] ?? ''] as const).filter(([a, b]) => a !== b);
}

/**
 * What a screen reader is told of each surface on the page. Only Chrome says that to a test, so in Firefox and WebKit
 * the third comparison is of the elements, their attributes, texts, places and sizes, and of nothing more.
 */
const heardOf = (page: Page): Promise<string[][] | undefined> => (isChromium(page) ? readings(page, 'Assistant') : Promise.resolve(undefined));

export async function compare(page: Page, surfaces: readonly Surface[], drawn: ReadonlyMap<string, Drawn>, isEvened = true): Promise<Compared[]> {
  const body = isEvened ? `<link rel="stylesheet" href="/evened.css">${BODY}` : BODY;
  const found: Compared[] = [];
  // The style of a surface's box, as a server writes it and as a page sets it. WebKit has no `overflow-clip-margin`, and
  // keeps it in the text of the server's attribute and not in what the page sets: the same box, written in two ways.
  const isBoxInTwoWays = await page.evaluate(() => !CSS.supports('overflow-clip-margin', '4px'))
    ? ({ name, from, to }: { name: string; from: string | null; to: string | null }): boolean => name === 'style' && from?.replace(' overflow-clip-margin: 4px;', '') === to : (): boolean => false;
  const served = surfaces.filter(({ id }) => drawn.get(id)?.html !== undefined);
  for (const surface of surfaces) if (!served.includes(surface)) found.push({ surface, refused: drawn.get(surface.id)?.refused ?? 'nothing was drawn', paint: '', tree: [], html: [], taken: { nodes: 0, writes: [] }, after: [], told: [], spaced: false });
  for (let from = 0; from < served.length; from += MOST) {
    const part = served.slice(from, from + MOST);
    await go(page, part.map(({ id }) => drawn.get(id)?.html).join(''), true, body);
    const arrived = new Map(await page.evaluate(() => rig.g5.arrived()));
    const taken = new Map(await page.evaluate(settings => rig.g5.take(settings), SETTINGS) as (readonly [string, Taken])[]);
    await page.evaluate(() => rig.g5.settled());
    const after = new Map(await page.evaluate(() => rig.g5.shown()));
    const heard = await heardOf(page);
    const order = [...after.keys()];
    // A page that has nothing of them: it says what it would describe, and then it draws them itself. It gets the paint
    // as the server writes it, which is what a stream would bring.
    const painted = part.map(({ id }): Surface => ({ id, messages: arrived.get(id)?.paint ?? [] }));
    await go(page, '', true, body);
    const described = new Map(await page.evaluate(([part, settings]) => rig.g5.described(part, settings), [painted, SETTINGS] as const));
    await page.evaluate(([part, settings]) => rig.g5.mount(part, settings), [painted, SETTINGS] as const);
    await page.evaluate(() => rig.g5.settled());
    const mounted = new Map(await page.evaluate(() => rig.g5.shown()));
    const read = await heardOf(page);
    const places = [...mounted.keys()];
    if (heard && read && (heard.length !== part.length || read.length !== part.length)) throw new Error(`A reader finds ${heard.length} and ${read.length} surfaces, and not ${part.length}.`);
    for (const surface of part) {
      const { id } = surface;
      const own = described.get(id);
      const none: Plain[] = [];
      const [served, alone] = [heard?.[order.indexOf(id)] ?? [], read?.[places.indexOf(id)] ?? []];
      const told = unlike(served, alone, false);
      found.push({
        surface,
        paint: unlikePaint(surface.messages, arrived.get(id)?.paint ?? []),
        tree: arrived.get(id)?.tree ?? none,
        html: typeof own === 'string' ? [{ at: '', tag: '', name: '#nodes', from: 'HTML', to: own }] : differences(arrived.get(id)?.tree ?? none, own ?? none),
        taken: taken.get(id) ?? { refusal: 'no such frame', nodes: 0, writes: [] },
        after: differences(after.get(id) ?? none, mounted.get(id) ?? none).filter(each => !isBoxInTwoWays(each)),
        told, spaced: told.length === 0 && unlike(served, alone).length > 0,
      });
    }
  }
  return found;
}
