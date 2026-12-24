// Puts surfaces on a page, each inside a frame that belongs to the application (AS-12).
import { createEffect, createRoot, createUnownedRoot, untrack } from '@getforma/core';
import type { MessageProcessor } from '../engine/processor.js';
import type { SurfaceModel } from '../engine/surface.js';
import { act } from './action.js';
import { createView, drawPosition, type Position } from './kernel.js';
import type { ComponentImplementation, MountOptions } from './types.js';

export interface SurfaceView {
  /** The frame around the surface. */
  readonly element: HTMLElement;
  /** What is drawn, starting at the root component. `describeView` of `@getforma/a2ui/testing` reads it. */
  readonly instances: Position;
  /** Takes the surface off the page and lets go of everything it held. Nothing happens the second time. */
  dispose(): void;
}

/**
 * Draws a surface at the end of `host` and keeps it in step until it is disposed, the surface is deleted, or the root or
 * effect it was called in ends. Do not call it in a function child: what a later run of one makes has no owner (FORMA-558).
 */
export function mountSurface(surface: SurfaceModel<ComponentImplementation>, host: Element, { label = 'Assistant', idPrefix = `a2ui-${surface.id}` }: MountOptions = {}): SurfaceView {
  return createRoot(end => untrack(() => {
    const view = createView(surface, idPrefix);
    const { element, content } = frame(surface.id, label);
    const listener = (event: Event): void => press(surface, element, event);
    element.addEventListener('click', listener);
    const dispose = (): void => {
      // What a person sees goes first, in one piece.
      element.remove();
      end();
    };
    const forget = surface.onDisposed(dispose);
    // Also for an owner that ends without calling dispose. onCleanup does nothing directly under a root (FORMA-560).
    createEffect(() => () => {
      view.gone = true;
      element.remove();
      element.removeEventListener('click', listener);
      forget();
    });
    const { node, instances } = drawPosition(view, undefined, () => [{ id: surface.rootId, scope: { path: '/' }, suffix: '' }]);
    content.append(node);
    if (!view.gone) host.append(element);
    return { element, instances, dispose };
  }));
}

/**
 * Draws every surface of a processor, now and later: into `host`, or into the element that `host` gives for a surface's
 * id, and not at all when it gives none.
 */
export function renderSurfaces(
  processor: MessageProcessor<ComponentImplementation>,
  host: Element | ((surfaceId: string) => Element | undefined),
  options?: MountOptions,
): { view(surfaceId: string): SurfaceView | undefined; dispose(): void } {
  const views = new Map<string, { view: SurfaceView; forget(): void }>();
  /** What stood behind each surface that was deleted in this turn. */
  const places = new Map<string, Node | null>();

  const draw = (surface: SurfaceModel<ComponentImplementation>): void => {
    const { id } = surface;
    const into = typeof host === 'function' ? host(id) : host;
    if (into === undefined) return;
    let view: SurfaceView | undefined;
    // Asked for before the view does it, so that this runs while the view still stands on the page.
    const forget = surface.onDisposed(() => {
      // A full paint deletes a surface and creates it again in one go, and it must come back in the same place.
      // FORMA-495 remembers here which component had the focus.
      places.set(id, view?.element.nextSibling ?? null);
      queueMicrotask(() => places.delete(id));
      views.delete(id);
    });
    // Whoever sends the message must not own what it draws.
    view = createUnownedRoot(() => mountSurface(surface, into, options));
    views.set(id, { view, forget });
    const behind = places.get(id);
    if (behind?.parentNode === into) into.insertBefore(view.element, behind);
  };

  for (const id of processor.surfaceIds()) draw(processor.surface(id) as SurfaceModel<ComponentImplementation>);
  const stop = processor.onSurfaceCreated(draw);
  const dispose = (): void => {
    stop();
    for (const { view, forget } of views.values()) {
      forget();
      view.dispose();
    }
    views.clear();
  };
  createEffect(() => dispose);
  return { view: id => views.get(id)?.view, dispose };
}

/** The application's own part of a surface: the label, and the box that nothing in the surface can leave. */
function frame(surfaceId: string, label: string): { element: HTMLElement; content: HTMLElement } {
  const element = document.createElement('section');
  element.className = 'a2ui-surface';
  element.dataset.a2uiSurface = surfaceId;
  element.setAttribute('aria-label', label);
  const name = document.createElement('p');
  name.className = 'a2ui-surface-label';
  name.textContent = label;
  const content = document.createElement('div');
  content.className = 'a2ui-surface-content';
  // Also for a component with a fixed or an absolute position this box is then the whole page, so it cannot cover the
  // label. Set here and not in a stylesheet, which a page can leave out.
  content.style.contain = 'layout';
  element.append(name, content);
  return { element, content };
}

/** One listener for the whole surface: the element pressed says which property holds the action, and its instance says whose. */
function press(surface: SurfaceModel, frame: HTMLElement, event: Event): void {
  const control = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-a2ui-action]') : null;
  // A surface may stand inside a component of another one, which hears the same event.
  if (!control || control.closest('[data-a2ui-surface]') !== frame) return;
  const { a2uiId, a2uiScope } = control.closest<HTMLElement>('[data-a2ui-id]')?.dataset ?? {};
  if (a2uiId === undefined) return;
  const scope = a2uiScope === undefined ? { path: '/' } : { path: a2uiScope, index: Number(a2uiScope.slice(a2uiScope.lastIndexOf('/') + 1)) };
  act(surface, a2uiId, scope, control.dataset.a2uiAction ?? '', event);
}
