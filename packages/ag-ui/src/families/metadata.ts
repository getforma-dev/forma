import { withCall } from '../messages.js';
import type { Message } from '../generated/types.js';
import { adopt } from '../json-patch.js';
import { nestsDeeper } from '../json.js';
import { keepWithin } from '../limits.js';
import type { EventFamily } from '../store.js';
import { isText } from './text.js';

const METADATA: EventFamily<undefined> = {
  name: 'metadata',
  // It reduces no event by itself, so an event that no other family reads still warns.
  types: 'all',
  init: () => undefined,
  reduce(event, { conversation, limits, warn }) {
    const { metadata: added } = event;
    if (!added) return;
    // The next request carries it, around it the request, its messages and the message, and for a call its list and itself.
    // An event has room for more, and then no request could be sent again.
    if (nestsDeeper(added, limits.maxJsonDepth - ('toolCallId' in event && event.type !== 'TOOL_CALL_RESULT' ? 5 : 3))) {
      warn(`metadata-too-deep:${event.type}`);
      return;
    }
    // Key by key, and never inside a value. A spread keeps a key such as `__proto__` a key.
    const merge = <T extends { metadata?: Message['metadata'] }>(item: T): T => {
      const metadata = { ...item.metadata, ...added };
      // Each event that adds to it copies it, so its size is what a small event costs.
      keepWithin(limits, 'maxMetadataKeys', Object.keys(metadata).length);
      return { ...item, metadata };
    };
    const onMessage = (id: string, isKind: (message: Message) => boolean): Message | undefined => {
      const message = conversation.get(id);
      return message && isKind(message) ? merge(message) : undefined;
    };
    let target: Message | undefined;
    switch (event.type) {
      case 'TEXT_MESSAGE_START': case 'TEXT_MESSAGE_CONTENT': case 'TEXT_MESSAGE_END':
        target = onMessage(event.messageId, isText);
        break;
      case 'ACTIVITY_SNAPSHOT': case 'ACTIVITY_DELTA':
        target = onMessage(event.messageId, ({ role }) => role === 'activity');
        break;
      case 'TOOL_CALL_RESULT':
        target = onMessage(event.messageId, ({ role }) => role === 'tool');
        break;
      // The call's own, not that of the message that holds it.
      case 'TOOL_CALL_START': case 'TOOL_CALL_ARGS': case 'TOOL_CALL_END':
        target = withCall(conversation.all(), event.toolCallId, merge);
        break;
      // Any other event builds nothing that lasts. Its metadata is its own, and `onEvent` has it.
      default: return;
    }
    if (!target) warn(`metadata-not-placed:${event.type}`);
    else conversation.put(adopt(conversation.get(target.id), target));
  },
};

/**
 * Metadata, gathered onto the message or the tool call that the events build. For each key the last write wins.
 * Name it after the families that make those items: `families: [text(), activities(), metadata()]`.
 */
export const metadata = (): EventFamily => METADATA;
