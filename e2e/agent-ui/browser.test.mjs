// Back, Forward and Reload in a real browser, on the page of history.page.mjs and the example server of forma-a2ui. The
// browser gets the page from this test and everything else from the server.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { SURFACES, startServer } from './server.mjs';

let server;
let browser;
let script;
before(async () => {
  const bundle = { entryPoints: [fileURLToPath(new URL('history.page.mjs', import.meta.url))], bundle: true, write: false, format: 'esm', target: 'es2022', conditions: ['production'], logLevel: 'error' };
  const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
  [server, browser, script] = await Promise.all([startServer(SURFACES), chromium.launch({ channel }), build(bundle).then(({ outputFiles }) => outputFiles[0].text)]);
});
after(async () => {
  await browser?.close();
  await server?.stop();
});

const HTML = '<!doctype html><html lang="en"><title>List</title><body><form><input name="words" aria-label="To buy"></form><ul></ul><output></output><script type="module" src="/page.js"></script>';

async function open(thread) {
  const context = await browser.newContext();
  await context.addCookies([{ name: 'visitor', value: thread, url: server.origin }]);
  await context.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/list') return route.fulfill({ contentType: 'text/html', body: HTML });
    if (pathname === '/page.js') return route.fulfill({ contentType: 'text/javascript', body: script });
    return pathname === '/agent' ? route.continue() : route.fulfill({ status: 404, body: '' });
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  const runs = () => page.evaluate(() => Number(document.body.dataset.runs ?? 0));
  const settled = async (act, count = 1) => {
    const next = await runs() + count;
    await act();
    await page.waitForFunction(next => Number(document.body.dataset.runs) >= next, next);
  };
  const ready = () => page.waitForSelector('body[data-ready]');
  await page.goto(`${server.origin}/list?thread=${thread}`);
  await ready();
  return {
    page, problems, settled,
    rows: () => page.locator('li').allTextContents(),
    said: () => page.locator('output').textContent(),
    say: words => settled(async () => { await page.fill('input', words); await page.press('input', 'Enter'); }),
    back: () => settled(() => page.goBack()),
    forward: () => settled(() => page.goForward()),
    reload: async () => { await page.reload(); await ready(); },
  };
}

test('Back and Forward bring the surface that the person was looking at, also after the page was loaded again', async () => {
  const list = await open('back-and-forward');
  for (const words of ['Milk', 'Tea', 'Jam']) await list.say(words);
  const all = await list.said();
  assert.deepEqual(await list.rows(), ['Milk', 'Tea', 'Jam']);

  await list.back();
  assert.deepEqual(await list.rows(), ['Milk', 'Tea']);
  await list.reload();
  assert.deepEqual([await list.rows(), await list.said()], [['Milk', 'Tea'], all], 'the server has the surface that was on the page');
  await list.back();
  assert.deepEqual(await list.rows(), ['Milk']);
  await list.back();
  assert.deepEqual(await list.rows(), [], 'the first entry is the empty list');
  await list.forward();
  await list.forward();
  await list.forward();
  assert.deepEqual([await list.rows(), await list.said()], [['Milk', 'Tea', 'Jam'], all]);

  // Twice before the first answer is there, and then something new from there on.
  await list.settled(() => list.page.evaluate(() => { history.back(); setTimeout(() => history.back()); }), 2);
  assert.deepEqual(await list.rows(), ['Milk']);
  await list.say('Bread');
  assert.deepEqual(await list.rows(), ['Milk', 'Bread']);
  await list.reload();
  assert.deepEqual(await list.rows(), ['Milk', 'Bread']);
  assert.deepEqual(list.problems, []);
});

test('a page that is loaded again while the agent answers has the answer, or as much as there was of it', async () => {
  const list = await open('reload-in-a-run');
  await list.say('Milk');
  for (const words of ['Tea', 'Jam', 'Bread']) {
    await list.page.fill('input', words);
    // The reload takes the connection away, at whatever point the run is.
    await list.page.evaluate(() => { document.querySelector('form').requestSubmit(); });
    await list.reload();
    const [rows, said] = [await list.rows(), await list.said()];
    assert(said.startsWith('Milk / Milk is on the list.'), said);
    // What the thread says of the list and what the page shows are one.
    for (const name of ['Tea', 'Jam', 'Bread']) if (said.includes(`${name} is on the list.`)) assert(rows.includes(name), `${name}: ${rows} ${said}`);
    assert.equal(new Set(rows).size, rows.length);
  }
  await list.say('Eggs');
  assert.equal((await list.rows()).at(-1), 'Eggs');
  assert.deepEqual(list.problems, []);
});
