// The tools that a page runs, as it has them from the start: what it offers, and what its registry knows. What checks
// a call, asks, runs and answers is a file of its own, `tool-calls.ts`, which comes with the first call.
import { NOT_LOADED, failedResult, later, load, take, type ToolCallView } from './families/tools.js';
import type { Message, Tool, ToolMessage } from './generated/types.js';
import type { Calls, Offered } from './tool-calls.js';

/** What running a tool does. Anything but `read-only` counts as side effects. */
export type ToolEffect = 'read-only' | 'side-effects';

/** What a person is asked: may this tool run, for this call, with these arguments. */
export interface ConsentRequest {
  readonly tool: Tool;
  /** Exactly what the tool gets, frozen. Draw these, not the text in `call`. */
  readonly args: unknown;
  /** The call as the agent made it. Its metadata is the agent's word, like its arguments. */
  readonly call: ToolCallView;
  /** Aborts once an answer no longer counts. Take the question off the screen then. */
  readonly signal: AbortSignal;
}

export interface ToolRegistryOptions {
  /**
   * Asks the person, in a control that the application owns. Only `true` lets the call run, and only this call: give it for
   * a press of theirs. An error is reported and counts as no. There is no time limit.
   */
  consent?: (request: ConsentRequest) => boolean | Promise<boolean>;
  /** Asks about every call at once. Otherwise the next question waits for the answer to the one before. */
  askTogether?: boolean;
}

/** What became of one call that the page was asked to run. The registry alone writes it, and nothing in a stream can. */
export interface ToolRecord {
  readonly callId: string;
  readonly name: string;
  /** What the person was shown and the tool got, frozen. */
  readonly args: unknown;
  /** Absent if the page has no such tool. */
  readonly effect?: ToolEffect;
  /** Whether the tool was started. */
  readonly ran: boolean;
  /** When the person was asked. Absent if they were not. The times are milliseconds since 1970. */
  readonly askedAt?: number;
  /** `failed`: the callback threw. `unanswered`: the call changed, or the conversation went on, before there was an answer. */
  readonly answer?: 'allowed' | 'refused' | 'failed' | 'unanswered';
  /** The remembered scope that let the call run without asking. */
  readonly scope?: string;
  /** When the tool was started or the call was turned down. Absent while it is being asked about. */
  readonly decidedAt?: number;
}

/**
 * The tools one client's page runs. Give it to `tools(registry)` of that client only: the answers that wait go out
 * with the next request of whoever has the registry, so with two clients one thread's answer would reach the other.
 */
export interface ToolRegistry {
  /**
   * Offers a tool. `run` gets arguments that hold to `tool.parameters`, or whatever the agent sent if there are none.
   * What it returns is the result: text as it is, a list of content parts as that, and anything else as JSON.
   * A result that would bring the answers that wait past 1 MiB is not sent, and the call is answered as failed.
   * The arguments are frozen. A tool that is not `read-only` runs only once the person allowed the call, or under a scope.
   * Throws for a name that is taken, for `parameters` with a keyword that cannot be checked, and for a tool that has
   * to ask when there is no `consent`. What reads `parameters` comes to a page with the first call of a tool. A
   * development build has it from the start. In a production build one that cannot be checked is reported to the
   * developer with the first call of its tool, and every call of that tool is answered as failed.
   */
  register(tool: Tool, run: (args: unknown) => unknown, effect: ToolEffect): void;
  definitions(): Tool[];
  /**
   * Runs the tool that the call names, at most once for a call, and settles when the call has its answer. A tool
   * that is not registered, arguments that cannot be used, a person who does not allow it and a tool that throws give an
   * answer that says so. If the call has changed and its tool has not started, the person is asked anew.
   * There is no time limit. If the conversation goes on first, the call is answered as unfinished and a later result is dropped,
   * or as not allowed if the person had not answered, and then the tool never runs.
   * Rejects only for a call whose arguments are still arriving.
   *
   * What runs a call is a file that comes to the page with the first call of a stream. A call that is run by hand
   * before that asks for the file and waits for it. When it does not come, the call is answered as failed, the
   * developer hears why, and the next call asks for it again.
   */
  run(call: ToolCallView): Promise<void>;
  /** The answers that wait for the next request. Each one waits until the run that carried it has started. */
  results(): ToolMessage[];
  /** Called with the messages of a request once its run has started. The calls they answer are done with. */
  sent(messages: readonly Message[]): void;
  /**
   * Lets this tool run without asking until `withdraw`. `scope` says in the application's words what the person agreed to,
   * and the record of each call that runs under it has it.
   */
  grant(name: string, scope: string): void;
  /** From now on the person is asked again, also about a call that has not started yet. A tool that has started goes on. */
  withdraw(name: string): void;
  /**
   * Turns down every call that still waits for the person, for good. `tools()` does so when a request is built and
   * when a run starts. A page that leaves the conversation without one calls it itself, and so may a "No to all" button.
   */
  closeConsent(): void;
  /** The last 200 calls, in the order they were first asked about or decided. Read them with `selectToolRecords(store)`. */
  records(): readonly ToolRecord[];
  /** Called by `tools()` with what tells the store's subscribers that a record changed. */
  connect(notify: () => void): void;
}

const NO_RECORDS: readonly ToolRecord[] = [];

export const createToolRegistry = (options?: ToolRegistryOptions): ToolRegistry => openRegistry(options);

/** A registry. `its` is the file that runs a call, for a build that has it from the start: `development.ts`. */
export function openRegistry(options: ToolRegistryOptions = {}, its?: Parameters<typeof take>[0]): ToolRegistry {
  if (its) take(its);
  // What a registry knows without the file, and hands to it: its tools, the remembered scopes by the name of their
  // tool, the calls whose answer the agent has, and the answers that wait for the next request.
  const offered = new Map<string, Offered>();
  const scopes = new Map<string, string>();
  const answered = new Set<string>();
  const waiting = new Map<string, ToolMessage>();
  let changed = (): void => undefined;
  /** What runs the calls, once its file is here. */
  let calls: Calls | undefined;
  /** How often `closeConsent()` was said before that. */
  let closes = 0;
  const now = (): Calls | undefined => calls ??= later()?.openCalls([offered, scopes, answered, waiting], options, () => changed());

  return {
    register(definition, run, effect) {
      const { name, parameters = true } = definition;
      if (offered.has(name)) throw new TypeError(`a tool named ${name} is registered already`);
      if (effect !== 'read-only' && !options.consent) throw new TypeError(`${name} is not read-only, so the registry needs a consent callback`);
      // What reads them comes with the first call, and is there from the start in a development build.
      later()?.readParameters(parameters);
      offered.set(name, [definition, run, effect === 'read-only' ? effect : 'side-effects']);
    },
    definitions: () => [...offered.values()].map(([definition]) => definition),
    async run(call) {
      const { id } = call;
      if (call.open) throw new TypeError(`tool call ${id} is still open`);
      // Only a call that was made by hand is here before the file. What is said while it waits counts as if the file had been there.
      const before = closes;
      if (!now()) {
        await load().catch((error: unknown) => {
          globalThis.reportError?.(error);
          // A request that went out meanwhile may have answered it, and then it is done with.
          if (!answered.has(id)) waiting.set(id, failedResult(id, NOT_LOADED));
        });
      }
      const ready = now()?.run(call);
      if (closes > before) calls?.closeConsent();
      return ready;
    },
    results: () => [...waiting.values()],
    sent(messages) {
      for (const message of messages) if (message.role === 'tool') {
        answered.add(message.toolCallId);
        waiting.delete(message.toolCallId);
      }
      now()?.sent(messages);
    },
    grant(name, scope) {
      if (!offered.has(name)) throw new TypeError(`there is no tool named ${name}`);
      scopes.set(name, scope);
    },
    withdraw: name => void scopes.delete(name),
    closeConsent() {
      closes += 1;
      now()?.closeConsent();
    },
    records: () => now()?.records() ?? NO_RECORDS,
    connect(notify) {
      changed = notify;
    },
  };
}
