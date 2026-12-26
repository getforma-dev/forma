// The page of the conformance cases: the published files, and what one step of a case left behind.
import { h, onError } from '@getforma/core';
import { MessageProcessor, renderSurfaces, toWireError, type A2uiReport, type Catalog, type ComponentImplementation, type SurfaceView, type UserAction } from '@getforma/a2ui';
import { basicCatalog, createBasicCatalog, richText } from '@getforma/a2ui/basic';
import { catalogFromDocument, describeView, type ViewNode } from '@getforma/a2ui/testing';
import type { Rules } from '../../../../scripts/agent-ui-profile.mjs';
import { optionsFor } from '../../tests/renderer/options.js';
import { converse, type Answered, type Conversation } from './agent.js';

// A page loads what reads a pattern with its first pattern, and judges such a rule a moment after it has drawn. A case
// is read right after each step, so this page starts with the file there: it is part of this one script.
void basicCatalog.functions.regex?.load?.();

export interface Setup {
  /** The ids under which the case uses the Basic Catalog. */
  basic: string[];
  /** The catalogs that the case brings itself, as an application does: it draws their components in its own way. */
  documents: unknown[];
  rules: Rules | undefined;
  /** Where media may come from. */
  mediaOrigins: string[];
  /** Whether Text draws its Markdown. */
  rich: boolean;
}
export type Outline = Omit<ViewNode, 'element' | 'children'> & { children?: Outline[]; /** Elements directly inside its own. */ elements?: number; control?: Control; shown?: Shown };

/** What an input says to the person who uses it. */
export interface Control {
  /** What is entered or picked, in the form that the standard gives the component's `value`. Absent for a component that takes no input. */
  value?: unknown;
  /** The words that belong to the control itself, so a press on them reaches it. */
  label?: string | undefined;
  isValid: boolean;
  /** The sentences of `.a2ui-error` and of `.a2ui-hint` that hold something. */
  errors: string[];
  hints: string[];
}

/** What the element of a component that only shows something says of it. `settings` are those of a component from the case's own catalog. */
export interface Shown { url: string | null | undefined; name: string | null; axis: string | null; settings: Record<string, string> }

/** What there is after a step, and what happened in it. */
export interface Outcome {
  views: Record<string, Outline | null>;
  data: Record<string, unknown>;
  subscriptions: number;
  hostNodes: number;
  /** Surfaces with something called a theme. */
  themed: string[];
  reports: Omit<A2uiReport, 'detail'>[];
  actions: UserAction[];
  /** What the agent would be sent, in order. */
  outbound: unknown[];
  /** The components whose instances left, in the order of the page. */
  released: string[];
  /** The subscriptions that a surface's views still held when it was deleted. */
  heldAtDeletion: Record<string, number>;
  /** For each address asked for: whether an element is there, and whether it is the one from before the step. */
  identity: Record<string, { present: boolean; same: boolean }>;
  errors: string[];
}

type Instances = ReturnType<SurfaceView['instances']>;
const everyInstance = (instances: Instances): Instances => instances.flatMap(instance => [instance, ...[...instance.positions.values()].flatMap(position => everyInstance(position()))]);
const outline = ({ element, children, ...node }: ViewNode): Outline => ({ ...node, ...(element && { elements: element.childElementCount, control: controlOf(element, node.type), shown: shownBy(element) }), ...(children && { children: children.map(outline) }) });

/** Reads the page and not the data: a control that shows something else than the data holds must fail. */
function controlOf(element: Element, type = ''): Control {
  // Its own markup, without the components inside it.
  const find = (selector: string): Element[] => [element, ...element.querySelectorAll(selector)].filter(each => each.matches(selector) && each.closest('[data-a2ui-id]') === element);
  const texts = (selector: string): string[] => find(selector).map(({ textContent }) => textContent).filter(text => text !== '');
  const field = (find('input, textarea') as HTMLInputElement[])[0];
  const values: Record<string, () => unknown> = {
    TextField: () => field?.value,
    CheckBox: () => field?.checked,
    ChoicePicker: () => (find('input[data-key]') as HTMLInputElement[]).filter(({ checked }) => checked).map(({ dataset }) => dataset.key),
    Slider: () => field?.valueAsNumber,
    // A browser leaves out seconds that are zero.
    DateTimeInput: () => field?.value.replace(/T\d\d:\d\d$/, '$&:00'),
  };
  const value = values[type]?.();
  // The words around one choice are not those of the whole group.
  const label = type === 'ChoicePicker' ? undefined : field?.labels?.[0]?.querySelector('span')?.textContent;
  return { ...(value !== undefined && { value }), label, isValid: find('[aria-invalid=true]').length === 0, errors: texts('.a2ui-error'), hints: texts('.a2ui-hint') };
}

/** Reads the page and not the data: a picture that shows something else than the data holds must fail. */
function shownBy(element: Element): Shown {
  const media = [element, ...element.querySelectorAll('audio, video')].find(each => each.matches('img, audio, video') && each.closest('[data-a2ui-id]') === element);
  const settings = Object.fromEntries([...element.querySelectorAll('[data-setting]')].filter(each => each.closest('[data-a2ui-id]') === element).map(each => [each.getAttribute('data-setting'), each.textContent]));
  return { url: media?.getAttribute('src'), name: element.getAttribute('data-name'), axis: element.getAttribute('aria-orientation'), settings };
}

/** The element at an address such as `root/children/0`. */
function elementAt(tree: ViewNode | undefined, address: string): Element | undefined {
  const [root, ...steps] = address.split('/');
  let node = tree?.id === root ? tree : undefined;
  for (const step of steps) if (step !== 'children') node = node?.children?.[Number(step)];
  return node?.element;
}

/** The one function that a case calls and leaves to the harness. */
const incrementCounter: Catalog['functions'][string] = {
  returnType: 'void', table: { schema: [{}], at: 0 },
  execute: ({ path, step }, { data }) => data.set(String(path), Number(data.get(String(path))) + Number(step)),
};

/** What an application draws for the components of a catalog of its own: here a line for each setting that is a text. */
function drawnByCase(document: unknown): Catalog<ComponentImplementation> {
  const catalog = catalogFromDocument(document);
  const impl = (names: string[]): ComponentImplementation => ({
    render: context => h('div', null, ...names.map(name => { const value = context.prop(name); return h('span', { 'data-setting': name }, () => String(value() ?? '')); })),
  });
  const { components = {} } = document as { components?: Record<string, { properties?: object }> };
  return { ...catalog, components: Object.fromEntries(Object.entries(catalog.components).map(([name, entry]) => [name, { ...entry, impl: impl(Object.keys(components[name]?.properties ?? {}).filter(each => each !== 'component')) }])) };
}

function start({ basic, documents, rules, mediaOrigins, rich }: Setup) {
  const standard = rich ? createBasicCatalog({ components: { Text: { impl: richText } } }) : basicCatalog;
  const catalogs = [...basic.map(id => ({ ...standard, id, functions: { ...standard.functions, incrementCounter } })), ...documents.map(drawnByCase)];
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs, ...optionsFor(rules) });
  const host = document.body.appendChild(document.createElement('main'));
  let seen: Pick<Outcome, 'reports' | 'actions' | 'outbound' | 'heldAtDeletion' | 'errors'>;
  const clear = (): void => { seen = { reports: [], actions: [], outbound: [], heldAtDeletion: {}, errors: [] }; };
  clear();
  processor.onReport(({ detail: _, ...report }) => {
    seen.reports.push(report);
    const error = toWireError(report);
    if (error !== undefined) seen.outbound.push({ version: '1.0', error });
  });
  processor.onAction(action => { seen.actions.push(action); seen.outbound.push({ version: '1.0', action }); });
  onError(error => seen.errors.push(String(error)));
  const drawn = renderSurfaces(processor, host, { mediaOrigins });
  // Asked for after the view did, so it hears of the end when the view has let go and the data still counts.
  processor.onSurfaceCreated(surface => surface.onDisposed(() => { seen.heldAtDeletion[surface.id] = surface.dataModel.activeSubscriptions; }));

  const views = (): [string, SurfaceView][] => processor.surfaceIds().flatMap(id => { const view = drawn.view(id); return view === undefined ? [] : [[id, view]]; });
  const treeOf = (id: string): ViewNode | undefined => { const view = drawn.view(id); return view && describeView(view); };

  let conversation: Conversation | undefined;
  let before: { instances: Instances; elements: Map<string, Element | undefined> };
  return {
    /** Before a step: forgets the last one, and remembers what `surfaceId` shows at the addresses that the step asks about. */
    mark(surfaceId: string, addresses: string[]): void {
      clear();
      const tree = treeOf(surfaceId);
      before = { instances: views().flatMap(([, view]) => everyInstance(view.instances())), elements: new Map(addresses.map(address => [address, elementAt(tree, address)])) };
    },
    send: (messages: unknown): void => processor.processMessages(messages),
    unmount: (): void => drawn.dispose(),
    /** A request to the agent, with what a person said, did or typed since the last one. It gives what the agent gets. */
    ask: (said: string | null): Promise<unknown> => (conversation ??= converse(processor)).ask(said),
    /** The agent's answer to it, as the events between the start and the end of a run. */
    answer: (events: unknown[]): Promise<Answered> => conversation!.answer(events),
    /** Which of the frames on the page is this surface's. */
    frameOf: (surfaceId: string): number => [...document.querySelectorAll('.a2ui-surface')].indexOf(drawn.view(surfaceId)?.element as Element),
    typeOf: (surfaceId: string, id: string): string | undefined => processor.surface(surfaceId)?.component(id).type(),
    outcome(surfaceId: string): Outcome {
      const tree = treeOf(surfaceId);
      return {
        ...seen,
        views: Object.fromEntries(views().map(([id, view]) => { const tree = describeView(view); return [id, tree === undefined ? null : outline(tree)]; })),
        data: Object.fromEntries(processor.surfaceIds().map(id => [id, processor.surface(id)!.dataModel.get('/')])),
        subscriptions: processor.activeSubscriptions(),
        hostNodes: host.childNodes.length,
        themed: processor.surfaceIds().filter(id => 'theme' in processor.surface(id)! || 'theme' in (processor.surface(id)!.metadata() ?? {})),
        released: before.instances.filter(({ released }) => released).map(({ componentId }) => componentId),
        identity: Object.fromEntries([...before.elements].map(([address, element]) => { const now = elementAt(tree, address); return [address, { present: now !== undefined, same: now !== undefined && now === element }]; })),
      };
    },
  };
}

const page = { start, current: undefined as ReturnType<typeof start> | undefined };
export type ConformancePage = typeof page;
Object.assign(globalThis, { conformance: page });
