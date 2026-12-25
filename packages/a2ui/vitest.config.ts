import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  // The example catalogs import the package as an application does. Here that is the source.
  resolve: { alias: { '@getforma/a2ui/define': resolve(import.meta.dirname, 'src/define.ts'), '@getforma/a2ui': resolve(import.meta.dirname, 'src/index.ts') } },
  esbuild: { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' },
  test: { environment: 'happy-dom', include: ['tests/**/*.test.{ts,tsx}'], setupFiles: ['tests/close-page.ts'], maxWorkers: 2, testTimeout: 120_000, hookTimeout: 120_000 },
});
