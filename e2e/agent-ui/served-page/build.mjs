// Builds the page for the server to embed: `node e2e/agent-ui/served-page/build.mjs`. Another folder than out/dist can be
// named after it, as scripts/agent-ui-budgets.mjs does, which measures this build.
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
  outputDir: process.argv[2] ?? 'out/dist',
  ssr: true,
  // The page, which the server draws, and its script, which only a browser runs. The page has no island, so nothing of
  // list.tsx is sent. The route names the script after the page. Without it nothing would take the surface over.
  entryPoints: [
    { entry: 'src/list.tsx', outfile: 'list.js' },
    { entry: 'src/assistant.ts', outfile: 'assistant.js', ssr: false },
  ],
  cssEntries: [{ input: [stylesheet, 'src/app.css'], outfile: 'app.css' }],
  routes: { '/list': { js: ['list', 'assistant'], css: ['app'] } },
  // What few pages need is a file of its own, which a page asks for when it needs it: what reads the pattern of a rule,
  // the icons, the document of a catalog. Without this line they are in the script of the page, and it is too large.
  codeSplitting: true,
  // This application draws with the Basic Catalog alone. Its name here brings the compiled views of that catalog
  // into the manifest, where the server finds them. An application with a catalog of its own names its catalog.ts.
  catalogs: ['@getforma/a2ui/basic'],
});
