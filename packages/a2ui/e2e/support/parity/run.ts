// Runs surfaces through the server and a browser for gate G5.
import type { Page } from '@playwright/test';
// @ts-expect-error The gallery's files are plain modules for Node, without types.
import { fileAt } from '../../../gallery/files.mjs';
import type { Surface, Taken } from '../../pages/parity.js';
import type { Rig } from '../../pages/rig.js';
import { isBox, type Plain } from '../../pages/plain.js';
import { readings } from '../accessibility.js';
import { HERE } from '../page.js';
import { SERVER_POLICY, arrive } from '../served.js';
import { differences, unlikePaint, type Compared } from './compare.js';
import type { Drawn } from './server.js';
declare const rig: Rig;

/** What `served_surface` draws with. */
export const SETTINGS = { locale: 'en-US', timeZone: 'UTC' };
const POLICY = `${SERVER_POLICY}; img-src 'self'; media-src 'self'`;
const BODY = '<link rel="stylesheet" href="/basic.css"><main>{surfaces}</main>';
/** An engine holds as many surfaces. */
const MOST = 32;

/** Answers for the media and the stylesheet, as the gallery's own server does. */
export async function answer(page: Page): Promise<void> {
  await page.route(url => url.origin === HERE && /^\/(?:media\/|basic\.css$)/.test(url.pathname), async route => {
    const file = await fileAt(new URL(route.request().url()).pathname) as { type: string; body: string | Buffer } | 'never' | undefined;
    if (file === 'never') return;
    await (file === undefined ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: file.type, body: file.body }));
  });
}

export const go = (page: Page, html: string, script = true): Promise<void> => arrive(page, html, { policy: POLICY, body: BODY, script });

/** Whether a picture in the tree is not there and has a description. */
const lacksPicture = (tree: readonly Plain[]): boolean => tree.some(part => isBox(part) && ((/^(?:absent|failed)$/.test(part.attributes['data-state'] ?? '') && !!part.attributes.alt) || lacksPicture(part.children)));

/** Each pair of lines that is not the same. `spaces: false` is for `SPACE_BESIDE_A_MARK`: a line of spaces alone is none then. */
export function unlike(one: readonly string[], other: readonly string[], spaces = true): (readonly [string, string])[] {
  const [lines, others] = [one, other].map(all => (spaces ? all : all.map(line => line.replace(/\s/g, '')).filter(line => line !== 'StaticText""'))) as [string[], string[]];
  return Array.from({ length: Math.max(lines.length, others.length) }, (_, at) => [lines[at] ?? '', others[at] ?? ''] as const).filter(([a, b]) => a !== b);
}

export async function compare(page: Page, surfaces: readonly Surface[], drawn: ReadonlyMap<string, Drawn>): Promise<Compared[]> {
  const found: Compared[] = [];
  const served = surfaces.filter(({ id }) => drawn.get(id)?.html !== undefined);
  for (const surface of surfaces) if (!served.includes(surface)) found.push({ surface, refused: drawn.get(surface.id)?.refused ?? 'nothing was drawn', paint: '', html: [], taken: { nodes: 0, writes: [] }, after: [], told: [], spaced: false, pictured: false });
  for (let from = 0; from < served.length; from += MOST) {
    const part = served.slice(from, from + MOST);
    await go(page, part.map(({ id }) => drawn.get(id)?.html).join(''));
    const arrived = new Map(await page.evaluate(() => rig.g5.arrived()));
    const taken = new Map(await page.evaluate(settings => rig.g5.take(settings), SETTINGS) as (readonly [string, Taken])[]);
    await page.evaluate(() => rig.g5.settled());
    const after = new Map(await page.evaluate(() => rig.g5.shown()));
    const heard = await readings(page, 'Assistant');
    const order = [...after.keys()];
    // A page that has nothing of them: it says what it would describe, and then it draws them itself. It gets the paint
    // as the server writes it, which is what a stream would bring.
    const painted = part.map(({ id }): Surface => ({ id, messages: arrived.get(id)?.paint ?? [] }));
    await go(page, '');
    const described = new Map(await page.evaluate(([part, settings]) => rig.g5.described(part, settings), [painted, SETTINGS] as const));
    await page.evaluate(([part, settings]) => rig.g5.mount(part, settings), [painted, SETTINGS] as const);
    await page.evaluate(() => rig.g5.settled());
    const mounted = new Map(await page.evaluate(() => rig.g5.shown()));
    const read = await readings(page, 'Assistant');
    const places = [...mounted.keys()];
    if (heard.length !== part.length || read.length !== part.length) throw new Error(`A reader finds ${heard.length} and ${read.length} surfaces, and not ${part.length}.`);
    for (const surface of part) {
      const { id } = surface;
      const own = described.get(id);
      const none: Plain[] = [];
      const [served, alone] = [heard[order.indexOf(id)] ?? [], read[places.indexOf(id)] ?? []];
      const told = unlike(served, alone, false);
      found.push({
        surface,
        paint: unlikePaint(surface.messages, arrived.get(id)?.paint ?? []),
        html: typeof own === 'string' ? [{ at: '', tag: '', name: '#nodes', from: 'HTML', to: own }] : differences(arrived.get(id)?.tree ?? none, own ?? none),
        taken: taken.get(id) ?? { refusal: 'no such frame', nodes: 0, writes: [] },
        after: differences(after.get(id) ?? none, mounted.get(id) ?? none),
        pictured: lacksPicture(mounted.get(id) ?? none), told, spaced: told.length === 0 && unlike(served, alone).length > 0,
      });
    }
  }
  return found;
}
