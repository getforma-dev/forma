import { MAX_DEPTH } from '../../../shared/check.js';
import { callIn, holderOf, isAnswerTo, withCall } from '../messages.js';
import type { AssistantMessage, ContentPart, Message, ToolCall, ToolMessage } from '../generated/types.js';
import { nestsDeeper, present } from '../json.js';
import { checkItems } from '../sequence.js';
import type { Conversation, Draft, EventFamily, RunStore } from '../store.js';
import type { ToolRecord, ToolRegistry } from '../tools.js';

/** A tool call with what the page needs to draw it or to run it. `function.arguments` is the text as it came. */
export interface ToolCallView extends ToolCall {
  /** Whether its arguments are still arriving. Until they are complete there is no `args` and no `problem`. */
  readonly open: boolean;
  /** The arguments, read as JSON. No text at all means no arguments, and gives `{}`. */
  readonly args?: unknown;
  /** Why the arguments cannot be used. */
  readonly problem?: string;
  /** The message that answers the call, once it is in the conversation. */
  readonly result?: ToolMessage;
}

/** A call of the last run. The call itself is in the conversation, on an assistant message. */
interface RunCall {
  readonly id: string;
  readonly name: string;
  readonly open: boolean;
  /** Nothing is left for the page to answer. */
  readonly settled: boolean;
}

interface ToolsState {
  /** In the order they were made. */
  readonly calls: readonly RunCall[];
  /** Whether the last run ended in `RUN_FINISHED`, so that its calls without a result wait for the page. */
  readonly finished: boolean;
  /** Whether that run is one of the response being read. A response may bring an error and no run. */
  readonly begun: boolean;
  /** What was made of each call, so that arguments are read once, and a call that did not change is the same object again. */
  readonly views: WeakMap<ToolCall, ToolCallView>;
  /** What the registry did with the calls of the page's tools. It keeps them, because no event brings them. */
  readonly records: () => readonly ToolRecord[];
}

const change = (calls: readonly RunCall[], ids: readonly (string | undefined)[], changes: Partial<RunCall>): RunCall[] =>
  calls.map(call => (ids.includes(call.id) ? { ...call, ...changes } : call));

/** The message that answers the call. */
const answerTo = (conversation: Conversation, id: string): Message | undefined => conversation.all().find(message => isAnswerTo(message, id));

/** The end of a run closes its calls. That does not complete their arguments, so what there is of them is not to be used. */
function closeAll(draft: Draft<ToolsState>): void {
  const { calls, views } = draft.state;
  for (const { id, open } of calls) {
    const holder = open && holderOf(draft.conversation.all(), id);
    const call = holder && callIn(holder, id);
    if (call) views.set(call, { ...call, open: false, problem: 'the arguments were cut off' });
  }
  draft.state = { ...draft.state, calls: calls.map(call => ({ ...call, open: false })) };
}

/** Adds to the arguments of a call. Tells whether there is one to add to. */
function extend(conversation: Conversation, id: string, delta: string): boolean {
  const message = withCall(conversation.all(), id, call => ({ ...call, function: { name: call.function.name, arguments: call.function.arguments + delta } }));
  if (message) conversation.put(message);
  return message !== undefined;
}

const unanswered = ({ finished, calls }: ToolsState): RunCall[] => (finished ? calls.filter(call => !call.settled) : []);

/** The assistant message with that id, or an empty one if there is none. Nothing if the id is another kind of message. */
function assistantMessage(conversation: Conversation, id: string, subagentRunId: string | undefined): AssistantMessage | undefined {
  const message = conversation.get(id) ?? present({ id, role: 'assistant', subagentRunId });
  return message.role === 'assistant' ? message : undefined;
}

const TOOLS: EventFamily<ToolsState> = {
  name: 'tools',
  types: ['TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END', 'TOOL_CALL_RESULT', 'RUN_FINISHED', 'RUN_ERROR'],
  init: () => ({ calls: [], finished: false, begun: false, views: new WeakMap(), records: () => [] }),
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

/**
 * Tool calls, put together from their start, arguments, end and result. With a registry, each request offers the
 * page's own tools and carries what they gave back.
 */
export const tools = (registry?: ToolRegistry): EventFamily<ToolsState> => (!registry ? TOOLS : {
  ...TOOLS,
  reset(draft, at, notify) {
    TOOLS.reset?.(draft, at, notify);
    registry.connect(notify);
    draft.state = { ...draft.state, records: registry.records };
    // The calls of the run before no longer wait for the page, and this run may answer or change them.
    if (at === 'run') registry.closeConsent();
  },
  start: input => registry.sent(input.messages),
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

/** The page's answer to a call. The id of a call is unique on its thread, and so is this message's. */
export const resultOf = (toolCallId: string, content: string | ContentPart[]): ToolMessage => ({ id: `${toolCallId}-result`, role: 'tool', toolCallId, content });

/** The answer to a call that gave no result. A model may be shown the content only, so both say why. */
export const failedResult = (toolCallId: string, error: string): ToolMessage => ({ ...resultOf(toolCallId, error), error });

/** Reads the whole text of a call's arguments. A member named `__proto__` is left out. */
function readArguments(text: string): Pick<ToolCallView, 'args' | 'problem'> {
  try {
    const args: unknown = text.trim() ? JSON.parse(text, (key, value: unknown) => (key === '__proto__' ? undefined : value)) : {};
    return nestsDeeper(args, MAX_DEPTH) ? { problem: 'the arguments nest too deep' } : { args };
  } catch {
    return { problem: 'the arguments are not JSON' };
  }
}

/** Every tool call of the conversation, in order, the agent's own included. One that did not change is the same object as before. */
export function selectToolCalls(store: RunStore): ToolCallView[] {
  const { calls, views } = store.state(TOOLS);
  const openIds = new Set(calls.filter(call => call.open).map(call => call.id));
  const conversation = store.conversation();
  const results = new Map(conversation.flatMap(message => (message.role === 'tool' ? [[message.toolCallId, message]] : [])));
  return conversation.flatMap(message => (message.role === 'assistant' && message.toolCalls) || []).map(call => {
    const open = openIds.has(call.id);
    const result = results.get(call.id);
    const known = views.get(call);
    if (known?.open === open && known.result === result) return known;
    const view = present({
      // What was read once stands.
      ...(known && !known.open && !open ? known : { ...call, open, ...(!open && readArguments(call.function.arguments)) }),
      result,
    });
    views.set(call, view);
    return view;
  });
}

/** The calls that wait for the page: those the last run made and gave no result, once it has finished, in the order they were made. */
export function selectPendingToolCalls(store: RunStore): ToolCallView[] {
  const views = new Map(selectToolCalls(store).map(call => [call.id, call]));
  return unanswered(store.state(TOOLS)).flatMap(({ id }) => views.get(id) ?? []);
}

/** What became of each call that the page was asked to run, with the person's answer. The last 200, whatever the run. */
export const selectToolRecords = (store: RunStore): readonly ToolRecord[] => store.state(TOOLS).records();
