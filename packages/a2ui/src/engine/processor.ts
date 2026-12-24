// The message processor. Each message is read, checked against what its surface would become, and only then written.
import { batch, untrack } from '@getforma/core';
import { check } from '../../../shared/check.js';
import { A2UI_SCHEMA, AGENT_TO_RENDERER_MESSAGE } from '../generated/schema.js';
import type { AgentToRendererMessage, Component, CreateSurface, UpdateComponents, UpdateDataModel, UserAction } from '../generated/types.js';
import type { Catalog } from './catalog.js';
import { DataModel } from './data-model.js';
import { A2uiError, describeIssue, reportOf, type A2uiReport } from './errors.js';
import { copyJson, isObject, isPrototypeKey, nestsDeeper, type Json } from './json.js';
import { MAX_COMPONENTS, MAX_NESTING, MAX_SURFACES, MAX_WARNINGS } from './limits.js';
import { Listeners } from './listeners.js';
import { isPointer } from './pointer.js';
import { SurfaceModel, type Candidate, type Environment, type SurfaceControl } from './surface.js';

export interface ProcessorOptions<I = unknown> {
  /** Every catalog a surface may use, in order of preference: of two with one id the first counts. The list never changes. */
  catalogs: readonly Catalog<I>[];
  /** The default is the language of the document. */
  locale?: string;
  timeZone?: string;
  /** The clock of actions and of functions. */
  now?(): Date;
  /** Asked before `openUrl` opens an address that passed the engine's own check. Only `true` opens it, so the answer cannot wait: a promise refuses. */
  onOpenUrl?(url: string): boolean;
}

export class MessageProcessor<out I = unknown> {
  private readonly catalogs: ReadonlyMap<string, Catalog<I>>;
  private readonly environment: Environment;
  private readonly surfaces = new Map<string, SurfaceControl<I>>();
  private readonly created = new Listeners<[surface: SurfaceModel<I>]>();
  private readonly deleted = new Listeners<[surfaceId: string]>();
  private readonly reports = new Listeners<[report: A2uiReport]>();
  private readonly actions = new Listeners<[action: UserAction]>();
  /** The warnings that were given. */
  private readonly warnings = new Set<string>();
  private disposed = false;

  constructor({ catalogs, locale = pageLanguage(), timeZone, now, onOpenUrl }: ProcessorOptions<I>) {
    const byId = new Map<string, Catalog<I>>();
    for (const catalog of catalogs) if (!byId.has(catalog.id)) byId.set(catalog.id, catalog);
    this.catalogs = byId;
    this.environment = { locale, timeZone, now: () => now?.() ?? new Date(), ...(onOpenUrl && { onOpenUrl }) };
  }

  /**
   * Applies one message or a list of them, in order. Never throws. Each message is applied whole or not at all: one
   * that is refused is reported, and the next is checked against what is there. The call is one batch, so an effect
   * that reads what several messages change runs once, after the last.
   */
  processMessages(messages: unknown): void {
    batch(() => untrack(() => {
      const list: readonly unknown[] = Array.isArray(messages) ? messages : [messages];
      for (let index = 0; index < list.length; index += 1) {
        if (this.disposed) return;
        let message: unknown;
        try {
          message = list[index];
          if (nestsDeeper(message, MAX_NESTING)) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `Global recursion limit exceeded: a message may nest ${MAX_NESTING} levels deep.`);
          // The caller's object may be live. From here on it is not read again, so what was checked is what is stored.
          message = copyJson(message);
          this.apply(readMessage(message));
        } catch (error) {
          this.report({ ...reportOf(error), surfaceId: surfaceIdOf(message) });
        }
      }
    }));
  }

  surface(id: string): SurfaceModel<I> | undefined {
    return this.surfaces.get(id)?.surface;
  }

  /** The live surfaces, in the order in which they were created. */
  surfaceIds(): string[] {
    return [...this.surfaces.keys()];
  }

  /** Calls `listener` when a surface was created and its first data and components are in place. */
  onSurfaceCreated(listener: (surface: SurfaceModel<I>) => void): () => void {
    return this.created.add(listener);
  }

  /** Calls `listener` when a surface is gone. */
  onSurfaceDeleted(listener: (surfaceId: string) => void): () => void {
    return this.deleted.add(listener);
  }

  /** Calls `listener` with everything that went wrong or was ignored. `toWireError` says which reports the agent gets. */
  onReport(listener: (report: A2uiReport) => void): () => void {
    return this.reports.add(listener);
  }

  /** Calls `listener` with each action for the agent. */
  onAction(listener: (action: UserAction) => void): () => void {
    return this.actions.add(listener);
  }

  /** The data subscriptions that are live, over all surfaces. */
  activeSubscriptions(): number {
    let count = 0;
    for (const { surface } of this.surfaces.values()) count += surface.dataModel.activeSubscriptions;
    return count;
  }

  /** Deletes every surface as a message would, then drops every listener. Later calls of processMessages do nothing. */
  dispose(): void {
    this.disposed = true;
    for (const id of this.surfaceIds()) this.deleteSurface(id);
    for (const listeners of [this.created, this.deleted, this.reports, this.actions]) listeners.close();
  }

  private apply(sent: AgentToRendererMessage): void {
    if ('createSurface' in sent) this.createSurface(sent.createSurface);
    else if ('updateComponents' in sent) this.updateComponents(sent.updateComponents);
    else if ('updateDataModel' in sent) this.updateDataModel(sent.updateDataModel);
    else if ('deleteSurface' in sent) this.deleteSurface(sent.deleteSurface.surfaceId);
    else this.report({ code: 'VALIDATION_FAILED', level: 'warning', origin: 'message', message: 'Function calls between agent and renderer are not supported. The message was ignored.', surfaceId: surfaceIdOf(sent) });
  }

  private createSurface({ surfaceId, catalogId, sendDataModel = false, dataModel = {}, components = [], metadata }: CreateSurface): void {
    if (isPrototypeKey(surfaceId)) throw new A2uiError('VALIDATION_FAILED', 'surfaceId is not valid.', { path: '/surfaceId' });
    if (this.surfaces.has(surfaceId)) throw new A2uiError('INTEGRITY_ERROR', `Surface already exists: ${surfaceId}.`);
    if (catalogId !== undefined && !this.catalogs.has(catalogId)) throw new A2uiError('CATALOG_NOT_FOUND', `Catalog not found: ${catalogId}.`, { path: '/catalogId' });
    if (this.surfaces.size >= MAX_SURFACES) throw new A2uiError('INTEGRITY_ERROR', `Surface ${surfaceId} is one too many: ${MAX_SURFACES} may be live.`);

    // Nobody can see the surface until it is in the table, so its data is laid down as its first state.
    const hostFailed = (error: unknown): void => this.hostFailed(surfaceId, error);
    const control = SurfaceModel.create<I>({
      id: surfaceId, catalogId, sendDataModel, metadata, hostFailed,
      environment: this.environment,
      dataModel: new DataModel(dataModel as Json, hostFailed),
      catalog: id => this.catalogs.get(id),
      dispatch: action => this.actions.emit(hostFailed, action),
      report: report => this.report(report),
    });
    const candidate = this.candidate(control, components);
    this.surfaces.set(surfaceId, control);
    candidate.incoming.forEach(control.store);
    this.created.emit(hostFailed, control.surface);
  }

  private updateComponents({ surfaceId, components }: UpdateComponents): void {
    const control = this.existing(surfaceId);
    this.candidate(control, components).incoming.forEach(control.store);
  }

  private updateDataModel({ surfaceId, path = '/', value }: UpdateDataModel): void {
    if (!isPointer(path)) throw new A2uiError('VALIDATION_FAILED', `Invalid path syntax: "${path}".`, { path: '/path' });
    this.existing(surfaceId).surface.dataModel.set(path, value as Json);
  }

  /** Deleting a surface that does not exist does nothing. */
  private deleteSurface(surfaceId: string): void {
    const control = this.surfaces.get(surfaceId);
    if (control === undefined) return;
    this.surfaces.delete(surfaceId);
    control.dispose();
    this.deleted.emit(error => this.hostFailed(surfaceId, error), surfaceId);
  }

  private existing(surfaceId: string): SurfaceControl<I> {
    const control = this.surfaces.get(surfaceId);
    if (control === undefined) throw new A2uiError('INTEGRITY_ERROR', `Surface not found for message: ${surfaceId}.`);
    return control;
  }

  /** What the surface would become with these components. Throws if it may not. */
  private candidate(control: SurfaceControl<I>, components: readonly Component[]): Candidate<I> {
    const candidate = control.candidate(components.map((component, index) => ({ component, catalog: this.catalogOf(component, index, control.surface) })));
    this.check(candidate);
    return candidate;
  }

  /** The catalog a component belongs to: the one it names, else the surface's default. There is no other fallback. */
  private catalogOf({ id, '@catalogId': named }: Component, index: number, surface: SurfaceModel<I>): Catalog<I> {
    const catalog = surface.resolveCatalog(named);
    if (catalog !== undefined) return catalog;
    throw new A2uiError('CATALOG_NOT_FOUND', named === undefined
      ? `Component "${id}" names no catalog, and surface "${surface.id}" has no default catalogId.`
      : `Catalog not found: ${named} (named by component "${id}").`, { path: `/components/${index}`, componentId: id });
  }

  /** The check phase: every rule about the candidate as a whole. A rule throws, and nothing was written yet. */
  private check({ surfaceId, incoming, idCount }: Candidate<I>): void {
    incoming.forEach(({ component: { id } }, index) => {
      if (isPrototypeKey(id)) throw new A2uiError('VALIDATION_FAILED', `components/${index}/id is not valid.`, { path: `/components/${index}/id` });
    });
    if (idCount > MAX_COMPONENTS) throw new A2uiError('INTEGRITY_ERROR', `Surface ${surfaceId} would hold more than ${MAX_COMPONENTS} components.`, { path: '/components' });
  }

  private report(report: A2uiReport): void {
    if (report.level === 'warning') {
      const kind = `${report.code} ${report.message}`;
      if (this.warnings.has(kind) || this.warnings.size >= MAX_WARNINGS) return;
      this.warnings.add(kind);
    }
    // A listener that also throws on the report of its own failure is not told again.
    // A report can come out of an effect, which must not depend on what a listener reads.
    untrack(() => this.reports.emit(error => { if (report.origin !== 'host') this.hostFailed(report.surfaceId, error); }, report));
  }

  /** A callback of the application threw. That is no fault of the message, and what was applied stays. */
  private hostFailed(surfaceId: string, detail: unknown): void {
    this.report({ code: 'EXECUTION_ERROR', level: 'error', origin: 'host', message: 'A callback of the application threw.', surfaceId, detail });
  }
}

/** The message, if it follows the protocol's schema. An unknown property is passed over. */
function readMessage(message: unknown): AgentToRendererMessage {
  const issues = check(A2UI_SCHEMA, AGENT_TO_RENDERER_MESSAGE, message).filter(({ kind }) => kind !== 'unknown');
  // Of a message in another version nothing else can be said.
  const issue = issues.find(({ path }) => path === '/version') ?? issues[0];
  if (issue === undefined) return message as AgentToRendererMessage;

  const { path, kind } = issue;
  if (path === '/version') {
    const { version } = message as { version?: unknown };
    throw new A2uiError('VALIDATION_FAILED', kind === 'missing' ? 'Missing required version field.' : `Unsupported protocol version${typeof version === 'string' ? ` '${version}'` : ''}.`, { path });
  }
  if (path === '' && kind === 'conflict') throw new A2uiError('VALIDATION_FAILED', `Message contains multiple conflicting update actions: ${[issue.expected].flat().join(', ')}.`);
  if (path === '' && kind === 'variant') {
    const unknown = Object.keys(message as object).find(key => key !== 'version');
    throw new A2uiError('VALIDATION_FAILED', unknown === undefined ? 'The message holds no action.' : `action '${unknown}' is not supported in protocol version 1.0.`);
  }
  // A path is given from the body of the operation, as the standard gives it.
  const place = path.replace(/^\/[^/]*/, '');
  throw new A2uiError('VALIDATION_FAILED', describeIssue(issue, place), { path: place });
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
