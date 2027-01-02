// Every surface of the gallery arrives drawn and is taken over. The HTML is what the kernel draws of it while a page
// takes over (e2e/pages/served.ts). FORMA-513 holds the same against the HTML that a server writes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-expect-error The gallery's files are plain modules for Node, without types.
import { fileAt } from '../gallery/files.mjs';
import type { Counts, Rig } from './pages/rig.js';
import { HERE, expect, test } from './support/page.js';
import { SERVER_POLICY, arrive } from './support/served.js';
declare const rig: Rig;

interface Entry { id: string; group: string; page: string; state: string; messages?: Record<string, unknown>[] }
const ENTRIES = (JSON.parse(readFileSync(resolve(import.meta.dirname, '../gallery/gallery.json'), 'utf8')) as { entries: Entry[] }).entries;
/** What the gallery's own page draws with (gallery/README.md). Its Text is rich there, and plain here, as a server draws it. */
const SETTINGS = { locale: 'en-US', timeZone: 'UTC' };

test.use({ media: HERE });

test('every surface of the gallery is taken over with every node that arrived', async ({ page, problems }) => {
  test.setTimeout(120_000);
  // The media of the gallery, answered as its own server does.
  await page.route(`${HERE}/media/**`, async route => {
    const file = await fileAt(new URL(route.request().url()).pathname) as { type: string; body: string | Buffer } | 'never' | undefined;
    if (file === 'never') return;
    await (file === undefined ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: file.type, body: file.body }));
  });
  const written = await page.evaluate(([entries, settings]) => entries.map(({ id, messages }) => {
    try {
      return { id, html: rig.write(messages ?? [], settings) };
    } catch (error) {
      return { id, refused: String(error).slice(0, 80) };
    }
  }), [ENTRIES, SETTINGS] as const);
  /** The data of each surface as its messages make it, with nothing drawn. */
  const data = await page.evaluate(entries => entries.map(({ id, messages }) => {
    const { processor, host, send } = rig.stage();
    host.remove();
    send(...messages ?? []);
    return [id, JSON.stringify(processor.surface(id)?.dataModel.get('/'))] as const;
  }), ENTRIES);
  const served = written.filter((each): each is { id: string; html: string } => 'html' in each);
  const seen = { first: [] as ({ id: string; lost: number; refusal?: string; data: string } & Counts)[], later: [] as ({ id: string } & Counts)[], errors: [] as string[], reports: [] as string[] };
  // An engine holds 32 surfaces, so a document brings no more.
  for (let from = 0; from < served.length; from += 32) {
    await arrive(page, served.slice(from, from + 32).map(({ html }) => html).join(''), { policy: `${SERVER_POLICY}; img-src 'self'; media-src 'self'` });
    const part = await page.evaluate(async settings => {
      const frames = [...document.querySelectorAll<HTMLElement>('main > section')];
      const all = (node: Node): Node[] => [node, ...[...node.childNodes].flatMap(all)];
      const before = frames.map(frame => ({ id: frame.dataset.a2uiSurface!, nodes: all(frame), count: rig.counter(frame) }));
      const taken = rig.take(undefined, {}, settings);
      const first = before.map(({ id, nodes, count }) => ({ id, ...count(), data: JSON.stringify(taken.processor.surface(id)?.dataModel.get('/')), lost: nodes.filter(node => !node.isConnected).length, ...taken.served.filter(({ surfaceId, refusal }) => surfaceId === id && refusal).map(({ refusal }) => ({ refusal: refusal! }))[0] }));
      await new Promise(resolve => setTimeout(resolve, 300));
      return { first, later: before.map(({ id, count }) => ({ id, ...count() })), errors: [...rig.errors], reports: taken.codes() };
    }, SETTINGS);
    seen.first.push(...part.first);
    seen.later.push(...part.later);
    seen.errors.push(...part.errors);
    seen.reports.push(...part.reports);
  }
  // Every entry has a surface, and none is refused: not by the page's rules, and not by core.
  expect(written.filter(each => 'refused' in each)).toEqual([]);
  expect(seen.first).toHaveLength(ENTRIES.length);
  expect(seen.first.filter(({ refusal }) => refusal).map(({ id, refusal }) => `${id}: ${refusal}`)).toEqual([]);
  expect(seen.errors).toEqual([]);
  // Every node that arrived is still there, and none was moved.
  expect(seen.first.filter(({ lost, removed, moved }) => lost + removed + moved > 0).map(({ id }) => id)).toEqual([]);

  // Nobody has touched a field, so nothing is answered: also where a browser shows another value than the agent sent,
  // as it does for a slider without one.
  expect(data.filter(([, json]) => json !== undefined && json !== '{}').length).toBeGreaterThan(60);
  expect(seen.first.map(({ id, data }) => [id, data])).toEqual(data);

  const entry = new Map(ENTRIES.map(each => [each.id, each]));
  const holds = (id: string, ...words: string[]): boolean => words.some(word => JSON.stringify(entry.get(id)!.messages).includes(word));
  // A node is made only for what a server has no place for: the sentence of a player, whose place is hidden in its
  // HTML, and what stands in for a component that has not arrived.
  const makes = (id: string): boolean => holds(id, '"component":"Video"', '"component":"AudioPlayer"') || entry.get(id)!.page === 'Arriving';
  expect(seen.first.filter(({ id, created }) => created > 0 && !makes(id)).map(({ id }) => id)).toEqual([]);
  // And something is written only where the page works a value out that a server cannot know (DEFINITION.md section 8),
  // where the `ref` of a view writes what a page alone knows, such as whether a picture is loaded, or where an agent
  // says something for a screen reader, which this test's server does not write.
  const LATE = ['Image', 'Icon', 'Video', 'AudioPlayer', 'Tabs', 'Modal', 'ChoicePicker', 'Slider', 'DateTimeInput'].map(name => `"component":"${name}"`);
  const writes = (id: string): boolean => holds(id, ...LATE, '"@checks"', '"@accessibility"', '"weight"');
  expect(seen.first.filter(({ id, texts, attributes }) => texts + attributes > 0 && !writes(id)).map(({ id }) => id)).toEqual([]);
  const quiet = seen.first.filter(({ created, texts, attributes }) => created + texts + attributes === 0);
  // Most of the gallery is taken over without one write: every entry of Text, Divider, Row, Card, Button and CheckBox among
  // them, but for a box with a rule that failed. Its sentence is the page's to write (D84).
  expect(quiet.length).toBeGreaterThan(60);
  for (const name of ['Text', 'Divider', 'Row', 'Card', 'Button', 'CheckBox']) expect(seen.first.filter(({ id }) => entry.get(id)!.page === name && !/^check-box-(?:invalid|hint)$/.test(id) && !quiet.some(each => each.id === id)).map(({ id }) => id), name).toEqual([]);
  // The media that the gallery leaves out on purpose, and nothing else.
  expect(problems.splice(0).filter(problem => !/status of 404/.test(problem))).toEqual([]);
  expect(seen.reports.filter(code => !/^(VALIDATION_FAILED|INVALID_REFERENCE)/.test(code))).toEqual([]);
});
