// What the tabs are built from: elements, a list that draws only the rows in sight, and a value as a tree of such rows.
import { formatPointer } from '../engine/pointer.js';

type Child = Node | string | undefined | false;

/** An element with attributes. A text from outside becomes a text node, and never anything else. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Readonly<Record<string, string>> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children.filter(child => child !== undefined && child !== false));
  return element;
}

export function button(label: string, press: () => void): HTMLButtonElement {
  const element = el('button', { type: 'button' }, label);
  element.addEventListener('click', press);
  return element;
}

/** What is said of the row that is chosen. It is written again only when it says something else, so that the focus and a marked text stay. */
export class Side {
  readonly element: HTMLElement;
  #said = '';

  constructor(label: string) {
    this.element = el('div', { class: 'side', role: 'region', 'aria-label': label, tabindex: '0' });
  }

  show(about: unknown, make: () => readonly Child[]): void {
    const now = JSON.stringify(about) ?? '';
    if (now === this.#said) return;
    this.#said = now;
    const root = this.element.getRootNode() as Document | ShadowRoot;
    const { activeElement } = root;
    this.element.replaceChildren(...make().filter(child => child !== undefined && child !== false));
    if (activeElement instanceof HTMLElement && activeElement !== root.activeElement && this.element.contains(activeElement)) activeElement.focus({ preventScroll: true });
  }

  none(text: string): void {
    this.show(text, () => [el('p', { class: 'none' }, text)]);
  }
}

/** Names and values, one under the other. What has no value is left out. */
export const table = (rows: readonly (readonly [name: string, value: string | undefined])[]): HTMLElement =>
  el('dl', { class: 'table' }, ...rows.flatMap(([name, value]) => (value === undefined || value === '' ? [] : [el('dt', {}, name), el('dd', {}, cut(value, 2_000))])));

/** The start of a text, and how much more there is. */
export const cut = (text: string, most = 200): string => (text.length > most ? `${text.slice(0, most)}… (${(text.length - most).toLocaleString('en')} more characters)` : text);

export const counted = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
export const duration = (ms: number): string => (ms < 1_000 ? `${ms.toFixed(1)} ms` : `${(ms / 1_000).toFixed(2)} s`);
const encoder = new TextEncoder();
export const size = (text: string): string => `${encoder.encode(text).length.toLocaleString('en')} B`;

export interface Row {
  readonly cells: readonly string[];
  /** Levels below the first one, in a tree. */
  readonly level?: number;
  /** Whether what is below it is shown. Absent where nothing is. */
  readonly isOpen?: boolean;
  /** How the row looks, beside what its words say. */
  readonly mark?: 'bad' | 'quiet';
}

/** The rows of a list. `at` is asked only for those in sight. An id stays the row's own when others come or go before it. */
export interface Rows {
  readonly count: number;
  at(index: number): Row;
  id(index: number): string;
  /** Where the row of an id is, or -1. */
  find(id: string): number;
}

/** Rows of a list that is short, or made already. */
export const rowsOf = <T>(items: readonly T[], idOf: (item: T) => string, rowOf: (item: T) => Row): Rows => ({
  count: items.length, at: index => rowOf(items[index] as T), id: index => idOf(items[index] as T), find: id => items.findIndex(item => idOf(item) === id),
});

const ROW = 24;
/** Rows that are drawn above and below those in sight. */
const SPARE = 8;

/** `label` is also what the ids of the rows are made of, so each list of a panel has its own. */
export interface ListOptions { readonly label: string; readonly isTree?: boolean; choose?(id: string): void; toggle?(id: string, isOpen: boolean): void }

/** A row on the page, with what it was made from. */
interface DrawnRow { readonly from: string; readonly element: HTMLElement }

export class List {
  readonly element: HTMLElement;
  /** The id of the row that is chosen. */
  chosen: string | undefined;
  #rows: Rows = rowsOf([], String, () => ({ cells: [] }));
  readonly #room = el('div', { class: 'room', role: 'presentation' });
  readonly #none = el('p', { class: 'none', hidden: '' });
  readonly #options: ListOptions;
  #drawn = new Map<string, DrawnRow>();

  constructor(options: ListOptions) {
    this.#options = options;
    const { label, isTree = false } = options;
    this.element = el('div', { class: 'list', role: isTree ? 'tree' : 'listbox', tabindex: '0', 'aria-label': label }, this.#room, this.#none);
    this.element.addEventListener('scroll', () => this.#draw());
    this.element.addEventListener('keydown', event => this.#key(event));
    this.#room.addEventListener('click', ({ target }) => {
      const index = Number((target as Element).closest<HTMLElement>('.row')?.dataset.index ?? -1);
      if (index < 0) return;
      const { isOpen } = this.#rows.at(index);
      if (isOpen !== undefined) this.#options.toggle?.(this.#rows.id(index), !isOpen);
      this.choose(this.#rows.id(index));
    });
  }

  /** Shows these rows. A list whose end is in sight stays at its end. */
  show(rows: Rows, none = ''): void {
    const { element } = this;
    const isAtEnd = this.#rows.count > 0 && element.scrollTop + element.clientHeight >= element.scrollHeight - ROW;
    this.#rows = rows;
    this.#room.style.blockSize = `${rows.count * ROW}px`;
    // A list without rows would be one that is broken, for a screen reader.
    element.setAttribute('role', rows.count === 0 ? 'group' : this.#options.isTree ? 'tree' : 'listbox');
    this.#none.hidden = rows.count > 0 || none === '';
    this.#none.textContent = none;
    if (isAtEnd && element.scrollTop > 0) element.scrollTop = element.scrollHeight;
    this.#draw();
  }

  choose(id: string): void {
    this.chosen = id;
    const index = this.#rows.find(id);
    if (index >= 0) this.#reveal(index);
    this.#draw();
    this.#options.choose?.(id);
  }

  #reveal(index: number): void {
    const { element } = this;
    const height = element.clientHeight || ROW;
    if (index * ROW < element.scrollTop) element.scrollTop = index * ROW;
    else if ((index + 1) * ROW > element.scrollTop + height) element.scrollTop = (index + 1) * ROW - height;
  }

  #key(event: KeyboardEvent): void {
    const { count } = this.#rows;
    const now = this.chosen === undefined ? -1 : this.#rows.find(this.chosen);
    const page = Math.max(1, Math.floor(this.element.clientHeight / ROW) - 1);
    const to: Record<string, number> = { ArrowDown: now + 1, ArrowUp: Math.max(0, now - 1), PageDown: now + page, PageUp: now - page, Home: 0, End: count - 1 };
    const row = now >= 0 && now < count ? this.#rows.at(now) : undefined;
    const turns = { ArrowRight: true, ArrowLeft: false, Enter: !row?.isOpen, ' ': !row?.isOpen }[event.key];
    if (event.key in to && count > 0) this.choose(this.#rows.id(Math.min(count - 1, Math.max(0, to[event.key] as number))));
    else if (turns !== undefined && row?.isOpen !== undefined && this.chosen !== undefined) this.#options.toggle?.(this.chosen, turns);
    else return;
    event.preventDefault();
  }

  #draw(): void {
    const { count } = this.#rows;
    const { element } = this;
    const first = Math.max(0, Math.floor(element.scrollTop / ROW) - SPARE);
    const last = Math.min(count, Math.ceil((element.scrollTop + (element.clientHeight || 20 * ROW)) / ROW) + SPARE);
    const drawn = new Map<string, DrawnRow>();
    let isSame = true;
    for (let index = first; index < last; index += 1) {
      const id = this.#rows.id(index);
      const row = this.#rows.at(index);
      const from = JSON.stringify([index, count, id === this.chosen, row]);
      const before = this.#drawn.get(id);
      if (before?.from !== from) isSame = false;
      drawn.set(id, before?.from === from ? before : { from, element: this.#row(index, id, row) });
    }
    if (!isSame || drawn.size !== this.#drawn.size) this.#room.replaceChildren(...[...drawn.values()].map(each => each.element));
    this.#drawn = drawn;
    const chosen = this.chosen === undefined ? undefined : drawn.get(this.chosen)?.element;
    if (chosen) element.setAttribute('aria-activedescendant', chosen.id);
    else element.removeAttribute('aria-activedescendant');
  }

  #row(index: number, id: string, { cells, level = 0, isOpen, mark }: Row): HTMLElement {
    const { label, isTree = false } = this.#options;
    const sign = isOpen === undefined ? '' : isOpen ? '▾ ' : '▸ ';
    const element = el('div', {
      class: 'row', role: isTree ? 'treeitem' : 'option', id: `${label.replace(/\W+/g, '-')}-${index}`, 'data-index': String(index), 'aria-selected': String(id === this.chosen), 'aria-setsize': String(this.#rows.count), 'aria-posinset': String(index + 1),
      ...(isTree && { 'aria-level': String(level + 1) }), ...(isOpen !== undefined && { 'aria-expanded': String(isOpen) }), ...(mark && { 'data-mark': mark }),
    }, ...(isTree ? [el('span', { 'aria-hidden': 'true' }, sign || '  ')] : []), ...cells.map(cell => el('span', {}, cell)));
    // Set here, because a policy for styles may refuse an attribute.
    Object.assign(element.style, { blockSize: `${ROW}px`, insetBlockStart: `${index * ROW}px`, paddingInlineStart: `${8 + Math.min(level, 40) * 14}px` });
    return element;
  }
}

/** Members of one object or list that are shown. */
const MOST_MEMBERS = 1_000;
const PIECE = 160;

interface Branch { readonly path: string; readonly name: string; readonly value: unknown; readonly level: number; readonly isPiece?: boolean }

const isContainer = (value: unknown): value is Readonly<Record<string, unknown>> => value !== null && typeof value === 'object';
const isLong = (value: unknown): value is string => typeof value === 'string' && value.length > PIECE;

/** One line that says what a value is. */
export function preview(value: unknown): string {
  if (value === undefined) return 'nothing';
  if (isLong(value)) return `${JSON.stringify(value.slice(0, PIECE))}… (${counted(value.length, 'character')})`;
  if (Array.isArray(value)) return `[ ${counted(value.length, 'item')} ]`;
  if (!isContainer(value)) return JSON.stringify(value) ?? String(value);
  const names = Object.keys(value);
  return `{ ${cut(names.slice(0, 6).join(', '), 80)}${names.length > 6 ? ', …' : ''} }`;
}

/** A value as a tree that opens where a person looks. */
export class Tree {
  readonly list: List;
  #value: unknown;
  /** Which value it is: another one starts closed again. */
  #about: unknown;
  #open = new Set<string>(['']);
  #branches: Branch[] = [];

  constructor(label: string, choose?: (path: string) => void) {
    this.list = new List({
      label, isTree: true, ...(choose && { choose }),
      toggle: (path, isOpen) => {
        if (isOpen) this.#open.add(path);
        else this.#open.delete(path);
        this.#show();
      },
    });
  }

  show(value: unknown, about: unknown, open: readonly string[] = []): this {
    if (about !== this.#about) this.#open = new Set(['', ...open]);
    [this.#value, this.#about] = [value, about];
    this.#show();
    return this;
  }

  #show(): void {
    const branches: Branch[] = this.#branches = [];
    const add = (branch: Branch): void => {
      branches.push(branch);
      const { value, path, level, isPiece } = branch;
      if (isPiece || !this.#open.has(path)) return;
      const names = isContainer(value) ? Object.keys(value) : [];
      for (const name of names.slice(0, MOST_MEMBERS)) add({ path: path + formatPointer([name]), name, value: (value as Readonly<Record<string, unknown>>)[name], level: level + 1 });
      if (names.length > MOST_MEMBERS) branches.push({ path: `${path}/…`, name: '…', value: `${names.length - MOST_MEMBERS} more are not shown`, level: level + 1, isPiece: true });
      if (isLong(value)) for (let at = 0; at < Math.min(value.length, PIECE * MOST_MEMBERS); at += PIECE) branches.push({ path: `${path}/…${at}`, name: '', value: value.slice(at, at + PIECE), level: level + 1, isPiece: true });
    };
    add({ path: '', name: '', value: this.#value, level: 0 });
    this.list.show(rowsOf(branches, ({ path }) => path, ({ path, name, value, level, isPiece }) => ({
      level, cells: isPiece ? [JSON.stringify(value).slice(1, -1)] : [...(name === '' ? [] : [`${cut(JSON.stringify(name).slice(1, -1), 60)}:`]), preview(value)],
      ...(!isPiece && ((isContainer(value) && Object.keys(value).length > 0) || isLong(value)) && { isOpen: this.#open.has(path) }),
    })));
  }
}
