import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Not where a page of these tests says it is, and on no machine UTC: what is read in the browser's own zone by mistake then shows.
process.env.TZ = 'Asia/Tokyo';

export default defineConfig({
  // The package imports `@getforma/a2ui` as an application does. Here that is the source, so no build has to come first.
  resolve: { alias: [
    ...['define', 'basic'].map(entry => ({ find: `@getforma/a2ui/${entry}`, replacement: resolve(import.meta.dirname, `../a2ui/src/${entry}.ts`) })),
    { find: '@getforma/a2ui/build', replacement: resolve(import.meta.dirname, '../a2ui/src/build/index.ts') },
    { find: '@getforma/a2ui', replacement: resolve(import.meta.dirname, '../a2ui/src/index.ts') },
  ] },
  esbuild: { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' },
  test: { environment: 'happy-dom', include: ['tests/**/*.test.{ts,tsx}'], maxWorkers: 2, testTimeout: 60_000 },
});
