import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';
import type { Mode } from './e2e/support/page.js';

// The pages are answered by the tests themselves (e2e/support/page.ts), so there is no server and no port.
const hasChrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].some(path => existsSync(path));

/** An installed Chrome stands in for a Chromium that Playwright has not installed. The other two engines have no stand-in. */
const channel = process.env.FORMA_BROWSER_CHANNEL ?? (!existsSync(chromium.executablePath()) && hasChrome ? 'chrome' : undefined);

export default defineConfig<{ mode: Mode }>({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  // Not in this package: the check's scheduler takes a new file here for a changed input.
  outputDir: '../../test-results/a2ui',
  timeout: 30_000,
  // One file for all systems: what is kept is text.
  snapshotPathTemplate: '{testDir}/fixtures/{arg}{ext}',
  // CI gives a number for its machine (.github/workflows/ci.yml).
  workers: Number(process.env.FORMA_A2UI_BROWSER_WORKERS) || 2,
  fullyParallel: true,
  use: { headless: true },
  // `npm run test:browser` is the two Chromium projects, which every pull request runs. `npm run test:engines` is all
  // four. The job `agent-ui-engines` of CI runs the files of playwright.engines.config.ts in the other two engines.
  // docs/design/agent-ui/CONFORMANCE.md, "Three engines", has what differs between them.
  projects: [
    { name: 'chromium', use: { channel } },
    // Once more with the build of core that warns, of two rows with one key for example. A warning fails the test.
    { name: 'chromium-development', testMatch: ['**/rules.spec.ts', '**/surfaces.spec.ts', '**/focus.spec.ts', '**/fallbacks.spec.ts', '**/streaming.spec.ts'], use: { channel, mode: 'development' } },
    // Firefox asks for /favicon.ico by itself. The policy of a test's page lets no picture in, and the console would say so on every page.
    { name: 'firefox', use: { browserName: 'firefox', launchOptions: { firefoxUserPrefs: { 'browser.chrome.site_icons': false } } } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
