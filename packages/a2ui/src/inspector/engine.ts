// What changes a surface, as plain data, and an engine that does it again. Without a page: the replay draws it.
import { MessageProcessor } from '../engine/processor.js';
import type { Catalog } from '../engine/catalog.js';
import type { Component } from '../generated/types.js';
import { PERMISSIVE_VALIDATION } from '../engine/validation.js';

/** A message that a page applied, or the end of a run. */
export interface Action {
  readonly message?: unknown;
  readonly end?: 'complete' | 'settle';
  readonly surfaceId?: string;
  /** The page refused the message, by its own settings. */
  readonly refused?: boolean;
}

/** Where a page is, as far as its functions can tell. */
export interface Place { readonly locale?: string; readonly timeZone?: string; now(): Date }

/** An empty engine for what a page let through. What the page refused is never given to it, so it refuses nothing by itself. */
export function engineFor<I>(catalogs: readonly Catalog<I>[], { locale, timeZone, now }: Place): MessageProcessor<I> {
  return new MessageProcessor<I>({
    catalogs, validation: PERMISSIVE_VALIDATION, now, onOpenUrl: () => false, ...(locale !== undefined && { locale }), ...(timeZone !== undefined && { timeZone }),
  });
}

/** Does these again, all that follow each other without an end between them in one call, as the page had them. */
export function act(engine: MessageProcessor, actions: readonly Action[]): void {
  let messages: unknown[] = [];
  const send = (): void => {
    if (messages.length > 0) engine.processMessages(messages);
    messages = [];
  };
  for (const { message, end, surfaceId, refused = false } of actions) {
    if (end) {
      send();
      engine.settle(surfaceId);
    } else if (!refused) messages.push(message);
  }
  send();
}

/** The actions that take an empty engine to where this one is. */
export function stateOf(engine: MessageProcessor): Action[] {
  return engine.surfaceIds().flatMap((surfaceId): Action[] => {
    const surface = engine.surface(surfaceId);
    if (surface === undefined) return [];
    const { catalogId, sendDataModel } = surface;
    const ids = surface.componentIds();
    const components = ids.map(id => surface.component(id).definition()).filter((component): component is Component => component !== undefined);
    // As text and back, because the data is changed in place.
    const copied = (message: object): Action => ({ message: JSON.parse(JSON.stringify({ version: '1.0', ...message })) as unknown });
    return [
      copied({ createSurface: { surfaceId, catalogId, sendDataModel, metadata: surface.metadata(), ...(components.length > 0 && { components }) } }),
      copied({ updateDataModel: { surfaceId, path: '/', value: surface.dataModel.get('/') } }),
      ...(ids.some(id => surface.isSettled(id)) ? [{ end: 'settle' as const, surfaceId }] : []),
    ];
  });
}
