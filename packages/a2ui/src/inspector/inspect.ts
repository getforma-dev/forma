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

/** What `renderSurfaces` gives, and what `hydrateSurfaces` of `./adopt` gives, which also says what became of each frame of a server. */
interface Views { view(surfaceId: string): SurfaceView | undefined; readonly served?: readonly { readonly surfaceId: string; readonly why?: string }[] }

/** What `conversation` gives, as it is: `inspect(talk)`. A page that has no conversation names the parts. */
export interface InspectOptions {
  readonly processor: MessageProcessor<ComponentImplementation>;
  /** What `renderSurfaces` gave. Without it nothing on the page is counted. */
  readonly views?: Views;
  /** The same of a conversation. It has none yet while a page that a server drew is taken over, so it is asked each time. */
  readonly surfaces?: Views;
  /** The client that the page calls `run` on. Without it there are messages and no events. */
  readonly client?: InspectedClient;
  /** The options that the page gave `renderSurfaces`, for the replay. */
  readonly options?: SurfacesOptions;
}

/**
 * Mounts the panel beside the page, and gives the function that takes it away again. It reads, and changes nothing that
 * the page can see. The last runs are kept from here on, also while the panel is closed.
 */
export function inspect(page: InspectOptions): () => void {
  const { processor, client, options = {} } = page;
  const { catalogs } = processor;
  /** Read from the page each time, and never kept. */
  const drawn = (): Views | undefined => page.views ?? page.surfaces;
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
  const frameOf = (surfaceId: string): Element | undefined => drawn()?.view(surfaceId)?.element;
  const stops = [
    processor.onSurfaceCreated(({ environment: { locale, timeZone } }) => { place = { locale, ...(timeZone !== undefined && { timeZone }) }; }),
    watch(log, { processor, client, frameOf }),
  ];
  const [first] = processor.surfaceIds();
  const environment = first === undefined ? undefined : processor.surface(first)?.environment;
  if (environment) place = { locale: environment.locale, ...(environment.timeZone !== undefined && { timeZone: environment.timeZone }) };

  const record = (run: LoggedRun | undefined) => recordingOf(log, { catalogs: catalogs.map(({ id }) => id), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...place }, fold, run);
  stops.push(mountPanel({
    log, processor, catalogs, replaying: options, record, hasViews: drawn() !== undefined, view: surfaceId => drawn()?.view(surfaceId), notKept: surfaceId => drawn()?.served?.find(each => each.surfaceId === surfaceId && each.why !== undefined)?.why,
    save(run, isScrubbed) {
      const recording = record(run);
      return { name: `a2ui-recording${isScrubbed ? '' : '-with-what-was-written'}.json`, text: `${JSON.stringify(isScrubbed ? scrub(recording, catalogs) : recording, null, 2)}\n` };
    },
  }));
  return () => { for (const stop of stops.splice(0).reverse()) stop(); };
}
