// The page's half of gate G5 (e2e/server-parity.spec.ts): what arrived, what the page describes for it, what taking it
// over wrote, and what stands there afterwards. All of it as plain data, so that a test compares it and prints it.
import { MessageProcessor, renderSurfaces, type Catalog, type MountOptions, type ProcessorOptions } from '../../src/index.js';
import type { ComponentImplementation } from '../../src/renderer/types.js';
import { clean, type Plain } from './plain.js';
import { served, type Drawing } from './served.js';

type Body = Record<string, unknown>;
export interface Surface { readonly id: string; readonly messages: readonly Body[] }

/** One thing that was done to the page. */
export interface Write {
  /** The component it was done in, or nothing for the frame. */
  readonly component?: string;
  readonly tag: string;
  readonly class: string;
  /** An attribute or a text that was written, or a node that is new, gone, or in another place. */
  readonly kind: 'attribute' | 'text' | 'made' | 'removed' | 'moved';
  /** Of the attribute, or of the node. */
  readonly name: string;
  readonly from: string | null;
  readonly to: string | null;
}

export interface Taken { readonly refusal?: string | undefined; readonly nodes: number; readonly writes: readonly Write[] }

const FRAME = 'main > section[data-a2ui-surface]';
const frames = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(FRAME)];
const idOf = (frame: Element): string => frame.getAttribute('data-a2ui-surface') ?? '';
const everyNode = (node: Node): Node[] => [node, ...[...node.childNodes].flatMap(everyNode)];

/** A tree of the document. A mark has the number 0: core goes by its kind and its place. */
function plain(nodes: Iterable<Node>): Plain[] {
  return [...nodes].map(node => {
    if (node instanceof Comment) return { mark: node.data.replace(/\d+$/, '0') };
    if (node instanceof Text) return node.data;
    const element = node as Element;
    return { tag: element.localName, attributes: Object.fromEntries([...element.attributes].map(({ name, value }) => [name.toLowerCase(), value])), children: plain(element.childNodes) };
  });
}

/** What a person sees in a field and what a dialog is, which stands in no attribute, as the name of one. */
const stateOf = (element: Element): Record<string, string> => Object.fromEntries((element instanceof HTMLDialogElement ? ['open'] : element.matches('input, textarea, select') ? ['value', 'checked', 'indeterminate', 'disabled'] : [])
  .filter(name => name in element).map(name => [`.${name}`, clean((element as unknown as Body)[name])]));

/**
 * What stands on the page, whoever drew it: without the comments and the keys, which only a server's tree has, without
 * the line that says that something is new, which comes a second later, and with one text where two stand side by side.
 * Each element has its place in the frame and its size, in whole pixels.
 */
function shown(nodes: Iterable<Node>, from?: DOMRect): Plain[] {
  const parts: Plain[] = [];
  for (const node of nodes) {
    if (node instanceof Text) {
      // Not `data`, which an empty text of `./adopt` overrides.
      const text = clean(node.nodeValue);
      const last = parts.at(-1);
      if (typeof last === 'string') parts[parts.length - 1] = last + text;
      else if (text !== '') parts.push(text);
    } else if (node instanceof Element && !node.matches('script, .a2ui-surface-news')) {
      const attributes = Object.fromEntries([...node.attributes].filter(({ name }) => name !== 'data-forma-key').map(({ name, value }) => [name.toLowerCase(), clean(value)]));
      const place = node.getBoundingClientRect();
      const { x, y } = from ?? place;
      const isSeen = place.width + place.height > 0;
      parts.push({ tag: node.localName, attributes: { ...attributes, ...stateOf(node), '.place': isSeen ? [place.x - x, place.y - y, place.width, place.height].map(Math.round).join(' ') : 'none' }, children: shown(node.childNodes, from ?? place) });
    }
  }
  return parts;
}

/** Whether a picture, a film or a sound is still on its way, but for those that never arrive. */
const areComing = (around: ParentNode): boolean => [...around.querySelectorAll<HTMLImageElement | HTMLMediaElement>(':is(img, video, audio)[src]:not([src*="/slow-"])')]
  .some(media => (media instanceof HTMLImageElement ? !media.complete : media.readyState === 0 && media.error === null));

/** The faults that can be put into what stands on the page. Each says whether the element has room for it. */
const SPOIL: Readonly<Record<string, (element: Element) => boolean>> = {
  'an attribute more': element => { element.setAttribute('data-more', '1'); return true; },
  'an attribute less': element => { const has = element.hasAttribute('class'); element.removeAttribute('class'); return has; },
  'another attribute': element => { const has = element.hasAttribute('class'); if (has) element.setAttribute('class', 'other'); return has; },
  'another text': element => { const text = [...element.childNodes].find(node => node instanceof Text && node.data.trim() !== ''); if (text) text.nodeValue += 'x'; return text !== undefined; },
  'a node more': element => { element.after(element.cloneNode(true)); return true; },
  'a node less': element => { element.remove(); return true; },
  'another node in its place': element => { element.replaceWith(element.cloneNode(true)); return true; },
  'another order': element => { const next = element.nextElementSibling; if (next === null || next.isEqualNode(element)) return false; next.after(element); return true; },
  'another value in a field': element => { const is = element instanceof HTMLInputElement && element.type === 'text'; if (is) element.value += 'x'; return is; },
};

/** Writes down what is done to the page from now on, for each frame that is on it. */
function watch() {
  const before = new Map(frames().map(frame => [frame, new Set(everyNode(frame))] as const));
  const known = new Set([...before.values()].flatMap(nodes => [...nodes]));
  /** Where a node stood that has left. */
  const parents = new Map<Node, Node>();
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true });
  return (): Map<HTMLElement, Write[]> => {
    const found = new Map([...before.keys()].map(frame => [frame, [] as Write[]]));
    const say = (node: Node, write: Pick<Write, 'kind' | 'name' | 'from' | 'to'>): void => {
      let around: Node | null = node;
      while (around && !(around instanceof Element && around.matches(FRAME))) around = around.parentNode ?? parents.get(around) ?? null;
      const element = node instanceof Element ? node : node.parentElement ?? (parents.get(node) as Element | undefined);
      const component = element?.closest('[data-a2ui-id]')?.getAttribute('data-a2ui-id');
      const into = found.get(around as HTMLElement) ?? [...found.values()][0];
      into?.push({ ...(typeof component === 'string' && { component }), tag: element?.localName ?? '', class: element?.getAttribute('class') ?? '', ...write });
    };
    const isIn = (node: Node): boolean => node.isConnected;
    const said = new Set<Node>();
    const records = observer.takeRecords();
    for (const record of records) for (const node of record.removedNodes) if (!parents.has(node)) parents.set(node, record.target);
    for (const { type, target, attributeName, oldValue, addedNodes, removedNodes } of records) {
      // What is in a new node came with it.
      if (type !== 'childList' && !known.has(target)) continue;
      if (type === 'attributes') say(target, { kind: 'attribute', name: attributeName ?? '', from: oldValue, to: (target as Element).getAttribute(attributeName ?? '') });
      else if (type === 'characterData') say(target, { kind: 'text', name: '#text', from: oldValue, to: target.nodeValue });
      else for (const node of [...addedNodes, ...removedNodes]) {
        if (said.has(node) || (!known.has(node) && !isIn(node))) continue;
        said.add(node);
        const kind = !known.has(node) ? 'made' : isIn(node) ? 'moved' : 'removed';
        say(node, { kind, name: node instanceof Element ? node.localName : node.nodeName, from: null, to: node instanceof Element ? null : node.nodeValue });
      }
    }
    observer.disconnect();
    return found;
  };
}

export function parity(catalogs: readonly Catalog<ComponentImplementation>[], counter: (host: Node) => () => unknown) {
  const { describe, take } = served(catalogs, {}, counter);
  /** The page that `adopt` took over and keeps. */
  let kept: ReturnType<typeof take> | undefined;
  return {
    /** Takes over what arrived, and keeps the page for what comes next. For each surface, why it was drawn anew, if it was. */
    adopt(settings: Partial<ProcessorOptions<ComponentImplementation>>): (string | undefined)[] {
      kept = take(undefined, undefined, settings);
      return kept.served.map(({ refusal }) => refusal);
    },
    /** What the presses of a person asked for since `adopt`. */
    raised: (): { name: string; context: unknown }[] => (kept?.actions ?? []).map(({ name, context }) => ({ name, context })),
    /** What an application answers with, to the page that `adopt` took over. */
    answer: (...messages: Body[]): void => kept?.send(...messages),

    /** What the parser made of the content of each surface that arrived, and the paint that came beside it. */
    arrived: (): (readonly [string, { tree: Plain[]; paint: Body[] }])[] => frames().map(frame => {
      const block = frame.querySelector(':scope > script[type="application/json"]')?.textContent ?? '{}';
      return [idOf(frame), { tree: plain(frame.children[1]?.childNodes ?? []), paint: (JSON.parse(block) as { messages?: Body[] }).messages ?? [] }] as const;
    }),

    /** What the page describes for each of these while it takes a server's drawing over, or why it draws none. */
    described: (surfaces: readonly Surface[], drawing: Drawing) => surfaces.map(({ id, messages }): readonly [string, Plain[] | string] => {
      try {
        return [id, describe(messages, drawing, true).tree];
      } catch (error) {
        return [id, String(error)];
      }
    }),

    /** Takes over what arrived, and says what that did to each. `also` runs meanwhile: a test puts a fault there. */
    take(settings: Partial<ProcessorOptions<ComponentImplementation>>, options?: Omit<MountOptions, 'idPrefix'>, also?: () => void): readonly (readonly [string, Taken])[] {
      const counts = new Map(frames().map(frame => [frame, everyNode(frame).length]));
      const ids = new Map(frames().map(frame => [frame, idOf(frame)]));
      const done = watch();
      const { served } = take(undefined, options, settings);
      also?.();
      return [...done()].map(([frame, writes]) => {
        const id = ids.get(frame) ?? '';
        return [id, { refusal: served.find(({ surfaceId }) => surfaceId === id)?.refusal, nodes: counts.get(frame) ?? 0, writes }] as const;
      });
    },

    kinds: Object.keys(SPOIL),
    /** Puts one fault into a surface that stands on the page, at the first element from the `at`th on that has room for it. */
    spoil(id: string, kind: string, at = 0): boolean {
      const elements = [...frames().find(frame => idOf(frame) === id)?.children[1]?.querySelectorAll('*') ?? []];
      return elements.slice(at).some(element => SPOIL[kind]?.(element) === true);
    },

    /**
     * How much of the window moves when the page takes over the only surface in `host`, by the browser's own count. It
     * is drawn and painted before, and its pictures are there.
     */
    async shift(host: Element, settings: Partial<ProcessorOptions<ComponentImplementation>>): Promise<number> {
      const frame = (): Promise<unknown> => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
      const end = performance.now() + 5_000;
      while (performance.now() < end && areComing(host)) await frame();
      await frame();
      await frame();
      let moved = 0;
      const observer = new PerformanceObserver(list => { for (const entry of list.getEntries()) moved += (entry as PerformanceEntry & { value: number }).value; });
      observer.observe({ type: 'layout-shift' });
      take(host, undefined, settings);
      for (let at = 0; at < 3; at += 1) await frame();
      for (const entry of observer.takeRecords()) moved += (entry as PerformanceEntry & { value: number }).value;
      observer.disconnect();
      return moved;
    },

    /** Draws these in a page that has nothing of them. */
    mount(surfaces: readonly Surface[], settings: Partial<ProcessorOptions<ComponentImplementation>>, options?: MountOptions): void {
      const processor = new MessageProcessor<ComponentImplementation>({ catalogs, ...settings });
      renderSurfaces(processor, document.querySelector('main') as Element, options);
      for (const { messages } of surfaces) processor.processMessages(messages);
    },

    /** What a person finds on the page now, for each surface with its frame. */
    shown: (): (readonly [string, Plain[]])[] => frames().map(frame => [idOf(frame), shown([frame])] as const),

    /**
     * Waits until nothing happens on the page any more: each icon has its drawing, the browser knows of each picture and
     * each player whether it is there, but for those that never arrive, and nothing was written for a moment.
     */
    async settled(): Promise<void> {
      const isWaiting = (): boolean => [...document.querySelectorAll('.a2ui-icon[data-name]')].some(icon => ![...icon.querySelectorAll('path')].some(path => path.getAttribute('d')))
        || areComing(document) || [...document.querySelectorAll('[data-state=loading]')].some(media => !/\/slow-/.test((media.querySelector('audio, video') ?? media).getAttribute('src') ?? ''));
      let last = performance.now();
      const observer = new MutationObserver(() => { last = performance.now(); });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      // Far more than it takes. A busy machine needed over ten seconds once.
      const end = last + 60_000;
      while (performance.now() < end && (isWaiting() || performance.now() - last < 60)) await new Promise(resolve => setTimeout(resolve, 20));
      observer.disconnect();
      if (isWaiting()) throw new Error('Something on the page never arrived.');
    },
  };
}
