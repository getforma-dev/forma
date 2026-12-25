import { act, engineFor, stateOf, type Action } from '../../src/inspector/engine.js';
import { Log, type LoggedRun } from '../../src/inspector/log.js';
import { recordingOf, type Recording } from '../../src/inspector/recording.js';
import { watch } from '../../src/inspector/watch.js';
import { BASIC, page } from '../bridge/support.js';

export const fold = (actions: readonly Action[]): Action[] => {
  const engine = engineFor([BASIC], { now: () => new Date(0) });
  act(engine, actions);
  return stateOf(engine);
};

/** A page with an agent, and what the inspector writes down of it. Nothing is drawn. */
export function watched() {
  const set = page();
  const log = new Log(fold);
  const stop = watch(log, { processor: set.processor, client: set.client, frameOf: () => undefined });
  const record = (run?: LoggedRun): Recording => recordingOf(log, { catalogs: [BASIC.id], locale: 'es-ES', timeZone: 'Europe/Madrid' }, fold, run);
  return { ...set, log, stop, record };
}

/** An engine without a page that has done what a recording says. */
export function again({ before, steps }: Recording) {
  const engine = engineFor([BASIC], { now: () => new Date(0) });
  act(engine, before);
  act(engine, steps);
  return engine;
}
