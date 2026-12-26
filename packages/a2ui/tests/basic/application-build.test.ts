// @vitest-environment node
// What reads a pattern, what writes a date and the default icons are files that a page loads later. What `@getforma/build` makes of them
// in an application: its own files, which no route loads first and no route is charged for, when the application
// builds with `codeSplitting`. Without that a route has one file, and all of it is in there.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from '@getforma/build';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { assertBuilt } from '../../e2e/support/page.js';

/** What only each of the three files has: the standard's word for a pattern that is refused, the drawing of an icon, and a part of a date that only its writer asks for. */
const MARKS = { matcher: 'NESTED_QUANTIFIER', icons: 'M5 12.5l4.5 4.5L19 7.5', dates: 'dayPeriod' };
const PAGE = `
  import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
  import { basicCatalog } from '@getforma/a2ui/basic';
  const processor = new MessageProcessor({ catalogs: [basicCatalog] });
  renderSurfaces(processor, document.body);
  globalThis.draw = messages => processor.processMessages(messages);`;

let root = '';
beforeAll(() => {
  assertBuilt();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forma-later-')));
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/page.ts'), PAGE);
  mkdirSync(join(root, 'node_modules/@getforma'), { recursive: true });
  symlinkSync(resolve(import.meta.dirname, '../..'), join(root, 'node_modules/@getforma/a2ui'), 'junction');
});
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

async function built(codeSplitting: boolean) {
  const dist = join(root, codeSplitting ? 'split' : 'whole');
  const { manifest, sizes } = await build({
    app: 'later', outputDir: dist, codeSplitting,
    entryPoints: [{ entry: join(root, 'src/page.ts'), outfile: 'page.js' }], routes: { '/': { js: ['page'], css: [] } },
  });
  const text = (file: string): string => readFileSync(join(dist, file), 'utf8');
  const scripts = Object.keys(manifest.assets).filter(file => file.endsWith('.js'));
  const route = manifest.routes['/']!;
  /** The files that hold each of the two, among those that the route loads first and among all. */
  const holders = (files: readonly string[]) => Object.fromEntries(Object.entries(MARKS).map(([name, mark]) => [name, files.filter(file => text(file).includes(mark))]));
  return { manifest, route, first: holders([...route.js, ...route.modulepreload ?? []]), all: holders(scripts), worker: text('sw.js'), agentUi: sizes.find(size => size.route === '/')!.agentUi!.gzip };
}

it('an application that builds with codeSplitting has each as a file that no route loads first or is charged for, and the service worker knows all three', async () => {
  const split = await built(true);
  expect(split.first).toEqual({ matcher: [], icons: [], dates: [] });
  const [matcher, icons, dates] = [split.all.matcher![0]!, split.all.icons![0]!, split.all.dates![0]!];
  expect(split.all).toEqual({ matcher: [expect.stringMatching(/^chunk\./)], icons: [expect.stringMatching(/^chunk\./)], dates: [expect.stringMatching(/^chunk\./)] });
  expect(new Set([matcher, icons, dates]).size).toBe(3);
  for (const file of [matcher, icons, dates]) {
    expect(split.manifest.assets[file]).toMatchObject({ immutable: true, integrity: expect.stringMatching(/^sha384-/) });
    // The worker serves only what its table names, each with the hash of its bytes.
    expect(split.worker).toContain(`["/_assets/${file}","${split.manifest.assets[file]!.integrity}"]`);
  }

  // Without it a route is one file, which holds all three and is charged for them.
  const whole = await built(false);
  expect(whole.first).toEqual({ matcher: whole.route.js, icons: whole.route.js, dates: whole.route.js });
  expect(whole.route.js).toHaveLength(1);
  expect(whole.agentUi - split.agentUi).toBeGreaterThan(4_000);
}, 120_000);
