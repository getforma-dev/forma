// What a server sends for a surface, and the page's part of taking it over. Until `forma-a2ui` writes the first
// (FORMA-510), it is made here: the tree that the kernel itself draws while a page takes over, in the frame and with
// the block of docs/design/agent-ui/SSR.md sections 2 and 4.1, in the marks of docs/parity-rules.md.
import { createRoot, h } from '@getforma/core';
import { hydrateSurfaces } from '../../src/adopt.js';
import { MessageProcessor, type A2uiReport, type Catalog, type MountOptions, type ProcessorOptions, type UserAction } from '../../src/index.js';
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

/** Core's mark on an element that has a child which is worked out: a text, where the element is empty. */
const DYNAMIC = Symbol.for('forma-dynamic-child');

/** What core writes around a part of a mounted tree, and what a server writes there. Any other comment ends a list. */
const MARKS: Record<string, string> = { 'forma-list-start': 'f:l0', 'forma-show': 'f:s0', '/forma-show': '/f:s0' };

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
    return createRoot(dispose => {
      const view = createView(surface, `a2ui-${surface.id}`, { mediaOrigins, label }, () => true);
      view.box = () => h('div', { hidden: true });
      view.computed = new Set(Array.isArray(all.computed) ? (all.computed as string[]).map(name => `${BASIC} ${name}`) : []);
      const frame = document.createElement('section');
      frame.className = 'a2ui-surface';
      frame.setAttribute('data-a2ui-surface', surface.id);
      frame.setAttribute('aria-label', label);
      const name = document.createElement('p');
      name.className = 'a2ui-surface-label';
      name.textContent = label;
      const content = document.createElement('div');
      content.className = 'a2ui-surface-content';
      const drawn = document.createElement('div');
      // On the page for a moment: a component may ask where it stands.
      document.body.append(drawn);
      drawn.append(drawRoot(view).node);
      const copy = (node: Node): Node[] => {
        if (node instanceof Comment) return [document.createComment(MARKS[node.data] ?? '/f:l0')];
        // No mark stands in a text area: there it would be text.
        if (node instanceof Text) return node.parentElement?.localName === 'textarea' ? [node.cloneNode()] : [document.createComment('f:t0'), document.createTextNode(node.data || '\u200b'), document.createComment('/f:t0')];
        const element = node.cloneNode() as Element;
        const held = view.owners.get(node as Element);
        // The key of its row in the kernel's list. The box of a component without a view is a row of no run.
        if (held !== undefined) element.setAttribute('data-forma-key', held.round === '' ? `~${held.key}` : held.key);
        element.append(...[...node.childNodes].flatMap(copy));
        // A text that is nothing yet has no node on a page that mounts. A server writes its place all the same.
        if (node.childNodes.length === 0 && (node as { [DYNAMIC]?: boolean })[DYNAMIC]) element.append(...copy(new Text('')));
        return [element];
      };
      content.append(...[...drawn.childNodes].flatMap(copy));
      drawn.remove();
      dispose();
      frame.append(name, content);
      // Both written as text: the policy of this page lets no code write a style attribute, or what a script element holds.
      const json = JSON.stringify(all).replaceAll('<', '\\u003c');
      return frame.outerHTML
        .replace('<div class="a2ui-surface-content">', '<div class="a2ui-surface-content" style="contain: layout; overflow: clip; overflow-clip-margin: 4px;">')
        .replace(/<\/section>$/, () => `<script type="application/json">${json}</script></section>`);
    });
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
