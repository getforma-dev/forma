// One surface: its components, its data, and its way back to the processor that made it.
import { createSignal, untrack } from '@getforma/core';
import type { Component, Metadata, UserAction } from '../generated/types.js';
import type { Catalog } from './catalog.js';
import { indexCallIn, references } from './check.js';
import type { DataModel } from './data-model.js';
import { A2uiError, type A2uiReport, type ReportCode } from './errors.js';
import { asKey, jsonEquals, own, type Json } from './json.js';
import { MAX_COMPONENTS, type Work } from './limits.js';
import { Listeners } from './listeners.js';
import { parsePointer } from './pointer.js';
import { componentTree, listOf, type ComponentTree, type Placed } from './topology.js';
import type { ValidationConfig } from './validation.js';

/** What the page is, for everything that runs in a surface. One object for every surface of a processor. */
export interface Environment {
  readonly locale: string;
  /** Not `readonly` for `./adopt` alone: a page that names none takes the one that a server drew with. */
  timeZone: string | undefined;
  now(): Date;
  /** Asked before `openUrl` opens an address that passed the engine's own check. Only `true` opens it, so the answer cannot wait: a promise refuses. */
  onOpenUrl?(url: string): boolean;
  /** Tracked: HELD of `engine/judged.ts`. */
  held(): boolean;
}

/** One component id of a surface. Every reader is tracked, and there is one object for one id, also before it arrives. */
export interface ComponentModel<I = unknown> {
  readonly id: string;
  /** Undefined until the component arrives. */
  type(): string | undefined;
  /** The catalog the component was checked against. */
  catalog(): Catalog<I> | undefined;
  /** The property as it was sent, with its bindings in it. It wakes a reader only when the JSON of this property changes. */
  property(name: string): unknown;
  has(name: string): boolean;
  /** The whole component, for the inspector and tests: it wakes a reader when anything in the component changes. */
  definition(): Component | undefined;
}

/** A component with the catalog it belongs to. */
export interface ResolvedComponent<I = unknown> {
  readonly component: Component;
  readonly catalog: Catalog<I>;
}

/** What the processor gives a surface it makes. */
export interface SurfaceHost<I> {
  readonly id: string;
  readonly catalogId: string | undefined;
  readonly sendDataModel: boolean;
  readonly metadata: Metadata | undefined;
  readonly environment: Environment;
  readonly dataModel: DataModel;
  /** Where every surface of a processor writes down what its messages cost. */
  readonly work: Work;
  catalog(id: string): Catalog<I> | undefined;
  dispatch(action: UserAction): void;
  report(report: A2uiReport): void;
  hostFailed(error: unknown): void;
}

/** The processor's own handle on a surface. Nothing else can store a component or end the surface. */
export interface SurfaceControl<I> {
  readonly surface: SurfaceModel<I>;
  /**
   * Stores the components of one message, each whole, and keeps the objects it is given. Throws before anything that
   * can be read has changed if the surface may not become what they make of it. Call it in a batch: a reader must not
   * see half a message.
   */
  store(incoming: readonly ResolvedComponent<I>[], config: ValidationConfig): void;
  /** Writes to the data. Throws before anything has changed if it may not. */
  write(path: string, value: Json | undefined): void;
  /** What a run left open: see ComponentTree. */
  unresolved: ComponentTree['unresolved'];
  /** The run is over: see `SurfaceModel.isUnresolved` and `isSettled`. */
  settle(): void;
  /** Tells the onDisposed listeners, then ends the data model. */
  dispose(): void;
}

/** A signal. With methods, not functions, so that a surface whose components can be drawn is also a `SurfaceModel` of anything. */
interface Cell<T> {
  get(): T;
  set(value: T): void;
}

function cell<T>(initial: T): Cell<T> {
  const [get, set] = createSignal(initial);
  // A message is data, so a value is never taken for a function that updates one.
  return { get, set: value => set(() => value) };
}

class StoredComponent<I> implements ComponentModel<I> {
  readonly id: string;
  /** Untracked, for the processor. */
  current: ResolvedComponent<I> | undefined;
  /** How many runs had ended when it was last sent. */
  since = 0;
  readonly #whole = cell<ResolvedComponent<I> | undefined>(undefined);
  readonly #from = cell<Catalog<I> | undefined>(undefined);
  /** One signal per property that somebody has read. */
  readonly #properties = new Map<string, Cell<unknown>>();

  constructor(id: string) {
    this.id = id;
  }

  type(): string | undefined {
    return this.property('component') as string | undefined;
  }

  catalog(): Catalog<I> | undefined {
    return this.#from.get();
  }

  property(name: string): unknown {
    let signal = this.#properties.get(name);
    if (signal === undefined) this.#properties.set(name, signal = cell(this.#sent(name)));
    return signal.get();
  }

  has(name: string): boolean {
    return this.property(name) !== undefined;
  }

  definition(): Component | undefined {
    return this.#whole.get()?.component;
  }

  store({ component, catalog }: ResolvedComponent<I>, runs: number): void {
    // Also when it is the same: a full paint says all of it again, and brings its data after it.
    this.since = runs;
    if (catalog === this.current?.catalog && jsonEquals(this.current.component, component)) return;
    // A property that did not change keeps its old value, so its signal is set to what it holds and wakes nobody.
    const members = Object.entries(component).map(([name, value]) => {
      const before = this.#sent(name);
      return [name, jsonEquals(before, value) ? before : value];
    });
    this.current = { component: Object.fromEntries(members) as Component, catalog };
    this.#from.set(catalog);
    this.#whole.set(this.current);
    for (const [name, property] of this.#properties) property.set(this.#sent(name));
  }

  #sent(name: string): unknown {
    return this.current && own(this.current.component, name);
  }
}

/** Made only by MessageProcessor. */
export class SurfaceModel<out I = unknown> {
  readonly id: string;
  readonly rootId = 'root';
  /** The surface's default catalog. */
  readonly catalogId: string | undefined;
  readonly sendDataModel: boolean;
  readonly environment: Environment;
  readonly dataModel: DataModel;
  /** What the functions keep between calls: see `FunctionContext.once`. */
  readonly kept = new Map<string, unknown>();

  readonly #host: SurfaceHost<I>;
  readonly #tree: ComponentTree;
  /** Every id that was read, sent or named by a component, up to MAX_COMPONENTS. Nothing leaves it: an effect may still hold a signal of any of them. */
  private readonly models = new Map<string, StoredComponent<I>>();
  /** The codes already reported for a component, until it is sent again. */
  readonly #reported = new Map<string, Set<ReportCode>>();
  readonly #disposedListeners = new Listeners<[]>();
  /** The ids that had no component when the last run ended. */
  readonly #unresolved = cell<ReadonlySet<string>>(new Set());
  /** How many runs have ended. */
  readonly #runs = cell(0);
  #disposed = false;

  private constructor(host: SurfaceHost<I>) {
    this.#host = host;
    this.id = host.id;
    this.catalogId = host.catalogId;
    this.sendDataModel = host.sendDataModel;
    this.environment = host.environment;
    this.dataModel = host.dataModel;
    this.#tree = componentTree(() => host.dataModel.get('/'), host.work);
  }

  /** For the message processor only. */
  static create<I>(host: SurfaceHost<I>): SurfaceControl<I> {
    const surface = new SurfaceModel<I>(host);
    return {
      surface,
      store: (incoming, config) => surface.#store(incoming, config),
      write: (path, value) => {
        surface.#tree.acceptData(parsePointer(path), value);
        surface.dataModel.set(path, value);
      },
      unresolved: surface.#tree.unresolved,
      settle: () => {
        surface.#runs.set(untrack(() => surface.#runs.get()) + 1);
        // The root is awaited also when nobody has named it.
        surface.#model(surface.rootId);
        const ids = [...surface.models.values()].filter(({ current }) => current === undefined).map(({ id }) => id);
        const before = untrack(() => surface.#unresolved.get());
        if (ids.length !== before.size || !ids.every(id => before.has(id))) surface.#unresolved.set(new Set(ids));
      },
      dispose: () => surface.#dispose(),
    };
  }

  /**
   * The same object for the same id, before and after the component arrives. An id that is one too many for the surface
   * gives an object that is not kept and stays empty: no component of that id can arrive any more.
   */
  component(id: string): ComponentModel<I> {
    if (this.models.has(id) || this.models.size < MAX_COMPONENTS) return this.#model(id);
    this.report({ code: 'INTEGRITY_ERROR', level: 'warning', origin: 'message', message: `Surface ${this.id} names more than ${MAX_COMPONENTS} components. The others are left out.` });
    return new StoredComponent<I>(id);
  }

  /** The ids of the components that have arrived, in the order in which they were first asked for or sent. */
  componentIds(): string[] {
    return [...this.models.values()].filter(model => model.current !== undefined).map(model => model.id);
  }

  /**
   * Tracked: whether the last run ended without this component. It stays so until the component arrives, also while
   * another run is open: nobody has said that this one brings it.
   */
  isUnresolved(id: string): boolean {
    return this.#unresolved.get().has(id) && this.component(id).type() === undefined;
  }

  /**
   * Tracked: whether a run has ended since this component was last sent. Until then a value that it is bound to may be on
   * its way. One that is sent again as it was wakes nobody: what was said of it stands until something else changes.
   */
  isSettled(id: string): boolean {
    const model = this.component(id);
    return model.definition() !== undefined && this.#runs.get() > (this.models.get(id)?.since ?? 0);
  }

  /** The catalog of that id, or the surface's default when none is given. Undefined when the page does not have it. */
  resolveCatalog(catalogId: string | undefined = this.catalogId): Catalog<I> | undefined {
    return catalogId === undefined ? undefined : this.#host.catalog(catalogId);
  }

  /** What `createSurface` said. No message changes it. */
  metadata(): Metadata | undefined {
    return this.#host.metadata;
  }

  /** Hands an action to the listeners of `MessageProcessor.onAction`. A surface that is gone sends nothing. */
  dispatch(action: UserAction): void {
    if (!this.#disposed) this.#host.dispatch(action);
  }

  /**
   * Hands a report to the listeners of `MessageProcessor.onReport`: an error once for each component and code, until the
   * component is sent again. The processor gives a warning once by itself.
   */
  report(report: Omit<A2uiReport, 'surfaceId'>): void {
    const { componentId, code, level } = report;
    if (componentId !== undefined && level === 'error') {
      const codes = this.#reported.get(componentId) ?? new Set();
      if (codes.has(code)) return;
      this.#reported.set(componentId, codes.add(code));
    }
    this.#host.report({ ...report, surfaceId: this.id });
  }

  /**
   * Calls `listener` once, when the surface is deleted or its processor is disposed. A later listener is never called.
   * Make no surface of the same id in it: `onSurfaceDeleted` is told of this one only afterwards. Do that there.
   */
  onDisposed(listener: () => void): () => void {
    return this.#disposedListeners.add(listener);
  }

  #model(id: string): StoredComponent<I> {
    let model = this.models.get(id);
    if (model === undefined) {
      model = new StoredComponent<I>(asKey(id));
      this.models.set(model.id, model);
    }
    return model;
  }

  #store(incoming: readonly ResolvedComponent<I>[], config: ValidationConfig): void {
    const placed = incoming.map(({ component, catalog }): Placed => {
      const { id, component: type, '@metadata': _, ...settings } = component;
      const table = own(catalog.components, type)?.table;
      return { id: asKey(id), type, table, references: table === undefined ? [] : references(table, component).map(reference => ({ ...reference, list: listOf(reference) })), indexCall: indexCallIn(settings) };
    });
    // A child that is named costs memory too, whether it comes or not.
    const ids = new Set(placed.flatMap(({ id, references }) => [id, ...references.map(({ componentId }) => componentId)]));
    let count = this.models.size;
    for (const id of ids) if (!this.models.has(id)) count += 1;
    if (count > MAX_COMPONENTS) throw new A2uiError('INTEGRITY_ERROR', `Surface ${this.id} would hold more than ${MAX_COMPONENTS} components.`, { path: '/components' });
    this.#tree.accept(placed, config);

    ids.forEach(id => this.#model(id));
    const runs = untrack(() => this.#runs.get());
    for (const resolved of incoming) {
      this.#model(resolved.component.id).store(resolved, runs);
      this.#reported.delete(resolved.component.id);
    }
  }

  #dispose(): void {
    this.#disposed = true;
    this.#disposedListeners.emit(this.#host.hostFailed);
    this.#disposedListeners.close();
    this.dataModel.dispose();
  }
}
