// Tool calls, as a page has them from the start: the family that a client is given, the selectors, and the two
// answers of a call. What reads a call from the stream, and what checks, asks, runs and answers one, is a file of its
// own, `tool-calls.ts`. A page asks for it when the first event of a tool call arrives, and the stream waits for it
// there. So a page whose agent never calls a tool does not load it.
import { MAX_DEPTH, check } from '../../../shared/check.js';
import { AG_UI_SCHEMA, CONTENT_PART } from '../generated/schema.js';
import type { ContentPart, Message, ToolCall, ToolMessage } from '../generated/types.js';
import { isContainer, nestsDeeper, present, toJson } from '../json.js';
import { callIn, holderOf, isAnswerTo, withCall } from '../messages.js';
import { checkItems } from '../sequence.js';
import type { EventFamily, RunStore } from '../store.js';
import type { Later } from '../tool-calls.js';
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
export interface RunCall {
  readonly id: string;
  readonly name: string;
  readonly open: boolean;
  /** Nothing is left for the page to answer. */
  readonly settled: boolean;
}

export interface ToolsState {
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

/** What the file does for the family of a page: the name, the events and the first state are the page's. */
export type ToolsReader = Pick<EventFamily<ToolsState>, 'check' | 'reduce' | 'reset' | 'input'>;

/** The page's answer to a call. The id of a call is unique on its thread, and so is this message's. */
export const resultOf = (toolCallId: string, content: string | ContentPart[]): ToolMessage => ({ id: `${toolCallId}-result`, role: 'tool', toolCallId, content });

/** The answer to a call that gave no result. A model may be shown the content only, so both say why. */
export const failedResult = (toolCallId: string, error: string): ToolMessage => ({ ...resultOf(toolCallId, error), error });

/** How long the stream, or a call that is run by hand, waits for the file before it is given up. A file that comes later is still taken. */
export const TOOLS_PATIENCE = 10_000;
/** What the developer hears when the time is over, and the agent of a call that was run by hand. */
export const NOT_LOADED = 'the page could not load what runs its tools';

/**
 * What the page has of the file: nothing until it has come. These two belong to the page and to no client or registry:
 * an `import()` answers a turn later also for a file that is there, and a stream cannot wait a turn at every call.
 * `take` makes of the file what the page uses, with what the file uses of the page: it imports nothing, so that a
 * bundler does not put what the two share into one more file that every page loads at once. `load` asks for the file,
 * once at a time, and rejects when it did not come.
 */
let file: Later | undefined;
let coming: Promise<unknown> | undefined;
export const later = (): Later | undefined => file;
export const take = (its: Pick<typeof import('../tool-calls.js'), 'open'>): Later =>
  file ??= its.open([check, AG_UI_SCHEMA, CONTENT_PART, MAX_DEPTH, failedResult, resultOf, isContainer, nestsDeeper, present, toJson, checkItems, callIn, holderOf, isAnswerTo, withCall, viewCalls]);
export const load = (): Promise<unknown> => coming ??= new Promise((found, gone) => {
  const timer = setTimeout(gone, TOOLS_PATIENCE, new Error(NOT_LOADED));
  import('../tool-calls.js').then(its => found(take(its)), gone).finally(() => clearTimeout(timer));
}).catch((error: unknown) => {
  // The next call asks again.
  coming = undefined;
  throw error;
});

const NO_RECORDS: readonly ToolRecord[] = [];

/**
 * Tool calls, put together from their start, arguments, end and result. With a registry, each request offers the
 * page's own tools and carries what they gave back. The first event of a tool call brings the file that reads it, and
 * the stream waits for that file. When it does not come, the run settles as `rejected`, and the next call asks again.
 */
export function tools(registry?: ToolRegistry): EventFamily<ToolsState> {
  let read: ToolsReader | undefined;
  const now = (): ToolsReader | undefined => read ??= file?.family(registry);
  return {
    name: 'tools',
    types: ['TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END', 'TOOL_CALL_RESULT', 'RUN_FINISHED', 'RUN_ERROR'],
    init: () => ({ calls: [], finished: false, begun: false, views: new WeakMap(), records: () => NO_RECORDS }),
    // Every event of a tool call, and no other.
    load: event => (now() || !/^TOOL/.test(event.type) ? undefined : load()),
    check: (event, state) => now()?.check?.(event, state),
    reduce: (event, draft) => now()?.reduce(event, draft),
    reset(draft, at, notify) {
      // No call has come to this page before the file, so without it there is none to close.
      if (now()) read?.reset?.(draft, at, notify);
      else draft.state = { ...draft.state, begun: at === 'run' };
      if (!registry) return;
      registry.connect(notify);
      draft.state = { ...draft.state, records: registry.records };
      // The calls of the run before no longer wait for the page, and this run may answer or change them.
      if (at === 'run') registry.closeConsent();
    },
    start: input => registry?.sent(input.messages),
    input(state) {
      const offer = now()?.input?.(state);
      if (offer || !registry) return offer ?? {};
      registry.closeConsent();
      return { tools: registry.definitions(), messages: registry.results() };
    },
  };
}

/** For the state that the selectors read. */
const TOOLS = /* @__PURE__ */ tools();

/** Reads the whole text of a call's arguments. A member named `__proto__` is left out. */
function readArguments(text: string): Pick<ToolCallView, 'args' | 'problem'> {
  try {
    const args: unknown = text.trim() ? JSON.parse(text, (key, value: unknown) => (key === '__proto__' ? undefined : value)) : {};
    return nestsDeeper(args, MAX_DEPTH) ? { problem: 'the arguments nest too deep' } : { args };
  } catch {
    return { problem: 'the arguments are not JSON' };
  }
}

/** Every tool call of a conversation, in order. Arguments are read once, and a call that did not change is the same object again. */
function viewCalls({ calls, views }: ToolsState, conversation: readonly Message[]): ToolCallView[] {
  const openIds = new Set(calls.filter(call => call.open).map(call => call.id));
  const results = new Map(conversation.flatMap(message => (message.role === 'tool' ? [[message.toolCallId, message]] : [])));
  return conversation.flatMap(message => (message.role === 'assistant' && message.toolCalls) || []).map(call => {
    const open = openIds.has(call.id);
    const result = results.get(call.id);
    const known = views.get(call);
    if (known?.open === open && known.result === result) return known;
    const view = present({
      // What was read once stands.
      ...(known?.open || !known || open ? { ...call, open, ...(!open && readArguments(call.function.arguments)) } : known),
      result,
    });
    views.set(call, view);
    return view;
  });
}

/**
 * Every tool call of the conversation, in order, the agent's own included. One that did not change is the same object
 * as before. It needs no file: a conversation may hold calls that no event of this page brought.
 */
export const selectToolCalls = (store: RunStore): ToolCallView[] => viewCalls(store.state(TOOLS), store.conversation());

/** The calls that wait for the page: those the last run made and gave no result, once it has finished, in the order they were made. */
export const selectPendingToolCalls = (store: RunStore): ToolCallView[] => file?.selectPendingToolCalls(store.state(TOOLS), store.conversation()) ?? [];

/** What became of each call that the page was asked to run, with the person's answer. The last 200, whatever the run. */
export const selectToolRecords = (store: RunStore): readonly ToolRecord[] => store.state(TOOLS).records();
