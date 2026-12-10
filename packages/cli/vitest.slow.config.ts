import { defineConfig } from 'vitest/config';

// The slow suite (npm run test:slow): `forma check` on scaffolded copies of the
// published templates. It needs the npm registry; the cli CI job runs it.
// Files run one at a time: mcp-templates rebuilds dist/ from empty while
// pack-size packs it, so in parallel pack-size can see no dist/cli.js.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/slow/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 900_000,
    fileParallelism: false,
  },
});
