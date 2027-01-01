import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateManifest } from '../src/manifest';
import { assembleRoute, formatSizeReport, REPORT_CEILINGS } from '../src/route-size';
import type { BuildConfig } from '../src/types';
import type { EntryProducts } from '../src/entry-products';

const ONE = { raw: 1, gzip: 1, brotli: 1 };
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'forma-static-manifest-')); roots.push(root);
  for (const file of ['home.hash.ir', 'style.hash.css', 'font.woff2', 'extra.hash.js', 'chunk.js']) writeFileSync(join(root, file), file);
  const config: BuildConfig = { outputDir: root, app: 'static-fixture', ssr: true,
    entryPoints: [{ entry: join(root, 'home.ts'), outfile: 'home.js' }, { entry: join(root, 'extra.ts'), outfile: 'extra.js', ssr: false }],
    routes: { '/': { js: ['home'], css: ['style'] } } };
  const products: EntryProducts = new Map([['home.js', {
    page: 'home', mode: 'ssr', sourceEntry: join(root, 'home.ts'), browserEntry: join(root, 'home.ts'),
    irFile: join(root, 'home.ir'), irHash: 'unused-in-manifest', browserRequired: false, islands: [],
  }]]);
  const assets = { 'home.ir': 'home.hash.ir', 'style.css': 'style.hash.css', 'extra.js': 'extra.hash.js' };
  return { config, products, assets };
}
it('retains configured native ownership and CSS/fonts when its accepted browser entry is absent', () => {
  const { config, products, assets } = fixture();
  const { manifest } = generateManifest(config, assets, {}, new Set(), products);
  expect(manifest.routes['/']).toMatchObject({ mode: 'ssr', ir: 'home.hash.ir', js: [], css: ['style.hash.css'], fonts: ['font.woff2'] });
  expect(manifest.routes['/'].modulepreload).toBeUndefined();
  expect(manifest.aliases['home.js']).toBeUndefined();
  expect(manifest.assets['home.hash.ir'].integrity).toMatch(/^sha384-/);
});
it('never says of a page that has a script that it has none', () => {
  const { config, products, assets } = fixture();
  config.routes['/'].js.push('extra');
  config.routes['/plain'] = { js: ['home'], css: ['style'] };
  const { manifest, classes } = generateManifest(config, assets, { 'extra.hash.js': ['chunk.js'] }, new Set(), products);
  // The scripts of the page, and not its own entry, which has no browser output.
  expect(manifest.routes['/']).toMatchObject({ mode: 'ssr', ir: 'home.hash.ir', js: ['extra.hash.js'], modulepreload: ['chunk.js'] });
  expect(manifest.routes['/plain']).toMatchObject({ mode: 'ssr', ir: 'home.hash.ir', js: [] });
  expect(manifest.routes['/plain'].modulepreload).toBeUndefined();
  expect(classes).toEqual({ '/': 'page-script', '/plain': 'no-interactive-region' });

  const files = [{ file: 'extra.hash.js', ...ONE, forma: ONE }];
  const [scripted, plain] = [assembleRoute('/', classes['/'], false, files, ONE), assembleRoute('/plain', classes['/plain'], false, [], ONE)];
  expect([scripted.javascript.gzip, plain.javascript.gzip]).toEqual([2, 0]);
  const printed = formatSizeReport({ version: 1, ceilings: REPORT_CEILINGS, routes: [scripted, plain] });
  expect(printed.find(line => line.includes('/ '))).toMatch(/page script .*JavaScript 2 of 76,800 B.* extra\.hash\.js$/);
  expect(printed.filter(line => line.endsWith('no JavaScript'))).toEqual([expect.stringContaining('/plain')]);
});
it.each([[['home']], [['home', 'extra']]])('refuses to inline the entry of a page without an island, which has no browser output: %j', js => {
  const { config, products, assets } = fixture();
  config.routes['/'].js = js;
  config.serverInlined = ['home.js'];
  expect(() => generateManifest(config, assets, {}, new Set(), products)).toThrow('BUILD-611 static route / cannot inline its own entry (serverInlined)');
  // A script of the page may be inlined, as beside an island.
  config.serverInlined = ['extra.js'];
  expect(generateManifest(config, assets, {}, new Set(), products).manifest.routes['/'].js).toEqual(js.slice(1).map(() => 'extra.hash.js'));
});
it('refuses a second server-rendered entry as the script of a page without an island', () => {
  const { config, products, assets } = fixture();
  config.entryPoints[1].ssr = true; config.routes['/'].js.push('extra');
  expect(() => generateManifest(config, assets, {}, new Set(), products)).toThrow('BUILD-611 route / selects a native entry outside its primary owner');
});
it('does not infer static or Browser mode when native product metadata is missing', () => {
  const { config, assets } = fixture();
  expect(() => generateManifest(config, assets)).toThrow('BUILD-817');
});
it('an entry classified static still needs its actual native output', () => {
  const { config, products, assets } = fixture();
  delete (assets as Record<string, string>)['home.ir'];
  expect(() => generateManifest(config, assets, {}, new Set(), products)).toThrow('compiled module is missing');
});
it('refuses multiple configured SSR owners even when one is the primary route entry', () => {
  const { config, products, assets } = fixture();
  config.entryPoints[1].ssr = true; config.routes['/'].js.push('extra');
  const live = new Map(products);
  live.set('home.js', { ...live.get('home.js')!, browserRequired: true } as any);
  expect(() => generateManifest(config, assets, {}, new Set(), live)).toThrow('native entry outside its primary owner');
});
it('does not run a secondary native-only product as an extra script on a Browser route', () => {
  const { config, products, assets } = fixture();
  config.routes['/'].js = ['extra', 'home'];
  expect(() => generateManifest(config, assets, {}, new Set(), products)).toThrow('BUILD-611');
});
