// The gallery in a browser test: its page, answered here from gallery/files.mjs, under the policy that file names.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
// @ts-expect-error The gallery's files are plain modules for Node, without types.
import { fileAt } from '../../gallery/files.mjs';
import { isOwnWordForMissingMedia } from './engine.js';

export const GALLERY = 'https://gallery.test';

/** The classes of the 18 components, by the name of the component's page. */
export const COMPONENTS = {
  Text: 'a2ui-text', Image: 'a2ui-image', Icon: 'a2ui-icon', Video: 'a2ui-video', AudioPlayer: 'a2ui-audio-player', Row: 'a2ui-row', Column: 'a2ui-column',
  List: 'a2ui-list', Card: 'a2ui-card', Tabs: 'a2ui-tabs', Modal: 'a2ui-modal', Divider: 'a2ui-divider', Button: 'a2ui-button', TextField: 'a2ui-text-field',
  CheckBox: 'a2ui-checkbox', ChoicePicker: 'a2ui-choice', Slider: 'a2ui-slider', DateTimeInput: 'a2ui-date-time-input',
} as const;
export const SURFACES = ['Form', 'Results', 'Dashboard', 'Booking', 'Approval'] as const;
/** What the renderer adds around the components: what an agent says of them, a surface that arrives, one that is not there, and what an agent asks. */
export const RENDERER = ['Accessibility', 'Arriving', 'Status', 'Question'] as const;

export interface Entry { id: string; group: string; page: string; state: string; name: string; direction?: string; opened?: boolean; filter?: string; ended?: boolean; statuses?: object[]; questions?: object[] }
/** Every entry of the gallery's own file, in its order. */
export const ENTRIES = (JSON.parse(readFileSync(resolve(import.meta.dirname, '../../gallery/gallery.json'), 'utf8')) as { entries: Entry[] }).entries;

/** `TextField` is the page `text-field`. */
export const pageOf = (name: string): string => name.replace(/[A-Z]/g, (letter, at: number) => (at ? '-' : '') + letter.toLowerCase());

export interface Opened {
  /** What went wrong on the page: an error, a warning, or something that the policy refused. */
  problems: string[];
}

/**
 * Opens a page of the gallery, with settings such as `theme=dark&dir=rtl`, and waits until it is drawn. `answer` may
 * take a path first, for a test that serves something of its own.
 */
export async function openGallery(page: Page, name: string, settings = '', answer?: (pathname: string) => { type: string; body: string; headers?: Record<string, string> } | undefined): Promise<Opened> {
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(`uncaught: ${error.message}`));
  // A file that is meant to be missing is said by the browser, and is no problem of the page.
  page.on('console', message => { if ((message.type() === 'error' || message.type() === 'warning') && !/the server responded with a status of 404/.test(message.text()) && !isOwnWordForMissingMedia(message.text())) problems.push(`console: ${message.text()}`); });
  await page.context().route('**/*', async route => {
    const { origin, pathname, protocol } = new URL(route.request().url());
    // WebKit asks the test for the signs on its own player, which it holds as blobs of the page.
    if (protocol === 'blob:') return route.continue();
    if (origin !== GALLERY) return route.abort();
    const file = answer?.(pathname) ?? await fileAt(pathname);
    // Media that never arrives.
    if (file === 'never') return;
    if (file === undefined) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: file.type, headers: file.headers ?? {}, body: file.body });
  });
  await page.addInitScript(() => {
    const refused: string[] = [];
    document.addEventListener('securitypolicyviolation', event => refused.push(`${event.violatedDirective} ${event.blockedURI}`));
    Object.assign(globalThis, { refused });
  });
  await page.goto(`${GALLERY}/?page=${name}${settings && `&${settings}`}`);
  await page.waitForSelector('html[data-ready]');
  return { problems };
}

/**
 * Waits until everything that is on its way has arrived, but for what is meant never to: the icons, the pictures, the
 * players, and the number of options that a filter leaves, which comes a moment after the page typed.
 */
export const arrived = (page: Page): Promise<unknown> => page.waitForFunction(() =>
  [...document.querySelectorAll('.a2ui-icon')].every(icon => [...icon.querySelectorAll('path')].some(path => path.getAttribute('d')))
  && [...document.querySelectorAll<HTMLElement>('.a2ui-surface [data-state=loading]')].every(media => /slow-/.test((media.querySelector('audio, video') ?? media).getAttribute('src') ?? ''))
  && [...document.querySelectorAll<HTMLInputElement>('.a2ui-choice > input')].every(field => field.value === '' || field.parentElement!.querySelector('.a2ui-count')!.textContent !== ''));

/** Draws other components in place of those of an entry, as an agent would. */
export const send = (page: Page, surfaceId: string, components: object[]): Promise<void> => page.evaluate(({ surfaceId, components }) =>
  (globalThis as unknown as { gallery: { shown: Map<string, { send(message: object): void }> } }).gallery.shown.get(surfaceId)!.send({ version: '1.0', updateComponents: { surfaceId, components } }), { surfaceId, components });

/** What the policy refused on the page, as `directive address`. */
export const refused = (page: Page): Promise<string[]> => page.evaluate(() => (globalThis as unknown as { refused: string[] }).refused);

/** The reports of every entry on the page, as `entry: CODE component`. */
export const reports = (page: Page): Promise<string[]> => page.evaluate(() => {
  const { shown } = (globalThis as unknown as { gallery: { shown: Map<string, { reports: { code: string; componentId?: string }[] }> } }).gallery;
  return [...shown].flatMap(([id, { reports }]) => reports.map(({ code, componentId }) => `${id}: ${code} ${componentId ?? ''}`));
});

/**
 * Runs in the page. Every piece of text in a surface or in the status beside surfaces, an icon, a field's own text, its
 * placeholder and its edge (named `... edge`), each with the contrast between its colour and what is behind it, as WCAG
 * counts it. Colours are read as the browser paints them, on a canvas, so a mix or a transparent one is what a person
 * sees. What is behind an open dialog is left out: it is dimmed on purpose. What an agent hid is not: a person reads it.
 */
export function contrasts(): { what: string; ratio: number }[] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  const paint = (colors: string[]): [number, number, number] => {
    pen.clearRect(0, 0, 1, 1);
    for (const color of colors) { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); }
    const [r, g, b] = pen.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!];
  };
  const light = (channels: [number, number, number]): number => {
    const [r, g, b] = channels.map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  /** The backgrounds behind an element, from the page's own down to its own. */
  const behind = (element: Element): string[] => {
    const colors: string[] = [];
    for (let at: Element | null = element; at; at = at.parentElement) colors.unshift(getComputedStyle(at).backgroundColor);
    // The gallery's own page has a background that lets nothing through, so what is under it does not matter.
    return ['#fff', ...colors];
  };
  const ratio = (element: Element, color: string): number => {
    const back = behind(element);
    const [a, b] = [light(paint([...back, color])), light(paint(back))];
    return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
  };
  const found: { what: string; ratio: number }[] = [];
  const name = (element: Element): string => `${element.closest('.g-entry')?.id} ${element.tagName.toLowerCase()}.${element.className} "${(element.textContent ?? '').trim().slice(0, 24)}"`;
  for (const surface of document.querySelectorAll('.a2ui-surface, .a2ui-status')) {
    for (const element of surface.querySelectorAll('*')) {
      if (element.closest('[inert]:not([aria-hidden=true])') || element.closest('svg') && element.tagName !== 'svg') continue;
      const { width, height } = element.getBoundingClientRect();
      if (width === 0 || height === 0) continue;
      const style = getComputedStyle(element);
      if ([...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && (node.nodeValue ?? '').trim() !== '')) found.push({ what: name(element), ratio: ratio(element, style.color) });
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        // A box, a circle and a slider show no text, and the colour that a browser gives them for it is its own affair.
        if (['checkbox', 'radio', 'range'].includes(element.type)) continue;
        found.push({ what: `${name(element)} value`, ratio: ratio(element, style.color) });
        // The edge of a field against what the field stands on.
        found.push({ what: `${name(element)} edge`, ratio: ratio(element.parentElement!, style.borderTopColor) });
        if (element.placeholder) found.push({ what: `${name(element)} placeholder`, ratio: ratio(element, getComputedStyle(element, '::placeholder').color) });
      }
      if (element.tagName === 'svg') found.push({ what: `${name(element)} icon`, ratio: ratio(element, style.color) });
    }
  }
  return found;
}
