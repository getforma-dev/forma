import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Two tests read every file of an old release out of Git, one by one: 3 seconds, and over 5 beside other work.
    testTimeout: 20_000,
  },
});
