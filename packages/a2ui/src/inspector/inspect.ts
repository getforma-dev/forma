// The one call that a page makes.
import { untrack } from '@getforma/core';
import type { MessageProcessor } from '../engine/processor.js';
import type { SurfaceView } from '../renderer/mount.js';
import type { ComponentImplementation, SurfacesOptions } from '../renderer/types.js';
import { act, engineFor, stateOf, type Action } from './engine.js';
import { Log, type LoggedRun } from './log.js';
import { mountPanel } from './panel.js';
import { recordingOf } from './recording.js';
import { scrub } from './scrub.js';
import { watch, type InspectedClient } from './watch.js';

export interface InspectOptions {
  readonly processor: MessageProcessor<ComponentImplementation>;
  /** What `renderSurfaces` gave. Without it nothing on the page is counted. */
  readonly views?: { view(surfaceId: string): SurfaceView | undefined };
  /** The client that the page calls `run` on. Without it there are messages and no events. */
  readonly client?: InspectedClient;
  /** The options that the page gave `renderSurfaces`, for the replay. */
  readonly options?: SurfacesOptions;
}

/**
 * Mounts the panel beside the page, and gives the function that takes it away again. It reads, and changes nothing that
 * the page can see. The last runs are kept from here on, also while the panel is closed.
 */
export function inspect({ processor, views, client, options = {} }: InspectOptions): () => void {
  const { catalogs } = processor;
  /** Where the page is, as its first surface says. The engine asks for it only through a surface. */
  let place: { readonly locale?: string; readonly timeZone?: string } = {};
  const fold = (actions: readonly Action[]): Action[] => untrack(() => {
    const engine = engineFor(catalogs, { ...place, now: () => new Date() });
    act(engine, actions);
    const state = stateOf(engine);
    engine.dispose();
    return state;
  });
  const log = new Log(fold);
  const frameOf = (surfaceId: string): Element | undefined => views?.view(surfaceId)?.element;
  const stops = [
    processor.onSurfaceCreated(({ environment: { locale, timeZone } }) => { place = { locale, ...(timeZone !== undefined && { timeZone }) }; }),
    watch(log, { processor, client, frameOf }),
  ];
  const [first] = processor.surfaceIds();
  const environment = first === undefined ? undefined : processor.surface(first)?.environment;
  if (environment) place = { locale: environment.locale, ...(environment.timeZone !== undefined && { timeZone: environment.timeZone }) };

  const record = (run: LoggedRun | undefined) => recordingOf(log, { catalogs: catalogs.map(({ id }) => id), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...place }, fold, run);
  stops.push(mountPanel({
    log, processor, catalogs, replaying: options, record, hasViews: views !== undefined, view: surfaceId => views?.view(surfaceId),
    save(run, isScrubbed) {
      const recording = record(run);
      return { name: `a2ui-recording${isScrubbed ? '' : '-with-what-was-written'}.json`, text: `${JSON.stringify(isScrubbed ? scrub(recording, catalogs) : recording, null, 2)}\n` };
    },
  }));
  return () => { for (const stop of stops.splice(0).reverse()) stop(); };
}
