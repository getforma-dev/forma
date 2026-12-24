// What the tests of the components that only show something do again and again: draw, send, and hand out media files.
import type { Page, Route } from '@playwright/test';
import type { Rig } from '../pages/rig.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']> }

export type Body = Record<string, unknown>;
export const at = (path: string): Body => ({ '@path': path });
/** The page of the tests, and the one other place that `test.use({ media })` lets media come from. */
export const HERE = 'https://page.test';
export const CDN = 'https://cdn.example';

/** Draws with the Basic Catalog, or with the one that has parts replaced, and leaves the stage for the steps of the test. */
export const draw = (page: Page, components: Body[], dataModel: Body = {}, catalog: 'basicCatalog' | 'replaced' = 'basicCatalog'): Promise<void> =>
  page.evaluate(([body, options, catalog]) => { globalThis.stage = rig.draw({ catalogId: rig[catalog].id, ...body }, options); }, [{ components, dataModel }, { mediaOrigins: [HERE, CDN] }, catalog] as const);
export const data = (page: Page, path: string, value: unknown): Promise<void> => page.evaluate(([path, value]) => globalThis.stage.send(rig.messages.data(path, value)), [path, value] as const);
export const send = (page: Page, ...components: Body[]): Promise<void> => page.evaluate(components => globalThis.stage.send(rig.messages.components(components)), components);
export const reports = (page: Page): Promise<string[]> => page.evaluate(() => globalThis.stage.codes());

/** A picture of 8 by 4 points. */
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"><path d="M0 0h8v4H0z" fill="#07c"/></svg>';

/** A quiet tone of so many seconds, as a WAV file. A film element plays it too. */
function tone(seconds: number): Buffer {
  const rate = 8_000, samples = rate * seconds, file = Buffer.alloc(44 + samples, 128);
  file.write('RIFF', 0); file.writeUInt32LE(36 + samples, 4); file.write('WAVEfmt ', 8); file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22); file.writeUInt32LE(rate, 24); file.writeUInt32LE(rate, 28);
  file.writeUInt16LE(1, 32); file.writeUInt16LE(8, 34); file.write('data', 36); file.writeUInt32LE(samples, 40);
  for (let at = 0; at < samples; at++) file[44 + at] = 128 + Math.round(3 * Math.sin(at / 5));
  return file;
}

export interface Files {
  /** Every address that the browser asked for, in order. */
  asked: string[];
  /** Lets the files through whose names begin with `slow`. */
  release(): void;
}

/** Answers for both places: `*.svg` is a picture, `*.wav` is a sound of 20 seconds, `bad*` is no such thing, `slow*` waits. */
export async function serve(page: Page): Promise<Files> {
  let release = (): void => {};
  const released = new Promise<void>(resolve => { release = resolve; });
  const asked: string[] = [];
  const sound = tone(20);
  await page.route(/^https:\/\/(?:page\.test\/(?!page\.js$).+|(?!page\.test).*)/, async (route: Route) => {
    const { href, pathname } = new URL(route.request().url());
    asked.push(href);
    const name = pathname.split('/').at(-1)!;
    if (name.startsWith('slow')) await released;
    if (name.startsWith('bad')) return route.fulfill({ contentType: 'text/plain', body: 'nothing to see' }).catch(() => {});
    if (name.endsWith('.wav')) {
      const [, from] = /bytes=(\d+)-/.exec(route.request().headers().range ?? '') ?? [];
      const start = Number(from ?? 0);
      return route.fulfill({ status: 206, headers: { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${sound.length - 1}/${sound.length}` }, body: sound.subarray(start) }).catch(() => {});
    }
    return route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }).catch(() => {});
  });
  return { asked, release };
}

/** What a screen reader comes past in the surface: the role and the name of each thing it stops at, and the texts. */
export async function heard(page: Page): Promise<string[]> {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  await session.detach();
  const skipped = new Set(['RootWebArea', 'none', 'generic', 'InlineTextBox', 'region', 'paragraph', 'LineBreak', 'main']);
  return nodes.filter(({ ignored, role, name }) => !ignored && !skipped.has(String(role?.value)) && name?.value !== 'Assistant').map(({ role, name }) => `${String(role?.value)}: ${String(name?.value ?? '')}`);
}
