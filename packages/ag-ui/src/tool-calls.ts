// What a page does with the calls of its tools once the first one has come: it reads them from the stream
// (tool-events.ts), and checks a call, asks the person, runs the tool and answers. A page asks for this file when the
// first event of a tool call arrives, so a page whose agent never calls a tool does not load it (families/tools.ts).
//
// It imports nothing that runs but its own two files. A bundler puts whatever a later file shares with the page into
// one more file that every page loads at once. So what this uses of the page is handed to it as a list.
import type { Place, Schema, check } from '../../shared/check.js';
import type { ToolCallView, ToolsState } from './families/tools.js';
import type { ContentPart, Message, Tool, ToolMessage } from './generated/types.js';
import type * as messages from './messages.js';
import { readParameters } from './parameters.js';
import type { checkItems } from './sequence.js';
import { readCalls } from './tool-events.js';
import type { ToolEffect, ToolRecord, ToolRegistry, ToolRegistryOptions } from './tools.js';

/** A tool as the page offered it: its definition, what runs it, and what running it does. */
export type Offered = readonly [definition: Tool, run: (args: unknown) => unknown, effect: ToolEffect];

/**
 * What this file uses of the page, in the order of `take` in `families/tools.ts`. A list, because a build does not
 * shorten the name of a member: the checker, the table of the protocol with the place of a content part in it, the
 * depth that a value may have, the two answers of a call, four things of `json.ts`, the check of an order, four
 * things of `messages.ts`, and the view of each call of a conversation.
 */
export type Kit = readonly [
  check: typeof check, schema: Schema, contentPart: Place, maxDepth: number,
  failedResult: (toolCallId: string, error: string) => ToolMessage, resultOf: (toolCallId: string, content: string | ContentPart[]) => ToolMessage,
  isContainer: (value: unknown) => value is Record<string, unknown>, nestsDeeper: (value: unknown, levels: number) => boolean,
  present: <const T extends object>(members: T) => T, toJson: (value: unknown) => string | undefined,
  checkItems: typeof checkItems,
  callIn: typeof messages.callIn, holderOf: typeof messages.holderOf, isAnswerTo: typeof messages.isAnswerTo, withCall: typeof messages.withCall,
  viewCalls: (state: ToolsState, conversation: readonly Message[]) => ToolCallView[],
];

/**
 * What a registry knows without this file, and keeps: its tools, which the page may still add to, the remembered scopes
 * by the name of their tool, the calls whose answer the agent has, which are never run again, and the answers that
 * wait for the next request.
 */
export type Known = readonly [offered: ReadonlyMap<string, Offered>, scopes: ReadonlyMap<string, string>, answered: ReadonlySet<string>, waiting: Map<string, ToolMessage>];

/** What a registry does with its calls once this file is here. The rest of a registry is in the page from the start. */
export type Calls = Pick<ToolRegistry, 'run' | 'sent' | 'closeConsent' | 'records'>;

/** What the page has of this file. */
export type Later = ReturnType<typeof open>;

/** Everything of this file, made with what it uses of the page. */
export const open = (kit: Kit) => ({
  ...readCalls(kit),
  readParameters,
  /** The calls of one registry. `changed` tells whoever reads the records that one of them changed. */
  openCalls: (known: Known, options: ToolRegistryOptions, changed: () => void): Calls => openCalls(kit, known, options, changed),
});

/** A call that the page asked to run. */
interface Taken {
  readonly call: ToolCallView;
  /** All that the call says. One that says something else is another question. */
  readonly says: string;
  readonly tool: Offered | undefined;
  record: ToolRecord;
  /** Aborted when the answer of the person no longer counts. */
  readonly question: AbortController;
  ready?: Promise<void>;
}

const MAX_RECORDS = 200;

/** Half of what a request may be, for all the answers that wait. They go into every request until a run has started, so more would close the thread. */
const MAX_RESULT_BYTES = 1_048_576;

const bytesOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

function openCalls(
  [check, schema, contentPart, maxDepth, failedResult, resultOf, isContainer, nestsDeeper, present, toJson]: Kit,
  [offered, scopes, answered, waiting]: Known,
  { consent, askTogether = false }: ToolRegistryOptions,
  changed: () => void,
): Calls {
  /** The `parameters` of each tool that was called, as a table. Nothing for those that cannot be checked. */
  const tables = new Map<Tool, Schema | undefined>();
  /** The calls that were taken on, by id. */
  const taken = new Map<string, Taken>();
  /** Those that need a yes and have none yet, whether or not it is their turn to be asked about. */
  const undecided = new Set<Taken>();
  /** Settles with the last question, so that the next one can wait for it. */
  let turn: Promise<unknown> = Promise.resolve();
  let records: readonly ToolRecord[] = [];

  const notAllowed = (id: string): ToolMessage => failedResult(id, 'the person did not allow it');

  const freeze = (value: unknown): void => {
    if (!isContainer(value)) return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  };

  /** Whether a request can carry the list as the parts of a result. */
  const areParts = (list: readonly unknown[]): list is ContentPart[] => list.length > 0
    // The request, its messages and the message are three levels.
    && !nestsDeeper(list, maxDepth - 3)
    && list.every(part => check(schema, contentPart, part).length === 0);

  const contentOf = (value: unknown): string | ContentPart[] => {
    if (typeof value === 'string') return value;
    // A tool that gives nothing back is answered with the empty text.
    const text = toJson(value) ?? '';
    const copy: unknown = Array.isArray(value) && JSON.parse(text);
    return Array.isArray(copy) && areParts(copy) ? copy : text;
  };

  /**
   * The table of a tool's `parameters`, read with its first call. A development build has refused at `register` what
   * cannot be read. A production build finds it here: the developer hears the keyword, once, and the tool never runs.
   */
  const tableOf = (definition: Tool): Schema | undefined => {
    if (!tables.has(definition)) {
      try {
        tables.set(definition, readParameters(definition.parameters ?? true));
      } catch (error) {
        globalThis.reportError?.(error);
        tables.set(definition, undefined);
      }
    }
    return tables.get(definition);
  };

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
    const [definition, run, effect] = tool;
    const table = tableOf(definition);
    if (!table) return refuse('the page cannot check the arguments of this tool');
    const [issue] = check(table, 0, args);
    // The place and what belongs there, never the value.
    if (issue) return refuse(`the arguments do not fit: ${issue.path || '/'} ${issue.kind} ${issue.expected ?? ''}`.trimEnd());
    let said: ToolRecord['answer'];
    let scope: string | undefined;
    if (effect !== 'read-only') {
      // Again if the scope that spared the question is gone by now.
      do {
        const asked = askTogether ? ask(own, definition) : turn.then(() => ask(own, definition));
        turn = asked;
        said = await asked;
      } while (said === undefined && undecided.has(own) && scopes.get(name) === undefined);
      if (!undecided.delete(own)) return notAllowed(id);
      // Read now, so that a scope that was withdrawn in the meantime does not count.
      scope = said ? undefined : scopes.get(name);
      if (said !== 'allowed' && scope === undefined) {
        decide(own, { answer: said });
        return notAllowed(id);
      }
    }
    decide(own, { answer: said, scope, ran: true });
    // Nothing else calls a tool.
    try {
      return resultOf(id, contentOf(await run(args)));
    } catch (error) {
      // The page hears what went wrong. The agent hears only that something did.
      globalThis.reportError?.(error);
      return failedResult(id, 'the tool failed');
    }
  };

  return {
    // The registry has turned away a call whose arguments are still arriving.
    async run(call) {
      const { id, args, problem, function: { name } } = call;
      if (answered.has(id)) return;
      const says = JSON.stringify([call.function, args, problem]);
      const before = taken.get(id);
      // What has started cannot be taken back, so the call is used up.
      if (before && (before.record.ran || before.says === says)) return before.ready;
      freeze(args);
      const tool = offered.get(name);
      const own: Taken = { call, says, tool, record: { callId: id, name, args, effect: tool?.[2], ran: false }, question: new AbortController() };
      taken.set(id, own);
      waiting.delete(id);
      if (tool && tool[2] !== 'read-only') undecided.add(own);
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
    // The registry has taken the answers that wait off its list, and knows the calls as answered.
    sent(messages: readonly Message[]) {
      for (const message of messages) if (message.role === 'tool') {
        const own = taken.get(message.toolCallId);
        taken.delete(message.toolCallId);
        if (own) close(own);
      }
    },
    closeConsent() {
      // Not over a copy: a subscriber who hears of one may ask about the next, and that one is closed too.
      undecided.forEach(own => close(own));
    },
    records: () => records,
  };
}
