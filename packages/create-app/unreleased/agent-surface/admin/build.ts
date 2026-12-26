import { build } from '@getforma/build';

await build({
  app: '{{APP_NAME}}',
  outputDir: 'dist',
  // The server draws the page into the first response, and the agent's screen with it.
  ssr: true,
  entryPoints: [{ entry: 'src/app.tsx', outfile: 'app.js' }],
  // The look of what the agent draws, and then your own.
  cssEntries: [{ input: ['node_modules/@getforma/a2ui/dist/basic.css', 'src/app.css'], outfile: 'app.css' }],
  routes: { '/': { js: ['app'], css: ['app'] } },
  // The agent draws with the standard's Basic Catalog. Its name brings the catalog's compiled views to the server.
  catalogs: ['@getforma/a2ui/basic'],
  // A page with a conversation is some 2,000 bytes over what a route may load by default (FORMA-616 takes them off).
  sizeBudgets: { version: 1, routes: { '/': { forma: { error: 31_000 }, agentUi: { error: 71_000 } } } },
  // Unsupported native source is a mandatory coded refusal. Strict mode also
  // rejects advisory diagnostics; FORMA_STRICT=1 enables it without the flag.
  ...(process.argv.includes('--strict') ? { strict: true } : {}),
  ...(process.argv.includes('--watch') ? { watch: true } : {}),
});
