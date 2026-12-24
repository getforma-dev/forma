import type { Message } from '../generated/types.js';
import { equal } from '../json-patch.js';
import type { EventFamily } from '../store.js';

/** Messages a producer may not know of. A snapshot that carries one of a role declares every one of that role. */
const isClientOnly = ({ role }: Message): boolean => role === 'activity' || role === 'reasoning';

const SNAPSHOTS: EventFamily<undefined> = {
  name: 'snapshots',
  types: ['MESSAGES_SNAPSHOT'],
  init: () => undefined,
  reduce(event, { conversation }) {
    if (event.type !== 'MESSAGES_SNAPSHOT') return;
    const declared = new Set(event.messages.map(message => message.role));
    const given = new Map(event.messages.map(message => [message.id, message]));
    const held = conversation.all().flatMap(message => {
      const next = given.get(message.id);
      given.delete(message.id);
      if (!next) return isClientOnly(message) && !declared.has(message.role) ? [message] : [];
      // One that says the same stays the same object, so a list on the page does not draw it again.
      return [equal(message, next) ? message : next];
    });
    conversation.replace([...held, ...given.values()]);
  },
};

/**
 * The conversation as the agent restates it, which is how a thread comes back after a reload. A message keeps its place
 * and takes the snapshot's content. A new one goes to the end. One that the snapshot leaves out is dropped, except the
 * activities and the reasoning when it carries none of their kind. An activity that was dropped is gone from
 * `selectActivities(store)`.
 */
export const snapshots = (): EventFamily => SNAPSHOTS;
