import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { compileViews } from '@getforma/build/catalogs';
import * as compiler from '@getforma/compiler';
import { transform } from 'esbuild';
import { defineConfig } from 'tsup';

// ESM only, like @getforma/build and @getforma/compiler: one copy of the module state,
// and Node 22's require() can load it. Shared code goes to chunks, so an entry an
// application does not import adds nothing to its page.
export default defineConfig({
  entry: {
    index: 'src/index.ts', engine: 'src/engine.ts', basic: 'src/basic.ts', 'ag-ui': 'src/ag-ui.ts', approvals: 'src/approvals.ts', adopt: 'src/adopt.ts', conversation: 'src/conversation.ts', testing: 'src/testing.ts',
    // The panel is only in a build that asks for the condition `development`. Any other gets an entry that does nothing.
    inspector: 'src/inspector-production.ts', 'dev/inspector': 'src/inspector.ts',
    // For a build, in Node. The vendored schemas the generator reads are bundled into ./build.
    define: 'src/define.ts', build: 'src/build/index.ts',
  },
  format: ['esm'],
  target: 'es2022',
  dts: true,
  clean: true,
  splitting: true,
  // `node:fs` stays `node:fs`, so a page that reaches ./build fails to bundle instead of finding some `fs` package.
  removeNodeProtocol: false,
  external: [/^@getforma\/core/, /^@getforma\/ag-ui/],
  // The components are TSX. The compiler's transform makes of them what it makes of an application's own.
  esbuildPlugins: [compiler.formaClientPlugin()],
  esbuildOptions(options) {
    Object.assign(options, { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' });
  },
  async onSuccess() {
    // The stylesheet of the Basic Catalog, as a page links it: the same rules without their comments. No target is
    // named, so nothing in it is rewritten for an older browser.
    const { code } = await transform(readFileSync('src/basic/basic.css', 'utf8'), { loader: 'css', minify: true });
    writeFileSync('dist/basic.css', code);
    writeViews();
  },
});

/** `./views.json`, for a build and never for a page: the Basic Catalog's compiled views, which a server draws with, and its notes for the server. */
function writeViews(): void {
  const { catalogId: id, components } = JSON.parse(readFileSync('../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json', 'utf8')) as { catalogId: string; components: object };
  const { modules, diagnostics } = compileViews(compiler, Object.keys(components).map(name => `src/basic/${name}.tsx`), 'dist');
  const refused = diagnostics.filter(({ strict }) => strict).map(({ file, line, column, code, message }) => `${file}:${line}:${column}  ${code}  ${message}`);
  if (refused.length > 0) throw new Error(`a server cannot draw every view of the Basic Catalog:\n${refused.join('\n')}`);
  mkdirSync('dist/views', { recursive: true }); // tsup cleans the files of the build before, and leaves the folder
  for (const [name, bytes] of modules) writeFileSync(`dist/views/${name}.ir`, bytes);
  const views = Object.fromEntries([...modules.keys()].map(name => [name, `views/${name}.ir`]));
  const server = JSON.parse(readFileSync('src/generated/basic-server.json', 'utf8')) as object;
  writeFileSync('dist/views.json', `${JSON.stringify({ id, server, views }, null, 2)}\n`);
}
