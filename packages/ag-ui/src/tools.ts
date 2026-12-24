import { MAX_DEPTH, check, type Schema } from '../../shared/check.js';
import { failedResult, resultOf, type ToolCallView } from './families/tools.js';
import { AG_UI_SCHEMA, RUN_AGENT_INPUT } from './generated/schema.js';
import type { ContentPart, Message, Tool, ToolMessage } from './generated/types.js';
import { nestsDeeper } from './limits.js';
import { readParameters } from './parameters.js';

/**
 * The tools one client's page runs. Give it to `tools(registry)` of that client only: the answers that wait go out
 * with the next request of whoever has the registry, so with two clients one thread's answer would reach the other.
 */
export interface ToolRegistry {
  /**
   * Offers a tool. `run` gets arguments that hold to `tool.parameters`, or whatever the agent sent if there are none.
   * What it returns is the result: text as it is, a list of content parts as that, and anything else as JSON.
   * Throws for a name that is taken, and for `parameters` with a keyword that cannot be checked.
   */
  register(tool: Tool, run: (args: unknown) => unknown): void;
  definitions(): Tool[];
  /**
   * Runs the tool that the call names, at most once for a call, and settles when the call has its answer. A tool
   * that is not registered, arguments that cannot be used and a tool that throws give an answer that says so.
   * There is no time limit. If the conversation goes on first, the call is answered as unfinished and a later result is dropped.
   * Rejects only for a call whose arguments are still arriving.
   */
  run(call: ToolCallView): Promise<void>;
  /** The answers that wait for the next request. Each one waits until the run that carried it has started. */
  results(): ToolMessage[];
  /** Called with the messages of a request once its run has started. The calls they answer are done with. */
  sent(messages: readonly Message[]): void;
}

interface Registered {
  readonly definition: Tool;
  readonly parameters: Schema;
  readonly run: (args: unknown) => unknown;
}

/** Whether a request can carry the list as the parts of a result. */
const areParts = (list: readonly unknown[]): list is ContentPart[] => list.length > 0
  // The request, its messages and the message are three levels.
  && !nestsDeeper(list, MAX_DEPTH - 3)
  && check(AG_UI_SCHEMA, RUN_AGENT_INPUT, { threadId: '', runId: '', messages: [{ id: '', role: 'tool', toolCallId: '', content: list }] }).length === 0;

function contentOf(value: unknown): string | ContentPart[] {
  if (typeof value === 'string') return value;
  // A tool that gives nothing back is answered with the empty text.
  const text = JSON.stringify(value) as string | undefined ?? '';
  const copy: unknown = Array.isArray(value) && JSON.parse(text);
  return Array.isArray(copy) && areParts(copy) ? copy : text;
}

export function createToolRegistry(): ToolRegistry {
  const registered = new Map<string, Registered>();
  /** The calls that were run, by id. */
  const taken = new Map<string, Promise<void>>();
  const waiting = new Map<string, ToolMessage>();
  /** The calls whose answer the agent has. They are never run again. */
  const answered = new Set<string>();

  const answer = async ({ id, function: { name }, args, problem }: ToolCallView): Promise<ToolMessage> => {
    const tool = registered.get(name);
    if (!tool) return failedResult(id, 'this page has no tool of that name');
    if (problem !== undefined) return failedResult(id, problem);
    const [issue] = check(tool.parameters, 0, args);
    // The place and what belongs there, never the value.
    if (issue) return failedResult(id, `the arguments do not fit: ${issue.path || '/'} ${issue.kind} ${issue.expected ?? ''}`.trimEnd());
    // FORMA-518: consent goes here. Nothing else calls a tool.
    try {
      return resultOf(id, contentOf(await tool.run(args)));
    } catch (error) {
      // The page hears what went wrong. The agent hears only that something did.
      globalThis.reportError?.(error);
      return failedResult(id, 'the tool failed');
    }
  };

  return {
    register(definition, run) {
      const { name, parameters = true } = definition;
      if (registered.has(name)) throw new TypeError(`a tool named ${name} is registered already`);
      registered.set(name, { definition, parameters: readParameters(parameters), run });
    },
    definitions: () => [...registered.values()].map(({ definition }) => definition),
    async run(call) {
      const { id, open } = call;
      if (open) throw new TypeError(`tool call ${id} is still open`);
      if (answered.has(id)) return;
      let ready = taken.get(id);
      if (!ready) {
        ready = answer(call).then(message => { if (!answered.has(id)) waiting.set(id, message); });
        taken.set(id, ready);
      }
      return ready;
    },
    results: () => [...waiting.values()],
    sent(messages) {
      for (const message of messages) if (message.role === 'tool') {
        answered.add(message.toolCallId);
        taken.delete(message.toolCallId);
        waiting.delete(message.toolCallId);
      }
    },
  };
}
