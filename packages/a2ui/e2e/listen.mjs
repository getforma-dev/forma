/**
 * Serves the page of docs/design/agent-ui/A11Y-CHECK.md on this computer, until it is stopped.
 *
 * Usage: npm run build -w packages/a2ui && node packages/a2ui/e2e/listen.mjs
 */
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const { outputFiles: [script] } = await build({
  entryPoints: [resolve(import.meta.dirname, 'pages/listen.ts')], bundle: true, write: false, format: 'esm', target: 'es2022', logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const PAGE = '<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><body><script type="module" src="/page.js"></script></html>';
const server = createServer(({ url }, response) => {
  const isScript = url === '/page.js';
  response.writeHead(isScript || url === '/' ? 200 : 404, { 'content-type': isScript ? 'text/javascript' : 'text/html' });
  response.end(isScript ? script.text : url === '/' ? PAGE : '');
});
server.listen(0, '127.0.0.1', () => console.log(`Open http://127.0.0.1:${server.address().port} and stop with Ctrl+C.`));
