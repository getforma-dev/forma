/**
 * Names the method of the processor that is for `./adopt` and the bridge alone: this surface was judged elsewhere, by the
 * server that drew it or in a processor that read its messages one by one. What the root does not reach in it now was
 * left behind by an update, so `complete` does not report it to the agent. A module of its own, so that `./adopt` need not
 * load the processor, and no entry exports it.
 */
export const JUDGED = Symbol('judged');
/**
 * Names the switch of the processor that is for `conversation` alone: while it is on, no sentence that is read out under
 * a field changes (`renderer/compiled.ts`). The environment of its surfaces has the reading half under the same name, and
 * the public type of it does not: an application is handed that object, and makes one of its own in a test.
 */
export const HELD = Symbol();
/** What `renderer/compiled.ts` finds beside the public members of an `Environment`. Tracked. */
export interface Held { [HELD]?(): boolean }
