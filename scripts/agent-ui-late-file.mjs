// How long a rule with a pattern is late on a page that draws in the browser (FORMA-616): from the end of the call
// that draws to the moment the rule is known. What reads a pattern is a file that a page loads with its first pattern.
//
//   npm run build -w packages/ag-ui -w packages/a2ui && node scripts/agent-ui-late-file.mjs
//
// The published files, split as an application's bundler splits them, from a server on this machine that sends them
// with gzip, under Chrome's own network throttle. Each line is the median of five loads, with the five. The numbers
// stand in docs/design/agent-ui/ARCHITECTURE.md, section 9.3.
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';

const ROOT = resolve(import.meta.dirname, '..');

const SCRIPT = `
  import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
  import { basicCatalog } from '@getforma/a2ui/basic';
  const processor = new MessageProcessor({ catalogs: [basicCatalog] });
  renderSurfaces(processor, document.body);
  const ZIP = { '@call': 'regex', args: { value: { '@path': '/zip' }, pattern: '^[0-9]{5}$' } };
  const RULE = [{ condition: ZIP, message: 'Five digits.' }];
  globalThis.measure = () => new Promise(resolve => {
    processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 'form', catalogId: basicCatalog.id, dataModel: { zip: '1234' }, components: [
      { id: 'root', component: 'Column', children: ['zip', 'go'] },
      { id: 'zip', component: 'TextField', label: 'ZIP', value: { '@path': '/zip' }, '@checks': RULE },
      { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } }, '@checks': RULE },
      { id: 'label', component: 'Text', text: 'Send' },
    ] } }]);
    const drawn = performance.now();
    const note = document.querySelector('.a2ui-button .a2ui-error');
    new MutationObserver(() => { if (note.textContent) resolve(performance.now() - drawn); }).observe(note, { subtree: true, childList: true, characterData: true });
  });`;
const { outputFiles } = await build({ stdin: { contents: SCRIPT, resolveDir: resolve(ROOT, 'packages/a2ui') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022', minify: true, conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' });
const files = new Map(outputFiles.map(({ path, contents }) => [path.slice(path.lastIndexOf('/') + 1), gzipSync(contents, { level: 9 })]));
const asked = [];
const server = createServer((request, response) => {
  const name = request.url.slice(1);
  if (name === '') return response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html lang="en"><title>late</title><body><script type="module" src="/main.js"></script>');
  const body = files.get(name);
  if (!body) return response.writeHead(404).end();
  if (name !== 'main.js') asked.push(`${name.split('-')[0]} ${body.length} B gzip`);
  response.writeHead(200, { 'content-type': 'text/javascript', 'content-encoding': 'gzip', 'cache-control': 'no-store' }).end(body);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
const browser = await chromium.launch({ channel });
const PROFILES = {
  'no throttle': undefined,
  'slow 4G: 150 ms, 1.6 Mbit/s down': { latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8 },
  'Chrome DevTools "Slow 4G": 562.5 ms, 1.44 Mbit/s down': { latency: 562.5, downloadThroughput: 1_440_000 / 8, uploadThroughput: 675_000 / 8 },
  'Chrome DevTools "3G": 2,000 ms, 400 kbit/s down': { latency: 2000, downloadThroughput: 400_000 / 8, uploadThroughput: 400_000 / 8 },
};
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
for (const [name, conditions] of Object.entries(PROFILES)) {
  const times = [];
  for (let load = 0; load < 5; load += 1) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    if (conditions) await session.send('Network.emulateNetworkConditions', { offline: false, ...conditions });
    await page.goto(origin);
    await page.waitForFunction(() => 'measure' in globalThis);
    asked.length = 0;
    times.push(await page.evaluate(() => globalThis.measure()));
    await context.close();
  }
  console.log(`${name}: the rule is known ${Math.round(median(times))} ms after the page drew (${times.map(Math.round).join(', ')}); asked for: ${asked.join('; ')}`);
}
console.log(`files: ${[...files].map(([name, body]) => `${name.split('-')[0]} ${body.length}`).join(', ')}`);
await browser.close();
server.close();
