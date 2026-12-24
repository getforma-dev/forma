// Puts surfaces on a page, each inside a frame that belongs to the application (AS-12).
import { createEffect, createRoot, createUnownedRoot, untrack } from '@getforma/core';
import type { MessageProcessor } from '../engine/processor.js';
import type { SurfaceModel } from '../engine/surface.js';
import { CONTENT } from './dialog.js';
import { createView, drawRoot, type Position } from './kernel.js';
import { wordsFor } from './messages.js';
import { watchAbsent } from './status.js';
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
export function mountSurface(surface: SurfaceModel<ComponentImplementation>, host: Element, { label, idPrefix = `a2ui-${surface.id}`, ...options }: MountOptions = {}): SurfaceView {
  return createRoot(end => untrack(() => {
    const view = createView(surface, idPrefix, options);
    let gone = false;
    const { element, content } = frame(surface.id, label ?? wordsFor('label', options.messages).text);
    watchAbsent(view, element, options.messages);
    const dispose = (): void => {
      // What a person sees goes first, in one piece.
      element.remove();
      end();
    };
    const forget = surface.onDisposed(dispose);
    // Also for an owner that ends without calling dispose. onCleanup does nothing directly under a root (FORMA-560).
    createEffect(() => () => {
      gone = true;
      element.remove();
      forget();
    });
    const { node, instances } = drawRoot(view);
    content.append(node);
    if (!gone) host.append(element);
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
  /** For each surface that was deleted in this turn, a comment where it stood. */
  const places = new Map<string, Comment>();

  const draw = (surface: SurfaceModel<ComponentImplementation>): void => {
    const { id } = surface;
    const into = typeof host === 'function' ? host(id) : host;
    if (into === undefined) return;
    let view: SurfaceView | undefined;
    // Asked for before the view does it, so that this runs while the view still stands on the page.
    const forget = surface.onDisposed(() => {
      // A full paint deletes a surface and creates it again in one go, and it must come back in the same place.
      // FORMA-495 remembers here which component had the focus.
      const place = document.createComment('');
      view?.element.before(place);
      places.set(id, place);
      queueMicrotask(() => {
        place.remove();
        places.delete(id);
      });
      views.delete(id);
    });
    // Whoever sends the message must not own what it draws.
    view = createUnownedRoot(() => mountSurface(surface, into, options));
    views.set(id, { view, forget });
    const place = places.get(id);
    if (place?.parentNode === into) place.replaceWith(view.element);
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
    for (const place of places.values()) place.remove();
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
  content.className = CONTENT;
  // Also for a component with a fixed or an absolute position this box is then the whole page, so it cannot cover the
  // label. Set here and not in a stylesheet, which a page can leave out.
  content.style.contain = 'layout';
  element.append(name, content);
  return { element, content };
}
