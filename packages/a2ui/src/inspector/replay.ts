// Draws a recording again, up to any of its steps.
import type { Catalog } from '../engine/catalog.js';
import type { MessageProcessor } from '../engine/processor.js';
import { renderSurfaces, type SurfaceView } from '../renderer/mount.js';
import type { ComponentImplementation, SurfacesOptions } from '../renderer/types.js';
import { act, engineFor } from './engine.js';
import { Meter, type Drawn } from './meter.js';
import type { Recording } from './recording.js';

export interface ReplayOptions extends SurfacesOptions {
  /** The catalogs that the page was built with. A file has only their ids. */
  readonly catalogs: readonly Catalog<ComponentImplementation>[];
}

export interface Replay {
  /** How many steps there are. */
  readonly length: number;
  /** How many of them have been taken: 0 is the page before the first. */
  readonly position: number;
  /**
   * Shows the page as it was after so many steps, before or after the ones that are shown now. It is there when the
   * promise is. A later call takes the place of one that is still on its way.
   */
  go(position: number): Promise<void>;
  /** What the last step did, when it was the one after what was shown before. */
  readonly drawn: Drawn | undefined;
  view(surfaceId: string): SurfaceView | undefined;
  dispose(): void;
}

/** What the renderer leaves for the microtasks after a call is done after a few of them. */
async function turned(): Promise<void> {
  for (let count = 0; count < 4; count += 1) await undefined;
}

/**
 * Draws a recording into `host`, an element of a page, or of a page in a frame. It begins before the first step. No
 * message leaves it, and no address is opened. The options are what the page gave `renderSurfaces`.
 */
export function replay(recording: Recording, host: Element, { catalogs, ...options }: ReplayOptions): Replay {
  const { steps, before, startedAt, locale, timeZone } = recording;
  const labels = new Map(recording.labels.map(({ surfaceId, label }) => [surfaceId, label]));
  const start = Date.parse(startedAt) || 0;
  let position = 0;
  let drawn: Drawn | undefined;
  let clock = start;
  /** How often somebody asked for a step. */
  let asked = 0;
  let isBusy = false;
  let engine: MessageProcessor<ComponentImplementation> | undefined;
  let views: ReturnType<typeof renderSurfaces> | undefined;
  /** An element for each surface. One that is deleted and made again in one call comes back in its place, as on the page. */
  const places = new Map<string, HTMLElement>();
  const placeFor = (surfaceId: string): HTMLElement => {
    let place = places.get(surfaceId);
    if (place === undefined) {
      places.set(surfaceId, place = document.createElement('div'));
      host.append(place);
    }
    return place;
  };
  const isEnd = (to: number): boolean => to === 0 || to === steps.length || steps[to]?.call !== steps[to - 1]?.call;
  /** Takes the steps up to this one, as one call. */
  const take = (live: MessageProcessor, to: number): void => {
    clock = start + (steps[to - 1]?.at ?? 0);
    act(live, steps.slice(position, to));
    position = to;
    if (isEnd(to)) for (const [id, place] of places) if (live.surface(id) === undefined) {
      place.remove();
      places.delete(id);
    }
  };
  const clear = (): void => {
    views?.dispose();
    engine?.dispose();
    for (const place of places.values()) place.remove();
    places.clear();
  };
  /**
   * From the start again, drawn call by call as the page was, with a turn where the page had one. Not all at once at the
   * end: what a field says of its value depends on what it held when it was first drawn.
   */
  const rebuild = async (next: number): Promise<void> => {
    const mine = asked;
    clear();
    [position, clock] = [0, start];
    const live = engine = engineFor(catalogs, { ...(locale !== undefined && { locale }), ...(timeZone !== undefined && { timeZone }), now: () => new Date(clock) });
    views = renderSurfaces(live, placeFor, { ...options, label: options.label ?? (id => labels.get(id) ?? 'Assistant') });
    act(live, before);
    await turned();
    for (let to = 1; to <= next && mine === asked; to += 1) if (to === next || isEnd(to)) {
      take(live, to);
      if (to === next || steps[to]?.turn !== steps[to - 1]?.turn) await turned();
    }
  };
  const go = async (to: number): Promise<void> => {
    const next = Math.min(steps.length, Math.max(0, Math.trunc(to) || 0));
    asked += 1;
    const live = engine;
    const from = position;
    // While another call is on its way the page is at none of the steps that anybody asked for.
    if (live === undefined || isBusy || next !== from + 1) {
      if (live && !isBusy && next === from) return;
      drawn = undefined;
    } else {
      const meter = new Meter(() => live.surfaceIds(), id => views?.view(id)?.element);
      meter.begin();
      take(live, next);
      drawn = meter.end();
      meter.stop();
      // The page had the messages of this call at once, and may show something else for it than one by one.
      if (!isEnd(next) || isEnd(from)) return turned();
    }
    const mine = asked;
    isBusy = true;
    await rebuild(next);
    if (mine === asked) isBusy = false;
  };
  void go(0);
  return {
    length: steps.length,
    get position() { return position; },
    get drawn() { return drawn; },
    go,
    view: id => views?.view(id),
    dispose() {
      asked += 1;
      clear();
      engine = views = undefined;
    },
  };
}
