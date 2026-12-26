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
  // A page with a conversation is over what a route may load by default, until FORMA-616 takes the matcher for
  // patterns off every page that has none.
  sizeBudgets: { version: 1, routes: { '/': { forma: { error: 31_000 }, agentUi: { error: 71_000 } } } },
  ...(process.argv.includes('--watch') ? { watch: true } : {}),
});
