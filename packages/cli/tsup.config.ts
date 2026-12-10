import { defineConfig } from 'tsup';

// One ESM file that bin/forma.js imports. zod stays an installed dependency
// (exact pin, npm-shrinkwrap.json), not bundled.
export default defineConfig({
  entry: { cli: 'src/cli.ts' },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  sourcemap: false,
  splitting: false,
});
