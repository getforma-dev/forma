import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  // The example catalogs and the README import the package as an application does. Here that is the source.
  resolve: { alias: [
    ...['define', 'basic', 'testing', 'adopt', 'conversation'].map(entry => ({ find: `@getforma/a2ui/${entry}`, replacement: resolve(import.meta.dirname, `src/${entry}.ts`) })),
    { find: '@getforma/a2ui/ag-ui', replacement: resolve(import.meta.dirname, 'src/ag-ui.ts') },
    ...[['@getforma/ag-ui/testing', 'testing'], ['@getforma/ag-ui', 'index']].map(([find, name]) => ({ find: find!, replacement: resolve(import.meta.dirname, `../ag-ui/src/${name}.ts`) })),
    { find: '@getforma/a2ui', replacement: resolve(import.meta.dirname, 'src/index.ts') },
  ] },
  esbuild: { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' },
  test: { environment: 'happy-dom', include: ['tests/**/*.test.{ts,tsx}'], setupFiles: ['tests/close-page.ts', 'tests/matcher.ts'], maxWorkers: 2, testTimeout: 120_000, hookTimeout: 120_000 },
});
