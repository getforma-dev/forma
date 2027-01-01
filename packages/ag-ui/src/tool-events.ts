// What reads the tool calls of a stream into the conversation, and says which of them wait for the page. It comes to a
// page with `tool-calls.ts`, later than the page itself, and imports nothing that runs: what it uses of the page is handed to it.
import type { RunCall, ToolCallView, ToolsReader, ToolsState } from './families/tools.js';
import type { AssistantMessage, Message } from './generated/types.js';
import type { Conversation, Draft } from './store.js';
import type { Kit } from './tool-calls.js';
import type { ToolRegistry } from './tools.js';

export function readCalls([, , , , failedResult, , , nestsDeeper, present, , checkItems, callIn, holderOf, isAnswerTo, withCall, viewCalls]: Kit) {
  const change = (calls: readonly RunCall[], ids: readonly (string | undefined)[], changes: Partial<RunCall>): RunCall[] =>
    calls.map(call => (ids.includes(call.id) ? { ...call, ...changes } : call));

  /** The message that answers the call. */
  const answerTo = (conversation: Conversation, id: string): Message | undefined => conversation.all().find(message => isAnswerTo(message, id));

  /** The end of a run closes its calls. That does not complete their arguments, so what there is of them is not to be used. */
  const closeAll = (draft: Draft<ToolsState>): void => {
    const { calls, views } = draft.state;
    for (const { id, open } of calls) {
      const holder = open && holderOf(draft.conversation.all(), id);
      const call = holder && callIn(holder, id);
      if (call) views.set(call, { ...call, open: false, problem: 'the arguments were cut off' });
    }
    draft.state = { ...draft.state, calls: calls.map(call => ({ ...call, open: false })) };
  };

  /** Adds to the arguments of a call. Tells whether there is one to add to. */
  const extend = (conversation: Conversation, id: string, delta: string): boolean => {
    const message = withCall(conversation.all(), id, call => ({ ...call, function: { ...call.function, arguments: call.function.arguments + delta } }));
    if (message) conversation.put(message);
    return message !== undefined;
  };

  const unanswered = ({ finished, calls }: ToolsState): RunCall[] => (finished ? calls.filter(call => !call.settled) : []);

  /** The assistant message with that id, or an empty one if there is none. Nothing if the id is another kind of message. */
  const assistantMessage = (conversation: Conversation, id: string, subagentRunId: string | undefined): AssistantMessage | undefined => {
    const message = conversation.get(id) ?? present({ id, role: 'assistant', subagentRunId });
    return message.role === 'assistant' ? message : undefined;
  };

  const TOOLS: ToolsReader = {
    check(event, { calls }) {
      const open = calls.filter(call => call.open).map(call => call.id);
      // A result answers its call, open or not.
      checkItems(event, 'tool call', open, 'TOOL_CALL_START', 'toolCallId' in event && event.type !== 'TOOL_CALL_RESULT' ? event.toolCallId : undefined);
    },
    reduce(event, draft) {
      const { conversation, limits, state } = draft;
      switch (event.type) {
        case 'TOOL_CALL_START': {
          const { toolCallId: id, toolCallName, parentMessageId = id, subagentRunId } = event;
          const before = holderOf(conversation.all(), id);
          const { name } = (before && callIn(before, id))?.function ?? { name: toolCallName };
          // A call without a parent, or whose parent is no assistant message, gets a message of its own.
          const message = before ?? assistantMessage(conversation, parentMessageId, subagentRunId) ?? assistantMessage(conversation, id, subagentRunId);
          if (message?.id !== parentMessageId || name !== toolCallName) draft.warn(before ? `reopened-otherwise:${id}` : `not-an-assistant-message:${parentMessageId}`);
          // A closed call may be opened again. It keeps its name and its place, and its arguments go on where they stopped.
          if (message?.role === 'assistant' && !extend(conversation, id, '')) conversation.put({ ...message, toolCalls: [...message.toolCalls ?? [], { id, type: 'function', function: { name, arguments: '' } }] });
          // A call that no message can hold is no part of the conversation, so nobody answers it.
          const settled = !message || answerTo(conversation, id) !== undefined;
          draft.state = {
            ...state,
            calls: [...state.calls.filter(call => call.id !== id), { id, name, open: true, settled }],
          };
          return;
        }
        case 'TOOL_CALL_ARGS': {
          const { toolCallId: id, delta } = event;
          if (!extend(conversation, id, delta)) draft.warn(`tool-call-not-kept:${id}`);
          return;
        }
        case 'TOOL_CALL_END':
          draft.state = { ...state, calls: change(state.calls, [event.toolCallId], { open: false }) };
          return;
        case 'TOOL_CALL_RESULT': {
          const { messageId: id, toolCallId, subagentRunId } = event;
          let { content } = event;
          // In a request the parts stand two levels deeper than in this event, and one that nests too deep is never sent.
          if (nestsDeeper(content, limits.maxJsonDepth - 3)) {
            draft.warn(`content-too-deep:${toolCallId}`);
            content = JSON.stringify(content);
          }
          const answer = answerTo(conversation, toolCallId);
          // Kept, because the page may not have the whole history.
          if (!holderOf(conversation.all(), toolCallId)) draft.warn(`result-without-a-call:${toolCallId}`);
          // A call is answered once, by the page or by the agent, so the first answer stands.
          if (answer && answer.id !== id) draft.warn(`already-answered:${toolCallId}`);
          // Nor may a result take the place of what somebody said, or of the answer to another call. Then the call has none.
          else if (!answer && conversation.get(id)) draft.warn(`not-the-result-of:${toolCallId}: ${id}`);
          else {
            conversation.put(present({ id, role: 'tool', toolCallId, content, subagentRunId }));
            draft.state = { ...state, calls: change(state.calls, [toolCallId], { settled: true }) };
          }
          return;
        }
        case 'RUN_FINISHED': {
          // A call that an interrupt asks about is answered by the resume entry.
          const asked = event.outcome?.type === 'interrupt' ? event.outcome.interrupts.map(({ toolCallId }) => toolCallId) : [];
          draft.state = { ...state, finished: true, calls: change(state.calls, asked, { settled: true }) };
          return;
        }
        case 'RUN_ERROR':
          closeAll(draft);
          // An error that comes before any run refuses the request, and the calls of the run before still wait.
          draft.state = { ...draft.state, finished: draft.state.finished && !draft.state.begun };
      }
    },
    // The calls of a run wait for the page until the next run starts, not until the next request is tried.
    reset(draft, at) {
      closeAll(draft);
      draft.state = { ...draft.state, begun: at === 'run', ...(at === 'run' && { calls: [], finished: false }) };
    },
  };

  /** What the family of a page does once this file is here: for a page with a registry, and for one without. */
  const family = (registry?: ToolRegistry): ToolsReader => (!registry ? TOOLS : {
    ...TOOLS,
    input(state) {
      // The request says that the person did not allow these, so a late yes may not run them.
      registry.closeConsent();
      const definitions = registry.definitions();
      const results = registry.results();
      // The standard lets no thread go on with an unanswered call. One of a tool that is not the page's is not the page's to answer.
      const left = unanswered(state).filter(({ id, name }) => definitions.some(tool => tool.name === name) && !results.some(result => result.toolCallId === id));
      // Why each tool ran, one that runs still too, for the record of the server. It is the page's word, and lets nothing run there.
      const ids = [...results.map(({ toolCallId }) => toolCallId), ...left.map(({ id }) => id)];
      // A call that changed has several records. The last one is of the call as it is answered.
      const calls = Object.fromEntries(registry.records().filter(({ callId }) => ids.includes(callId))
        .map(({ callId, answer, scope, ran }) => [callId, answer ?? (scope !== undefined ? 'scope' : ran ? 'readOnly' : 'notRun')]));
      const said = Object.keys(calls).length > 0 && { forwardedProps: { forma: { consent: { version: 1, calls } } } };
      return { ...said, tools: definitions, messages: [...results, ...left.map(({ id }) => failedResult(id, 'the page had not finished this call when the conversation went on'))] };
    },
  });

  /** The calls that wait for the page. Without this file there are none: no call has come. */
  const selectPendingToolCalls = (state: ToolsState, conversation: readonly Message[]): ToolCallView[] => {
    const views = new Map(viewCalls(state, conversation).map(call => [call.id, call]));
    return unanswered(state).flatMap(({ id }) => views.get(id) ?? []);
  };

  return { family, selectPendingToolCalls };
}
