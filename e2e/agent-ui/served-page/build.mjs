// Builds the page for the server to embed: `node e2e/agent-ui/served-page/build.mjs`.
// In an application this is its build.ts, and `@getforma/build` is imported by its name.
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// A build reads its paths from where it runs, so this goes to the folder of the application first.
process.chdir(dirname(fileURLToPath(import.meta.url)));
const { build } = await import('../../../packages/build/dist/index.js');
// In an application: 'node_modules/@getforma/a2ui/dist/basic.css'.
const stylesheet = createRequire(import.meta.url).resolve('@getforma/a2ui/basic.css');

export const result = await build({
  app: 'served-page',
  outputDir: 'out/dist',
  ssr: true,
  // The page with its script. A page without an island is sent with no script at all, and nothing would take
  // the surface over: this one has an island.
  entryPoints: [{ entry: 'src/list.tsx', outfile: 'list.js' }],
  cssEntries: [{ input: [stylesheet, 'src/app.css'], outfile: 'app.css' }],
  routes: { '/list': { js: ['list'], css: ['app'] } },
  // An island and the renderer of @getforma/a2ui each use parts of @getforma/core that the other does not. Together
  // this route has about 30,400 B gzip of core, where a page may have 28,420 by default. The application allows it here.
  // `conversation` of @getforma/a2ui holds what the script of a page did itself, and the sentences for the person. So
  // the agent UI code of the route is about 70,400 B, where a page may have 68,500, and its own script about 450 B in
  // place of 1,370. The whole script grew by some 1,200 B, to 102,700. The second line goes when FORMA-616 is in, which
  // takes the matcher for patterns off every page that has none.
  sizeBudgets: { version: 1, routes: { '/list': { forma: { error: 31_000 }, agentUi: { error: 71_000 } } } },
  // This application draws with the Basic Catalog alone. Its name here brings the compiled views of that catalog
  // into the manifest, where the server finds them. An application with a catalog of its own names its catalog.ts.
  catalogs: ['@getforma/a2ui/basic'],
});
