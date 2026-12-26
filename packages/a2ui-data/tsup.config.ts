import { readFileSync, writeFileSync } from 'node:fs';
import * as compiler from '@getforma/compiler';
import { transform } from 'esbuild';
import { defineConfig } from 'tsup';

// Built as an application builds a page that has a catalog: the views are TSX, and the compiler's transform makes of
// them what it makes of an application's own. `scripts/views.mjs` then writes what a server needs.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  target: 'es2022',
  dts: true,
  clean: true,
  splitting: true,
  external: [/^@getforma\/core/, /^@getforma\/a2ui/],
  esbuildPlugins: [compiler.formaClientPlugin()],
  esbuildOptions(options) {
    Object.assign(options, { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' });
  },
  async onSuccess() {
    // The stylesheet as a page links it: the same rules without their comments.
    const { code } = await transform(readFileSync('src/data.css', 'utf8'), { loader: 'css', minify: true });
    writeFileSync('dist/data.css', code);
  },
});
