// A full paint of a surface that is on the page: what can stay, and what takes it to the state of the new content.
import type { Component } from '../generated/types.js';
import { isObject, jsonEquals, own } from '../engine/json.js';
import type { MessageProcessor } from '../engine/processor.js';
import type { SurfaceModel } from '../engine/surface.js';

const KINDS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'];

/** The surface that a message is about. A message may have other members, which a newer agent knows. */
export function targetOf(message: unknown): string | undefined {
  const body = isObject(message) ? KINDS.map(kind => own(message, kind)).find(isObject) : undefined;
  return typeof body?.surfaceId === 'string' ? body.surfaceId : undefined;
}

const targetsOf = (kind: string) => (messages: readonly unknown[]): Set<string> =>
  new Set(messages.flatMap(message => (isObject(message) && Object.hasOwn(message, kind) ? targetOf(message) ?? [] : [])));

/** The surfaces that these messages create. */
export const createdBy = targetsOf('createSurface');
/** The surfaces that these messages delete. */
export const deletedBy = targetsOf('deleteSurface');

export const removal = (surfaceId: string): unknown => ({ version: '1.0', deleteSurface: { surfaceId } });

/**
 * The messages that take a live surface to what `next` is, or undefined when they cannot. What a creation says has no
 * other message, and none deletes a component. They write all of the data and every component, so the surface ends as a
 * fresh one would, and what draws it stays: the focus, and the place of the cursor. `keepsData` leaves the data out, with
 * what a person typed.
 */
export function changesTo(live: SurfaceModel, next: SurfaceModel, keepsData = false): unknown[] | undefined {
  const { id: surfaceId, catalogId, sendDataModel } = next;
  const ids = new Set(next.componentIds());
  const isSame = catalogId === live.catalogId && sendDataModel === live.sendDataModel && jsonEquals(next.metadata(), live.metadata());
  if (!isSame || !live.componentIds().every(id => ids.has(id))) return undefined;
  const components = [...ids].map(id => next.component(id).definition()).filter((component): component is Component => component !== undefined);
  return [
    ...(keepsData ? [] : [{ version: '1.0', updateDataModel: { surfaceId, path: '/', value: next.dataModel.get('/') } }]),
    ...(components.length > 0 ? [{ version: '1.0', updateComponents: { surfaceId, components } }] : []),
  ];
}

/** What the messages come to in an empty processor, or undefined when it refuses one of them. */
export function tried(processor: MessageProcessor, messages: readonly unknown[]): MessageProcessor | undefined {
  const fresh = processor.fresh();
  let isRight = true;
  fresh.onReport(({ level }) => { if (level === 'error') isRight = false; });
  fresh.processMessages(messages);
  return isRight ? fresh : undefined;
}

/** Whether the end of a run would find nothing open in this surface of `tried`. What its root does not reach was then left behind by a message. */
export function isComplete(fresh: MessageProcessor, surfaceId: string): boolean {
  let isRight = true;
  fresh.onReport(() => { isRight = false; });
  fresh.complete(surfaceId);
  return isRight;
}
