// The kernel: it turns a surface's flat list of components into one tree of keyed lists, and keeps the tree in step.
//
// Every place where a component may stand is a `createList` with a row for each component there. The key of a row says
// what is drawn in it, so a component that arrives, leaves, moves or changes its type is a row that does, and core
// touches that row alone. Everything else about a component reaches its element through the getters of its context.
//
// The tree is made only of what core can describe while it takes over a server's HTML, so the tree that is mounted here
// is also the one that FORMA-511 adopts.
// Verified by: packages/a2ui/e2e/adoption.spec.ts > "the same tree adopts server HTML without making or writing a node, and then keeps it in step"
import { createComputed, createEffect, createList, createSignal, createUnownedRoot, on, runWithOwner, untrack } from '@getforma/core';
import type { Catalog } from '../engine/catalog.js';
import { newBudget, type Budget, type Scope } from '../engine/dynamic.js';
import { toText } from '../engine/coerce.js';
import { A2uiError, reportOf, type ReportCode } from '../engine/errors.js';
import { own } from '../engine/json.js';
import { isLong } from '../engine/pointer.js';
import { MAX_NESTING, MAX_PATH } from '../engine/limits.js';
import type { SurfaceModel } from '../engine/surface.js';
import { Bounds, noHolds, type Holds } from './bounds.js';
import { Context, type Place } from './context.js';
import { dress, ID } from './element.js';
import { mediaFrom } from './media.js';
import { isOwn } from './tracked.js';
import type { ComponentImplementation, MountOptions } from './types.js';

/** The components that a child position names, in order: at most the first `most` of them, because no more could have a place. */
export type References = (most: number) => readonly Reference[];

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
export interface Position {
  (): readonly Instance[];
  /** The comment that stands before them on the page. */
  readonly start?: Node | null;
}

/** One reference to a component and what became of it. A component in a template has an instance for each row. */
export interface Instance {
  /** The type, the id, and in a template the row. The server writes it on the element, as the key of a list's row. */
  readonly key: string;
  readonly componentId: string;
  readonly type: string | undefined;
  readonly scope: Scope;
  readonly parent: Instance | undefined;
  readonly state: InstanceState;
  /** Nothing in it follows the data any more: it has left the page, is about to, or has failed. */
  readonly released: boolean;
  /** Its child positions by the property that fills them, in the order in which the component asked for them. In a list whose rows move, that is not the order on the page. */
  readonly positions: ReadonlyMap<string, Position>;
}

/** The kernel's own record of an instance. Only this file writes it. */
export interface Held extends Instance {
  /** Which run of its position made it. A list knows its rows by key, so one that comes later never gets the row of an earlier one. */
  readonly round: number;
  readonly catalog: Catalog<ComponentImplementation> | undefined;
  readonly suffix: string;
  readonly parent: Held | undefined;
  /** The property of the parent that names it. */
  readonly property: string;
  /** Levels below the root. */
  readonly depth: number;
  state: InstanceState;
  /** It failed, and the agent has sent its component again since. */
  mended: boolean;
  released: boolean;
  /** What it takes of each thing that a surface may hold so much of. Its own place is the one node. */
  readonly holds: Holds;
  readonly positions: Map<string, Position & (() => readonly Held[])>;
  /** The start of every DOM id in it, made when one is asked for. */
  way?: string;
  /** What to run when it ends. */
  readonly releases: (() => void)[];
  /** Ends everything that was made for it. There while it is in a row. */
  end?: (() => void) | undefined;
}

/** One drawing of a surface. */
export interface View {
  readonly surface: SurfaceModel<ComponentImplementation>;
  readonly idPrefix: string;
  /** What every DOM id starts with, made of the prefix when one is asked for. */
  way?: string;
  /** How many instances have a number in their DOM ids. */
  numbered: number;
  /** The comment before the root component. */
  start?: Node | null | undefined;
  /** How much the instances hold that are in their places and stay there, and what waits for room. */
  readonly bounds: Bounds;
  /**
   * What the bindings may still read and look at, together, until the page has its next turn. One message draws all
   * that it changes in one turn, so a short one cannot make thousands of rows each read a large text or a long list.
   */
  readonly budget: Budget;
  /** The text of a value. That of an object in the data is made once for all that show it, until the data changes. */
  text(value: unknown): string;
  /** The rule for an address of a picture, a sound or a film. */
  readonly media: (address: unknown) => string | undefined;
  /** Tracked: whether the surface is still what the server drew. */
  readonly adopting: () => boolean;
  /**
   * Runs `write`, which writes a signal that a list follows. Every such write goes through here, one after the other
   * and each once. In core a write inside an effect runs the effects that wait inside that effect: thousands of
   * positions that each write for themselves overflow the stack, and what a list makes belongs to whichever effect
   * it happened to run in. The focus stays where a person has it, also when a list moves the row it is in.
   */
  commit(write: () => void): void;
  /**
   * Reports what went wrong with an instance, once the drawing is done. Whoever listens may answer with a message, and
   * a list that is being drawn would not hear of the change.
   */
  report(error: unknown, instance: Pick<Instance, 'componentId'>): void;
}

export function createView(surface: SurfaceModel<ComponentImplementation>, idPrefix: string, { mediaOrigins }: Pick<MountOptions, 'mediaOrigins'> = {}, adopting = (): boolean => false): View {
  const waiting = new Set<() => void>();
  let busy = false;
  let budget: Budget | undefined;
  let texts = new WeakMap<object, string>();
  let version = -1;
  const [turn, setTurn] = createSignal(0);
  createEffect(() => { turn(); });
  const view: View = {
    surface, idPrefix, numbered: 0, bounds: new Bounds(surface.id, write => view.commit(write)), media: mediaFrom(mediaOrigins), adopting,
    text(value) {
      if (value === null || typeof value !== 'object') return toText(value);
      // Data is changed in place, so a text is good for as long as nothing was written.
      if (version !== surface.dataModel.version) [texts, version] = [new WeakMap(), surface.dataModel.version];
      let text = texts.get(value);
      if (text === undefined) texts.set(value, text = toText(value));
      return text;
    },
    get budget() {
      if (budget === undefined) {
        budget = newBudget();
        queueMicrotask(() => { budget = undefined; });
      }
      return budget;
    },
    commit(write) {
      waiting.add(write);
      if (busy) return;
      busy = true;
      const restoreFocus = view.start?.parentNode && focusIn(view.start.parentNode);
      try {
        runWithOwner(null, () => {
          // A write that nothing depends on, but it makes core run every effect that waits. So the positions among them
          // add their writes, and no effect is left that a list could run in.
          setTurn(count => count + 1);
          for (const next of waiting) {
            waiting.delete(next);
            next();
          }
        });
      } finally {
        busy = false;
      }
      // Now that nothing waits: a page may answer the focus with a message.
      restoreFocus?.();
    },
    report: (error, { componentId }) => queueMicrotask(() => surface.report(reportOf(error, componentId))),
  };
  return view;
}

/** Draws a surface: keeps the component drawn that has the id of the root. */
export function drawRoot(view: View): { node: Node; instances: Position } {
  const drawn = drawPosition(view, undefined, '', () => [{ id: view.surface.rootId, scope: { path: '/' }, suffix: '' }]);
  view.start = drawn.instances.start;
  return drawn;
}

/** Keeps the components of one child position drawn: those that the `property` of the parent names. */
function drawPosition(view: View, parent: Held | undefined, property: string, references: References): { node: Node; instances: Position & (() => readonly Held[]) } {
  const { bounds } = view;
  const [retries, setRetries] = createSignal(0);
  const retry = (): void => setRetries(count => count + 1);
  let round = -1;
  /** One that has no place. */
  let out: Reference | undefined;
  const instances = createComputed<readonly Held[]>((before = []) => {
    if (parent !== undefined && (parent.released || !isOwn(view, parent))) return before;
    retries();
    round += 1;
    const known = before.length > 0 ? new Map(before.map(instance => [instance.key, instance])) : undefined;
    // No more than could have a place if all that are here went away, and one more to tell that something is left out.
    const all = references(bounds.room('nodes') + before.length + 1);
    /** The key of each reference, where there is something that it may stand for already. A first drawing has nothing to compare, and a long id is never put into a key. */
    const keys = known && all.map(reference => (isLong(reference.id) ? '' : keyOf(view, reference)));
    if (known !== undefined) {
      // An instance stops counting when it is about to leave, before the one in its place is made.
      const staying = new Set(keys);
      for (const instance of before) if (instance.mended || !staying.has(instance.key)) leave(view, instance);
    }
    // From the end, as core makes its rows. So of the rows of a list the first are the ones without a place.
    const now: Held[] = [];
    out = undefined;
    let long: Reference | undefined;
    for (let index = all.length - 1; index >= 0; index -= 1) {
      const reference = all[index] as Reference;
      const key = keys?.[index];
      const instance = key === undefined ? undefined : known?.get(key);
      // Every row would repeat a long id: in its key, on its element, and in each DOM id below.
      if (isLong(reference.id)) long = reference;
      else if (instance !== undefined && !instance.mended) now.push(instance);
      else if (bounds.room('nodes') > 0) now.push(instanceOf(view, parent, property, reference, key ?? keyOf(view, reference), round));
      else out = reference;
    }
    now.reverse();
    if (long !== undefined) view.report(new A2uiError('RECURSION_LIMIT_EXCEEDED', `A component whose id has more than ${MAX_PATH} characters is not drawn.`), { componentId: long.id });
    if (out !== undefined) {
      bounds.wait(retry);
      bounds.after(() => { if (out !== undefined) view.surface.report(reportOf(bounds.full('nodes'), out.id)); });
    }
    return now.length === before.length && now.every((instance, index) => instance === before[index]) ? before : now;
  });

  const position: { start?: Node | null } & typeof instances = instances;
  /** What the list shows, or will show after its next write. */
  let placed = instances();
  /** What it showed before and has yet to let go of. */
  let gone: Held[] = [];
  let over = false;
  const endGone = (): void => {
    const ending = gone;
    gone = [];
    for (const instance of ending) {
      instance.end?.();
      // It holds on to the element, and a position keeps the last instances it had.
      instance.end = undefined;
    }
  };
  // Before the list, so that it also holds for a component that ends all this while it is being drawn.
  createEffect(() => () => {
    over = true;
    for (const instance of placed) {
      leave(view, instance);
      gone.push(instance);
    }
    placed = [];
    endGone();
    // An element must not outlive its place here, and neither must the place that a row of a list had.
    position.start = null;
    if (property.includes('/') && parent?.positions.get(property) === position) parent.positions.delete(property);
  });

  const [rows, setRows] = createSignal(drawable(view, placed));
  const node = createList(
    rows as () => Held[],
    ({ key, round }) => (round === 0 ? key : `${round}~${key}`),
    instance => {
      const drawn = draw(view, instance, () => view.commit(retry));
      if (over) instance.end?.();
      // Core's type asks for an element, which a server needs to write the key on. A row made here may be any one node.
      return drawn as HTMLElement;
    },
  );
  const write = (): void => {
    setRows(drawable(view, placed));
    endGone();
  };
  createEffect(on(instances, now => {
    if (now === placed) return;
    const staying = new Set(now);
    for (const instance of placed) if (!staying.has(instance)) {
      leave(view, instance);
      gone.push(instance);
    }
    placed = now;
    view.commit(write);
  }));
  position.start = node.firstChild;
  return { node, instances: position };
}

/** The instance gives up its place, and with it all that it holds. Core takes old rows down only when it has made the new ones. */
function leave(view: View, instance: Held): void {
  if (instance.holds.nodes > 0) view.bounds.take('nodes', -1, instance.holds);
  release(view, instance);
  view.bounds.freed();
}

/** From here on nothing in the instance follows the data, so what is about to go is not written once more first. It no longer counts either. */
function release(view: View, instance: Held): void {
  if (instance.released) return;
  instance.released = true;
  view.bounds.release(instance.holds);
  for (const position of instance.positions.values()) for (const inner of untrack(position)) leave(view, inner);
}

/** The instances that have a row. Of the others it reports why they cannot be drawn. */
function drawable(view: View, instances: readonly Held[]): readonly Held[] {
  return instances.filter(instance => {
    // FORMA-497 gives an instance that is not drawn a row too, when the application has a fallback for it.
    if (instance.state !== 'resolved' && instance.state !== 'failed') diagnose(view, instance);
    return instance.state === 'resolved' || instance.state === 'failed';
  });
}

/** What says which component a reference draws now: its type, where that is from, its id, and in a template its row. */
function keyOf({ surface }: View, { id, suffix }: Reference): string {
  const model = surface.component(id);
  const catalog = model.catalog();
  return `${model.type() ?? ''}${catalog === undefined || catalog.id === surface.catalogId ? '' : `@${catalog.id}`}:${id}${suffix}`;
}

/** A new instance in its place, which counts as one node of the surface from here on. */
function instanceOf({ surface, bounds }: View, parent: Held | undefined, property: string, { id, scope, suffix }: Reference, key: string, round: number): Held {
  const model = surface.component(id);
  const type = model.type();
  const catalog = model.catalog();
  const holds = noHolds();
  bounds.take('nodes', 1, holds);
  const depth = parent === undefined ? 0 : parent.depth + 1;
  const state = type === undefined ? 'pending'
    : isInside(parent, id, scope) ? 'cyclic'
    : implementationOf(catalog, type) === undefined ? 'unknown-type'
    : depth > MAX_NESTING ? 'too-deep'
    : 'resolved';
  return {
    key, round, componentId: id, type, catalog, scope, suffix, parent, property, depth, state,
    mended: false, released: false, holds, positions: new Map(), releases: [],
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
  else if (state === 'too-deep') report('RECURSION_LIMIT_EXCEEDED', `is more than ${MAX_NESTING} levels below the root`);
}

const place: Place = (view, parent, property, references) => {
  const { node, instances } = drawPosition(view, parent, property, references);
  parent.positions.set(property, instances);
  return node;
};

/**
 * Draws an instance into its row. A component that throws leaves an empty place, and everything around it stands.
 * `retry` is called when its component is sent again.
 *
 * What is made belongs to the instance and to nobody else (FORMA-336). Core gives a row to whichever effect the list
 * happened to run in, and that effect would take it down when it runs the next time.
 */
function draw(view: View, instance: Held, retry: () => void): Node {
  const { surface } = view;
  const { componentId, catalog, type } = instance;
  const nothing = (): Node => document.createComment(`a2ui:failed:${componentId}`);
  // Something that a component did took this one away again while the list was being drawn.
  if (instance.released) return nothing();
  try {
    // When the component throws, core disposes what it had made so far.
    return createUnownedRoot(end => {
      instance.end = end;
      // onCleanup does nothing directly under a root (FORMA-560), so the end of an effect stands for it.
      createEffect(() => () => {
        release(view, instance);
        for (const each of instance.releases) each();
      });
      return dress(implementationOf(catalog, type)?.render(new Context(view, instance, place)), { [ID]: componentId });
    });
  } catch (error) {
    instance.state = 'failed';
    instance.released = true;
    view.report(error, instance);
    // The report asks the agent for a better component. When it comes, the instance is drawn anew.
    const mend = (): void => {
      instance.mended = true;
      retry();
    };
    createUnownedRoot(end => {
      instance.end = end;
      createEffect(on(() => surface.component(componentId).definition(), mend, { defer: true }));
    });
    return nothing();
  }
}

/**
 * Core's mounted list moves a row with insertBefore, and a field in it loses the focus. This remembers the focus inside
 * `parent` and gives the function that brings it back, as core's adopted list does by itself.
 */
function focusIn(parent: Node): (() => void) | undefined {
  const root = parent.getRootNode() as Document | ShadowRoot;
  const field = root.activeElement;
  if (!(field instanceof HTMLElement) || !parent.contains(field)) return undefined;
  const { selectionStart, selectionEnd, selectionDirection } = field as Partial<HTMLInputElement>;
  return () => {
    // Whatever has the focus now was given it on purpose.
    if (!field.isConnected || (root.activeElement !== null && root.activeElement !== document.body)) return;
    field.focus({ preventScroll: true });
    if (typeof selectionStart === 'number') (field as HTMLInputElement).setSelectionRange(selectionStart, selectionEnd ?? selectionStart, selectionDirection ?? undefined);
  };
}
