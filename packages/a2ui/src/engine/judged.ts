/**
 * Names the method of the processor that is for `./adopt` and the bridge alone: this surface was judged elsewhere, by the
 * server that drew it or in a processor that read its messages one by one. What the root does not reach in it now was
 * left behind by an update, so `complete` does not report it to the agent. A module of its own, so that `./adopt` need not
 * load the processor, and no entry exports it.
 */
export const JUDGED = Symbol('judged');
