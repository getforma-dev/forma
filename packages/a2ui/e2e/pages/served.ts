// What a server sends for a surface, and the page's part of taking it over. For the tests that need no Rust the HTML
// is made here from what the kernel's tree describes while core takes nodes over for it: the elements,
// the marks of docs/parity-rules.md and the keys, in the frame and with the block of docs/design/agent-ui/SSR.md sections
// 2 and 4.1. So it holds nothing that only a page writes: no handler, and nothing that a `ref` or an effect does.
// What an agent says with `@accessibility` is not in it either: a server writes that, and here the page does when it
// has taken over. e2e/server-parity.spec.ts holds what `forma-a2ui` writes against the same tree.
import { createRoot, h, hydrateIsland } from '@getforma/core';
import { hydrateSurfaces } from '../../src/adopt.js';
import { leaveOut } from '../../src/adopt/surfaces.js';
import { newBudget, resolveDynamic } from '../../src/engine/dynamic.js';
import { MessageProcessor, type A2uiReport, type Catalog, type ProcessorOptions, type SurfacesOptions, type UserAction } from '../../src/index.js';
import { isObject } from '../../src/engine/json.js';
import { attributesOf, settingsOf } from '../../src/renderer/accessibility.js';
import { createView, drawRoot, type Held } from '../../src/renderer/kernel.js';
import type { ComponentImplementation } from '../../src/renderer/types.js';
import { VOID, asAttribute, asText, clean, htmlOf, isBox, type Box, type Plain } from './plain.js';

type Body = Record<string, unknown>;

/** The functions of the Basic Catalog that a server works out itself (SSR.md section 3). The others wait for the page. */
export const COMPUTED = ['required', 'length', 'numeric', 'email', 'and', 'or', 'not', 'formatString', 'regex'];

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
/** The attributes that are there or not (`BOOLEAN_ATTRS` of core). */
const BOOLEAN = new Set(['disabled', 'checked', 'readonly', 'required', 'autofocus', 'autoplay', 'controls', 'default', 'defer', 'formnovalidate', 'hidden', 'ismap', 'loop', 'multiple', 'muted', 'nomodule', 'novalidate', 'open', 'playsinline', 'reversed', 'selected', 'async']);
const NAMES: Record<string, string> = { className: 'class', htmlFor: 'for', tabIndex: 'tabindex' };

const read = (value: unknown): unknown => (typeof value === 'function' ? (value as () => unknown)() : value);
const isNothing = (value: unknown): boolean => value == null || typeof value === 'boolean';

type Described = { type?: string } & Record<string, unknown>;
/** Adds to the element of a component what only a server knows of it, when everything in it is described. */
type Added = (item: unknown, element: Box) => void;

/**
 * What a tree describes while core takes nodes over for it: what `h`, `createList` and `createShow` give at that time,
 * with the marks and the keys that a server writes. Call it while core describes, because a row of a list is described then.
 * `empty` stands in the place of an empty text.
 */
function treeOf(value: unknown, added: Added, empty: readonly Plain[]): Plain[] {
  if (isNothing(value) || value === '') return [];
  if (typeof value === 'string' || typeof value === 'number') return [clean(value)];
  const marked = (name: string, inside: Plain[]): Plain[] => [{ mark: name }, ...inside, { mark: `/${name}` }];
  // A child that is worked out: a part that comes and goes, or a text, which has its place also when it is empty.
  if (typeof value === 'function') {
    const now = (value as () => unknown)();
    return now !== null && typeof now === 'object' ? treeOf(now, added, empty) : marked(TEXT, isNothing(now) || now === '' ? [...empty] : [clean(now)]);
  }
  if (Array.isArray(value)) return value.flatMap(each => treeOf(each, added, empty));
  const described = value as Described;
  if (described.type === 'fragment') return treeOf(described.children, added, empty);
  if (described.type === 'component') return treeOf(Reflect.apply(described.component as () => unknown, described.receiver, described.args as unknown[]), added, empty);
  if (described.type === 'show') {
    const { condition, whenTrue, whenFalse } = described as unknown as { condition(): unknown; whenTrue(): unknown; whenFalse?(): unknown };
    return marked(SHOW, treeOf(condition() ? whenTrue() : whenFalse?.(), added, empty));
  }
  if (described.type === 'list') {
    const { items, keyFn, renderFn } = described as unknown as { items(): unknown[]; keyFn(item: unknown): string | number; renderFn(item: unknown, index: () => number): unknown };
    // Each row is one element, with its key.
    return marked(LIST, items().flatMap((item, index) => {
      const row = treeOf(renderFn(item, () => index), added, empty);
      const [element] = row;
      if (!isBox(element)) throw new Error('A row is one element.');
      element.attributes['data-forma-key'] = clean(keyFn(item));
      added(item, element);
      return row;
    }));
  }
  if (described.type !== 'element') throw new Error(`A server cannot draw this: ${String(value)}`);
  const { tag, props, children } = described as unknown as { tag: string; props: Record<string, unknown> | null; children: unknown[] };
  const attributes: Record<string, string> = {};
  let content: unknown;
  for (const [key, given] of Object.entries(props ?? {})) {
    // What the page adds when it runs: handlers and what a `ref` does.
    if (key === 'children' || key === 'ref' || /^on./i.test(key)) continue;
    const now = read(given);
    const name = NAMES[key] ?? key;
    if (key === 'value' && tag === 'textarea') content = now;
    // By the name as it is written: `playsInline` is none of them for core, and says "true".
    else if (BOOLEAN.has(name)) { if (now) attributes[name] = ''; } else if (now != null && now !== false) attributes[name.toLowerCase()] = clean(now);
  }
  if (VOID.has(tag)) return [{ tag, attributes, children: [] }];
  if (tag !== 'textarea') return [{ tag, attributes, children: treeOf(children, added, empty) }];
  // No mark stands in a text area: there it would be text.
  const text = (content === undefined ? children.map(read) : [content]).filter(each => !isNothing(each)).map(clean).join('');
  return [{ tag, attributes, children: text === '' ? [] : [text] }];
}

/** The element that a view marks as the one a person uses, in its own markup. */
function controlIn(children: readonly Plain[]): Box | undefined {
  for (const child of children) if (isBox(child) && !('data-a2ui-id' in child.attributes)) {
    const found = 'data-control' in child.attributes ? child : controlIn(child.children);
    if (found) return found;
  }
  return undefined;
}

/** Thrown to end a description: nothing is to be taken over for it. */
const DONE = new Error('described');

/** What the DOM was asked to do: `Counts` of the rig. */
type Counter<C> = (host: Node) => () => C;

const everyNode = (node: Node): Node[] => [node, ...[...node.childNodes].flatMap(everyNode)];

export function served<C>(catalogs: readonly Catalog<ComponentImplementation>[], settings: Partial<ProcessorOptions<ComponentImplementation>>, counter: Counter<C>) {
  /**
   * What the page describes of one surface while it takes over what a server drew of it. `messages` is its paint, which
   * makes one surface. `asCrate` is for a comparison with what `forma-a2ui` writes. Then what an agent says for a
   * screen reader is in it too, by the page's own table: the page writes that on the element and not into its tree.
   * And nothing stands in the place of an empty text, where the walker of a page writes a space of no width. A page
   * takes over both.
   */
  function describe(messages: readonly Body[], { locale = document.documentElement.lang, timeZone, mediaOrigins = [location.origin], label = 'Assistant', block = {} }: Drawing = {}, asCrate = false) {
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs, ...settings, locale, ...(timeZone !== undefined && { timeZone }) });
    const reports: A2uiReport[] = [];
    processor.onReport(report => reports.push(report));
    processor.processMessages(messages);
    const surface = processor.surfaceIds().map(id => processor.surface(id))[0];
    if (surface === undefined) throw new Error(`These messages make no surface: ${JSON.stringify(reports)}`);
    const all = { v: 1, messages, computed: COMPUTED, locale, ...(timeZone !== undefined && { timeZone }), mediaOrigins, ...block };
    const view = createView(surface, `a2ui-${surface.id}`, { mediaOrigins, label }, () => true);
    leaveOut(view, all.computed);
    /** What a server adds to the element of a component: its weight, if that is a number it can write (SSR.md section 2). */
    const added: Added = (item, element) => {
      if (!isObject(item) || typeof item.componentId !== 'string') return;
      const { componentId, scope } = item as unknown as Held;
      const component = surface.component(componentId);
      const weight = component.property('weight');
      if (typeof weight === 'number' && /^\d+(\.\d{1,6})?$/.test(String(weight))) element.attributes.style = `flex-grow: ${weight};`;
      if (!asCrate || component.property('@accessibility') === undefined) return;
      const said = resolveDynamic(component.property('@accessibility'), {
        surface, scope, read: path => surface.dataModel.get(path), isUserActivated: false, inAction: false, budget: newBudget(), computed: view.computed, failed() {},
      });
      const control = controlIn(element.children) ?? element;
      const { control: named, element: around } = attributesOf(settingsOf(said, label), control.tag, control.attributes.role ?? null, control.attributes.alt ?? null);
      // Only where the view writes none of that name itself, and a server takes nothing away.
      for (const [on, written] of [[control, named], [element, around]] as const) for (const [name, value] of Object.entries(written)) if (value !== null) on.attributes[name] ??= clean(value);
    };
    let tree: Plain[] = [];
    const place = document.createElement('div');
    document.body.append(place);
    try {
      // Core describes the tree as it does to take nodes over, and this ends it before it looks for any.
      createRoot(dispose => {
        try {
          hydrateIsland(() => {
            tree = treeOf(drawRoot(view).node, added, asCrate ? [] : ['\u200b']);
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
    return { id: surface.id, label, block: all, tree };
  }

  /**
   * The HTML of one surface as a server sends it. A component that the page would not draw at this moment is not in it,
   * a component without a view is an empty box, and a function that is not in `computed` has given nothing.
   */
  function write(messages: readonly Body[], drawing?: Drawing): string {
    const { id, label, block, tree } = describe(messages, drawing);
    return `<section class="a2ui-surface" data-a2ui-surface="${asAttribute(id)}" aria-label="${asAttribute(label)}"><p class="a2ui-surface-label">${asText(label)}</p>`
      + `<div class="a2ui-surface-content" style="contain: layout; overflow: clip; overflow-clip-margin: 4px;">${htmlOf(tree)}</div><script type="application/json">${JSON.stringify(block).replaceAll('<', '\\u003c')}</script></section>`;
  }

  /**
   * A page that arrived with surfaces: its processor, and what `hydrateSurfaces` made of them. `first` is what the
   * whole document was asked to do meanwhile, and `kept` says how many of the `nodes` that arrived are still on the page.
   * `before` runs when the processor is there and nothing is taken over yet.
   */
  function take(host: Element | ((surfaceId: string) => Element | undefined) = document.querySelector('main')!, options?: Omit<SurfacesOptions, 'idPrefix'>, more: Partial<ProcessorOptions<ComponentImplementation>> = {}, before?: (processor: MessageProcessor<ComponentImplementation>) => void) {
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

  return { describe, write, take, COMPUTED };
}
