/**
 * Serves the page of docs/design/agent-ui/A11Y-CHECK.md on this computer, until it is stopped.
 *
 * Usage: npm run build -w packages/a2ui && node packages/a2ui/e2e/listen.mjs
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const { outputFiles: [script] } = await build({
  entryPoints: [resolve(import.meta.dirname, 'pages/listen.ts')], bundle: true, write: false, format: 'esm', target: 'es2022', logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const PAGE = '<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><body><script type="module" src="/page.js"></script></html>';
// The stylesheet as it is published, which the page links.
const FILES = { '/': ['text/html', PAGE], '/page.js': ['text/javascript', script.text], '/basic.css': ['text/css', readFileSync(resolve(import.meta.dirname, '../dist/basic.css'))] };
const server = createServer(({ url }, response) => {
  const [type, body] = FILES[url] ?? ['text/plain', ''];
  response.writeHead(url in FILES ? 200 : 404, { 'content-type': type });
  response.end(body);
});
server.listen(0, '127.0.0.1', () => console.log(`Open http://127.0.0.1:${server.address().port} and stop with Ctrl+C.`));
