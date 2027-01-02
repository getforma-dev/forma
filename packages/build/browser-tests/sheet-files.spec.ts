// FORMA-655 in a browser: a map, as packages bring one. Its pictures and its font are there in a page's own sheet and in
// cssEntries, under the policy of forma-server, and with the network off from the service worker.
//
// As in page-css.spec.ts, the document and its headers are forma-server's own, from its `parity_render` example, and this
// file serves the output. The types and the long cache are those that forma-server's `serve_asset` gives (assets.rs).
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { build } from '../dist/index.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
// The first run compiles the example.
test.setTimeout(300_000);

const TYPES: Record<string, string> = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' };
/** A square of one colour. */
const square = (colour: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="${colour}"/></svg>`;
/** Any font does. This one comes with the browser driver of this repository. */
function font(): Buffer {
  const folder = join(dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'lib/vite/traceViewer');
  const file = readdirSync(folder, { recursive: true }).map(String).find(each => each.endsWith('.ttf'));
  if (!file) throw new Error(`no font in ${folder}`);
  return readFileSync(join(folder, file));
}

for (const way of ['a page', 'cssEntries'] as const) {
  test(`the pictures and the font of a package's sheet are there in ${way}, under the policy of forma-server, and with the network off`, async ({ page, context }) => {
    const app = mkdtempSync(join(tmpdir(), 'forma-sheet-files-browser-'));
    const write = (file: string, content: string | Buffer): string => { mkdirSync(dirname(join(app, file)), { recursive: true }); writeFileSync(join(app, file), content); return join(app, file); };
    const dist = join(app, 'dist');
    try {
      write('package.json', '{"type":"module"}');
      write('node_modules/@getforma/core/package.json', '{"name":"@getforma/core","version":"3.2.0","type":"module","exports":"./index.js"}');
      write('node_modules/@getforma/core/index.js', 'export const h = () => {}; export const mount = () => {};');
      write('node_modules/map/package.json', '{"name":"map","version":"1.0.0"}');
      write('node_modules/map/map.css', '@import "./below/controls.css";\n.layers { width: 20px; height: 20px; background-image: url(images/layers.svg); }\n.layers:hover { background-image: image-set("images/hover.svg" 1x); }\n');
      write('node_modules/map/below/controls.css', "@font-face { font-family: map; src: url('../fonts/map.ttf?v=4.7.0') format('truetype'); }\n.pin { width: 20px; height: 20px; background-image: url(../images/pin.svg); }\n.name { font-family: map; }\n");
      for (const [name, colour] of [['layers', 'rgb(0,128,255)'], ['hover', 'rgb(255,128,0)'], ['pin', 'rgb(0,160,0)']]) write(`node_modules/map/images/${name}.svg`, square(colour!));
      write('node_modules/map/fonts/map.ttf', font());
      write('src/map.ts', `import { h, mount } from '@getforma/core';\n${way === 'a page' ? "import '../node_modules/map/map.css';\n" : ''}function Map() { return h('main', null, h('div', { class: 'layers' }), h('div', { class: 'pin' }), h('p', { class: 'name' }, 'Map')); }\nmount(() => Map(), '#app');\n`);
      const { manifest } = await build({
        app: 'map', ssr: true, outputDir: dist, entryPoints: [{ entry: join(app, 'src/map.ts'), outfile: 'map.js' }],
        cssEntries: [{ input: way === 'a page' ? write('src/app.css', '.app { color: red; }\n') : join(app, 'node_modules/map/map.css'), outfile: 'app.css' }],
        routes: { '/map': { js: ['map'], css: ['app'] } },
      });
      const files = Object.fromEntries(readdirSync(dist).map(file => [file, join(dist, file)]));
      const answer = execFileSync('cargo', ['run', '--quiet', '--locked', '-p', 'forma-server', '--example', 'parity_render', '--', 'typed'], {
        cwd: root, encoding: 'utf8', timeout: 240_000, maxBuffer: 16 * 1024 * 1024,
        input: JSON.stringify({ modules: [{ name: 'map', route: '/map', manifest, files: Object.fromEntries(Object.entries(files).filter(([file]) => file.endsWith('.ir'))), states: [{}] }] }),
      });
      const [{ bind, renders }] = JSON.parse(answer);
      expect(bind).toEqual([]);
      const [{ document, headers }] = renders as { document: string; headers: Record<string, string> }[];
      expect(headers['content-security-policy']).toContain("img-src 'self' data:; font-src 'self'");

      const asked: string[] = [];
      const server = createServer((request, response) => {
        const path = new URL(request.url ?? '/', 'http://localhost').pathname, name = path.replace(/^\/_assets\//, '');
        asked.push(path);
        if (path === '/map') response.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8' }).end(document);
        else if (path === '/sw.js') response.writeHead(200, { 'content-type': TYPES['.js'] }).end(readFileSync(join(dist, 'sw.js')));
        else if (path !== name && files[name]) response.writeHead(200, { 'content-type': TYPES[extname(name)], 'cache-control': manifest.assets[name]?.immutable ? 'public, max-age=31536000, immutable' : 'no-cache' }).end(readFileSync(files[name]!));
        else response.writeHead(404).end();
      });
      try {
        await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('the test server has no port');
        const problems: string[] = [];
        page.on('console', message => { if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) problems.push(message.text()); });
        /** What a person sees: the colour of each square, and whether the font came. */
        const look = async (): Promise<Record<string, string>> => {
          const colour = async (selector: string): Promise<string> => {
            const picture = (await page.locator(selector).screenshot()).toString('base64');
            return page.evaluate(async bytes => {
              const canvas = new OffscreenCanvas(1, 1).getContext('2d')!;
              canvas.drawImage(await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), character => character.charCodeAt(0))]), 10, 10, 1, 1), 0, 0);
              return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).join();
            }, picture);
          };
          await page.hover('.pin');
          await expect.poll(() => colour('.layers')).toBe('0,128,255');
          const pin = await colour('.pin');
          await page.hover('.layers');
          await expect.poll(() => colour('.layers')).toBe('255,128,0');
          return { pin, font: await page.evaluate(async () => (await document.fonts.load('16px map')).map(({ status }) => status).join()) };
        };
        const there = { pin: '0,160,0', font: 'loaded' };
        await page.goto(`http://127.0.0.1:${address.port}/map`);
        expect(await look()).toEqual(there);
        expect(problems).toEqual([]);

        // The worker that the build wrote. The policy takes the address of a script from a named policy alone.
        await page.evaluate(async () => {
          const policy = (window as unknown as { trustedTypes: { createPolicy(name: string, rules: object): { createScriptURL(url: string): string } } }).trustedTypes.createPolicy('forma-runtime', { createScriptURL: (url: string) => url });
          await navigator.serviceWorker.register(policy.createScriptURL('/sw.js'));
          await navigator.serviceWorker.ready;
        });
        await page.reload();
        await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
        expect(await look()).toEqual(there);
        // Kept by the worker, each once and under its name alone.
        const sheet = manifest.aliases[way === 'a page' ? 'map.page.css' : 'app.css']!;
        const named = [...new Set(readFileSync(join(dist, sheet), 'utf8').match(/\/_assets\/[\w.-]+/g))].sort();
        expect(named).toHaveLength(4);
        const kept = (): Promise<string[]> => page.evaluate(async () => {
          const [name] = (await caches.keys()).filter(each => each.startsWith('forma:map:'));
          return (await (await caches.open(name!)).keys()).map(({ url }) => url.slice(location.origin.length)).sort();
        });
        await expect.poll(kept).toEqual(expect.arrayContaining([...named, `/_assets/${sheet}`]));

        // The network off, and the browser's own cache empty. The page asks for its sheet again, and so for its files.
        await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
        await context.setOffline(true);
        asked.length = 0;
        await page.evaluate(async href => {
          const old = document.querySelector<HTMLLinkElement>(`link[href="${href}"]`)!, link = old.cloneNode() as HTMLLinkElement;
          const loaded = new Promise((resolve, reject) => { link.onload = resolve; link.onerror = reject; });
          old.replaceWith(link);
          await loaded;
        }, `/_assets/${sheet}`);
        expect(await look()).toEqual(there);
        expect(asked).toEqual([]);
        expect(problems).toEqual([]);
      } finally {
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
      }
    } finally { rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });
}
