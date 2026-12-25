import { defineConfig } from '@playwright/test';

// The pictures of the gallery, compared with those in e2e/pixels/<platform>/. A font, a browser's own controls and the
// way an edge is smoothed differ from one machine to the next, so a picture is only compared where its like was made:
// installed Chrome on macOS today. The checks that every machine runs are in e2e/gallery.spec.ts and e2e/style.spec.ts,
// which measure where things are and how they contrast. On a platform without pictures this run fails and says so.
//
//   npm run test:pixels -w packages/a2ui                         compare
//   npm run test:pixels -w packages/a2ui -- --update-snapshots   renew, after looking at what changed
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.pixels.ts',
  outputDir: '../../test-results/a2ui-pixels',
  snapshotPathTemplate: '{testDir}/pixels/{platform}/{arg}{ext}',
  // A picture that is not there is a failure, never a new picture.
  updateSnapshots: 'none',
  timeout: 60_000,
  workers: 2,
  fullyParallel: true,
  use: { channel: 'chrome', headless: true, viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light' },
  // The tolerance for a colour is a quarter of the usual one, which lets every faint line and tint of this design go.
  expect: { toHaveScreenshot: { animations: 'disabled', caret: 'hide', maxDiffPixels: 100, threshold: 0.05 } },
});
