import { createEffect, createRoot, createSignal, onCleanup } from '@getforma/core';
import { MessageProcessor, newBudget, PERMISSIVE_VALIDATION, type A2uiReport, type Catalog, type DataModel, type Evaluation, type ProcessorOptions, type Read, type SurfaceModel, type UserAction } from '../../src/engine.js';

/** A catalog with nothing in it. These tests are about what the engine does with a component, so they let every type through. */
export const CATALOG: Catalog = { id: 'urn:test:catalog', protocolVersion: '1.0', components: {}, functions: {} };

type Body = Record<string, unknown>;
const message = (operation: string, body: Body): Body => ({ version: '1.0', [operation]: body });
/** `catalogId: undefined` leaves the catalog out. */
export const create = (surfaceId = 's', body: Body = {}): Body => message('createSurface', JSON.parse(JSON.stringify({ surfaceId, catalogId: CATALOG.id, ...body })) as Body);
export const components = (...list: Body[]): Body => message('updateComponents', { surfaceId: 's', components: list });
export const data = (path: string, value: unknown, surfaceId = 's'): Body => message('updateDataModel', { surfaceId, path, value });
export const remove = (surfaceId = 's'): Body => message('deleteSurface', { surfaceId });

/** A processor that writes down what it reports and dispatches. */
export function start(options: Partial<ProcessorOptions> = {}) {
  const processor = new MessageProcessor({ catalogs: [CATALOG], validation: PERMISSIVE_VALIDATION, ...options });
  const reports: A2uiReport[] = [];
  const actions: UserAction[] = [];
  processor.onReport(report => reports.push(report));
  processor.onAction(action => actions.push(action));
  return { processor, reports, actions, codes: () => reports.map(({ code, surfaceId }) => [code, surfaceId]) };
}

/** A processor with one surface, `s`. */
export function startSurface(body: Body = {}, options: Partial<ProcessorOptions> = {}) {
  const started = start(options);
  started.processor.processMessages(create('s', body));
  const surface = started.processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(started.reports));
  return { ...started, surface, model: surface.dataModel };
}

export const evaluationOf = (surface: SurfaceModel, more: Partial<Evaluation> = {}): Evaluation => ({
  surface, scope: { path: '/' }, read: path => surface.dataModel.get(path), isUserActivated: false, inAction: false, budget: newBudget(), ...more,
});

/**
 * A binding as the renderer makes one: `evaluate` reads through a Read that subscribes to each path, and runs again when
 * one of them changes. Returns how often it ran, what it gave, and the way to end it.
 */
export function bind<T>(model: DataModel, evaluate: (read: Read) => T) {
  const binding = { runs: 0, value: undefined as T | undefined, dispose: () => {} };
  createRoot(dispose => {
    binding.dispose = dispose;
    const [version, setVersion] = createSignal(0);
    createEffect(() => {
      const held = new Map<string, { unsubscribe(): void }>();
      onCleanup(() => held.forEach(subscription => subscription.unsubscribe()));
      version();
      binding.runs += 1;
      binding.value = evaluate(path => {
        if (!held.has(path)) held.set(path, model.subscribe(path, () => setVersion(count => count + 1)));
        return model.get(path);
      });
    });
  });
  return binding;
}
