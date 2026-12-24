// A page for a browser test: one bundled script, under the policy a forma-server page has. Nothing leaves the test.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test as base, type Page } from '@playwright/test';
import { formaClientPlugin } from '@getforma/compiler';
import { build } from 'esbuild';

const PACKAGE = resolve(import.meta.dirname, '../..');
const ORIGIN = 'https://page.test';
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; require-trusted-types-for 'script'; trusted-types forma";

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
      ...(name === 'rig.ts' && { alias: { '@getforma/a2ui': resolve(PACKAGE, 'src/index.ts') } }), define: { 'process.env.NODE_ENV': '"production"' },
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
  page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') problems.push(`console: ${message.text()}`); });
  // For the windows that the page opens too.
  await page.context().route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== ORIGIN) return route.fulfill({ contentType: 'text/html', body: '' });
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': POLICY + (media && `; img-src ${media}; media-src ${media}`) }, body: '<!doctype html><html lang="en"><title>A2UI</title><body><script type="module" src="/page.js"></script>' });
    if (pathname === '/page.js') return route.fulfill({ contentType: 'text/javascript', body });
    // The published stylesheet, for a page that links it.
    if (pathname === '/basic.css') return route.fulfill({ contentType: 'text/css', body: readFileSync(resolve(PACKAGE, 'dist/basic.css')) });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN);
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
export { expect } from '@playwright/test';

/** The tests that read the published files need them to be as new as the source. */
export function assertBuilt(): void {
  const newest = (folder: string): number => Math.max(...readdirSync(resolve(PACKAGE, folder), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => statSync(resolve(entry.parentPath, entry.name)).mtimeMs));
  if (newest('src') > newest('dist')) throw new Error('packages/a2ui/dist is older than its source: run `npm run build -w packages/a2ui` first');
}
