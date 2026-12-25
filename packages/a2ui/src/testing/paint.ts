// What carries a surface to a whole page: an event for an agent that a test writes down.
import { paintOf } from '../bridge/carriage.js';
import type { AgentToRendererMessage } from '../generated/types.js';

/** The AG-UI event that paints what these messages come to. Two paints of one `messageId` are about the same surfaces: the later one takes the place of the other. */
export const paint = (messages: readonly AgentToRendererMessage[], messageId = 'surfaces') => paintOf(messageId, messages);
