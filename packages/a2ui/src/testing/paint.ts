// What a conversation's server sends beside the standard's own events, for an agent that a test writes down.
import { paintOf } from '../bridge/carriage.js';
import type { AgentToRendererMessage } from '../generated/types.js';

/** The AG-UI event that paints what these messages come to. Two paints of one `messageId` are about the same surfaces: the later one takes the place of the other. */
export const paint = (messages: readonly AgentToRendererMessage[], messageId = 'surfaces') => paintOf(messageId, messages);
/** The AG-UI event with which an agent says that it got what was asked and did not do it, in a run that comes to its end all the same: what `turn.refuse("SHELF_FULL")` of `forma_a2ui::conversation` sends. The outcome of the page is then `refused`, with this code. */
export const refused = (code: string) => ({ type: 'CUSTOM', name: 'forma.conversation.refused', value: { version: 1, code } }) as const;
