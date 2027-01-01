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
import { keepAccessible } from './accessibility.js';
import { Bounds, noHolds, Room, type Holds } from './bounds.js';
import { Context, type Place, type Typing } from './context.js';
import { dress, ID, namesLater, takeRadiosOut } from './element.js';
import { standIn, type Fallbacks } from './fallbacks.js';
import { select } from './focus.js';
import { mediaFrom } from './media.js';
import type { Messages } from './messages.js';
import { isOwn } from './tracked.js';
import type { ComponentImplementation, MountOptions, Verbatim } from './types.js';

/** A component, as a child position names it. */
export interface Reference {
  readonly id: string;
  readonly scope: Scope;
  /** Tells it from the other references to the same id in the same position. */
  readonly suffix: string;
}

/** What a child position names. It makes at most `most` of the references, so that a long list costs no more than there is room for. */
export interface References {
  (most: number): readonly Reference[];
  /** Ends what follows the data for it. */
  readonly release?: (() => void) | undefined;
}

/**
 * `resolved` is on the page. For the others nothing is, or what stands in for them. `pending` may still arrive, and is
 * an `unresolved-reference` when the run has ended without it.
 */
export type InstanceState = 'resolved' | 'pending' | 'unresolved-reference' | 'unknown-type' | 'cyclic' | 'too-deep' | 'failed';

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
  /** Which run of its position made it. A list knows its rows by key, so one that comes later never gets the row of an earlier one. Empty for the box that a server left in its place. */
  readonly round: number | '';
  readonly catalog: Catalog<ComponentImplementation> | undefined;
  readonly suffix: string;
  readonly parent: Held | undefined;
  /** The property of the parent that names it. */
  readonly property: string;
  /** Levels below the root. */
  readonly depth: number;
  /** HTML takes no block in it: its component says so of its children, or one around it does. */
  readonly phrasing: boolean | undefined;
  state: InstanceState;
  /** Something else must be drawn in its place: it failed and the agent has sent its component again since, or it was left out while the page took over what a server drew. */
  mended: boolean;
  released: boolean;
  /** What it takes of each thing that a surface may hold so much of. Its own place is the one node, drawn or not. */
  readonly holds: Holds;
  readonly positions: Map<string, Position & (() => readonly Held[])>;
  /** The start of every DOM id in it, made when one is asked for. */
  way?: string;
  /** Looks again at what is said of a button in its own markup, because something in that has another name. */
  recheck?: ((button: Element) => void) | undefined;
  /** The element of its component. There while it is in a row. */
  element?: Element | undefined;
  /** What stands on the page while it is not drawn. Null where nothing does. */
  standIn?: Element | null;
  /** What to run when it ends. */
  readonly releases: Set<() => void>;
  /** Ends everything that was made for it. There while it is in a row. */
  end?: (() => void) | undefined;
}

/** One drawing of a surface. */
export interface View {
  readonly surface: SurfaceModel<ComponentImplementation>;
  readonly idPrefix: string;
  /** What the application calls the frame around it. */
  readonly label: string;
  /** Texts stand as they were written: `RenderContext.verbatim`. */
  readonly verbatim: boolean | undefined;
  /** Whose element it is, for each instance on the page, and whose dialog. */
  readonly owners: WeakMap<Element, Held>;
  /** The settings that a person is typing in. */
  readonly typing: Set<Typing>;
  /** While no change is read out, what `aria-live` is otherwise on each element that has it: see `calm`. */
  silent?: Map<Element, string> | undefined;
  /** What every DOM id starts with, made of the prefix when one is asked for. */
  way?: string;
  /** How many instances have a number in their DOM ids. */
  numbered: number;
  /** The comment before the root component. */
  start?: Node | null | undefined;
  /** How much the instances hold that are in their places and stay there, here and in the views beside it, and what waits for room. */
  readonly bounds: Bounds;
  /**
   * What the bindings may still read and look at, together, until the page has its next turn. One message draws all
   * that it changes in one turn, so a short one cannot make thousands of rows each read a large text or a long list.
   */
  readonly budget: Budget;
  /** The text of a value. That of an object in the data is made once for all that show it, until the data changes. */
  text(value: unknown): string;
  /** The rule for an address of a picture, a sound or a film. `./adopt` makes it narrower until the page has taken over. */
  media: (address: unknown) => string | undefined;
  readonly fallbacks: Fallbacks | undefined;
  /** Every element that ever stood in for a component here. One element cannot stand in two places. */
  readonly standIns: WeakSet<Element>;
  readonly messages: Messages | undefined;
  /** The instances that are not drawn: those that may still arrive, and those of which nobody has told the person. */
  readonly absent: Set<Held>;
  /** Called when `absent` has changed, or whether something is left out for room or for work (`Bounds.isShort`), once the drawing is done. */
  told?: () => void;
  /** Tracked: whether the surface is still what the server drew. */
  readonly adopting: () => boolean;
  /** Until the page has taken over: the functions that the server worked out, for `Evaluation.computed`. `./adopt` writes it. */
  computed?: ReadonlySet<string> | undefined;
  /** What looks again at each position that holds something a server did not draw as the page does. `./adopt` runs them in one `commit` when the page has taken over. */
  late?: (() => void)[] | undefined;
  /** Describes the empty box that a server leaves in the place of a component without a view. `./adopt` gives it. */
  box?: (() => unknown) | undefined;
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
  /** Whether the instance belongs in `absent`. */
  miss(instance: Held, isAbsent: boolean): void;
}

export function createView(surface: SurfaceModel<ComponentImplementation>, idPrefix: string, { mediaOrigins, fallbacks, messages, label = '', verbatim }: Pick<MountOptions, 'mediaOrigins' | 'fallbacks' | 'messages' | 'label'> & Verbatim = {}, adopting = (): boolean => false, room = new Room()): View {
  const waiting = new Set<() => void>();
  let busy = false;
  let budget: Budget | undefined;
  let texts = new WeakMap<object, string>();
  let version = -1;
  const [turn, setTurn] = createSignal(0);
  createEffect(() => { turn(); });
  const absent = new Set<Held>();
  let isTelling = false;
  const view: View = {
    surface, idPrefix, label, verbatim, owners: new WeakMap(), typing: new Set(), numbered: 0, bounds: new Bounds(surface.id, write => view.commit(write), () => view.told?.(), room), media: mediaFrom(mediaOrigins), fallbacks, standIns: new WeakSet(), messages, absent, adopting,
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
    miss(instance, isAbsent) {
      if (absent.has(instance) === isAbsent) return;
      if (isAbsent) absent.add(instance);
      else absent.delete(instance);
      if (isTelling) return;
      isTelling = true;
      queueMicrotask(() => {
        isTelling = false;
        view.told?.();
      });
    },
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
  let over = false;
  /** One that has no place. */
  let out: Reference | undefined;
  const instances = createComputed<readonly Held[]>((before = []) => {
    if (over || (parent !== undefined && (parent.released || !isOwn(view, parent)))) return before;
    retries();
    round += 1;
    // As many as there is room for with the places of those that are here, and one more to tell that something is left out.
    const most = bounds.room('nodes') + before.length + 1;
    const all = references(most);
    /** The key of each reference, where there is something that it may stand for already. A first drawing has nothing to compare, and a long id is never put into a key. */
    let keys: readonly string[] | undefined;
    /** Those that stay, by key. */
    let known: Map<string, Held> | undefined;
    if (before.length > 0) {
      keys = all.map(reference => (isLong(reference.id) ? '' : keyOf(view, reference)));
      const staying = new Set(keys);
      known = new Map();
      // An instance stops counting when it is about to leave, before the one in its place is made.
      for (const instance of before) {
        if (staying.has(instance.key) && !isStale(view, instance)) known.set(instance.key, instance);
        else leave(view, instance);
      }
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
      else if (instance !== undefined) now.push(instance);
      else if (bounds.room('nodes') > 0) now.push(instanceOf(view, parent, property, reference, key ?? keyOf(view, reference), round));
      else out = reference;
    }
    now.reverse();
    if (long !== undefined) view.report(new A2uiError('RECURSION_LIMIT_EXCEEDED', `A component whose id has more than ${MAX_PATH} characters is not drawn.`), { componentId: long.id });
    // What was below those that left gave its places back too. So all that were asked for may be there, and more would fit.
    const mayBeCut = out === undefined && all.length >= most && bounds.room('nodes') + now.length + 1 > most;
    if (out === undefined && !mayBeCut) bounds.fits(retry);
    else {
      bounds.wait(retry);
      if (mayBeCut) bounds.freed(true);
      bounds.after(() => { if (out !== undefined) view.surface.report(reportOf(bounds.full('nodes'), out.id)); });
    }
    return now.length === before.length && now.every((instance, index) => instance === before[index]) ? before : now;
  });

  const position: { start?: Node | null } & typeof instances = instances;
  /** What the list shows, or will show after its next write. */
  let placed = instances();
  // A server draws nothing for what is not there, and an empty box for a component that it has no view of. The page makes
  // both anew when it has taken over (docs/design/agent-ui/SSR.md 4.2).
  if (placed.some(({ mended }) => mended)) (view.late ??= []).push(retry);
  /** What it showed before and has yet to let go of. */
  let gone: Held[] = [];
  const endGone = (): void => {
    const ending = gone;
    gone = [];
    for (const instance of ending) {
      // Where whatever is around this ends, its elements have yet to leave the page.
      takeRadiosOut(instance.element);
      instance.end?.();
      // It holds on to the element, and a position keeps the last instances it had.
      instance.end = undefined;
    }
  };
  // Before the list, so that it also holds for a component that ends all this while it is being drawn.
  createEffect(() => () => {
    over = true;
    out = undefined;
    bounds.fits(retry);
    for (const instance of untrack(instances)) leave(view, instance);
    gone = gone.concat(placed);
    placed = [];
    endGone();
    references.release?.();
    // An element must not outlive its place here, and neither must the place that a row of a list had.
    position.start = null;
    if (property.includes('/') && parent?.positions.get(property) === position) parent.positions.delete(property);
  });

  const [rows, setRows] = createSignal(drawable(view, placed));
  // The list has an owner of its own. Core gives each row that it makes at first to the owner of the list too, and an owner
  // holds on to a row that has left for as long as it lives. The list ends its rows by itself.
  const owner: { disposers: (() => void)[] } = { disposers: [] };
  let isFirst = true;
  createEffect(() => () => { for (const end of owner.disposers.splice(0)) end(); });
  const node = runWithOwner(owner, () => createList(
    rows as () => Held[],
    ({ key, round }) => (round === 0 ? key : `${round}~${key}`),
    instance => {
      if (isFirst) owner.disposers.pop();
      const drawn = draw(view, instance, () => view.commit(retry));
      if (over) instance.end?.();
      // Core's type asks for an element, which a server needs to write the key on. A row made here may be any one node.
      return drawn as HTMLElement;
    },
  ));
  isFirst = false;
  const write = (): void => {
    setRows(drawable(view, placed));
    endGone();
  };
  createEffect(on(instances, now => {
    if (now === placed) return;
    const staying = new Set(now);
    for (const instance of placed) if (!staying.has(instance)) {
      gone.push(instance);
      takeRadiosOut(instance.element);
    }
    // Core moves some of those that stay when their order is another one, and does not say which. A new one has no element yet.
    const stayed = placed.filter(instance => instance.element && staying.has(instance));
    let at = 0;
    if (now.some(instance => instance.element && instance !== stayed[at++])) for (const { element } of stayed) namesLater(element, true);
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
  view.bounds.freed(true);
}

/**
 * From here on nothing in the instance follows the data, so what is about to go is not written once more first. It gives
 * back what it holds but its place: one that failed keeps that.
 */
function release(view: View, instance: Held): void {
  view.miss(instance, false);
  if (instance.released) return;
  instance.released = true;
  view.bounds.release(instance.holds);
  for (const position of instance.positions.values()) for (const inner of untrack(position)) leave(view, inner);
}

/**
 * The instances that have a row: the drawn ones, and those that something stands in for. Of the others it reports why
 * they cannot be drawn. What stands in counts as the instance does, by its place.
 */
function drawable(view: View, instances: readonly Held[]): readonly Held[] {
  return instances.filter(instance => {
    if (instance.state === 'resolved' || instance.state === 'failed') return true;
    diagnose(view, instance);
    // A server draws no fallback, so there is none while its HTML is taken over.
    if (instance.standIn === undefined && !instance.released && !untrack(view.adopting)) {
      createUnownedRoot(end => {
        instance.standIn = askStandIn(view, instance);
        if (instance.standIn === null) return end();
        instance.end = end;
      });
    }
    return !!instance.standIn;
  });
}

/** Asks what stands in for an instance, and whether a person has yet to be told of it. Call it in a root of its own, which also keeps what a fallback reads from being tracked. */
function askStandIn(view: View, instance: Held): Element | null {
  let found: Element | null | undefined;
  try {
    found = standIn(view, instance);
    if (found != null) {
      if (!(found instanceof Element) || found.isConnected || view.standIns.has(found)) throw new TypeError('A fallback must return one new element, or null.');
      view.standIns.add(found);
    }
  } catch (detail) {
    found = undefined;
    // With the id, so that it is reported once for a component and not for each of its rows.
    queueMicrotask(() => view.surface.report({ code: 'EXECUTION_ERROR', level: 'error', origin: 'host', componentId: instance.componentId, message: `A fallback of the application threw, for component "${instance.componentId}".`, detail }));
  }
  view.miss(instance, instance.state === 'pending' || found === undefined);
  return found ?? null;
}

/** Whether something else must be drawn in its place: its component came again after it failed, or the run ended without it, or it is waited for once more. */
const isStale = ({ surface }: View, { mended, type, componentId, state }: Held): boolean =>
  mended || (type === undefined && surface.isUnresolved(componentId)) !== (state === 'unresolved-reference');

/** What says which component a reference draws now: its type, where that is from, its id, and in a template its row. */
function keyOf({ surface }: View, { id, suffix }: Reference): string {
  const model = surface.component(id);
  const catalog = model.catalog();
  return `${model.type() ?? ''}${catalog === undefined || catalog.id === surface.catalogId ? '' : `@${catalog.id}`}:${id}${suffix}`;
}

/** A new instance in its place, which counts as one node of the surface from here on. */
function instanceOf({ surface, bounds, adopting }: View, parent: Held | undefined, property: string, { id, scope, suffix }: Reference, key: string, round: number): Held {
  const model = surface.component(id);
  const type = model.type();
  const catalog = model.catalog();
  const holds = noHolds();
  bounds.take('nodes', 1, holds);
  const depth = parent === undefined ? 0 : parent.depth + 1;
  const entry = catalog && own(catalog.components, type ?? '');
  const state = type === undefined ? (surface.isUnresolved(id) ? 'unresolved-reference' : 'pending')
    : isInside(parent, id, scope) ? 'cyclic'
    : entry?.impl === undefined ? 'unknown-type'
    : depth > MAX_NESTING ? 'too-deep'
    : 'resolved';
  // While the page takes over what a server drew: the server drew nothing for it, or an empty box, because the component
  // has no view. Its row is then of no run, which makes the key `~Type:id`, and it is made anew when the page has taken over.
  const waits = untrack(adopting) && (state !== 'resolved' || !!entry?.browserOnly);
  return {
    key, round: waits ? '' : round, componentId: id, type, catalog, scope, suffix, parent, property, depth, state, phrasing: parent?.phrasing || entry?.phrasing,
    mended: waits, released: false, holds, positions: new Map(), releases: new Set(),
  };
}

const implementationOf = (catalog: Catalog<ComponentImplementation> | undefined, type = ''): ComponentImplementation | undefined =>
  catalog && own(catalog.components, type)?.impl;

/** Whether the same component is around it, for the same data. In another row it is another instance. */
function isInside(parent: Instance | undefined, id: string, { path }: Scope): boolean {
  for (let around = parent; around !== undefined; around = around.parent) if (around.componentId === id && around.scope.path === path) return true;
  return false;
}

/** Reports why a component is not drawn. Of a child that has not arrived the engine reports, when the run is over. */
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
 * Draws an instance into its row. A component that throws leaves an empty place, or the application's fallback, and
 * everything around it stands.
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
  if (instance.standIn) return instance.standIn;
  try {
    // When the component throws, core disposes what it had made so far.
    return createUnownedRoot(end => {
      instance.end = end;
      // onCleanup does nothing directly under a root (FORMA-560), so the end of an effect stands for it.
      createEffect(() => () => {
        release(view, instance);
        // Emptied, because a position keeps the last instances it had, and these hold on to the element.
        for (const end of instance.releases) {
          instance.releases.delete(end);
          end();
        }
        instance.recheck = instance.element = undefined;
      });
      const context = new Context(view, instance, place);
      // The empty box of a server for a component without a view is not the component's to draw.
      return dress(instance.round === '' ? view.box?.() : implementationOf(catalog, type)?.render(context), { [ID]: componentId }, element => {
        instance.element = element;
        view.owners.set(element, instance);
        // A view that names its radio buttons itself has put them into its own element by now, and nothing around it yet.
        namesLater(element);
        keepAccessible(view, instance, context, element);
      });
    });
  } catch (error) {
    instance.state = 'failed';
    instance.released = true;
    view.report(error, instance);
    // The report asks the agent for a better component. When it comes, the instance is drawn anew.
    return createUnownedRoot(end => {
      instance.end = end;
      createEffect(on(() => surface.component(componentId).definition(), () => {
        instance.mended = true;
        retry();
      }, { defer: true }));
      return askStandIn(view, instance) ?? nothing();
    });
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
  const selected = { selectionStart, selectionEnd, selectionDirection };
  return () => {
    // Whatever has the focus now was given it on purpose.
    if (!field.isConnected || (root.activeElement !== null && root.activeElement !== document.body)) return;
    field.focus({ preventScroll: true });
    select(field, selected);
  };
}
