// A picture of every page of the gallery in each look, into a folder: for a person who changes the stylesheet.
//   node gallery/pictures.mjs <folder>
// Light and dark at 320, 768 and 1,280 pixels, then from right to left and with text at 200 %, each at the three widths.
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { fileAt } from './files.mjs';

const folder = resolve(process.argv[2] ?? 'pictures');
mkdirSync(folder, { recursive: true });
const { entries } = JSON.parse(readFileSync(join(import.meta.dirname, 'gallery.json'), 'utf8'));
const pages = [...new Set(entries.map(({ page }) => page))];
const LOOKS = { light: 'theme=light', dark: 'theme=dark', rtl: 'theme=light&dir=rtl', large: 'theme=light&text=200' };
const HERE = 'https://gallery.test';

const browser = await chromium.launch({ channel: process.env.FORMA_BROWSER_CHANNEL ?? 'chrome' });
try {
  for (const width of [320, 768, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, locale: 'en-US', timezoneId: 'UTC' });
    await context.route('**/*', async route => {
      const file = await fileAt(new URL(route.request().url()).pathname);
      await (file === undefined ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: file.type, body: file.body, headers: file.headers ?? {} }));
    });
    const page = await context.newPage();
    page.on('pageerror', error => { throw error; });
    for (const name of pages) for (const [look, settings] of Object.entries(LOOKS)) {
      await page.goto(`${HERE}/?page=${encodeURIComponent(name)}&${settings}`);
      await page.waitForSelector('html[data-ready]');
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(folder, `${name.toLowerCase().replaceAll(' ', '-')}-${width}-${look}.png`), fullPage: true });
    }
    await context.close();
  }
} finally {
  await browser.close();
}
console.log(`pictures in ${folder}`);
