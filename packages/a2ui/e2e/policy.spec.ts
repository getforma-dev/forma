// AS-9 of docs/design/agent-ui/SECURITY.md: a page that uses the packages runs under the policy of a forma-server page
// as it is. The gallery is answered under that policy (gallery/files.mjs), and every page of it is heard for what the
// browser refuses and for each Trusted Types policy that is made. The application that forma-server itself answers is
// heard in the same way by e2e/agent-ui/served.test.mjs.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './support/engine.js';
import { COMPONENTS, RENDERER, SURFACES, arrived, openGallery, pageOf, refused } from './support/gallery.js';
import { assertBuilt } from './support/page.js';

const PACKAGES = resolve(import.meta.dirname, '../..');
const PAGES = [...Object.keys(COMPONENTS), ...SURFACES, ...RENDERER].map(pageOf);

/** Before any script of the page: the name of each Trusted Types policy that is made on it. */
const hearPolicies = (page: Page): Promise<unknown> => page.addInitScript(() => {
  const made: string[] = [];
  const factory = (globalThis as unknown as { trustedTypes: { createPolicy(name: string, rules: object): unknown } }).trustedTypes;
  const make = factory.createPolicy.bind(factory);
  factory.createPolicy = (name, rules) => { made.push(name); return make(name, rules); };
  Object.assign(globalThis, { made });
});
const made = (page: Page): Promise<string[]> => page.evaluate(() => (globalThis as unknown as { made: string[] }).made);

test('no page of the gallery does what the policy of a forma-server page refuses, and none makes a Trusted Types policy', async ({ context }) => {
  test.setTimeout(120_000);
  for (const name of PAGES) {
    const page = await context.newPage();
    await hearPolicies(page);
    const { problems } = await openGallery(page, name, 'view=sheet');
    await arrived(page);
    expect([name, await refused(page), await made(page), problems]).toEqual([name, [], [], []]);
    await page.close();
  }
});

test('the collector hears a Trusted Types policy whose name is not on the list, and a text that is written as markup', async ({ page }) => {
  await hearPolicies(page);
  await openGallery(page, 'text', 'view=sheet');
  const tried = await page.evaluate(() => {
    const outcome: string[] = [];
    try {
      (globalThis as unknown as { trustedTypes: { createPolicy(name: string, rules: object): unknown } }).trustedTypes.createPolicy('a2ui', { createHTML: (text: string) => text });
      outcome.push('a policy was made');
    } catch { /* The browser refused. */ }
    try {
      document.body.insertAdjacentHTML('beforeend', '<i id="written"></i>');
      outcome.push('markup was written');
    } catch { /* The browser refused. */ }
    return [outcome, document.querySelector('#written') === null];
  });
  expect(tried).toEqual([[], true]);
  expect(await made(page)).toEqual(['a2ui']);
  expect(await refused(page)).toEqual(['trusted-types trusted-types-policy', 'require-trusted-types-for trusted-types-sink']);
});

test('the published files of the packages name no Trusted Types policy', () => {
  assertBuilt();
  const scripts = ['ag-ui', 'a2ui', 'a2ui-data'].flatMap(name => readdirSync(resolve(PACKAGES, name, 'dist'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.js')).map(entry => resolve(entry.parentPath, entry.name)));
  expect(scripts.length).toBeGreaterThan(30);
  // Whoever makes a policy asks the browser's factory for it, by one of these two names.
  expect(scripts.filter(path => /trustedTypes|createPolicy/.test(readFileSync(path, 'utf8'))).map(path => path.slice(PACKAGES.length + 1))).toEqual([]);
});
