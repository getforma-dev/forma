// The message processor. Each message is read, checked against what its surface would become, and only then written.
import { batch, createSignal, runWithOwner, untrack } from '@getforma/core';
import type { AgentToRendererMessage, Component, CreateSurface, RendererCapabilities, RendererDataModel, UpdateComponents, UpdateDataModel, UserAction } from '../generated/types.js';
import { rendererCapabilities, rendererDataModel } from './capabilities.js';
import type { Catalog } from './catalog.js';
import { checkMessage, loadCalled, refusalOf, type CheckScope } from './check.js';
import { DataModel } from './data-model.js';
import { A2uiError, reportOf, type A2uiReport } from './errors.js';
import { copyJson, isObject, nestsDeeper, type Json } from './json.js';
import { MAX_NESTING, MAX_SURFACES, MAX_WARNINGS, MAX_WORK, type Work } from './limits.js';
import { HELD, JUDGED, type Held } from './judged.js';
import { Listeners } from './listeners.js';
import { readOlderKeys } from './older-keys.js';
import { SurfaceModel, type Environment, type SurfaceControl } from './surface.js';
import { FORMA_VALIDATION, settingsOf, type ValidationConfig } from './validation.js';

export interface ProcessorOptions<I = unknown> {
  /**
   * Every catalog a surface may use, in order of preference: of two with one id the first counts. The list never changes.
   * One for another version of the protocol is left out, so what names it is told that it is not here.
   */
  catalogs: readonly Catalog<I>[];
  /** What is let through. The default is FORMA_VALIDATION. */
  validation?: ValidationConfig;
  /** The default is the language of the document. */
  locale?: string;
  timeZone?: string;
  /** The clock of actions and of functions. */
  now?(): Date;
  /** Asked before `openUrl` opens an address that passed the engine's own check. Only `true` opens it, so the answer cannot wait: a promise refuses. */
  onOpenUrl?(url: string): boolean;
}

export interface ExecutionContext {
  /** The settings of this one call, in place of the processor's own. A rule that is left out is strict. */
  validationConfig?: Partial<ValidationConfig>;
}

export class MessageProcessor<out I = unknown> {
  readonly #catalogs: ReadonlyMap<string, Catalog<I>>;
  readonly #validation: ValidationConfig;
  /** See HELD. */
  readonly [HELD] = createSignal(false);
  readonly #environment: Environment & Held;
  readonly #surfaces = new Map<string, SurfaceControl<I>>();
  readonly #created = new Listeners<[surface: SurfaceModel<I>]>();
  readonly #deleted = new Listeners<[surfaceId: string]>();
  readonly #reports = new Listeners<[report: A2uiReport]>();
  readonly #actions = new Listeners<[action: UserAction]>();
  readonly #work: Work = { done: 0 };
  /** The warnings that were given. */
  readonly #warnings = new Set<string>();
  #disposed = false;

  constructor({ catalogs, validation = FORMA_VALIDATION, locale = pageLanguage(), timeZone, now, onOpenUrl }: ProcessorOptions<I>) {
    const byId = new Map<string, Catalog<I>>();
    for (const catalog of catalogs) if (catalog.protocolVersion === '1.0' && !byId.has(catalog.id)) byId.set(catalog.id, catalog);
    this.#catalogs = byId;
    this.#validation = settingsOf(validation);
    this.#environment = { locale, timeZone, now: () => now?.() ?? new Date(), [HELD]: this[HELD][0], ...(onOpenUrl && { onOpenUrl }) };
  }

  /**
   * Applies one message, a list of them or the wrapper `{ messages: [...] }`, in order. Never throws. Each message is
   * applied whole or not at all: one that is refused is reported, and the next is checked against what is there. The
   * call is one batch, so an effect that reads what several messages change runs once, after the last. Past MAX_WORK
   * the rest of the list is refused with one report, and what was applied stays.
   */
  processMessages(messages: unknown, { validationConfig }: ExecutionContext = {}): void {
    const config = validationConfig === undefined ? this.#validation : settingsOf(validationConfig);
    // What a message draws belongs to its surface, and not to an effect that happens to send it (FORMA-336).
    runWithOwner(null, () => batch(() => untrack(() => {
      const list = listOf(messages);
      // A listener may call this too. What that costs counts here as well.
      const limit = this.#work.done + MAX_WORK;
      for (let index = 0; index < list.length; index += 1) {
        if (this.#disposed) return;
        const isOver = this.#work.done >= limit;
        let message: unknown;
        try {
          message = list[index];
          if (isOver) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', 'The messages of one call take too much work. This one and all after it were not applied.');
          if (nestsDeeper(message, MAX_NESTING)) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `Global recursion limit exceeded: a message may nest ${MAX_NESTING} levels deep.`);
          // The caller's object may be live. From here on it is not read again, so what was checked is what is stored.
          message = copyJson(message);
          this.#apply(message, config);
        } catch (error) {
          this.#report({ ...reportOf(error), surfaceId: surfaceIdOf(message) });
        }
        if (isOver) return;
      }
    })));
  }

  /**
   * The end of a run, for one surface or for all: what is still unresolved is reported. That is a missing root, a child
   * that did not arrive, and a component sent since the last call that the root does not reach. A component that a later
   * message left behind is not reported, because no message can delete one. What is still missing at the end of a later
   * run is reported again, so this goes past the surface's own rule of one report until the component is sent again.
   */
  complete(surfaceId?: string): void {
    this.settle(surfaceId);
    if (!this.#validation.requireComplete) return;
    for (const id of surfaceId === undefined ? this.surfaceIds() : [surfaceId]) {
      for (const problem of this.#surfaces.get(id)?.unresolved() ?? []) this.#report({ ...problem, code: 'INTEGRITY_ERROR', level: 'error', origin: 'message', surfaceId: id });
    }
  }

  /**
   * The end of a run that broke off, for one surface or for all: what is still missing does not come, and the page says
   * so to the person. Nothing is reported, because the agent did not get to its end. `complete` does this too.
   */
  settle(surfaceId?: string): void {
    runWithOwner(null, () => batch(() => {
      for (const id of surfaceId === undefined ? this.surfaceIds() : [surfaceId]) this.#surfaces.get(id)?.settle();
    }));
  }

  /** See JUDGED. */
  [JUDGED](surfaceId: string): void {
    this.#surfaces.get(surfaceId)?.unresolved();
  }

  /** The catalogs of this page, preferred first. */
  get catalogs(): readonly Catalog<I>[] {
    return [...this.#catalogs.values()];
  }

  /** An empty processor with the same catalogs and settings. What a list of messages comes to can be seen there, and nobody hears of it. */
  fresh(): MessageProcessor<I> {
    return new MessageProcessor({ catalogs: this.catalogs, validation: this.#validation });
  }

  surface(id: string): SurfaceModel<I> | undefined {
    return this.#surfaces.get(id)?.surface;
  }

  /** The live surfaces, in the order in which they were created. */
  surfaceIds(): string[] {
    return [...this.#surfaces.keys()];
  }

  /** Calls `listener` when a surface was created and its first data and components are in place. */
  onSurfaceCreated(listener: (surface: SurfaceModel<I>) => void): () => void {
    return this.#created.add(listener);
  }

  /** Calls `listener` when a surface is gone. */
  onSurfaceDeleted(listener: (surfaceId: string) => void): () => void {
    return this.#deleted.add(listener);
  }

  /** Calls `listener` with everything that went wrong or was ignored. `toWireError` says which reports the agent gets. */
  onReport(listener: (report: A2uiReport) => void): () => void {
    return this.#reports.add(listener);
  }

  /** Hands a report to the listeners of `onReport`. For whatever carries the messages here: a surface has its own. */
  report(report: A2uiReport): void {
    this.#report(report);
  }

  /** Calls `listener` with each action for the agent. */
  onAction(listener: (action: UserAction) => void): () => void {
    return this.#actions.add(listener);
  }

  /**
   * What this page can draw, for the agent: its catalogs, preferred first. `includeInlineCatalogs` adds their documents.
   * Turn that on only for an agent that is known to take them.
   */
  getRendererCapabilities({ includeInlineCatalogs = false }: { includeInlineCatalogs?: boolean } = {}): Promise<RendererCapabilities> {
    return rendererCapabilities(this.catalogs, includeInlineCatalogs, error => this.#hostFailed('', error));
  }

  /**
   * A copy of the data of each surface that was created with `sendDataModel`, what a person typed included. Send it only
   * to the agent that made the surfaces. Undefined without such a surface.
   */
  getRendererDataModel(): RendererDataModel | undefined {
    return rendererDataModel([...this.#surfaces.values()].map(({ surface }) => surface));
  }

  /** The data subscriptions that are live, over all surfaces. */
  activeSubscriptions(): number {
    let count = 0;
    for (const { surface } of this.#surfaces.values()) count += surface.dataModel.activeSubscriptions;
    return count;
  }

  /** Deletes every surface as a message would, then drops every listener. Later calls of processMessages do nothing. */
  dispose(): void {
    this.#disposed = true;
    for (const id of this.surfaceIds()) this.#deleteSurface(id);
    for (const listeners of [this.#created, this.#deleted, this.#reports, this.#actions]) listeners.close();
  }

  /** Checks a message and applies it, or throws why it may not be applied. Until every check has passed nothing changes. */
  #apply(message: unknown, config: ValidationConfig): void {
    const scope: CheckScope = { catalog: id => this.#catalogs.get(id), surface: id => this.#surfaces.get(id)?.surface };
    readOlderKeys(message, scope);
    const problems = checkMessage(message, scope);
    const refusal = refusalOf(problems, config);
    if (refusal !== undefined) throw refusal;
    for (const { rule, ...problem } of problems) {
      // For an unknown element the renderer draws a fallback, and reports that.
      if (rule !== 'allowUnknownElements') this.#report({ ...problem, level: 'warning', origin: 'message', surfaceId: surfaceIdOf(message) });
    }

    // What a function loads later is asked for before anything is drawn, so that a press finds it there.
    loadCalled(JSON.stringify(message), this.catalogs);

    const sent = message as AgentToRendererMessage;
    if ('createSurface' in sent) this.#createSurface(sent.createSurface, config);
    else if ('updateComponents' in sent) this.#updateComponents(sent.updateComponents, config);
    else if ('updateDataModel' in sent) this.#updateDataModel(sent.updateDataModel);
    else if ('deleteSurface' in sent) this.#deleteSurface(sent.deleteSurface.surfaceId);
    else if ('callRendererFunction' in sent || 'agentFunctionResponse' in sent) this.#report({ code: 'VALIDATION_FAILED', level: 'warning', origin: 'message', message: 'Function calls between agent and renderer are not supported. The message was ignored.', surfaceId: surfaceIdOf(sent) });
  }

  #createSurface({ surfaceId, catalogId, sendDataModel = false, dataModel = {}, components, metadata }: CreateSurface, config: ValidationConfig): void {
    if (this.#surfaces.has(surfaceId)) throw new A2uiError('INTEGRITY_ERROR', `Surface already exists: ${surfaceId}.`);
    if (this.#surfaces.size >= MAX_SURFACES) throw new A2uiError('INTEGRITY_ERROR', `Surface ${surfaceId} is one too many: ${MAX_SURFACES} may be live.`);

    // Nobody can see the surface until it is in the table, so its data is laid down as its first state.
    const hostFailed = (error: unknown): void => this.#hostFailed(surfaceId, error);
    const control = SurfaceModel.create<I>({
      id: surfaceId, catalogId, sendDataModel, metadata, hostFailed,
      environment: this.#environment, work: this.#work,
      dataModel: new DataModel(dataModel as Json, hostFailed, this.#work),
      catalog: id => this.#catalogs.get(id),
      dispatch: action => this.#actions.emit(hostFailed, action),
      report: report => this.#report(report),
    });
    if (components !== undefined) this.#store(control, components, config);
    this.#surfaces.set(surfaceId, control);
    this.#created.emit(hostFailed, control.surface);
  }

  #updateComponents({ surfaceId, components }: UpdateComponents, config: ValidationConfig): void {
    this.#store(this.#existing(surfaceId), components, config);
  }

  #updateDataModel({ surfaceId, path = '/', value }: UpdateDataModel): void {
    this.#existing(surfaceId).write(path, value as Json);
  }

  /** Deleting a surface that does not exist does nothing. */
  #deleteSurface(surfaceId: string): void {
    const control = this.#surfaces.get(surfaceId);
    if (control === undefined) return;
    this.#surfaces.delete(surfaceId);
    control.dispose();
    this.#deleted.emit(error => this.#hostFailed(surfaceId, error), surfaceId);
  }

  #existing(surfaceId: string): SurfaceControl<I> {
    const control = this.#surfaces.get(surfaceId);
    if (control === undefined) throw new A2uiError('INTEGRITY_ERROR', `Surface not found for message: ${surfaceId}.`);
    return control;
  }

  /** The components of one message that checkMessage let through. */
  #store(control: SurfaceControl<I>, components: readonly Component[], config: ValidationConfig): void {
    const seen = new Set<string>();
    control.store(components.flatMap((component, index) => {
      const { id, '@catalogId': named } = component;
      if (seen.has(id)) throw new A2uiError('INTEGRITY_ERROR', `Duplicate component ID: '${id}'.`, { path: `/components/${index}/id`, componentId: id });
      seen.add(id);
      // checkMessage found it.
      const catalog = control.surface.resolveCatalog(named);
      return catalog === undefined ? [] : [{ component, catalog }];
    }), config);
  }

  #report(report: A2uiReport): void {
    if (report.level === 'warning') {
      const kind = `${report.code} ${report.message}`;
      if (this.#warnings.has(kind) || this.#warnings.size >= MAX_WARNINGS) return;
      this.#warnings.add(kind);
    }
    // A listener that also throws on the report of its own failure is not told again.
    // A report can come out of an effect, which must not depend on what a listener reads.
    untrack(() => this.#reports.emit(error => { if (report.origin !== 'host') this.#hostFailed(report.surfaceId, error); }, report));
  }

  /** A callback of the application threw. That is no fault of the message, and what was applied stays. */
  #hostFailed(surfaceId: string, detail: unknown): void {
    this.#report({ code: 'EXECUTION_ERROR', level: 'error', origin: 'host', message: 'A callback of the application threw.', surfaceId, detail });
  }
}

/** The messages of a call. The wrapper is for a transport that asks for an object, and holds nothing but the list. */
function listOf(messages: unknown): readonly unknown[] {
  try {
    if (Array.isArray(messages)) return messages;
    if (isObject(messages) && Array.isArray(messages.messages) && Object.keys(messages).length === 1) return messages.messages;
  } catch {
    // A live object of the caller. To copy it fails too, and that is reported.
  }
  return [messages];
}

/** The surface a message is about, or "" when it names none, or more than one. */
function surfaceIdOf(message: unknown): string {
  try {
    const ids = isObject(message) ? Object.values(message).flatMap(body => (isObject(body) && typeof body.surfaceId === 'string' ? [body.surfaceId] : [])) : [];
    return ids.length === 1 ? ids[0] as string : '';
  } catch {
    // A live object of the caller, whose copy failed for the same reason.
    return '';
  }
}

/** Read without the DOM's types: the engine also runs where there is no document. */
function pageLanguage(): string {
  const { document } = globalThis as { document?: { documentElement?: { lang?: string } } };
  return document?.documentElement?.lang || Intl.DateTimeFormat().resolvedOptions().locale;
}
