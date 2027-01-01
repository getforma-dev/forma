// A page for a browser test: one bundled script, under the policy a forma-server page has. Nothing leaves the test.
// Then what the tests of the Basic Catalog do on it again and again: draw, send, and read what came of it.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { isOwnWordForMissingMedia, test as base } from './engine.js';
import { formaClientPlugin } from '@getforma/compiler';
import { build } from 'esbuild';
import type { Rig } from '../pages/rig.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']> }

const PACKAGE = resolve(import.meta.dirname, '../..');
/** The page of the tests, and the one other place that `test.use({ media })` lets media come from. */
export const HERE = 'https://page.test';
export const CDN = 'https://cdn.example';
export const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; require-trusted-types-for 'script'; trusted-types forma";

/** `development` takes the build of `@getforma/core` that says what it does not like. */
export type Mode = 'production' | 'development';

const scripts = new Map<string, Promise<string>>();

/** The script of `e2e/pages/<name>`, with its components compiled as in the published files. */
function script(name: string, mode: Mode): Promise<string> {
  const key = `${name} ${mode}`;
  let text = scripts.get(key);
  if (text === undefined) {
    text = build({
      entryPoints: [resolve(PACKAGE, 'e2e/pages', name)], absWorkingDir: PACKAGE, bundle: true, write: false, format: 'esm', target: 'es2022', logLevel: 'silent',
      // The example catalogs import the package as an application does. The warnings that it gives in development are data
      // for `onReport`, and have a test of their own (tests/renderer/values.test.ts).
      ...(['rig.ts', 'inspected.ts'].includes(name) && { alias: { '@getforma/a2ui': resolve(PACKAGE, 'src/index.ts') } }), define: { 'process.env.NODE_ENV': '"production"' },
      conditions: [mode], jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment', plugins: [formaClientPlugin()],
    }).then(({ outputFiles }) => outputFiles[0]!.text);
    scripts.set(key, text);
  }
  return text;
}

/**
 * Opens a page with one script and nothing else. What goes wrong on it is added to `problems`. `media` names the sources
 * that the policy lets pictures, sound and film come from. Without it there is none.
 */
export async function open(page: Page, name: string, problems: string[], mode: Mode = 'production', media = ''): Promise<void> {
  const body = await script(name, mode);
  page.on('pageerror', error => problems.push(`uncaught: ${error.message}`));
  page.on('console', message => { if ((message.type() === 'error' || message.type() === 'warning') && !isOwnWordForMissingMedia(message)) problems.push(`console: ${message.text()}`); });
  // For the windows that the page opens too.
  await page.context().route('**/*', route => {
    const { origin, pathname, protocol } = new URL(route.request().url());
    if (protocol === 'blob:') return route.continue();
    if (origin !== HERE) return route.fulfill({ contentType: 'text/html', body: '' });
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': POLICY + (media && `; img-src ${media}; media-src ${media}`) }, body: '<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><body><script type="module" src="/page.js"></script>' });
    if (pathname === '/page.js') return route.fulfill({ contentType: 'text/javascript', body });
    // The published stylesheet, for a page that links it.
    if (pathname === '/basic.css') return route.fulfill({ contentType: 'text/css', body: readFileSync(resolve(PACKAGE, 'dist/basic.css')) });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(HERE);
}

/** A test of the renderer's source on the page `pages/rig.ts`. It fails if the page reports a problem it did not expect. */
export const test = base.extend<{ problems: string[]; mode: Mode; media: string; rigPage: void }>({
  mode: ['production', { option: true }],
  media: ['', { option: true }],
  problems: async ({}, use) => { await use([]); },
  rigPage: [async ({ page, problems, mode, media }, use) => {
    await open(page, 'rig.ts', problems, mode, media);
    await use();
    base.expect(problems).toEqual([]);
  }, { auto: true }],
});
export { expect } from './engine.js';

/** The first of these packages in this folder whose published files are older than their source. */
export function staleIn(packages: string, names = ['ag-ui', 'a2ui']): string | undefined {
  const newest = (folder: string): number => Math.max(...readdirSync(resolve(packages, folder), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => statSync(resolve(entry.parentPath, entry.name)).mtimeMs));
  return names.find(name => newest(`${name}/src`) > newest(`${name}/dist`));
}

/** The tests that read the published files need them to be as new as the source. */
export function assertBuilt(): void {
  const stale = staleIn(resolve(PACKAGE, '..'));
  if (stale !== undefined) throw new Error(`packages/${stale}/dist is older than its source: run \`npm run build -w packages/${stale}\` first`);
}

export type Body = Record<string, unknown>;
export const at = (path: string): Body => ({ '@path': path });
export const text = (id: string, value: unknown): Body => ({ id, component: 'Text', text: value });

/** Draws with the Basic Catalog, or with the one that has parts replaced, and leaves the stage for the steps of the test. */
export const draw = (page: Page, components: Body[], dataModel: Body = {}, catalog: 'basicCatalog' | 'replaced' = 'basicCatalog'): Promise<void> =>
  page.evaluate(([body, options, catalog]) => { globalThis.stage = rig.draw({ catalogId: rig[catalog].id, ...body }, options); }, [{ components, dataModel }, { mediaOrigins: [HERE, CDN] }, catalog] as const);
export const data = (page: Page, path: string, value: unknown): Promise<void> => page.evaluate(([path, value]) => globalThis.stage.send(rig.messages.data(path, value)), [path, value] as const);
export const send = (page: Page, ...components: Body[]): Promise<void> => page.evaluate(components => globalThis.stage.send(rig.messages.components(components)), components);
export const model = (page: Page): Promise<unknown> => page.evaluate(() => globalThis.stage.surface.dataModel.get('/'));
export const reports = (page: Page): Promise<string[]> => page.evaluate(() => globalThis.stage.codes());
/** The name and the context of each action that left. */
export const sent = (page: Page): Promise<unknown[]> => page.evaluate(() => globalThis.stage.actions.map(({ name, context }) => [name, context]));
