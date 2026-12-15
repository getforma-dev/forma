import { expect, test } from '@playwright/test';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

test.use({ offline: true });

test('the offline guide loads the browser ESM API as window.Forma from disk', async ({ page }, testInfo) => {
  const guide = readFileSync(new URL('../docs/CDN-AND-EXPORTS.md', import.meta.url), 'utf8');
  const examples = [...guide.matchAll(/^```html\r?\n([\s\S]*?)^```/gm)]
    .map(match => match[1]!)
    .filter(html => html.includes('vendor/forma.global.js'));
  expect(examples).toHaveLength(1);

  const index = testInfo.outputPath('index.html');
  mkdirSync(testInfo.outputPath('vendor'), { recursive: true });
  copyFileSync(new URL('../dist/forma.global.js', import.meta.url), testInfo.outputPath('vendor/forma.global.js'));
  writeFileSync(index, examples[0]!);

  const errors: string[] = [];
  const network: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (/^https?:/.test(request.url())) network.push(request.url());
  });
  await page.goto(pathToFileURL(index).href);

  const esm = await import(new URL('../dist/forma.esm.js', import.meta.url).href);
  const names = await page.evaluate(() => Object.keys(Reflect.get(window, 'Forma')).sort());
  expect(names).toEqual(Object.keys(esm).sort());
  const button = page.getByRole('button');
  await expect(button).toHaveText('Count: 0');
  await button.click();
  await expect(button).toHaveText('Count: 1');
  await button.click();
  await expect(button).toHaveText('Count: 2');
  expect(errors).toEqual([]);
  expect(network).toEqual([]);
});
