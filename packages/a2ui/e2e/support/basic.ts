// What the tests of the Basic Catalog's components need beside a page: media files, the writes to a path of the data, and
// what a screen reader is told of a component by its role and its name.
import type { Page, Route } from '@playwright/test';
import type { Rig } from '../pages/rig.js';
import { chromeSession } from './engine.js';
declare global { var stage: ReturnType<Rig['draw']>; var written: unknown[] }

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
      // The part that was asked for, and no more: WebKit asks for the first two bytes, and takes nothing else for an answer.
      const [, from, to] = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '') ?? [];
      const [start, end] = [Number(from ?? 0), Math.min(to ? Number(to) : Infinity, sound.length - 1)];
      return route.fulfill({ status: 206, headers: { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${sound.length}` }, body: sound.subarray(start, end + 1) }).catch(() => {});
    }
    return route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }).catch(() => {});
  });
  return { asked, release };
}

/** Notes each write to a path from here on, also one that changes nothing. `written` gives them, and starts anew. */
export const watch = (page: Page, path: string): Promise<void> => page.evaluate(path => {
  globalThis.written = [];
  const { dataModel } = globalThis.stage.surface;
  const set = dataModel.set.bind(dataModel);
  dataModel.set = (target, value) => {
    if (target === path) globalThis.written.push(structuredClone(value));
    set(target, value);
  };
}, path);
export const written = (page: Page): Promise<unknown[]> => page.evaluate(() => globalThis.written.splice(0));

/** All that Chrome tells a screen reader of the page. */
async function told(page: Page) {
  const session = await chromeSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  await session.detach();
  return nodes.filter(({ ignored }) => !ignored);
}

/**
 * What a screen reader comes past in the surface: the role and the name of each thing it stops at, and the texts. Without
 * the line in which the page says that something is new: when that comes and goes is a matter of time.
 */
export async function heard(page: Page): Promise<string[]> {
  const skipped = new Set(['RootWebArea', 'none', 'generic', 'InlineTextBox', 'region', 'paragraph', 'LineBreak', 'main']);
  const nodes = await told(page);
  const news = new Set(nodes.filter(({ name }) => String(name?.value).endsWith(': new content')).flatMap(({ nodeId, parentId = '' }) => [nodeId, parentId]));
  return nodes.filter(({ nodeId, role, name }) => !news.has(nodeId) && !skipped.has(String(role?.value)) && name?.value !== 'Assistant').map(({ role, name }) => `${String(role?.value)}: ${String(name?.value ?? '')}`);
}

export interface Spoken { role: string; name: string; description: string; value: unknown; states: Record<string, unknown> }

/** What a screen reader is told of the one thing that has this role and this name. */
export async function spoken(page: Page, role: string, name: string): Promise<Spoken> {
  const nodes = await told(page);
  const found = nodes.filter(node => node.role?.value === role && node.name?.value === name);
  if (found.length !== 1) throw new Error(`${found.length} of role ${role} are named "${name}": ${JSON.stringify(nodes.map(node => [node.role?.value, node.name?.value]))}`);
  const { description, value, properties = [] } = found[0]!;
  return { role, name, description: String(description?.value ?? ''), value: value?.value, states: Object.fromEntries(properties.map(({ name, value }) => [name, value.value])) };
}
