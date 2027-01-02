// A browser for code of others: its pages reach the one server that a test started, and nothing else. What they try
// beside that is stopped and written down.
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { buildPage } from './build.mjs';

const MEASURE = new URL('../../../bench/agent-ui/pages/measure.js', import.meta.url);

/** Every address that a page asked for and was not given, as `page address`. */
export const stopped = [];

export async function launch() {
  const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
  // The second lock on the same door: no name but this machine's address resolves at all.
  return chromium.launch({ channel, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
}

const built = new Map();
export const pageOf = name => {
  if (!built.has(name)) built.set(name, buildPage(name));
  return built.get(name);
};

const html = scripts => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Interop</title><main></main>${scripts.map(name => `<script type="module" src="/interop/${name}.js"></script>`).join('')}</html>`;

let visitors = 0;
/**
 * A page with this renderer on the origin of the server, as a person of its own. `first`: in the place of the first HTML,
 * where that person has `typed` into the fields of these labels. `patience`: how long a run may take, in milliseconds.
 */
export async function openPage(browser, { origin }, name, { query = '', also = [], first = false, typed = {}, patience = 60_000, person = `interop-${visitors += 1}` } = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addCookies([{ name: 'visitor', value: person, url: origin }]);
  const errors = [];
  await context.routeWebSocket(/.*/, socket => { stopped.push(`${name} ${socket.url()}`); socket.close(); });
  await context.route(() => true, async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      stopped.push(`${name} ${url.origin}${url.pathname}`);
      return route.abort();
    }
    const [, file] = /^\/interop\/(\w+)\.js$/.exec(url.pathname) ?? [];
    if (file) return route.fulfill({ contentType: 'text/javascript', body: (await pageOf(file)).script });
    // The application's own first HTML, without its script, which is the part that another renderer takes the place of.
    if (url.pathname === '/interop/first') {
      const response = await route.fetch({ url: `${origin}/` });
      return route.fulfill({ contentType: 'text/html', body: (await response.text()).replace(/<script\b[^]*?<\/script>/g, '') });
    }
    if (url.pathname === '/interop/') return route.fulfill({ contentType: 'text/html', body: html([...also, name]) });
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()); });
  await page.addInitScript(readFileSync(MEASURE, 'utf8'));
  const picture = async () => { await page.evaluate(() => globalThis.measure.frame()); return page.evaluate(() => globalThis.measure.picture()); };
  await page.goto(`${origin}/interop/${first ? 'first' : query}`);
  for (const [label, text] of Object.entries(typed)) await page.getByLabel(label).fill(text);
  const before = first ? await picture() : undefined;
  if (first) await page.addScriptTag({ type: 'module', url: `/interop/${name}.js` });
  await page.waitForFunction(() => globalThis.interop);
  /** Calls a method of the page. Playwright waits for ever for a promise of a page, and a run can stand still. */
  const on = async (method, ...args) => {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${name}: \`${method}\` did not end in ${patience / 1000} seconds`)), patience); });
    try {
      return await Promise.race([page.evaluate(([method, args]) => globalThis.interop[method](...args), [method, args]), late]);
    } finally { clearTimeout(timer); }
  };
  return {
    page, errors, name, on, picture,
    /** What a person saw of the first HTML, before any script. */
    before,
    /** The thread of this person, which the server wrote into its own page. */
    async open() {
      const thread = await page.evaluate(async () => new DOMParser().parseFromString(await (await fetch('/')).text(), 'text/html').querySelector('template[data-forma-thread]').getAttribute('data-forma-thread'));
      return on('open', thread);
    },
    say: words => on('say', words),
    answer: payload => on('answer', payload),
    /** What the presses sent, without the time of each. */
    presses: () => page.evaluate(() => globalThis.interop.presses.map(({ timestamp, ...press }) => ({ ...press, isTimed: !Number.isNaN(Date.parse(timestamp)) }))),
    /** Waits until the words that a person sees end with these, without white space. */
    endsWith: words => page.waitForFunction(words => globalThis.measure.picture().words.endsWith(words.replace(/\s+/g, '')), words),
    problems: () => page.evaluate(() => globalThis.interop.problems),
    settled: () => on('settled'),
    close: () => context.close(),
  };
}
