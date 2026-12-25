// Measures what a served surface costs and buys on this application, for docs/design/agent-ui/SSR.md section 8:
//
//   node e2e/agent-ui/served-page/build.mjs && node e2e/agent-ui/served-page/measure.mjs
//
// Three pages of the same list, each the median of five loads:
//   adopted       the document as the server writes it, which the page takes over;
//   mounted over  the same with one attribute left out, so the page refuses the HTML and draws its own in its place;
//   browser only  the same with the place empty, as without server drawing: the page asks for its thread and draws.
// "Slow" is a processor four times slower and a script that comes 300 ms late.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { SERVED, startServer } from '../server.mjs';

const LOADS = 5;
const ROWS = [30, 300];
const PAGES = {
  adopted: html => html,
  'mounted over': html => html.replace(' src="/basket.svg"', ''),
  'browser only': html => html.replace(/(<div data-forma-place="list">)<section[^]*?<\/section>(<\/div>)/, '$1$2'),
};
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const round = value => Math.round(value * 10) / 10;

const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
const [server, browser] = await Promise.all([startServer(SERVED), chromium.launch({ channel })]);
const results = [];
try {
  for (const rows of ROWS) {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'visitor', value: `measured-${rows}`, url: server.origin }]);
    // When the last component of the surface was first painted, and when the page could be used.
    await context.addInitScript(() => {
      const seen = new MutationObserver(() => {
        if (window.painted === undefined && document.querySelector('[data-a2ui-id="add"]')) {
          window.painted = null;
          requestAnimationFrame(() => { window.painted = performance.now(); });
        }
        if (window.ready === undefined && document.querySelector('main[data-served]')) window.ready = performance.now();
      });
      seen.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-served'] });
    });

    // The list, through the page itself.
    const writer = await context.newPage();
    await writer.goto(`${server.origin}/list`);
    await writer.waitForSelector('main[data-served]');
    for (let row = 0; row < rows; row += 1) {
      await writer.locator('[data-a2ui-id="draft"] input').fill(`Thing ${row + 1}`);
      await writer.locator('[data-a2ui-id="add"]').click();
      await writer.waitForFunction(count => document.querySelectorAll('[data-a2ui-id="item"]').length === count, row + 1);
    }
    await writer.close();

    const sizes = {};
    for (const [name, change] of Object.entries(PAGES)) {
      const measured = { plain: { painted: [], ready: [], script: [] }, slow: { painted: [], ready: [], script: [] } };
      let refusal;
      for (const profile of ['plain', 'slow']) {
        for (let load = 0; load < LOADS; load += 1) {
          const page = await context.newPage();
          const devtools = await context.newCDPSession(page);
          await devtools.send('Performance.enable');
          if (profile === 'slow') {
            await devtools.send('Emulation.setCPUThrottlingRate', { rate: 4 });
            await page.route('**/_assets/*.js', async route => { await new Promise(done => setTimeout(done, 300)); await route.continue(); });
          }
          await page.route('**/list', async route => {
            const response = await route.fetch();
            const body = change(await response.text());
            const [, surface = ''] = /<div data-forma-place="list">([^]*?<\/section>)<\/div>/.exec(body) ?? [];
            const [, block = ''] = /<script type="application\/json">([^<]*)<\/script><\/section>/.exec(body) ?? [];
            sizes[name] = { document: body.length, documentGzip: gzipSync(body).length, surface: surface.length, surfaceGzip: gzipSync(surface).length, block: block.length, blockGzip: gzipSync(block).length };
            await route.fulfill({ response, body });
          });
          await page.goto(`${server.origin}/list`);
          await page.waitForFunction(() => typeof window.painted === 'number' && window.ready !== undefined);
          const { metrics } = await devtools.send('Performance.getMetrics');
          const times = await page.evaluate(() => ({ painted: window.painted, ready: window.ready, components: document.querySelectorAll('[data-a2ui-id]').length, nodes: document.querySelectorAll('[data-forma-place] *').length, served: JSON.parse(document.querySelector('main').dataset.served) }));
          measured[profile].painted.push(times.painted);
          measured[profile].ready.push(times.ready);
          measured[profile].script.push(metrics.find(({ name: metric }) => metric === 'ScriptDuration').value * 1000);
          refusal = times.served[0]?.refusal ?? (times.served.length ? 'none' : 'nothing served');
          sizes[name].components = times.components;
          sizes[name].elements = times.nodes;
          await page.close();
        }
      }
      results.push({
        rows, page: name, became: refusal, ...sizes[name],
        firstPaintMs: round(median(measured.plain.painted)), firstPaintSlowMs: round(median(measured.slow.painted)),
        readyMs: round(median(measured.plain.ready)), readySlowMs: round(median(measured.slow.ready)),
        scriptMs: round(median(measured.plain.script)),
      });
    }
    await context.close();
  }
} finally {
  await browser.close();
  await server.stop();
}
const out = fileURLToPath(new URL('out/', import.meta.url));
mkdirSync(out, { recursive: true });
writeFileSync(`${out}measured.json`, `${JSON.stringify(results, null, 2)}\n`);
console.table(results);
