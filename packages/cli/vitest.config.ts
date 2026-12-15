import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { environment: 'node', include: ['tests/**/*.test.ts'], exclude: ['tests/slow/**', 'node_modules/**'], testTimeout: 30_000 },
});
