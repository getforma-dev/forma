import type { AssistantMessage, Message, ToolCall } from './generated/types.js';

/** The call, if `message` is the assistant message that holds it. */
export const callIn = (message: Message, id: string): ToolCall | undefined =>
  (message.role === 'assistant' ? message.toolCalls?.find(call => call.id === id) : undefined);

/** Whether `message` is an answer to the call. */
export const isAnswerTo = (message: Message, id: string): boolean => message.role === 'tool' && message.toolCallId === id;

/** The last message that holds the call. An open call is near the end, and each piece of its arguments asks, so a long thread is not searched from its start. */
export function holderOf(messages: readonly Message[], id: string): AssistantMessage | undefined {
  for (let at = messages.length; at--;) {
    const message = messages[at];
    if (message?.role === 'assistant' && callIn(message, id)) return message;
  }
  return undefined;
}

/** The message that holds the call, as it is with the call changed. One message may hold several calls. */
export function withCall(messages: readonly Message[], id: string, change: (call: ToolCall) => ToolCall): AssistantMessage | undefined {
  const holder = holderOf(messages, id);
  return holder && { ...holder, toolCalls: holder.toolCalls?.map(call => (call.id === id ? change(call) : call)) };
}

/** Puts a tool result after the message that holds its call and the results already there, and any other message at the end. */
function place(messages: Message[], message: Message): void {
  // Zero stands for no such place.
  let at = message.role === 'tool' ? messages.findIndex(each => callIn(each, message.toolCallId)) + 1 : 0;
  while (at > 0 && messages[at]?.role === 'tool') at++;
  messages.splice(at || messages.length, 0, message);
}

/** Places each message that `messages` does not hold yet, by its id. A call is answered once, so the result that is there stands. */
export function placeMissing(messages: readonly Message[], added: readonly Message[]): Message[] {
  const placed = [...messages];
  for (const message of added) {
    const isSame = (each: Message) => each.id === message.id || (message.role === 'tool' && isAnswerTo(each, message.toolCallId));
    if (!placed.some(isSame)) place(placed, message);
  }
  return placed;
}
