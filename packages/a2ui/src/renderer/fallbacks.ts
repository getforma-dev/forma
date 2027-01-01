// What stands on the page for a component that is not drawn: what the application has for it, or the room that the agent
// asked to be kept. Without either nothing does, and nothing takes space.
import { formaExtension } from '../engine/metadata.js';
import { isObject, own } from '../engine/json.js';
import type { Metadata } from '../generated/types.js';
import type { Held, InstanceState, View } from './kernel.js';

/** Which component is not there. */
export interface PendingInfo {
  readonly componentId: string;
  /** The type of the component that names it. Absent for the root. */
  readonly parentComponentType?: string;
  /** How many lines of text it will be about as high as, if the agent said so. */
  readonly lines?: number;
}

export interface ErrorInfo extends Omit<PendingInfo, 'lines'> {
  readonly error: {
    /** `unresolved-reference` is a component that had not arrived when the run ended. More kinds may be added. */
    readonly type: Exclude<InstanceState, 'resolved' | 'pending'>;
    /** For `unknown-type`: the type that this page cannot draw. */
    readonly componentType?: string;
  };
}

/**
 * What an application shows in place of a component that is not drawn: one element, made anew each time, or null for
 * nothing. It leaves when the component arrives. A function that throws, or gives an element that stands or stood
 * somewhere already, is reported and shows nothing.
 */
export interface Fallbacks {
  /** For a component that may still arrive. When the run ends without it, `error` is asked. */
  pending?(info: PendingInfo): Element | null | undefined;
  /** For one that cannot be drawn. The sentence below the surface is then left to this function too. */
  error?(info: ErrorInfo): Element | null | undefined;
}

/** What may be kept free for one component. More would push the page away for something that is not there yet. */
const MAX_LINES = 40;

/**
 * An empty box that is as high as so many lines of the text around it. Set here and not in a stylesheet, which a page
 * can leave out. Nothing in it moves.
 */
export function placeholder(lines: number): HTMLElement {
  const box = document.createElement('div');
  box.className = 'a2ui-placeholder';
  box.style.minBlockSize = `${lines}lh`;
  return box;
}

/** The hint `dev_getforma_placeholder` on the component that names this one: `lines`, by the id of the child. */
function linesOf({ surface }: View, { componentId, parent }: Held): number | undefined {
  const hint = parent && formaExtension(surface.component(parent.componentId).property('@metadata') as Metadata | undefined, 'placeholder')?.lines;
  const lines = isObject(hint) ? own(hint, componentId) : undefined;
  return typeof lines === 'number' && lines > 0 ? Math.min(lines, MAX_LINES) : undefined;
}

/** What stands for an instance that is not drawn. Null where nothing does, and undefined where a person has yet to be told. */
export function standIn(view: View, instance: Held): Element | null | undefined {
  const { fallbacks = {} } = view;
  const { state, componentId, type, parent } = instance;
  const info = { componentId, ...(parent?.type !== undefined && { parentComponentType: parent.type }) };
  if (state === 'pending') {
    const lines = linesOf(view, instance);
    if (fallbacks.pending) return fallbacks.pending({ ...info, ...(lines !== undefined && { lines }) }) ?? null;
    return lines === undefined ? null : placeholder(lines);
  }
  if (state === 'resolved' || !fallbacks.error) return undefined;
  return fallbacks.error({ ...info, error: { type: state, ...(state === 'unknown-type' && type !== undefined && { componentType: type }) } }) ?? null;
}
