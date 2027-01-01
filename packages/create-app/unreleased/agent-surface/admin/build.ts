import { build } from '@getforma/build';

await build({
  app: '{{APP_NAME}}',
  outputDir: 'dist',
  // The server draws the page into the first response, and the agent's screen with it.
  ssr: true,
  // The page, which the server draws, and its script, which only a browser runs. The route names both.
  entryPoints: [
    { entry: 'src/app.tsx', outfile: 'app.js' },
    { entry: 'src/assistant.ts', outfile: 'assistant.js', ssr: false },
  ],
  // The look of what the agent draws, and then your own.
  cssEntries: [{ input: ['node_modules/@getforma/a2ui/dist/basic.css', 'src/app.css'], outfile: 'app.css' }],
  routes: { '/': { js: ['app', 'assistant'], css: ['app'] } },
  // The agent draws with the standard's Basic Catalog. Its name brings the catalog's compiled views to the server.
  catalogs: ['@getforma/a2ui/basic'],
  // What few pages need is a file of its own, which a page asks for when it needs it. Without this line all of it
  // is in the script of the page, and that is larger than a route may load.
  codeSplitting: true,
  // Unsupported native source is a mandatory coded refusal. Strict mode also
  // rejects advisory diagnostics; FORMA_STRICT=1 enables it without the flag.
  ...(process.argv.includes('--strict') ? { strict: true } : {}),
  ...(process.argv.includes('--watch') ? { watch: true } : {}),
});
