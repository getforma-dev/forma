import { formaClientPlugin } from '@getforma/compiler';
import { defineConfig } from 'tsup';

// ESM only, like @getforma/build and @getforma/compiler: one copy of the module state,
// and Node 22's require() can load it. Shared code goes to chunks, so an entry an
// application does not import adds nothing to its page.
export default defineConfig({
  entry: { index: 'src/index.ts', engine: 'src/engine.ts', basic: 'src/basic.ts', 'ag-ui': 'src/ag-ui.ts', inspector: 'src/inspector.ts', testing: 'src/testing.ts' },
  format: ['esm'],
  target: 'es2022',
  dts: true,
  clean: true,
  splitting: true,
  external: [/^@getforma\/core/, /^@getforma\/ag-ui/],
  // The components are TSX. The compiler's transform makes of them what it makes of an application's own.
  esbuildPlugins: [formaClientPlugin()],
  esbuildOptions(options) {
    Object.assign(options, { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' });
  },
});
