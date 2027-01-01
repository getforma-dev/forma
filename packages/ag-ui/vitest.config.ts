import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  // What a test loads as an application does, by the name of the package. Here that is the source.
  resolve: { alias: { '@getforma/ag-ui/testing': resolve(import.meta.dirname, 'src/testing.ts'), '@getforma/ag-ui': resolve(import.meta.dirname, 'src/index.ts') } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], setupFiles: ['tests/tool-calls.ts'], maxWorkers: 2, testTimeout: 120_000 },
});
