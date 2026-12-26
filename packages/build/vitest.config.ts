import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Most tests here build an application, some three. A slow machine with Windows took 5.1 seconds for what takes the Mac one.
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      '@getforma/compiler': resolve(__dirname, '../compiler/src/index.ts'),
    },
  },
});
