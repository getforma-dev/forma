// The page of the renderer's tests: a processor, a place to draw in, and a count of what the DOM was asked to do.
import * as core from '@getforma/core';
import { renderInterrupts } from '../../src/approvals.js';
import { basicCatalog, createBasicCatalog, plainText } from '../../src/basic.js';
import { MessageProcessor, mountSurface, renderStatuses, renderSurfaces, STRICT_VALIDATION, type A2uiReport, type MountOptions, type SurfaceModel, type SurfaceView, type UserAction } from '../../src/index.js';
import { createView, drawRoot, type Instance, type Position } from '../../src/renderer/kernel.js';
import type { ComponentImplementation } from '../../src/renderer/types.js';
import { describeView, type ViewNode } from '../../src/testing.js';
import { catalog as controlsCatalog } from '../../tests/fixtures/controls/generated/page.js';
import { catalog as reportsCatalog } from '../../tests/fixtures/reports/generated/page.js';
import { dataCatalog } from '../../../a2ui-data/src/index.js';
import { optionsFor } from '../../tests/renderer/options.js';
import { hook, OWN_CATALOG_ID, ownCatalog, runs } from './components.js';
import { hydrateSurfaces } from '../../src/adopt.js';
import { parity } from './parity.js';
import { served } from './served.js';

/** What happened under a node since the last count. A node taken out and put back in is moved, neither made nor removed. */
export interface Counts { created: number; removed: number; moved: number; texts: number; attributes: number }

type Body = Record<string, unknown>;

function everyNode(node: Node): Node[] {
  return [node, ...[...node.childNodes].flatMap(everyNode)];
}

function counter(host: Node): (() => Counts) & { stop(): void } {
  const known = new Set(everyNode(host));
  const observer = new MutationObserver(() => {});
  observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
  const count = (): Counts => {
    const counts: Counts = { created: 0, removed: 0, moved: 0, texts: 0, attributes: 0 };
    const taken = new Set<Node>();
    for (const record of observer.takeRecords()) {
      if (record.type === 'characterData') counts.texts += 1;
      else if (record.type === 'attributes') counts.attributes += 1;
      else for (const node of record.removedNodes) for (const each of everyNode(node)) if (known.has(each)) taken.add(each);
    }
    const now = new Set(everyNode(host));
    for (const node of now) if (!known.has(node)) { known.add(node); counts.created += 1; }
    for (const node of [...known]) if (!now.has(node)) { known.delete(node); counts.removed += 1; }
    for (const node of taken) if (now.has(node)) counts.moved += 1;
    return counts;
  };
  // A counter remembers every node it has seen.
  return Object.assign(count, { stop: () => { observer.disconnect(); known.clear(); } });
}

const message = (operation: string, body: object): Body => ({ version: '1.0', [operation]: body });
/** The messages of one surface. `s` unless another id is given. */
const messages = {
  create: (body: object = {}, surfaceId = 's'): Body => message('createSurface', { surfaceId, catalogId: OWN_CATALOG_ID, ...body }),
  components: (components: object[], surfaceId = 's'): Body => message('updateComponents', { surfaceId, components }),
  data: (path: string, value: unknown, surfaceId = 's'): Body => message('updateDataModel', { surfaceId, path, value }),
  remove: (surfaceId = 's'): Body => message('deleteSurface', { surfaceId }),
};

/** What a button runs that empties a field or fills it in. No function of the standard writes data. */
const put: typeof basicCatalog.functions[string] = {
  returnType: 'void', table: { schema: [{}], at: 0 }, execute: ({ path, value }, { data }) => data.set(String(path), value as string),
};
/** The example catalogs, each with what a form of an application needs beside them: the standard's layout and functions. */
const withBasic = (catalog: typeof basicCatalog): typeof basicCatalog => ({ ...catalog, functions: { ...basicCatalog.functions, put }, components: { ...basicCatalog.components, ...catalog.components } });
const controls = withBasic(controlsCatalog);
const figures = withBasic(reportsCatalog);

/** The Basic Catalog as a page has it that shows a text as it is written, and brings one icon of its own. */
const replaced = {
  ...createBasicCatalog({ components: { Text: { impl: plainText }, Icon: { later: { path: ({ name }: { name?: string }) => (name === 'home' ? 'M4 4h16v16H4z' : '') } } } }),
  id: 'https://example.com/catalogs/replaced/v1/catalog.json',
};

// A page loads what reads a pattern with its first pattern. These tests ask what a component does, so the page
// starts with it there: it is part of this one script, and arrives before the first test looks. A page that waits
// for it has its own tests in e2e/pattern-file.spec.ts.
void basicCatalog.functions.regex?.load?.();
void basicCatalog.functions.formatDate?.load?.();

const catalogs = [ownCatalog, basicCatalog, replaced, controls, figures];
/** A page that arrives with its surfaces drawn by a server: what the server sends, and what `hydrateSurfaces` makes of it. */
const { write, take } = served(catalogs, optionsFor('permissive'), counter);

/** A processor and an empty place on the page. It takes what upstream's permissive settings take, so the renderer meets all of it. */
function stage() {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs, ...optionsFor('permissive') });
  const host = document.createElement('main');
  document.body.append(host);
  const reports: A2uiReport[] = [];
  const actions: UserAction[] = [];
  processor.onReport(report => reports.push(report));
  processor.onAction(action => actions.push(action));
  const send = (...sent: Body[]): void => processor.processMessages(sent);
  return { processor, host, reports, actions, send, count: counter(host), codes: () => reports.map(({ code, componentId }) => `${code} ${componentId ?? ''}`) };
}

/** A stage with the surface `s` drawn on it, counted from there. */
function draw(body: object, options?: MountOptions) {
  const set = stage();
  set.send(messages.create(body));
  const surface = set.processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(set.reports));
  const view = mountSurface(surface, set.host, options);
  const first = set.count();
  return { ...set, surface, view, first, find: (selector: string) => set.host.querySelector<HTMLElement>(selector)!, findAll: (selector: string) => [...set.host.querySelectorAll<HTMLElement>(selector)] };
}

/** The surface `s` drawn on a stage, with nothing counted: for a surface of many thousand nodes. */
function show(body: object, options?: MountOptions) {
  const set = stage();
  set.count.stop();
  set.send(messages.create(body));
  const surface = set.processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(set.reports));
  const view = mountSurface(surface, set.host, options);
  return { ...set, surface, view, findAll: (selector: string) => [...set.host.querySelectorAll<HTMLElement>(selector)] };
}

/**
 * The nodes a server would send for what `view` shows: the same elements, with core's comments around each list, each
 * part that comes and goes and each bound text, and the key on each row. `keyOf` gives the key of a row that a
 * component's own list made. The ids are those that `adopt` uses, because the view may still be on the page.
 */
function serve(view: SurfaceView, keyOf: (row: Element) => string | undefined): HTMLElement {
  const drawn = [...view.element.querySelectorAll('[data-a2ui-id]')];
  const keys = new Map<Element, string>();
  const visit = (instances: readonly Instance[]): void => {
    for (const { state, key, positions } of instances) {
      if (state !== 'resolved') continue;
      keys.set(drawn[keys.size]!, key);
      for (const position of positions.values()) visit(position());
    }
  };
  visit(view.instances());
  const copy = (node: Node): Node[] => {
    if (node instanceof Comment) return [document.createComment({ 'forma-list-start': 'f:l0', 'forma-show': 'f:s0', '/forma-show': '/f:s0' }[node.data] ?? '/f:l0')];
    if (node instanceof Text) return [document.createComment('f:t0'), document.createTextNode(node.data || '\u200b'), document.createComment('/f:t0')];
    const element = node.cloneNode() as Element;
    const key = keys.get(node as Element) ?? keyOf(node as Element);
    if (key !== undefined) element.setAttribute('data-forma-key', key);
    for (const { name, value } of [...element.attributes]) if (value.startsWith('a2ui-s:')) element.setAttribute(name, value.replace('a2ui-s', 'adopted'));
    element.append(...[...node.childNodes].flatMap(copy));
    return [element];
  };
  return copy(view.element.lastElementChild!)[0] as HTMLElement;
}

/** Takes over what `serve` gave, for the same surface. `done` says that it is over. */
function adopt(surface: SurfaceModel<ComponentImplementation>, served: HTMLElement, options: MountOptions = {}): { instances: Position; done(): void; dispose(): void } {
  return core.createRoot(dispose => {
    let instances: Position = () => [];
    const [adopting, setAdopting] = core.createSignal(true);
    core.hydrateIsland(() => {
      const drawn = drawRoot(createView(surface, 'adopted', options, adopting));
      instances = drawn.instances;
      return drawn.node;
    }, served);
    return { instances, done: () => setAdopting(false), dispose };
  });
}

/** A view as plain data. */
function outline(node: ViewNode | undefined): unknown {
  if (node === undefined) return null;
  const { element: _, children, ...rest } = node;
  return { ...rest, ...(children && { children: children.map(outline) }) };
}

/** What core's page-wide handler heard. The package never registers one. */
const errors: string[] = [];
core.onError((error, info) => errors.push(`${info?.source ?? ''}: ${error instanceof Error ? error.message : String(error)}`));
const violations: string[] = [];
document.addEventListener('securitypolicyviolation', event => violations.push(event.violatedDirective));

/** The catalogs of an application, each as it is: what a server is given too. */
const g5 = parity([basicCatalog, controlsCatalog, reportsCatalog, dataCatalog], counter);

export const rig = { core, stage, draw, show, counter, messages, outline, describeView, mountSurface, renderStatuses, renderSurfaces, hydrateSurfaces, serve, adopt, write, take, g5, renderInterrupts, errors, violations, runs, hook, basicCatalog, ownCatalog, OWN_CATALOG_ID, replaced, controls, figures, STRICT_VALIDATION };
export type Rig = typeof rig;
Object.assign(globalThis, { rig });
