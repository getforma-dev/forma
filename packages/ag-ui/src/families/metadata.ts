import type { Message } from '../generated/types.js';
import { equal } from '../json-patch.js';
import { LimitError } from '../limits.js';
import type { EventFamily } from '../store.js';

const TEXT_ROLES: readonly Message['role'][] = ['assistant', 'user', 'system', 'developer'];

const METADATA: EventFamily<undefined> = {
  name: 'metadata',
  // It reduces no event by itself, so an event that no other family reads still warns.
  types: 'all',
  init: () => undefined,
  reduce(event, { conversation, limits: { maxMetadataKeys }, warn }) {
    const { metadata: added } = event;
    if (!added) return;
    // Key by key, and never inside a value. A spread keeps a key such as `__proto__` a key.
    const merge = <T extends { metadata?: Message['metadata'] }>(item: T): T => {
      const metadata = { ...item.metadata, ...added };
      // Each event that adds to it copies it, so its size is what a small event costs.
      if (Object.keys(metadata).length > maxMetadataKeys) throw new LimitError('maxMetadataKeys', maxMetadataKeys);
      return { ...item, metadata };
    };
    const onMessage = (id: string, roles: readonly Message['role'][]): Message | undefined => {
      const message = conversation.get(id);
      return message && roles.includes(message.role) ? merge(message) : undefined;
    };
    let target: Message | undefined;
    switch (event.type) {
      case 'TEXT_MESSAGE_START': case 'TEXT_MESSAGE_CONTENT': case 'TEXT_MESSAGE_END':
        target = onMessage(event.messageId, TEXT_ROLES);
        break;
      case 'ACTIVITY_SNAPSHOT': case 'ACTIVITY_DELTA':
        target = onMessage(event.messageId, ['activity']);
        break;
      case 'TOOL_CALL_RESULT':
        target = onMessage(event.messageId, ['tool']);
        break;
      // The call's own, not that of the message that holds it: one message may hold several calls.
      case 'TOOL_CALL_START': case 'TOOL_CALL_ARGS': case 'TOOL_CALL_END':
        for (const message of conversation.all()) {
          if (message.role === 'assistant' && message.toolCalls?.some(call => call.id === event.toolCallId)) {
            target = { ...message, toolCalls: message.toolCalls.map(call => (call.id === event.toolCallId ? merge(call) : call)) };
          }
        }
        break;
      // Any other event builds nothing that lasts. Its metadata is its own, and `onEvent` has it.
      default: return;
    }
    if (!target) warn(`metadata-not-placed:${event.type}`);
    // Metadata that says nothing new leaves the item the same object.
    else if (!equal(conversation.get(target.id), target)) conversation.put(target);
  },
};

/**
 * Metadata, gathered onto the message or the tool call that the events build. For each key the last write wins.
 * Name it after the families that make those items: `families: [text(), activities(), metadata()]`.
 */
export const metadata = (): EventFamily => METADATA;
