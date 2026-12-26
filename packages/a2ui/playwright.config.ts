import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';
import type { Mode } from './e2e/support/page.js';

// The pages are answered by the tests themselves (e2e/support/page.ts), so there is no server and no port.
const hasChrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].some(path => existsSync(path));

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
  use: {
    channel: process.env.FORMA_BROWSER_CHANNEL ?? (!existsSync(chromium.executablePath()) && hasChrome ? 'chrome' : undefined),
    headless: true,
  },
  projects: [
    { name: 'chromium' },
    // Once more with the build of core that warns, of two rows with one key for example. A warning fails the test.
    { name: 'chromium-development', testMatch: ['**/rules.spec.ts', '**/surfaces.spec.ts', '**/focus.spec.ts', '**/fallbacks.spec.ts', '**/streaming.spec.ts'], use: { mode: 'development' } },
  ],
});
