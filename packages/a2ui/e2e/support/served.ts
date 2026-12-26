// A page that arrives with its surfaces drawn: the document of a test, answered here as a server would send it. The
// HTML of each surface comes from `rig.write` (e2e/pages/served.ts), on the page that every test starts with.
import type { Page } from '@playwright/test';
import type { Rig } from '../pages/rig.js';
import { HERE, POLICY } from './page.js';
declare const rig: Rig;

/** The policy of a `forma-server` page, which lets an element have a style attribute. */
export const SERVER_POLICY = `${POLICY}; style-src-attr 'unsafe-inline'`;

export interface Arrival {
  /** What stands in the body: by default one `<main>` with the surfaces. `{surfaces}` is where they go. */
  readonly body?: string;
  /** False for a document whose script is still on its way: `start` brings it. */
  readonly script?: boolean;
  readonly policy?: string;
  readonly lang?: string;
}

/** The HTML that a server sends for each of these paints, in order. Call it on the page that the test starts with. */
export const write = (page: Page, paints: readonly (readonly object[])[], drawing: Parameters<Rig['write']>[1] = {}): Promise<string> =>
  page.evaluate(([paints, drawing]) => paints.map(messages => rig.write(messages as Record<string, unknown>[], drawing)).join(''), [paints, drawing] as const);

/** For each page whose script is still on its way: what lets it arrive. */
const held = new WeakMap<Page, () => void>();

/** Goes to a document that holds `surfaces`, as a browser gets it from a server. */
export async function arrive(page: Page, surfaces: string, { body = '<main>{surfaces}</main>', script = true, policy = SERVER_POLICY, lang = 'en' }: Arrival = {}): Promise<void> {
  await page.route(`${HERE}/served`, route => route.fulfill({
    contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': policy },
    body: `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>A2UI</title><body>${body.replace('{surfaces}', () => surfaces)}<script type="module" src="/served.js"></script>`,
  }));
  // The script of the page that every test starts with, when the test lets it through.
  await page.route(`${HERE}/served.js`, async route => {
    if (!script) await new Promise<void>(release => { held.set(page, release); });
    await route.fallback({ url: `${HERE}/page.js` });
  });
  // The document is there before its script is: a module does not hold the parser.
  await page.goto(`${HERE}/served`, { waitUntil: 'commit' });
  await page.waitForSelector('body > :last-child', { state: 'attached' });
  if (script) await page.waitForFunction(() => 'rig' in globalThis);
}

/** Lets the script of a document arrive that came without it. */
export async function start(page: Page): Promise<void> {
  held.get(page)?.();
  await page.waitForFunction(() => 'rig' in globalThis);
}
