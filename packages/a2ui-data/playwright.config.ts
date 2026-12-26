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
  use: {
    channel: process.env.FORMA_BROWSER_CHANNEL ?? (!existsSync(chromium.executablePath()) && hasChrome ? 'chrome' : undefined),
    headless: true, locale: 'en-US', timezoneId: 'UTC',
  },
});
