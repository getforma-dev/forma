import type { AssistantMessage, DeveloperMessage, Message, SystemMessage, UserMessage } from '../generated/types.js';
import { checkAllClosed, checkItem } from '../sequence.js';
import type { EventFamily, RunStore } from '../store.js';

/** A message with `open`: whether its end is still to come. It stays open when the stream is cut, because its end never came. */
export type TextMessage = (DeveloperMessage | SystemMessage | AssistantMessage | UserMessage) & { open: boolean };

const isText = (message: Message): message is DeveloperMessage | SystemMessage | AssistantMessage | UserMessage =>
  message.role === 'assistant' || message.role === 'user' || message.role === 'system' || message.role === 'developer';

/** The messages themselves are in the conversation. */
interface TextState {
  /** The ids of the open messages. */
  readonly open: readonly string[];
  /** What `selectMessages` made of each message, so that one that did not change is the same object again. */
  readonly views: WeakMap<Message, TextMessage>;
}

const TEXT: EventFamily<TextState> = {
  name: 'text',
  types: ['TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END', 'RUN_FINISHED', 'RUN_ERROR'],
  init: () => ({ open: [], views: new WeakMap() }),
  check(event, { open }) {
    if (event.type === 'RUN_FINISHED') checkAllClosed(open, 'message');
    else if ('messageId' in event) checkItem(event, `message ${event.messageId}`, open.includes(event.messageId ?? ''), event.type === 'TEXT_MESSAGE_START');
  },
  reduce(event, draft) {
    const { conversation, state } = draft;
    switch (event.type) {
      case 'TEXT_MESSAGE_START': {
        const { messageId: id, role = 'assistant', name, subagentRunId } = event;
        draft.state = { ...state, open: [...state.open, id] };
        // A closed message may be opened again. It goes on where it stopped, and what it was stands.
        if (!conversation.get(id)) {
          conversation.put({ id, role, content: '', ...(name !== undefined && { name }), ...(subagentRunId !== undefined && { subagentRunId }) });
        }
        return;
      }
      case 'TEXT_MESSAGE_CONTENT': {
        const message = conversation.get(event.messageId);
        const content = message && isText(message) ? message.content ?? '' : undefined;
        if (message && typeof content === 'string') conversation.put({ ...message, content: content + event.delta } as Message);
        else draft.warn(`not-a-text-message:${event.messageId}`);
        return;
      }
      case 'TEXT_MESSAGE_END':
        draft.state = { ...state, open: state.open.filter(id => id !== event.messageId) };
        return;
      case 'RUN_ERROR':
        draft.state = { ...state, open: [] };
    }
  },
  reset(draft) {
    draft.state = { ...draft.state, open: [] };
  },
};

/** Text messages, put together from their start, content and end. */
export const text = (): EventFamily<TextState> => TEXT;

/** Every message a person or a model wrote, in order, the ones the page sent included. One that did not change is the same object as before. */
export function selectMessages(store: RunStore): TextMessage[] {
  const { open, views } = store.state(TEXT);
  return store.conversation().filter(isText).map(message => {
    const isOpen = open.includes(message.id);
    let view = views.get(message);
    if (view?.open !== isOpen) views.set(message, view = { ...message, open: isOpen });
    return view;
  });
}
