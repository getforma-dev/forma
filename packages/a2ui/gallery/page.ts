// The gallery: every component of the Basic Catalog in each of its states, and whole surfaces, each with the messages
// that made it and the data it holds. What it shows is gallery.json. Nothing here is in the published package.
import type { Interrupt } from '@getforma/ag-ui';
import { renderInterrupts } from '../src/approvals.js';
import { loadFormReader } from '../src/approvals/forms.js';
import { basicCatalog, createBasicCatalog, plainText } from '../src/basic.js';
import { MessageProcessor, renderStatuses, renderSurfaces, type A2uiReport, type UserAction } from '../src/index.js';

interface Entry {
  id: string;
  group: 'components' | 'surfaces' | 'renderer' | 'upstream';
  page: string;
  state: string;
  name: string;
  direction?: 'rtl';
  opened?: boolean;
  filter?: string;
  ended?: boolean;
  statuses?: ReturnType<Parameters<typeof renderStatuses>[0]>;
  questions?: Interrupt[];
  messages: Record<string, unknown>[];
}

/** One entry on the page. A browser test reads it. */
interface Shown { reports: A2uiReport[]; actions: UserAction[]; host: HTMLElement; send(message: Record<string, unknown>): void }

const SETTINGS = {
  theme: ['page', 'light', 'dark'],
  dir: ['ltr', 'rtl'],
  size: ['100', '200'],
  tokens: ['own', 'forma', 'themed'],
  view: ['columns', 'sheet'],
} as const;
type Setting = keyof typeof SETTINGS;
const LABELS: Record<Setting, string> = { theme: 'Theme', dir: 'Direction', size: 'Text size', tokens: 'Page tokens', view: 'View' };
const WORDS: Record<string, string> = {
  page: 'As the page', light: 'Light', dark: 'Dark', ltr: 'Left to right', rtl: 'Right to left', 100: '100 %', 200: '200 %',
  own: 'None', forma: 'A Forma page', themed: 'Themed for A2UI', columns: 'Three columns', sheet: 'Surfaces only',
};

const query = new URLSearchParams(location.search);
const setting = (name: Setting): string => {
  const value = query.get(name);
  return (SETTINGS[name] as readonly string[]).includes(value ?? '') ? value as string : SETTINGS[name][0];
};
/** Text draws its Markdown. `text=plain` shows what a page with `plainText` shows. */
const plain = query.get('text') === 'plain';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

/** The settings are classes of the page, so a switch changes what is drawn without drawing it again. */
function apply(): void {
  const root = document.documentElement;
  // The two classes of the standard. Without one the surfaces have the scheme of the page, which follows the person.
  root.classList.toggle('a2ui-light', setting('theme') === 'light');
  root.classList.toggle('a2ui-dark', setting('theme') === 'dark');
  root.dir = setting('dir');
  for (const name of ['size', 'tokens', 'view'] as const) root.dataset[name] = setting(name);
  for (const button of document.querySelectorAll<HTMLElement>('[data-set]')) {
    const [name, value] = (button.dataset.set as string).split('=') as [Setting, string];
    button.setAttribute('aria-pressed', String(setting(name) === value));
  }
}

function switches(): HTMLElement {
  const bar = el('div', { class: 'g-switches' });
  for (const name of Object.keys(SETTINGS) as Setting[]) {
    const group = el('div', { class: 'g-switch', role: 'group', 'aria-label': LABELS[name] }, el('span', {}, LABELS[name]));
    for (const value of SETTINGS[name]) {
      const button = el('button', { type: 'button', 'data-set': `${name}=${value}` }, WORDS[value] ?? value);
      button.addEventListener('click', () => {
        query.set(name, value);
        history.replaceState(null, '', `?${query}`);
        apply();
      });
      group.append(button);
    }
    bar.append(group);
  }
  return bar;
}

const pageId = (name: string): string => name.replace(/\s+/g, '-').replace(/[A-Z]/g, (letter, at: number) => (at ? '-' : '') + letter.toLowerCase()).replace(/-+/g, '-');

function navigation(entries: Entry[], current: string): HTMLElement {
  const nav = el('nav', { class: 'g-nav', 'aria-label': 'Pages' });
  const titles: Record<Entry['group'], string> = { components: 'Components', surfaces: 'Surfaces', renderer: 'Around the components', upstream: 'From the standard' };
  for (const group of Object.keys(titles) as Entry['group'][]) {
    const pages = [...new Set(entries.filter(entry => entry.group === group).map(entry => entry.page))];
    const list = el('ul');
    for (const page of pages) {
      const to = new URLSearchParams(query);
      to.set('page', pageId(page));
      const link = el('a', { href: `?${to}` }, page);
      if (pageId(page) === current) link.setAttribute('aria-current', 'page');
      list.append(el('li', {}, link));
    }
    nav.append(el('h2', {}, titles[group]), list);
  }
  return nav;
}

const catalog = plain ? createBasicCatalog({ components: { Text: { impl: plainText } } }) : basicCatalog;
const json = (value: unknown): string => JSON.stringify(value, null, 2) ?? '';

/** One entry: its messages, the surface they draw, and what the surface holds and sends. */
function show(entry: Entry, shown: Map<string, Shown>): HTMLElement {
  const host = el('div', { class: 'g-host' });
  // Surfaces that are not there yet, and what the agent asks, have a place of their own under those that are.
  const beside = (entry.statuses ?? entry.questions) && el('div', { class: 'g-host' });
  for (const place of [host, beside]) if (place && entry.direction) Object.assign(place, { dir: entry.direction, lang: 'ar' });
  const sent = el('ol', { class: 'g-sent' }, ...entry.messages.map(message => el('li', {}, el('pre', { class: 'g-code', tabindex: '0' }, json(message)))));
  const data = el('pre', { class: 'g-code', tabindex: '0' });
  const log = el('ol', { class: 'g-log' });
  const position = el('span', { class: 'g-position' });
  let stop = (): void => {};
  let feed = (_message: Record<string, unknown>): void => {};
  let end = (): void => {};
  let step = 0;

  const advance = (count: number): void => {
    for (const message of entry.messages.slice(step, step + count)) feed(message);
    step = Math.min(entry.messages.length, step + count);
    // The run of the entry is over after its last message. Without `ended` it stays open, and more may come.
    if (entry.ended && count > 0 && step === entry.messages.length) end();
    position.textContent = `${step} of ${entry.messages.length}`;
    for (const [index, item] of [...sent.children].entries()) item.classList.toggle('g-waiting', index >= step);
  };
  /** A new processor and an empty place, with so many messages applied. */
  const begin = (count: number): void => {
    stop();
    log.replaceChildren();
    data.textContent = '{}';
    const reports: A2uiReport[] = [], actions: UserAction[] = [];
    const processor = new MessageProcessor({ catalogs: [catalog], locale: 'en-US', timeZone: 'UTC' });
    const note = (kind: string, value: unknown): void => { log.append(el('li', {}, el('b', {}, kind), el('pre', { class: 'g-code' }, json(value)))); };
    processor.onReport(report => { reports.push(report); note(report.code, { level: report.level, message: report.message, componentId: report.componentId }); });
    processor.onAction(action => { actions.push(action); note('action', action); });
    processor.onSurfaceCreated(surface => {
      const watch = surface.dataModel.subscribe('', value => { data.textContent = json(value); });
      data.textContent = json(watch.value);
    });
    const views = renderSurfaces(processor, host, { label: 'Assistant' });
    const statuses = beside && entry.statuses && renderStatuses(() => entry.statuses ?? [], beside);
    // Nobody hears the answer, as on a page that has lost its connection.
    const questions = (entry.questions ?? []).map(question => ({ ...question, expired: false }));
    const forms = beside && entry.questions && renderInterrupts(() => questions, beside, { catalog, label: 'Assistant', answer: async entries => { note('answer', entries); return undefined; } });
    stop = () => { statuses?.(); forms?.(); views.dispose(); };
    feed = message => processor.processMessages([message]);
    end = () => processor.complete();
    shown.set(entry.id, { reports, actions, host, send: feed });
    step = 0;
    advance(count);
  };

  const again = el('button', { type: 'button' }, 'Start again');
  const next = el('button', { type: 'button' }, 'Next message');
  again.addEventListener('click', () => begin(0));
  next.addEventListener('click', () => advance(1));
  begin(entry.messages.length);
  // The dialog of an entry that is shown open. The press is the gallery's, as a person's would be.
  if (entry.opened) {
    const trigger = [...host.querySelectorAll<HTMLElement>('.a2ui-modal-trigger')].at(-1);
    (trigger?.querySelector<HTMLElement>('button') ?? trigger)?.click();
  }
  // What a person types over the options of an entry that is shown filtered.
  if (entry.filter !== undefined) {
    const field = host.querySelector<HTMLInputElement>('.a2ui-choice > input');
    if (field) {
      field.value = entry.filter;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  return el('article', { class: 'g-entry', id: entry.id, 'data-state': entry.state },
    el('header', {}, el('h3', {}, entry.name), el('code', {}, entry.id), el('span', { class: 'g-steps' }, position, again, next)),
    el('div', { class: 'g-columns' },
      el('section', { class: 'g-messages', 'aria-label': 'Messages' }, el('h4', {}, 'Messages'), sent),
      el('section', { class: 'g-stage', 'aria-label': 'Surface' }, el('h4', {}, 'Surface'), host, ...(beside ? [beside] : [])),
      el('section', { class: 'g-data', 'aria-label': 'Data and actions' }, el('h4', {}, 'Data model'), data, el('h4', {}, 'Actions and reports'), log)));
}

async function main(): Promise<void> {
  const [{ entries: own }, upstream] = await Promise.all(['/gallery.json', '/upstream.json'].map(async path => (await fetch(path)).json())) as [{ entries: Entry[] }, Entry[]];
  const entries = [...own, ...upstream];
  const current = query.get('page') ?? pageId(entries[0]!.page);
  const here = entries.filter(entry => pageId(entry.page) === current);
  const shown = new Map<string, Shown>();
  // A form stands from the first paint on, so that two pictures of it are the same.
  if (here.some(({ questions }) => questions)) await loadFormReader();

  const main = el('main', { class: 'g-main' }, el('h2', {}, here[0]?.page ?? 'No such page'), el('p', { class: 'g-count' }, `${here.length} ${here.length === 1 ? 'entry' : 'entries'}`));
  document.body.append(
    el('header', { class: 'g-top' }, el('h1', {}, 'A2UI gallery'), el('p', {}, 'The Basic Catalog, drawn by @getforma/a2ui'), switches()),
    navigation(entries, current), main);
  apply();
  for (const entry of here) main.append(show(entry, shown));
  // An opened dialog takes the focus, and the page would follow it down.
  if (!location.hash) scrollTo(0, 0);
  Object.assign(globalThis, { gallery: { entries, shown } });
  document.documentElement.dataset.ready = '';
}

void main();
