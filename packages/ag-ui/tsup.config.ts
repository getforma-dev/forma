import { defineConfig } from 'tsup';

// ESM only, like @getforma/build and @getforma/compiler: one copy of the module state,
// and Node 22's require() can load it. Shared code goes to chunks, so an entry an
// application does not import adds nothing to its page.
export default defineConfig({
  // The condition `development` resolves the package to dev/index, which has what runs a tool from the start.
  entry: { index: 'src/index.ts', 'dev/index': 'src/development.ts', forma: 'src/forma.ts', testing: 'src/testing.ts' },
  format: ['esm'],
  target: 'es2022',
  dts: true,
  clean: true,
  splitting: true,
  external: [/^@getforma\/core/],
});
