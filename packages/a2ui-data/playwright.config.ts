import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';

// The pages are answered by the tests themselves (e2e/support.ts), so there is no server and no port.
const hasChrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].some(path => existsSync(path));

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  outputDir: '../../test-results/a2ui-data',
  timeout: 60_000,
  workers: 2,
  fullyParallel: true,
  use: { headless: true, locale: 'en-US', timezoneId: 'UTC' },
  // `npm run test:browser` is Chromium, which every pull request runs. `npm run test:engines` is all three, and the job
  // `agent-ui-engines` of CI runs the other two (docs/design/agent-ui/CONFORMANCE.md, "Three engines").
  projects: [
    // An installed Chrome stands in for a Chromium that Playwright has not installed. The other two have no stand-in.
    { name: 'chromium', use: { channel: process.env.FORMA_BROWSER_CHANNEL ?? (!existsSync(chromium.executablePath()) && hasChrome ? 'chrome' : undefined) } },
    // Firefox asks for /favicon.ico by itself. The policy of a test's page lets no picture in, and the console would say so on every page.
    { name: 'firefox', use: { browserName: 'firefox', launchOptions: { firefoxUserPrefs: { 'browser.chrome.site_icons': false } } } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
