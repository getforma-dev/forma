// A picture of every page of the gallery: light, dark and from right to left. Run by `npm run test:pixels`, on the
// machine whose pictures are in e2e/pixels. See playwright.pixels.config.ts for why not everywhere.
import { expect, test } from '@playwright/test';
import { openGallery, PAGES } from './support.js';

const LOOKS = { light: 'theme=light', dark: 'theme=dark', rtl: 'theme=light&dir=rtl' };

for (const name of PAGES.filter(name => name !== 'Table rows')) {
  for (const [look, settings] of Object.entries(LOOKS)) {
    test(`${name}, ${look}`, async ({ page }) => {
      const problems: string[] = [];
      await openGallery(page, problems, `page=${encodeURIComponent(name)}&${settings}`);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('main')).toHaveScreenshot(`${name.toLowerCase().replaceAll(' ', '-')}-${look}.png`);
      expect(problems).toEqual([]);
    });
  }
}
