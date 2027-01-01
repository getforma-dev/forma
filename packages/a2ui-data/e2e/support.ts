// A page for a browser test of the catalog: the gallery, or what a server drew of its entries. Nothing leaves the test.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test as base, type Page } from '@playwright/test';
// @ts-expect-error The gallery's files are plain modules for Node, without types.
import { fileAt, POLICY } from '../gallery/files.mjs';

export const HERE = 'https://gallery.test';
const PACKAGE = resolve(import.meta.dirname, '..');
export interface Entry { readonly id: string; readonly page: string; readonly state: string; readonly direction?: 'rtl'; readonly messages: readonly Record<string, unknown>[] }
export const ENTRIES = (JSON.parse(readFileSync(resolve(PACKAGE, 'gallery/gallery.json'), 'utf8')) as { entries: Entry[] }).entries;
export const PAGES = [...new Set(ENTRIES.map(({ page }) => page))];

type File = { readonly type: string; readonly body: string | Buffer; readonly headers?: Record<string, string> } | undefined;
async function answer(page: Page, first?: string, policy = POLICY as string, entries?: readonly Entry[]): Promise<void> {
  await page.route('**/*', async route => {
    const { origin, pathname, protocol } = new URL(route.request().url());
    if (protocol === 'blob:') return route.continue();
    if (origin !== HERE) return route.fulfill({ status: 404, body: '' });
    if (pathname === '/' && first !== undefined) return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': policy }, body: first });
    if (pathname === '/gallery.json' && entries) return route.fulfill({ json: { entries } });
    const file = await fileAt(pathname) as File;
    return file === undefined ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: file.type, body: file.body, headers: file.headers ?? {} });
  });
}

/** Opens the gallery with these settings, and waits until every surface of it is drawn. What goes wrong on the page is in `problems`. `entries` stand in place of the gallery's own. */
export async function openGallery(page: Page, problems: string[], settings = '', entries?: readonly Entry[]): Promise<void> {
  page.on('pageerror', error => problems.push(`uncaught: ${error.message}`));
  // Firefox says now and then of the host of a test that it takes it for a tracker. That is no problem of the page.
  page.on('console', message => { if ((message.type() === 'error' || message.type() === 'warning') && !/has been classified as a bounce tracker\./.test(message.text())) problems.push(`console: ${message.text()}`); });
  await answer(page, undefined, undefined, entries);
  await page.goto(`${HERE}/?${settings}`);
  await page.waitForSelector('html[data-ready]');
}

/** Opens a page that holds only what a server wrote, with the two stylesheets, and no script. `policy` is the page's, in place of the gallery's. */
export async function openServed(page: Page, html: string, policy?: string): Promise<void> {
  await answer(page, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Served</title><link rel="stylesheet" href="/basic.css"><link rel="stylesheet" href="/data.css"><link rel="stylesheet" href="/gallery.css"><body><main>${html}</main>`, policy);
  await page.goto(HERE);
}

/** A test that fails when the page says that something is wrong. */
export const test = base.extend<{ problems: string[] }>({
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    base.expect(problems).toEqual([]);
  },
});
export { expect } from '@playwright/test';

/** The text of each row of a table as a person sees it: what the stylesheet hides is not in it, and what it adds is. */
export const rowsOf = (page: Page, entry: string): Promise<string[][]> => page.locator(`#${entry} table, [data-a2ui-surface="${entry}"] table`).evaluate(table => {
  const seen = (cell: Element): string => {
    const before = getComputedStyle(cell, '::before').content;
    const mark = /^"([^"]*)"/.exec(before)?.[1] ?? '';
    return mark + (cell as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
  };
  return [...table.querySelectorAll('tr')].map(row => [...row.children].map(seen));
});
