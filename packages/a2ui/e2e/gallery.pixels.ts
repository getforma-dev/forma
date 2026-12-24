// A picture of every page of the gallery: light, dark and from right to left. Run by `npm run test:pixels`, on the
// machine whose pictures are in e2e/pixels. See playwright.pixels.config.ts for why not everywhere.
import { expect, test } from '@playwright/test';
import { COMPONENTS, SURFACES, openGallery, pageOf } from './support/gallery.js';

const LOOKS = { light: 'theme=light', dark: 'theme=dark', rtl: 'theme=light&dir=rtl' };

for (const name of [...Object.keys(COMPONENTS), ...SURFACES].map(pageOf)) {
  for (const [look, settings] of Object.entries(LOOKS)) {
    test(`${name}, ${look}`, async ({ page }) => {
      const { problems } = await openGallery(page, name, `view=sheet&${settings}`);
      // Everything that is on its way has arrived, but for what is meant never to: the icons, the pictures, the players.
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.a2ui-icon')].every(icon => [...icon.querySelectorAll('path')].some(path => path.getAttribute('d')))
        && [...document.querySelectorAll<HTMLElement>('.a2ui-surface [data-state=loading]')].every(media => /slow-/.test((media.querySelector('audio, video') ?? media).getAttribute('src') ?? '')));
      await page.evaluate(() => document.fonts.ready);
      // A player that waits turns a wheel of the browser's own, which no setting stops.
      await expect(page.locator('main')).toHaveScreenshot(`${name}-${look}.png`, { mask: [page.locator('.a2ui-video[data-state=loading] > video')], maskColor: '#888' });
      expect(problems).toEqual([]);
    });
  }
}

// A page of another kind, once each: what a Forma page gives a surface, and a page themed for another renderer.
// A Forma page follows the person.
for (const [look, colorScheme, settings] of [['forma-light', 'light', 'tokens=forma'], ['forma-dark', 'dark', 'tokens=forma'], ['themed-light', 'light', 'theme=light&tokens=themed'], ['themed-dark', 'light', 'theme=dark&tokens=themed']] as const) {
  test(`form, ${look}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openGallery(page, 'form', `view=sheet&${settings}`);
    await expect(page.locator('main')).toHaveScreenshot(`form-${look}.png`);
  });
}
