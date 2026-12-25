// A screen that is on the page while the model still writes it: in a real browser, on the page of streaming.page.mjs,
// against the example server of forma-a2ui. The model of that server is a recorded answer, and this test is its clock:
// it writes one piece each time the test says so.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { MessageProcessor } from '../../packages/a2ui/dist/engine.js';
import { browserHeaders, catalog, shown } from './page.mjs';
import { SURFACES, startServer } from './server.mjs';
import { LIMIT_MS, eventsIn } from './support.mjs';

let server;
let browser;
let script;
before(async () => {
  const bundle = { entryPoints: [fileURLToPath(new URL('streaming.page.mjs', import.meta.url))], bundle: true, write: false, format: 'esm', target: 'es2022', conditions: ['production'], logLevel: 'error' };
  const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
  [server, browser, script] = await Promise.all([startServer(SURFACES, { stepped: true }), chromium.launch({ channel }), build(bundle).then(({ outputFiles }) => outputFiles[0].text)]);
});
after(async () => {
  await browser?.close();
  await server?.stop();
});

// What the model of the example writes, and in pieces of how many bytes.
const example = readFileSync(new URL('../../crates/forma-a2ui/examples/surface_server.rs', import.meta.url), 'utf8');
const [, PLANNED] = /const PLANNED: &str = r#"(.*)"#;/.exec(example);
const PIECE = Number(/const PIECE: usize = (\d+);/.exec(example)[1]);
const PIECES = Math.ceil(Buffer.byteLength(PLANNED) / PIECE);

/** How many pieces it takes until each component of the recorded answer is written to its last byte. */
const writtenAfter = Object.fromEntries(JSON.parse(PLANNED).messages[0].createSurface.components.map(({ id }) => {
  const from = PLANNED.indexOf(`{"id":"${id}"`);
  let [at, open] = [from, 0];
  do open += { '{': 1, '}': -1 }[PLANNED[at++]] ?? 0; while (open > 0);
  return [id, Math.ceil(at / PIECE)];
}));

/** The lines of the plan that a page shows when the model has written so many pieces, with this shopping list. */
function expected(pieces, items) {
  const there = (...ids) => ids.every(id => writtenAfter[id] <= pieces);
  if (!there('root', 'page')) return [];
  return [
    ...(there('title') ? ['This week'] : []),
    ...(there('things', 'thing') ? items : []),
    ...(there('advice') ? ['Shop on Saturday morning, before the market closes.'] : []),
    ...(there('done', 'done_label') ? ['Done'] : []),
  ];
}

/** In the page: each text that a surface shows, in the order of the document. `null` when the surface is not there. */
const TEXTS = `surface => {
  const content = document.querySelector('[data-a2ui-surface="' + surface + '"] .a2ui-surface-content');
  if (!content) return null;
  const texts = [];
  for (const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT); walker.nextNode();) texts.push(walker.currentNode.nodeValue.trim());
  return texts.filter(Boolean);
}`;

const HTML = '<!doctype html><html lang="en"><title>List</title><body><form><input name="words" aria-label="Say"></form><button id="stop">Stop</button><main></main><script type="module" src="/page.js"></script>';

async function open(thread) {
  const context = await browser.newContext();
  context.setDefaultTimeout(LIMIT_MS);
  await context.addCookies([{ name: 'visitor', value: thread, url: server.origin }]);
  await context.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/list') return route.fulfill({ contentType: 'text/html', body: HTML });
    if (pathname === '/page.js') return route.fulfill({ contentType: 'text/javascript', body: script });
    return pathname === '/agent' ? route.continue() : route.fulfill({ status: 404, body: '' });
  });
  const tab = async () => {
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', error => problems.push(error.message));
    await page.goto(`${server.origin}/list?thread=${thread}`);
    await page.waitForSelector('body[data-ready]');
    const lines = surface => page.evaluate(`(${TEXTS})(${JSON.stringify(surface)})`);
    const runs = () => page.evaluate(() => Number(document.body.dataset.runs));
    return {
      page, problems, lines, runs,
      /** Types the words and sends them. The run that this starts may still be open when it returns. */
      async begin(words) { await page.fill('input', words); await page.press('input', 'Enter'); },
      async say(words) {
        const next = await runs() + 1;
        await this.begin(words);
        await page.waitForFunction(next => Number(document.body.dataset.runs) >= next, next);
      },
      /** Waits until the plan shows these lines, and says what it shows if it never does. */
      async shows(surface, wanted) {
        const same = page.waitForFunction(`JSON.stringify((${TEXTS})(${JSON.stringify(surface)}) ?? []) === ${JSON.stringify(JSON.stringify(wanted))}`);
        await same.catch(async () => assert.deepEqual(await lines(surface) ?? [], wanted));
      },
      reports: () => page.evaluate(() => JSON.parse(document.body.dataset.reports ?? '[]')),
    };
  };
  return { ...await tab(), close: () => context.close() };
}

/** The messages of an activity as the server has kept them with the thread. A run that was stopped is open for a moment more. */
async function replayed(thread, activity) {
  const request = { threadId: thread, runId: crypto.randomUUID(), messages: [], tools: [], context: [], state: {}, forwardedProps: { forma: { replay: { version: 1 } } } };
  for (const end = performance.now() + LIMIT_MS; ;) {
    const response = await fetch(`${server.origin}/agent`, { method: 'POST', body: JSON.stringify(request), headers: { 'Content-Type': 'application/json', ...browserHeaders(server.origin, thread) } });
    if (response.ok) {
      const events = eventsIn([Buffer.from(await response.arrayBuffer())]);
      const messages = events.flatMap(event => event.type === 'MESSAGES_SNAPSHOT' ? event.messages : event.type === 'ACTIVITY_SNAPSHOT' ? [{ id: event.messageId, content: event.content }] : []);
      return messages.findLast(({ id }) => id === activity).content.a2ui_operations;
    }
    assert(performance.now() < end, `the thread stays busy: ${await response.text()}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

test('the first part of a screen is on the page while the model still writes, and each piece adds what it completed', async t => {
  const list = await open('while-it-writes');
  await list.say('Milk');
  await list.say('Tea');
  const before = await list.runs();
  await list.begin('plan the week');

  const stood = [];
  for (let pieces = 1; pieces <= PIECES; pieces++) {
    server.step();
    const wanted = expected(pieces, ['Milk', 'Tea']);
    await list.shows('plan', wanted);
    stood.push(wanted.join(' | '));
    // The answer is not over while the model has pieces to write, and the page shows what there is of it.
    if (pieces < PIECES) assert.equal(await list.runs(), before, `after ${pieces} of ${PIECES} pieces the run is open`);
  }
  await list.page.waitForFunction(before => Number(document.body.dataset.runs) > before, before);
  assert.equal(await list.page.evaluate(() => document.body.dataset.ended), 'finished');
  t.diagnostic(`what stood on the page after each of ${PIECES} pieces:\n${stood.map((lines, index) => `${String(index + 1).padStart(2)}  ${lines}`).join('\n')}`);

  // The first component stood there long before the last piece, and the screen grew in the order it is read.
  const first = stood.findIndex(lines => lines.startsWith('This week'));
  assert(first >= 0 && first < PIECES / 2, `the title after ${first + 1} of ${PIECES} pieces`);
  assert.equal(new Set(stood).size, 5, 'nothing, the title, the list, the advice, the button');
  assert.deepEqual(stood.at(-1).split(' | '), ['This week', 'Milk', 'Tea', 'Shop on Saturday morning, before the market closes.', 'Done']);
  for (const [index, lines] of stood.entries()) assert(index === 0 || lines.startsWith(stood[index - 1]), `piece ${index + 1} only adds`);

  // The list beside it was not touched, and the finished plan can be used.
  assert.deepEqual((await list.lines('shopping')).slice(0, 2), ['Milk', 'Tea']);
  const runs = await list.runs();
  await list.page.getByRole('button', { name: 'Done', exact: true }).click();
  await list.page.waitForFunction(runs => Number(document.body.dataset.runs) > runs, runs);
  assert.equal(await list.lines('plan'), null, 'the press was taken, and the agent took the plan away');
  assert.deepEqual([list.problems, await list.reports()], [[], []]);
  await list.close();
});

test('a plan that is asked for again while it is there is written again', async () => {
  const list = await open('asked-again');
  await list.say('Rice');
  for (const again of [false, true]) {
    const runs = await list.runs();
    await list.begin('plan the week');
    server.step();
    // One piece is no part of a screen yet, so what stood there is gone.
    await list.shows('plan', []);
    for (let pieces = 2; pieces <= PIECES; pieces++) server.step();
    await list.page.waitForFunction(runs => Number(document.body.dataset.runs) > runs, runs);
    assert.equal(await list.page.evaluate(() => document.body.dataset.ended), 'finished', `again: ${again}`);
    await list.shows('plan', expected(PIECES, ['Rice']));
  }
  assert.deepEqual([list.problems, await list.reports()], [[], []]);
  await list.close();
});

test('a run that is stopped in the middle leaves the part that was sent on the page and on the server, and the next run takes it away', async () => {
  const list = await open('stopped');
  await list.say('Jam');
  await list.begin('plan the week');
  // Until the button is there, which is before its label and before the end.
  const until = writtenAfter.done;
  assert(until < writtenAfter.done_label && until < PIECES);
  for (let pieces = 1; pieces <= until; pieces++) server.step();
  const half = expected(until, ['Jam']);
  await list.shows('plan', half);
  assert.deepEqual(half, ['This week', 'Jam', 'Shop on Saturday morning, before the market closes.']);
  const runs = await list.runs();
  await list.page.click('#stop');
  await list.page.waitForFunction(runs => Number(document.body.dataset.runs) > runs, runs);
  assert.equal(await list.page.evaluate(() => document.body.dataset.ended), 'aborted');
  assert.deepEqual(await list.lines('plan'), half, 'what was sent stays');

  // What the server has of the plan is what the page has: no more and no less, and nothing of it half.
  const kept = new MessageProcessor({ catalogs: [catalog] });
  kept.onReport(report => assert.fail(report.message));
  kept.processMessages(await replayed('stopped', 'a2ui-surface-plan'));
  assert.deepEqual(shown(kept.surface('plan')), await list.page.evaluate(() => window.held('plan')));

  // The next run takes the half screen away, whatever starts it. Here it is a press on the button of that screen, which
  // has no label yet: nothing on a screen that was never written to its end is taken.
  const pressed = await list.runs();
  await list.page.locator('[data-a2ui-surface="plan"] button').click();
  await list.page.waitForFunction(pressed => Number(document.body.dataset.runs) > pressed, pressed);
  assert.equal(await list.lines('plan'), null);
  assert.deepEqual(await list.lines('shopping').then(lines => lines.slice(0, 1)), ['Jam'], 'and the list is as it was');

  // The model writes it again from its first byte, to the end this time.
  await list.begin('plan the week');
  for (let pieces = 1; pieces <= PIECES; pieces++) server.step();
  await list.shows('plan', expected(PIECES, ['Jam']));
  assert.deepEqual([list.problems, await list.reports()], [[], []]);
  await list.close();
});
