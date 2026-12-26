// Builds the page for the server to embed: `node examples/agent-ui/assistant/build.mjs`.
// In an application this is its build.ts, and `@getforma/build` is imported by its name.
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// A build reads its paths from where it runs, so this goes to the folder of the application first.
process.chdir(dirname(fileURLToPath(import.meta.url)));
const { build } = await import('../../../packages/build/dist/index.js');
const stylesheet = createRequire(import.meta.url).resolve('@getforma/a2ui/basic.css');

export const result = await build({
  app: 'example-assistant',
  outputDir: 'out/dist',
  ssr: true,
  entryPoints: [{ entry: 'src/page.tsx', outfile: 'page.js' }],
  cssEntries: [{ input: [stylesheet, '../look.css'], outfile: 'app.css' }],
  routes: { '/': { js: ['page'], css: ['app'] } },
  catalogs: ['@getforma/a2ui/basic'],
  // What few pages need is a file of its own, which a page asks for when it needs it. Without this line all of it
  // is in the script of the page, and that is larger than a route may load.
  codeSplitting: true,
  ...(process.argv.includes('--watch') ? { watch: true } : {}),
});
