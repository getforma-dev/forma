// The reader of `@getforma/ag-ui` in a tab that nobody sees. It stands here because the browser tests do.
//
// What hides a tab from a test, by trying in Chrome 159: a second page in front does not, nor do
// `Emulation.setFocusEmulationEnabled`, a minimized window or `Page.setWebLifecycleState`. Two tabs that the DevTools
// protocol opens in one window do: the first is behind the second. The headless shell shows every tab, so this takes the
// whole browser. Playwright turns the holding back of timers off, unless it is told not to.
//
// What is held back then is in D56 of docs/design/agent-ui/ARCHITECTURE.md. In short: an answer that the page keeps up
// with was never late. One that it does not keep up with was.
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { expect, test } from './support/engine.js';
import { build } from 'esbuild';

const EVENTS = 15;
interface Read { status: string; events: number; endedLate: number }
interface Report { seen: string; timer: number; light: Read; heavy: Read }

test('in a hidden tab the end of an answer is read within a second, also when the page has more to do than it can', async ({ channel, browserName }) => {
  test.skip(browserName !== 'chromium', "only Chrome's own protocol opens a tab behind another one, and this test starts a Chrome for it");
  // Chrome may wait for ten seconds before it holds the timers of a tab back.
  test.setTimeout(120_000);
  const { outputFiles } = await build({ entryPoints: [resolve(import.meta.dirname, 'pages/hidden-tab.ts')], bundle: true, write: false, format: 'esm', target: 'es2022', logLevel: 'silent' });
  const { promise: reported, resolve: report } = Promise.withResolvers<Report>();
  const server = createServer(async (request, response) => {
    if (request.url === '/page.js') response.setHeader('Content-Type', 'text/javascript').end(outputFiles[0]!.text);
    else if (request.url === '/report') {
      report(JSON.parse(Buffer.concat(await request.toArray()).toString()) as Report);
      response.end();
    } else if (request.url === '/run') {
      response.setHeader('Content-Type', 'text/event-stream');
      const send = (event: object) => response.write(`data: ${JSON.stringify(event)}\n\n`);
      send({ type: 'RUN_STARTED', threadId: 't', runId: 'r' });
      for (let count = 0; count < EVENTS; count++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        send({ type: 'RAW', event: Date.now() });
      }
      send({ type: 'RUN_FINISHED', threadId: 't', runId: 'r' });
      response.end();
    } else response.setHeader('Content-Type', 'text/html').end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Reader</title><script type="module" src="/page.js"></script>');
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const browser = await chromium.launch({ channel: channel ?? 'chromium', ignoreDefaultArgs: ['--disable-background-timer-throttling'] });
  try {
    const devtools = await browser.newBrowserCDPSession();
    await devtools.send('Target.createTarget', { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, background: true });
    await devtools.send('Target.createTarget', { url: 'about:blank' });
    const { seen, timer, light, heavy } = await reported;
    // Without these two it is no hidden tab, or none that holds timers back, and the rest says nothing.
    expect(seen).toBe('hidden');
    expect(timer).toBeGreaterThan(500);
    for (const read of [light, heavy]) {
      expect(read).toMatchObject({ status: 'finished', events: EVENTS });
      expect(read.endedLate).toBeLessThan(1000);
    }
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});
