// FORMA-650 in a browser: a page whose button is styled by the sheet that the page imports, and by the application's
// own sheet, which is linked after it and so has the last word.
//
// The page is built by this package. The document and its headers are forma-server's own: its `parity_render`
// example loads the manifest with the production loader, binds the route and renders it, as the parity lane does.
// This file serves that document under those headers, and the files of the output by their names, so the browser
// checks each sheet against the digest that the manifest gave the server.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { build } from '../dist/index.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
// The first run compiles the example.
test.setTimeout(300_000);

test("a page behind forma-server has the colour of its own sheet, and the one that the application's sheet says over it", async ({ page }) => {
  const app = mkdtempSync(join(tmpdir(), 'forma-page-css-browser-'));
  const write = (file: string, text: string): string => { mkdirSync(dirname(join(app, file)), { recursive: true }); writeFileSync(join(app, file), text); return join(app, file); };
  const dist = join(app, 'dist');
  try {
    write('package.json', '{"type":"module"}');
    write('node_modules/@getforma/core/package.json', '{"name":"@getforma/core","version":"3.2.0","type":"module","exports":"./index.js"}');
    write('node_modules/@getforma/core/index.js', 'export const h = () => {}; export const mount = () => {};');
    // The page has no island: the server draws it, and no script is sent. Its sheet is linked all the same.
    write('src/orders.ts', `import { h, mount } from '@getforma/core';
import './orders.css';
function Orders() { return h('main', null, h('button', { class: 'go' }, 'Send the order')); }
mount(() => Orders(), '#app');
`);
    write('src/orders.css', '.go { color: rgb(0, 128, 128); background-color: rgb(255, 255, 0); }\n');
    const { manifest } = await build({
      app: 'orders', ssr: true, outputDir: dist,
      entryPoints: [{ entry: join(app, 'src/orders.ts'), outfile: 'orders.js' }],
      // The same selector, so only the order of the two sheets decides.
      cssEntries: [{ input: write('src/app.css', '.go { background-color: rgb(0, 0, 128); }\n'), outfile: 'app.css' }],
      routes: { '/orders': { js: ['orders'], css: ['app'] } },
    });
    // Which of the two is first is not asked here: the colours below say it.
    const sheets = manifest.routes['/orders'].css;
    expect([...sheets].sort()).toEqual([manifest.aliases['app.css'], manifest.aliases['orders.page.css']].sort());

    const files = Object.fromEntries(readdirSync(dist).map(file => [file, join(dist, file)]));
    const answer = execFileSync('cargo', ['run', '--quiet', '--locked', '-p', 'forma-server', '--example', 'parity_render', '--', 'typed'], {
      cwd: root, encoding: 'utf8', timeout: 240_000, maxBuffer: 16 * 1024 * 1024,
      input: JSON.stringify({ modules: [{ name: 'orders', route: '/orders', manifest, files, states: [{}] }] }),
    });
    const [{ bind, renders }] = JSON.parse(answer);
    expect(bind).toEqual([]);
    const [{ document, headers }] = renders as { document: string; headers: Record<string, string> }[];
    expect(document).toContain('Send the order');

    const server = createServer((request, response) => {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname;
      const file = path.startsWith('/_assets/') ? join(dist, path.slice('/_assets/'.length)) : undefined;
      if (path === '/orders') response.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8' }).end(document);
      else if (file && !path.includes('..') && existsSync(file)) response.writeHead(200, { 'content-type': 'text/css' }).end(readFileSync(file));
      else response.writeHead(404).end();
    });
    try {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('the test server has no port');
      const problems: string[] = [];
      page.on('pageerror', error => problems.push(error.message));
      page.on('console', message => { if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) problems.push(message.text()); });
      const fetched: string[] = [];
      page.on('response', response => { if (response.ok()) fetched.push(new URL(response.url()).pathname); });
      await page.goto(`http://127.0.0.1:${address.port}/orders`);

      // forma-server links them in the order of the manifest.
      const linked = await page.locator('link[rel="stylesheet"]').evaluateAll(links => links.map(link => link.getAttribute('href')));
      expect(linked).toEqual(sheets.map(file => `/_assets/${file}`));
      expect(fetched).toEqual(expect.arrayContaining(linked));
      const button = page.getByRole('button', { name: 'Send the order' });
      // The colour that only the page's sheet gives, and the background that the application's sheet says over it.
      await expect(button).toHaveCSS('color', 'rgb(0, 128, 128)');
      await expect(button).toHaveCSS('background-color', 'rgb(0, 0, 128)');
      // Nothing was refused: not by the policy, and not for a digest that does not fit.
      expect(problems).toEqual([]);
    } finally {
      // Now and then the browser opens a connection ahead and sends nothing on it. `close` alone would wait for that one.
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  } finally { rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

// Tailwind 4 in small: its output begins with `properties`, its lowest layer, and the order of the others, and has its reset
// in `base`. In `properties` it resets the variables of its utilities, for older browsers only: here in every one.
const TAILWIND = `@layer properties;
@layer theme, base, components, utilities;
@layer base { *, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; } button, input { font: inherit; border-radius: 0; background-color: transparent; } }
@layer utilities { .shadow-md { --tw-shadow: 0 4px 6px rgb(0, 0, 0); box-shadow: var(--tw-shadow); } }
@layer properties { *, ::before, ::after { --tw-shadow: 0 0 #0000; } }
`;

test('a page that imports basic.css beside Tailwind keeps its look with the line of layers that the guide on the look gives, and loses it without', async ({ page }) => {
  const guide = readFileSync(join(root, 'docs/agent-ui/look.md'), 'utf8').replaceAll('\r\n', '\n');
  // What the guide says that the first file holds, and the two imports that it gives, in their order.
  const [, layers, first, second] = /Begin that file with\n`(@layer [^`]+;)`[\s\S]*?imports it in the line before: `(import '\.\/layers\.css';)`, and then\n`(import '@getforma\/a2ui\/basic\.css';)`\./.exec(guide) ?? [];
  expect(layers).toBeTruthy();
  const imports = `${first}\n${second}\n`;
  const app = mkdtempSync(join(tmpdir(), 'forma-page-css-layers-'));
  const write = (file: string, text: string): string => { mkdirSync(dirname(join(app, file)), { recursive: true }); writeFileSync(join(app, file), text); return join(app, file); };
  /** The edge, the padding and the corner of a button in a surface, and the shadow of an element of the page, under the sheets in the order of the manifest. */
  const looks = async (script: string): Promise<string[]> => {
    const dist = join(app, 'dist');
    const { manifest } = await build({
      app: 'demo', outputDir: dist, entryPoints: [{ entry: write('src/app.ts', script), outfile: 'dashboard.js', ssr: false }],
      cssEntries: [{ input: write('src/styles/dashboard.css', TAILWIND), outfile: 'dashboard.css' }],
      routes: { '/': { js: ['dashboard'], css: ['dashboard'] } },
    });
    const sheets = manifest.routes['/'].css.map(file => readFileSync(join(dist, file), 'utf8'));
    expect(sheets).toHaveLength(2);
    await page.setContent(`${sheets.map(sheet => `<style>${sheet}</style>`).join('')}<div class="a2ui-surface"><button class="a2ui-button">Send</button></div><p class="shadow-md">Total</p>`);
    const look = await page.locator('button').evaluate(element => { const style = getComputedStyle(element); return [style.borderTopWidth, style.paddingLeft, style.borderTopLeftRadius]; });
    return [...look, await page.locator('p').evaluate(element => getComputedStyle(element).boxShadow)];
  };
  try {
    write('package.json', '{"type":"module"}');
    write('node_modules/@getforma/a2ui/package.json', readFileSync(join(root, 'packages/a2ui/package.json'), 'utf8'));
    write('node_modules/@getforma/a2ui/dist/basic.css', readFileSync(join(root, 'packages/a2ui/src/basic/basic.css'), 'utf8'));
    // Beside the script that imports it.
    write('src/layers.css', `${layers}\n`);
    const shadow = 'rgb(0, 0, 0) 0px 4px 6px 0px';
    expect(await looks(imports)).toEqual(['1px', '16px', '8px', shadow]);
    // The line is what does it: without it the reset wins over the whole sheet.
    expect(await looks("import '@getforma/a2ui/basic.css';\n")).toEqual(['0px', '0px', '0px', shadow]);
  } finally { rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
