// The kernel: it turns a surface's flat list of components into one tree of keyed lists, and keeps the tree in step.
//
// Every place where a component may stand is a `createList` with a row for each component there. The key of a row says
// what is drawn in it, so a component that arrives, leaves, moves or changes its type is a row that does, and core
// touches that row alone. Everything else about a component reaches its element through the getters of its context.
//
// The tree is made only of what core can describe while it takes over a server's HTML, so the tree that is mounted here
// is also the one that FORMA-511 adopts. Verified by: e2e/adoption.spec.ts
import { createComputed, createEffect, createList, createRoot, createSignal, on, runWithOwner } from '@getforma/core';
import type { Catalog } from '../engine/catalog.js';
import type { Scope } from '../engine/dynamic.js';
import { A2uiError, reportOf, type ReportCode } from '../engine/errors.js';
import { isObject, own } from '../engine/json.js';
import { MAX_NESTING, MAX_NODES } from '../engine/limits.js';
import type { SurfaceModel } from '../engine/surface.js';
import { Context, type Place } from './context.js';
import { isOwn } from './tracked.js';
import type { ComponentImplementation } from './types.js';

/** A component, as a child position names it. */
export interface Reference {
  readonly id: string;
  readonly scope: Scope;
  /** Tells it from the other references to the same id in the same position. */
  readonly suffix: string;
}

/** `resolved` is on the page. For the others nothing is, or nothing that takes space. */
export type InstanceState = 'resolved' | 'pending' | 'unknown-type' | 'cyclic' | 'too-deep' | 'failed';

/** The instances in one child position, in order. Tracked. */
export type Position = () => readonly Instance[];

/** One reference to a component and what became of it. A component in a template has an instance for each row. */
export interface Instance {
  /** The type, the id, and in a template the row. The server writes it on the element, as the key of a list's row. */
  readonly key: string;
  /** How often it was drawn anew because it had failed. */
  readonly attempt: number;
  readonly componentId: string;
  readonly type: string | undefined;
  readonly catalog: Catalog<ComponentImplementation> | undefined;
  readonly scope: Scope;
  readonly suffix: string;
  readonly parent: Instance | undefined;
  readonly depth: number;
  state: InstanceState;
  /** It failed, and the agent has sent its component again since. */
  mended: boolean;
  /** It has left the page, or is about to. */
  released: boolean;
  /** Its child positions by the property that fills them, in the order in which the component asked for them. */
  readonly positions: Map<string, Position>;
  /** What to run when it leaves. */
  readonly releases: (() => void)[];
}

/** One drawing of a surface. */
export interface View {
  readonly surface: SurfaceModel<ComponentImplementation>;
  readonly idPrefix: string;
  /** How many instances are on the page. */
  drawn: number;
  /** The surface was taken off the page. */
  gone: boolean;
  /** Tracked: another number each time a component that failed is sent again. */
  readonly mendings: () => number;
  mend(): void;
  /**
   * Reports what went wrong with an instance, once the drawing is done. Whoever listens may answer with a message, and
   * a list that is being drawn would not hear of the change.
   */
  report(error: unknown, instance: Instance): void;
}

export function createView(surface: SurfaceModel<ComponentImplementation>, idPrefix: string): View {
  const [mendings, setMendings] = createSignal(0);
  return {
    surface, idPrefix, drawn: 0, gone: false, mendings,
    mend: () => setMendings(count => count + 1),
    report: (error, { componentId }) => queueMicrotask(() => surface.report(reportOf(error, componentId))),
  };
}

/** Keeps the components of one child position drawn. Without `parent` it is the place of the surface's root. */
export function drawPosition(view: View, parent: Instance | undefined, references: () => readonly Reference[]): { node: Node; instances: Position } {
  const instances = createComputed<readonly Instance[]>((before = []) => {
    view.mendings();
    if (parent !== undefined && (parent.released || !isOwn(view, parent))) return before;
    const known = before.length > 0 ? new Map(before.map(instance => [instance.key, instance])) : undefined;
    const now = references().map(reference => instanceOf(view, parent, reference, known));
    return now.length === before.length && now.every((instance, index) => instance === before[index]) ? before : now;
  });

  const [rows, setRows] = createSignal(drawable(view, instances()));
  const node = createList(
    rows as () => Instance[],
    ({ key, attempt }) => (attempt === 0 ? key : `${key}~${attempt}`),
    // Core's type asks for an element, which a server needs to write the key on. A row made here may be any one node.
    instance => draw(view, instance) as HTMLElement,
  );
  const start = node.firstChild;
  createEffect(on(instances, (now, before = []) => {
    const staying = new Set(now);
    for (const instance of before) if (!staying.has(instance)) leave(instance);
    const restoreFocus = start?.parentNode && focusIn(start.parentNode);
    // Core gives a row that it makes later to whoever caused the change, and that owner takes it down again when it runs
    // the next time. A page may well send its messages from an effect, so nobody owns these rows but their list.
    runWithOwner(null, () => setRows(drawable(view, now)));
    restoreFocus?.();
  }, { defer: true }));
  return { node, instances };
}

/** From here on nothing in the instance follows the data, so what is about to go is not written once more first. */
function leave(instance: Instance): void {
  instance.released = true;
  for (const position of instance.positions.values()) position().forEach(leave);
}

/** The instances that have a row. Of the others it reports why they cannot be drawn. */
function drawable(view: View, instances: readonly Instance[]): readonly Instance[] {
  return instances.filter(instance => {
    // FORMA-497 gives an instance that is not drawn a row too, when the application has a fallback for it.
    if (instance.state !== 'resolved' && instance.state !== 'failed') diagnose(view, instance);
    return instance.state === 'resolved' || instance.state === 'failed';
  });
}

/** The instance that stands for a reference: the one that was there, unless something else must be drawn. */
function instanceOf({ surface }: View, parent: Instance | undefined, { id, scope, suffix }: Reference, known: ReadonlyMap<string, Instance> | undefined): Instance {
  const model = surface.component(id);
  const type = model.type();
  const catalog = model.catalog();
  const key = `${type ?? ''}${catalog === undefined || catalog.id === surface.catalogId ? '' : `@${catalog.id}`}:${id}${suffix}`;
  const before = known?.get(key);
  if (before !== undefined && !before.mended) return before;

  const depth = parent === undefined ? 1 : parent.depth + 1;
  const state = type === undefined ? 'pending'
    : isInside(parent, id, scope) ? 'cyclic'
    : implementationOf(catalog, type) === undefined ? 'unknown-type'
    : depth > MAX_NESTING ? 'too-deep'
    : 'resolved';
  return {
    key, attempt: before === undefined ? 0 : before.attempt + 1, componentId: id, type, catalog, scope, suffix, parent, depth, state,
    mended: false, released: false, positions: new Map(), releases: [],
  };
}

const implementationOf = (catalog: Catalog<ComponentImplementation> | undefined, type = ''): ComponentImplementation | undefined =>
  catalog && own(catalog.components, type)?.impl;

/** Whether the same component is around it, for the same data. In another row it is another instance. */
function isInside(parent: Instance | undefined, id: string, { path }: Scope): boolean {
  for (let around = parent; around !== undefined; around = around.parent) if (around.componentId === id && around.scope.path === path) return true;
  return false;
}

/** Reports why a component is not drawn. A child that has not arrived is nothing to report. */
function diagnose(view: View, instance: Instance): void {
  const { state, componentId, type } = instance;
  const report = (code: ReportCode, problem: string): void => view.report(new A2uiError(code, `Component "${componentId}" ${problem}.`), instance);
  if (state === 'unknown-type') report('UNKNOWN_COMPONENT_TYPE', `has the type "${type}", which this page cannot draw`);
  else if (state === 'cyclic') report('CYCLIC_REFERENCE', 'is referenced from inside itself');
  else if (state === 'too-deep') report('RECURSION_LIMIT_EXCEEDED', `is nested more than ${MAX_NESTING} components deep`);
}

const place: Place = (view, parent, name, references) => {
  const { node, instances } = drawPosition(view, parent, references);
  parent.positions.set(name, instances);
  return node;
};

/** Draws an instance into its row. A component that throws leaves an empty place, and everything around it stands. */
function draw(view: View, instance: Instance): Node {
  const { surface } = view;
  const { componentId, catalog, type } = instance;
  const nothing = (): Node => document.createComment(`a2ui:failed:${componentId}`);
  // Something that a component did took the surface away while this list was being drawn.
  if (view.gone) return nothing();
  try {
    if (view.drawn >= MAX_NODES) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `Surface "${surface.id}" draws more than ${MAX_NODES} components. The others are left out.`);
    // A root of its own: when the component throws, core disposes what it had made so far.
    return createRoot(() => {
      view.drawn += 1;
      // onCleanup does nothing directly under a root (FORMA-560), so the end of an effect stands for it.
      createEffect(() => () => {
        view.drawn -= 1;
        instance.released = true;
        for (const release of instance.releases) release();
      });
      return mark(implementationOf(catalog, type)?.render(new Context(view, instance, place)), instance);
    });
  } catch (error) {
    instance.state = 'failed';
    view.report(error, instance);
    // The report asks the agent for a better component. When it comes, the instance is drawn anew.
    createEffect(on(() => surface.component(componentId).definition(), () => {
      instance.mended = true;
      view.mend();
    }, { defer: true }));
    return nothing();
  }
}

/** Writes on the element which component it is, and in a template for which row, so that an event finds its instance. */
function mark(node: unknown, { componentId, scope }: Instance): Node {
  if (node instanceof Element) {
    node.setAttribute(ID, componentId);
    if (scope.index !== undefined) node.setAttribute(SCOPE, scope.path);
    return node;
  }
  // While core takes over a server's HTML, h() returns a description of the element. Core has no public way to add to it.
  if (isObject(node) && node.type === 'element') {
    return { ...node, props: { ...(node.props as object | null), [ID]: componentId, ...(scope.index !== undefined && { [SCOPE]: scope.path }) } } as unknown as Node;
  }
  throw new TypeError('A component must return one element.');
}
const ID = 'data-a2ui-id';
const SCOPE = 'data-a2ui-scope';

/**
 * Core's mounted list moves a row with insertBefore, and a field in it loses the focus. This remembers the focus inside
 * `parent` and gives the function that brings it back, as core's adopted list does by itself.
 */
function focusIn(parent: Node): (() => void) | undefined {
  const root = parent.getRootNode() as Document | ShadowRoot;
  const field = root.activeElement;
  if (!(field instanceof HTMLElement) || !parent.contains(field)) return undefined;
  const { selectionStart, selectionEnd } = field as Partial<HTMLInputElement>;
  return () => {
    // Whatever has the focus now was given it on purpose.
    if (!field.isConnected || (root.activeElement !== null && root.activeElement !== document.body)) return;
    field.focus({ preventScroll: true });
    if (typeof selectionStart === 'number') (field as HTMLInputElement).setSelectionRange(selectionStart, selectionEnd ?? selectionStart);
  };
}
