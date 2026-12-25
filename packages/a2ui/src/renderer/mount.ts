// Puts surfaces on a page, each inside a frame that belongs to the application (AS-12).
import { createEffect, createRoot, createSignal, createUnownedRoot, on, untrack } from '@getforma/core';
import type { MessageProcessor } from '../engine/processor.js';
import type { SurfaceModel } from '../engine/surface.js';
import { CONTENT } from './dialog.js';
import { calm, createVoice, hasNew, type Voice } from './announce.js';
import { ID } from './element.js';
import { Room } from './bounds.js';
import { keepFocus, type Kept } from './focus.js';
import { createView, drawRoot, type Position, type View } from './kernel.js';
import { wordsFor } from './messages.js';
import { endOf, watchAbsent } from './status.js';
import type { ComponentImplementation, MountOptions, SurfacesOptions } from './types.js';

export interface SurfaceView {
  /** The frame around the surface. */
  readonly element: HTMLElement;
  /** What is drawn, starting at the root component. `describeView` of `@getforma/a2ui/testing` reads it. */
  readonly instances: Position;
  /** Takes the surface off the page and lets go of everything it held. Nothing happens the second time. */
  dispose(): void;
}

/**
 * Draws a surface at the end of `host`, before what `renderStatuses` and `renderInterrupts` have put there, and keeps it
 * in step until it is disposed, the surface is deleted, or the root or effect it was called in ends. Do not call it in a function child: what a later run of one makes has no owner (FORMA-558).
 */
export function mountSurface(surface: SurfaceModel<ComponentImplementation>, host: Element, options: MountOptions = {}): SurfaceView {
  const { leave: _, ...view } = mount(surface, host, options, createVoice(options.messages), new Room());
  return view;
}

const labelOf = ({ label, messages }: MountOptions): string => label ?? wordsFor('label', messages).text;

/** A surface that a server drew, as `./adopt` hands it to what draws: its frame on the page, and how the tree takes the nodes in it over. */
export interface Served {
  readonly element: HTMLElement;
  readonly content: HTMLElement;
  /** Tracked: true until the nodes are taken over. */
  readonly adopting: () => boolean;
  /** Has `draw` describe the tree, once, and takes the nodes over for it. */
  take(draw: () => Node, view: View): void;
}

/** What `mount` gives: `leave` is what the next drawing of the same surface needs, as `kept`. */
export type Mounted = SurfaceView & { leave(): Kept };

/** What stands where a surface will be drawn, by its id. */
export interface Place {
  /** The new drawing takes its place. */
  readonly place?: ChildNode;
  readonly kept?: Kept | undefined;
  /** Draws in place of `make`: for a surface that a server drew, `./adopt` calls `make` with it. */
  readonly draw?: (make: (served?: Served) => Mounted) => Mounted;
}

function mount(surface: SurfaceModel<ComponentImplementation>, host: Element, { idPrefix = `a2ui-${surface.id}`, ...options }: MountOptions, voice: Voice, room: Room, kept?: Kept, served?: Served): Mounted {
  return createRoot(end => untrack(() => {
    const label = labelOf(options);
    const view = createView(surface, idPrefix, { ...options, label }, served?.adopting, room);
    let gone = false;
    const { element, content } = served ?? frame(surface.id, label);
    watchAbsent(view, element, options.messages);
    const regions = calm(view, content, (...said) => voice.say(element, ...said));
    const focus = keepFocus(view, element, kept);
    /** What a person does is no news to them. */
    let isTheirs = false;
    /** Whether they press something, anywhere on the page. */
    let isPressing = false;
    /** The component that they use, or have just left. */
    let used: Element | null = null;
    const later = (): void => void setTimeout(() => {
      isTheirs = isPressing = false;
      used = null;
    });
    for (const type of ['click', 'change', 'input', 'keydown', 'pointerdown', 'focusout']) element.addEventListener(type, ({ target }) => {
      // The focus also leaves what an agent takes away, moves or draws in another way, and that is nothing a person does.
      if (type === 'focusout' && !isTheirs && !isPressing) return;
      isTheirs ||= type !== 'focusout';
      used = (target as Element).closest(`[${ID}]`);
      later();
    }, { capture: true });
    const press = (): void => {
      isPressing = true;
      later();
    };
    // A finger takes the focus away with the second one, long after the first.
    const presses = ['pointerdown', 'mousedown'];
    for (const type of presses) document.addEventListener(type, press, { capture: true });
    const changed = new MutationObserver(changes => {
      focus.seen(changes);
      regions.seen(changes, used);
      if (!isTheirs && hasNew(view, changes)) voice.news(element);
    });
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
      voice.leave(element);
      view.bounds.end();
      forget();
      changed.disconnect();
      regions.stop();
      for (const type of presses) document.removeEventListener(type, press, { capture: true });
    });
    let instances: Position = () => [];
    const draw = (): Node => {
      const drawn = drawRoot(view);
      ({ instances } = drawn);
      return drawn.node;
    };
    if (served) served.take(draw, view);
    else content.append(draw());
    if (!gone) {
      // The status is not moved to the end instead: it is a live region, which a screen reader may read again or lose.
      if (!served) host.insertBefore(element, endOf(host));
      // Not before: what the page makes while it takes a server's drawing over is no news.
      changed.observe(content, { subtree: true, childList: true, characterData: true, characterDataOldValue: true, attributeFilter: ['inert'] });
    }
    return { element, instances, dispose, leave: focus.leave };
  }));
}

/**
 * Draws every surface of a processor, now and later: into `host`, or into the element that `host` gives for a surface's
 * id, and not at all when it gives none. A surface that a call of `processMessages` brings is drawn at the end of that
 * call, or of the `batch` around it, if it is still there. Together they hold three times what one may, which is 30,000
 * components and the other numbers of docs/design/agent-ui/SECURITY.md section 6.
 */
export function renderSurfaces(
  processor: MessageProcessor<ComponentImplementation>,
  host: Element | ((surfaceId: string) => Element | undefined),
  options: SurfacesOptions = {},
): { view(surfaceId: string): SurfaceView | undefined; dispose(): void } {
  return drawSurfaces(processor, host, options, new Map());
}

/** `renderSurfaces`, starting with `places`: what a server drew of each surface, from `./adopt`. */
export function drawSurfaces(
  processor: MessageProcessor<ComponentImplementation>,
  host: Element | ((surfaceId: string) => Element | undefined),
  { label, ...options }: SurfacesOptions,
  /** Also, for each surface that was deleted in this turn, a comment where it stood, and where the person was in it. */
  places: Map<string, Place>,
): { view(surfaceId: string): SurfaceView | undefined; dispose(): void } {
  const views = new Map<string, { view: SurfaceView; forget(): void }>();
  const voice = createVoice(options.messages);
  const room = new Room();
  const placeFor = (id: string): Element | undefined => (typeof host === 'function' ? host(id) : host);

  /** Follows a surface from now on, and gives what draws it. */
  const follow = (surface: SurfaceModel<ComponentImplementation>, into: Element): { draw(isNew: boolean): void; forget(): void } => {
    const { id } = surface;
    let view: Mounted | undefined;
    // Asked for when the surface is made and not when it is drawn: whoever asks after that finds that the view has let go.
    const forget = surface.onDisposed(() => {
      created.delete(id);
      if (view === undefined) return;
      // A full paint deletes a surface and creates it again in one go, and it must come back in the same place.
      const place = document.createComment('');
      view.element.before(place);
      places.set(id, { place, kept: view.leave() });
      queueMicrotask(() => {
        place.remove();
        places.delete(id);
      });
      views.delete(id);
      view.dispose();
    });
    return {
      forget,
      draw(isNew) {
        // Whoever sends the message must not own what it draws.
        const before = places.get(id);
        // What a server drew is used once. A comment is taken away by whoever put it there.
        places.delete(id);
        const make = (served?: Served): Mounted => createUnownedRoot(() => mount(surface, into, { ...options, ...(label !== undefined && { label: typeof label === 'function' ? label(id) : label }) }, voice, room, before?.kept, served));
        view = before?.draw ? before.draw(make) : make();
        views.set(id, { view, forget });
        if (before?.place?.parentNode === into) before.place.replaceWith(view.element);
        if (isNew) voice.news(view.element);
      },
    };
  };
  /** The surfaces that are not drawn yet. */
  const created = new Map<string, ReturnType<typeof follow>>();

  for (const surface of processor.surfaceIds().map(id => processor.surface(id))) {
    const into = surface && placeFor(surface.id);
    if (into) follow(surface, into).draw(false);
  }
  // A call of `processMessages` is one batch, and an effect runs when that is over. One event may make a surface and
  // delete it again forty times, and to draw each of them would hold the page for a minute.
  const [turn, setTurn] = createSignal(0);
  const endTurns = createUnownedRoot(end => {
    createEffect(on(turn, () => {
      const now = [...created.values()];
      created.clear();
      for (const { draw } of now) draw(true);
    }));
    return end;
  });
  const stop = processor.onSurfaceCreated(surface => {
    const into = placeFor(surface.id);
    if (into === undefined) return;
    created.set(surface.id, follow(surface, into));
    setTurn(count => count + 1);
  });
  const dispose = (): void => {
    stop();
    endTurns();
    for (const { forget } of created.values()) forget();
    for (const { view, forget } of views.values()) {
      forget();
      view.dispose();
    }
    views.clear();
    for (const { place } of places.values()) place?.remove();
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
  clip(content);
  element.append(name, content);
  return { element, content };
}

/**
 * Also for a component with a fixed or an absolute position the box is then the whole page, so it cannot cover the
 * label. And nothing in it is painted outside of it but the ring of a focus: a letter with a hundred marks is as high as
 * the window, and would cross out the label and what the page says below. Set here and not in a stylesheet, which a page
 * can leave out.
 */
export function clip(content: HTMLElement): void {
  Object.assign(content.style, { contain: 'layout', overflow: 'clip', overflowClipMargin: '4px' });
}
