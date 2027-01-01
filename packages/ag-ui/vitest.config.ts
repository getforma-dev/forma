import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { readmeExamples } from '../../scripts/agent-ui-readme.mjs';
export default defineConfig({
  // The examples of the README import the package as an application does. Here that is the source.
  resolve: { alias: { '@getforma/ag-ui/testing': resolve(import.meta.dirname, 'src/testing.ts'), '@getforma/ag-ui': resolve(import.meta.dirname, 'src/index.ts') } },
  plugins: [readmeExamples(new URL('README.md', import.meta.url))],
  test: { environment: 'node', include: ['tests/**/*.test.ts'], setupFiles: ['tests/tool-calls.ts'], maxWorkers: 2, testTimeout: 120_000 },
});
