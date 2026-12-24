import { MAX_DEPTH, check, type Schema } from '../../shared/check.js';
import { failedResult, resultOf, type ToolCallView } from './families/tools.js';
import { AG_UI_SCHEMA, CONTENT_PART } from './generated/schema.js';
import type { ContentPart, Message, Tool, ToolMessage } from './generated/types.js';
import { isContainer, nestsDeeper, present, toJson } from './json.js';
import { readParameters } from './parameters.js';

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
   * to ask when there is no `consent`.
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

interface Registered {
  readonly definition: Tool;
  readonly parameters: Schema;
  readonly run: (args: unknown) => unknown;
  readonly effect: ToolEffect;
}

/** A call that the page asked to run. */
interface Taken {
  readonly call: ToolCallView;
  /** All that the call says. One that says something else is another question. */
  readonly says: string;
  readonly tool: Registered | undefined;
  record: ToolRecord;
  /** Aborted when the answer of the person no longer counts. */
  readonly question: AbortController;
  ready?: Promise<void>;
}

const MAX_RECORDS = 200;

/** Half of what a request may be, for all the answers that wait. They go into every request until a run has started, so more would close the thread. */
const MAX_RESULT_BYTES = 1_048_576;

const bytesOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

const notAllowed = (id: string): ToolMessage => failedResult(id, 'the person did not allow it');

function freeze(value: unknown): void {
  if (!isContainer(value)) return;
  Object.values(value).forEach(freeze);
  Object.freeze(value);
}

/** Whether a request can carry the list as the parts of a result. */
const areParts = (list: readonly unknown[]): list is ContentPart[] => list.length > 0
  // The request, its messages and the message are three levels.
  && !nestsDeeper(list, MAX_DEPTH - 3)
  && list.every(part => check(AG_UI_SCHEMA, CONTENT_PART, part).length === 0);

function contentOf(value: unknown): string | ContentPart[] {
  if (typeof value === 'string') return value;
  // A tool that gives nothing back is answered with the empty text.
  const text = toJson(value) ?? '';
  const copy: unknown = Array.isArray(value) && JSON.parse(text);
  return Array.isArray(copy) && areParts(copy) ? copy : text;
}

export function createToolRegistry({ consent, askTogether = false }: ToolRegistryOptions = {}): ToolRegistry {
  const registered = new Map<string, Registered>();
  /** The remembered scopes, by the name of their tool. */
  const scopes = new Map<string, string>();
  /** The calls that were taken on, by id. */
  const taken = new Map<string, Taken>();
  /** Those that need a yes and have none yet, whether or not it is their turn to be asked about. */
  const undecided = new Set<Taken>();
  const waiting = new Map<string, ToolMessage>();
  /** The calls whose answer the agent has. They are never run again. */
  const answered = new Set<string>();
  /** Settles with the last question, so that the next one can wait for it. */
  let turn: Promise<unknown> = Promise.resolve();
  let records: readonly ToolRecord[] = [];
  let changed = (): void => undefined;

  const note = (own: Taken, changes: Partial<ToolRecord>): void => {
    const { record } = own;
    const next = own.record = present({ ...record, ...changes });
    records = records.includes(record) ? records.map(each => (each === record ? next : each)) : [...records, next].slice(-MAX_RECORDS);
    changed();
  };
  const decide = (own: Taken, changes: Partial<ToolRecord>): void => note(own, { ...changes, decidedAt: Date.now() });

  /** Turns the call down if it still waits for the person. From here on their answer changes nothing. */
  const close = (own: Taken): void => {
    if (!undecided.delete(own)) return;
    const { id } = own.call;
    if (taken.get(id) === own) waiting.set(id, notAllowed(id));
    decide(own, { answer: 'unanswered' });
    own.question.abort();
  };

  /** What the person says. Nothing if a scope covers the tool, or the call was closed before its turn. */
  const ask = async (own: Taken, tool: Tool): Promise<ToolRecord['answer']> => {
    const { call, question: { signal } } = own;
    if (scopes.get(call.function.name) !== undefined || !undecided.has(own)) return undefined;
    note(own, { askedAt: Date.now() });
    // A subscriber may have closed it.
    if (!undecided.has(own)) return undefined;
    try {
      // First, because a control that is taken off the screen may well throw, and that is no fault.
      const closed = new Promise(resolve => signal.addEventListener('abort', resolve));
      const said: unknown = await Promise.race([consent?.({ tool, args: call.args, call, signal }), closed]);
      return said === true ? 'allowed' : 'refused';
    } catch (error) {
      globalThis.reportError?.(error);
      return 'failed';
    }
  };

  const answer = async (own: Taken): Promise<ToolMessage> => {
    const { call: { id, function: { name }, args, problem }, tool } = own;
    const refuse = (why: string): ToolMessage => {
      undecided.delete(own);
      decide(own, {});
      return failedResult(id, why);
    };
    // Closed already, or another version of the call has taken its place.
    if (own.question.signal.aborted || taken.get(id) !== own) return notAllowed(id);
    if (!tool) return refuse('this page has no tool of that name');
    if (problem !== undefined) return refuse(problem);
    const [issue] = check(tool.parameters, 0, args);
    // The place and what belongs there, never the value.
    if (issue) return refuse(`the arguments do not fit: ${issue.path || '/'} ${issue.kind} ${issue.expected ?? ''}`.trimEnd());
    if (tool.effect !== 'read-only') {
      let said: ToolRecord['answer'];
      // Again if the scope that spared the question is gone by now.
      do {
        const asked = askTogether ? ask(own, tool.definition) : turn.then(() => ask(own, tool.definition));
        turn = asked;
        said = await asked;
      } while (said === undefined && undecided.has(own) && scopes.get(name) === undefined);
      if (!undecided.delete(own)) return notAllowed(id);
      // Read now, so that a scope that was withdrawn in the meantime does not count.
      const scope = said ? undefined : scopes.get(name);
      if (said !== 'allowed' && scope === undefined) {
        decide(own, { answer: said });
        return notAllowed(id);
      }
      decide(own, { answer: said, scope, ran: true });
    } else decide(own, { ran: true });
    // Nothing else calls a tool.
    try {
      return resultOf(id, contentOf(await tool.run(args)));
    } catch (error) {
      // The page hears what went wrong. The agent hears only that something did.
      globalThis.reportError?.(error);
      return failedResult(id, 'the tool failed');
    }
  };

  return {
    register(definition, run, effect) {
      const { name, parameters = true } = definition;
      if (registered.has(name)) throw new TypeError(`a tool named ${name} is registered already`);
      if (effect !== 'read-only' && !consent) throw new TypeError(`${name} is not read-only, so the registry needs a consent callback`);
      registered.set(name, { definition, parameters: readParameters(parameters), run, effect: effect === 'read-only' ? effect : 'side-effects' });
    },
    definitions: () => [...registered.values()].map(({ definition }) => definition),
    async run(call) {
      const { id, open, args, problem, function: { name } } = call;
      if (open) throw new TypeError(`tool call ${id} is still open`);
      if (answered.has(id)) return;
      const says = JSON.stringify([call.function, args, problem]);
      const before = taken.get(id);
      // What has started cannot be taken back, so the call is used up.
      if (before && (before.record.ran || before.says === says)) return before.ready;
      freeze(args);
      const tool = registered.get(name);
      const own: Taken = { call, says, tool, record: { callId: id, name, args, effect: tool?.effect, ran: false }, question: new AbortController() };
      taken.set(id, own);
      waiting.delete(id);
      if (tool && tool.effect !== 'read-only') undecided.add(own);
      // Later, so that a subscriber who hears of it finds the call taken.
      own.ready = Promise.resolve(own).then(answer).then(message => {
        const last = taken.get(id);
        if (last !== own) return last?.ready;
        waiting.set(id, message);
        if (message.error === undefined && bytesOf([...waiting.values()]) > MAX_RESULT_BYTES) waiting.set(id, failedResult(id, 'the result is too large'));
      });
      if (before) close(before);
      return own.ready;
    },
    results: () => [...waiting.values()],
    sent(messages) {
      for (const message of messages) if (message.role === 'tool') {
        const { toolCallId: id } = message;
        const own = taken.get(id);
        answered.add(id);
        taken.delete(id);
        waiting.delete(id);
        if (own) close(own);
      }
    },
    grant(name, scope) {
      if (!registered.has(name)) throw new TypeError(`there is no tool named ${name}`);
      scopes.set(name, scope);
    },
    withdraw: name => void scopes.delete(name),
    closeConsent() {
      // Not over a copy: a subscriber who hears of one may ask about the next, and that one is closed too.
      undecided.forEach(own => close(own));
    },
    records: () => records,
    connect(notify) {
      changed = notify;
    },
  };
}
