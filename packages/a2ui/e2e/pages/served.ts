// What a server sends for a surface, and the page's part of taking it over. Until `forma-a2ui` writes the first
// (FORMA-510), it is made here from what the kernel's tree describes while core takes nodes over for it: the elements,
// the marks of docs/parity-rules.md and the keys, in the frame and with the block of docs/design/agent-ui/SSR.md sections
// 2 and 4.1. So it holds nothing that only a page writes: no handler, and nothing that a `ref` or an effect does.
// What an agent says with `@accessibility` is not in it either: a server writes that, and here the page does when it
// has taken over.
import { createRoot, h, hydrateIsland } from '@getforma/core';
import { hydrateSurfaces } from '../../src/adopt.js';
import { MessageProcessor, type A2uiReport, type Catalog, type MountOptions, type ProcessorOptions, type UserAction } from '../../src/index.js';
import { isObject } from '../../src/engine/json.js';
import { createView, drawRoot } from '../../src/renderer/kernel.js';
import type { ComponentImplementation } from '../../src/renderer/types.js';

type Body = Record<string, unknown>;

/** The functions of the Basic Catalog that a server works out itself (SSR.md section 3). The others wait for the page. */
export const COMPUTED = ['required', 'length', 'numeric', 'email', 'and', 'or', 'not', 'formatString', 'regex'];

const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

/** What a server draws with. */
export interface Drawing {
  readonly locale?: string;
  readonly timeZone?: string;
  readonly mediaOrigins?: readonly string[];
  readonly label?: string;
  /** Members of the block, in place of what the server would write: `v`, `computed`, `messageId`, `shows`, or another setting. */
  readonly block?: Body;
}

/** What a mark is called that a server writes around a part of a tree. Its number is 0 everywhere: core goes by kind and place. */
const [LIST, SHOW, TEXT] = ['f:l0', 'f:s0', 'f:t0'];
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** The attributes that are there or not (`BOOLEAN_ATTRS` of core). */
const BOOLEAN = new Set(['disabled', 'checked', 'readonly', 'required', 'autofocus', 'autoplay', 'controls', 'default', 'defer', 'formnovalidate', 'hidden', 'ismap', 'loop', 'multiple', 'muted', 'nomodule', 'novalidate', 'open', 'playsinline', 'reversed', 'selected', 'async']);
const NAMES: Record<string, string> = { className: 'class', htmlFor: 'for', tabIndex: 'tabindex' };

const mark = (name: string): string => `<!--${name}-->`;
/** Rule 1 of docs/parity-rules.md, and what HTML needs in a text. */
const clean = (value: unknown): string => String(value).replace(/\r\n?/g, '\n').replaceAll('\0', '\ufffd').replaceAll('&', '&amp;');
const asText = (value: unknown): string => clean(value).replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const asAttribute = (value: unknown): string => clean(value).replaceAll('"', '&quot;');
const read = (value: unknown): unknown => (typeof value === 'function' ? (value as () => unknown)() : value);
const isNothing = (value: unknown): boolean => value == null || typeof value === 'boolean';

type Described = { type?: string } & Record<string, unknown>;

/**
 * The HTML of what a tree describes while core takes nodes over for it: what `h`, `createList` and `createShow` give at
 * that time, written as a server writes it. Call it while core describes, because a row of a list is described then.
 * `added` gives the attributes that only a server knows of the item in a row, and `row` is what the root of a row gets.
 */
function htmlOf(value: unknown, added: (item: unknown) => string, row = ''): string {
  if (isNothing(value)) return '';
  if (typeof value === 'string' || typeof value === 'number') return asText(value);
  // A child that is worked out: a part that comes and goes, or a text, which has its place also when it is empty.
  if (typeof value === 'function') {
    const now = (value as () => unknown)();
    return now !== null && typeof now === 'object' ? htmlOf(now, added) : mark(TEXT) + (isNothing(now) || now === '' ? '\u200b' : asText(now)) + mark(`/${TEXT}`);
  }
  if (Array.isArray(value)) return value.map(each => htmlOf(each, added)).join('');
  const described = value as Described;
  if (described.type === 'fragment') return htmlOf(described.children, added);
  if (described.type === 'component') return htmlOf(Reflect.apply(described.component as () => unknown, described.receiver, described.args as unknown[]), added, row);
  if (described.type === 'show') {
    const { condition, whenTrue, whenFalse } = described as unknown as { condition(): unknown; whenTrue(): unknown; whenFalse?(): unknown };
    return mark(SHOW) + htmlOf(condition() ? whenTrue() : whenFalse?.(), added) + mark(`/${SHOW}`);
  }
  if (described.type === 'list') {
    const { items, keyFn, renderFn } = described as unknown as { items(): unknown[]; keyFn(item: unknown): string | number; renderFn(item: unknown, index: () => number): unknown };
    // Each row is one element, with its key.
    return mark(LIST) + items().map((item, index) => htmlOf(renderFn(item, () => index), added, ` data-forma-key="${asAttribute(keyFn(item))}"${added(item)}`)).join('') + mark(`/${LIST}`);
  }
  if (described.type !== 'element') throw new Error(`A server cannot draw this: ${String(value)}`);
  const { tag, props, children } = described as unknown as { tag: string; props: Record<string, unknown> | null; children: unknown[] };
  const written: string[] = [];
  let content: string | undefined;
  for (const [key, given] of Object.entries(props ?? {})) {
    // What the page adds when it runs: handlers and what a `ref` does.
    if (key === 'children' || key === 'ref' || /^on./i.test(key)) continue;
    const now = read(given);
    const name = NAMES[key] ?? key;
    if (key === 'value' && tag === 'textarea') content = isNothing(now) ? '' : asText(now);
    // By the name as it is written: `playsInline` is none of them for core, and says "true".
    else if (BOOLEAN.has(name)) written.push(now ? ` ${name}=""` : '');
    else if (now != null && now !== false) written.push(` ${name}="${asAttribute(now)}"`);
  }
  const open = `<${tag}${written.join('')}${row}>`;
  if (VOID.has(tag)) return open;
  // No mark stands in a text area: there it would be text.
  content ??= tag === 'textarea' ? children.map(child => (isNothing(read(child)) ? '' : asText(read(child)))).join('') : htmlOf(children, added);
  return `${open}${content}</${tag}>`;
}

/** Thrown to end a description: nothing is to be taken over for it. */
const DONE = new Error('described');

/** What the DOM was asked to do: `Counts` of the rig. */
type Counter<C> = (host: Node) => () => C;

const everyNode = (node: Node): Node[] => [node, ...[...node.childNodes].flatMap(everyNode)];

export function served<C>(catalogs: readonly Catalog<ComponentImplementation>[], settings: Partial<ProcessorOptions<ComponentImplementation>>, counter: Counter<C>) {
  /**
   * The HTML of one surface as a server sends it: `messages` is its paint, which makes one surface. A component that
   * the page would not draw at this moment is not in it, a component without a view is an empty box, and a function
   * that is not in `computed` has given nothing.
   */
  function write(messages: readonly Body[], { locale = document.documentElement.lang, timeZone, mediaOrigins = [location.origin], label = 'Assistant', block = {} }: Drawing = {}): string {
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs, ...settings, locale, ...(timeZone !== undefined && { timeZone }) });
    const reports: A2uiReport[] = [];
    processor.onReport(report => reports.push(report));
    processor.processMessages(messages);
    const surface = processor.surfaceIds().map(id => processor.surface(id))[0];
    if (surface === undefined) throw new Error(`These messages make no surface: ${JSON.stringify(reports)}`);
    const all = { v: 1, messages, computed: COMPUTED, locale, ...(timeZone !== undefined && { timeZone }), mediaOrigins, ...block };
    const view = createView(surface, `a2ui-${surface.id}`, { mediaOrigins, label }, () => true);
    view.box = () => h('div', { hidden: true });
    view.computed = new Set(Array.isArray(all.computed) ? (all.computed as string[]).map(name => `${BASIC} ${name}`) : []);
    /** What a server adds to the element of a component: its weight, if that is a number it can write (SSR.md section 2). */
    const added = (item: unknown): string => {
      const weight = isObject(item) && typeof item.componentId === 'string' ? surface.component(item.componentId).property('weight') : undefined;
      return typeof weight === 'number' && /^\d+(\.\d{1,6})?$/.test(String(weight)) ? ` style="flex-grow: ${weight};"` : '';
    };
    let content = '';
    const place = document.createElement('div');
    document.body.append(place);
    try {
      // Core describes the tree as it does to take nodes over, and this ends it before it looks for any.
      createRoot(dispose => {
        try {
          hydrateIsland(() => {
            content = htmlOf(drawRoot(view).node, added);
            throw DONE;
          }, place);
        } finally {
          dispose();
        }
      });
    } catch (error) {
      if (error !== DONE) throw error;
    } finally {
      place.remove();
    }
    const json = JSON.stringify(all).replaceAll('<', '\\u003c');
    return `<section class="a2ui-surface" data-a2ui-surface="${asAttribute(surface.id)}" aria-label="${asAttribute(label)}"><p class="a2ui-surface-label">${asText(label)}</p>`
      + `<div class="a2ui-surface-content" style="contain: layout; overflow: clip; overflow-clip-margin: 4px;">${content}</div><script type="application/json">${json}</script></section>`;
  }

  /**
   * A page that arrived with surfaces: its processor, and what `hydrateSurfaces` made of them. `first` is what the
   * whole document was asked to do meanwhile, and `kept` says how many of the `nodes` that arrived are still on the page.
   * `before` runs when the processor is there and nothing is taken over yet.
   */
  function take(host: Element | ((surfaceId: string) => Element | undefined) = document.querySelector('main')!, options?: Omit<MountOptions, 'idPrefix'>, more: Partial<ProcessorOptions<ComponentImplementation>> = {}, before?: (processor: MessageProcessor<ComponentImplementation>) => void) {
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs, ...settings, ...more });
    const reports: A2uiReport[] = [];
    const actions: UserAction[] = [];
    processor.onReport(report => reports.push(report));
    processor.onAction(action => actions.push(action));
    before?.(processor);
    const arrived = everyNode(document.body);
    const count = counter(document.body);
    const taken = hydrateSurfaces(processor, host, options);
    const first = count();
    return {
      processor, reports, actions, first, count, nodes: arrived.length, ...taken,
      kept: () => arrived.filter(node => node.isConnected).length,
      /** The nodes that arrived and have left the page since, each as a few words. */
      left: () => arrived.filter(node => !node.isConnected).map(node => (node instanceof Element ? `<${node.localName} ${[...node.attributes].map(({ name }) => name).join(' ')}>` : `${node.nodeName} ${node.nodeValue}`)),
      send: (...sent: Body[]): void => processor.processMessages(sent),
      codes: () => reports.map(({ code, componentId }) => `${code} ${componentId ?? ''}`),
    };
  }

  return { write, take, COMPUTED };
}
