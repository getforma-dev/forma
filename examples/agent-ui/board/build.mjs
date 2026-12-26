// Builds the page for the server to embed: `node examples/agent-ui/board/build.mjs`.
// In an application this is its build.ts, and `@getforma/build` is imported by its name.
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// A build reads its paths from where it runs, so this goes to the folder of the application first.
process.chdir(dirname(fileURLToPath(import.meta.url)));
const { build } = await import('../../../packages/build/dist/index.js');
const { resolve } = createRequire(import.meta.url);
// The look of the Basic Catalog, then that of Forma Data, then the page's own.
const stylesheets = [resolve('@getforma/a2ui/basic.css'), resolve('@getforma/a2ui-data/data.css'), '../look.css'];

export const result = await build({
  app: 'example-board',
  outputDir: 'out/dist',
  ssr: true,
  entryPoints: [{ entry: 'src/page.tsx', outfile: 'page.js' }],
  cssEntries: [{ input: stylesheets, outfile: 'app.css' }],
  routes: { '/': { js: ['page'], css: ['app'] } },
  // Both catalogs: their compiled views go to the server, and the document of Forma Data into the output.
  catalogs: ['@getforma/a2ui/basic', '@getforma/a2ui-data'],
  // What few pages need is a file of its own, which a page asks for when it needs it. Without this line all of it
  // is in the script of the page, and that is larger than a route may load.
  codeSplitting: true,
  ...(process.argv.includes('--watch') ? { watch: true } : {}),
});
