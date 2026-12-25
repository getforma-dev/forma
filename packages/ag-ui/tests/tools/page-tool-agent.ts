import { describe, expect, it } from 'vitest';
import { createAgUiClient, createToolRegistry, selectMessages, selectPendingToolCalls, selectToolCalls, text, tools, type Event as AgUiEvent, type Message, type RunAgentInput } from '../../src/index.js';

/**
 * The page's half of a round trip with a tool of the page, against any agent that does this:
 *
 * | The request ends with | The agent |
 * |---|---|
 * | A user message "book <n>" | Refuses a request that does not offer the tool `book`. Else says "One moment.", calls `book` with `{"seats":<n>}` in at least two pieces, gives no result, and finishes with the success outcome naming the call |
 * | More than 2 MiB, or half of a character outside the first 65,536 | Refuses the request |
 * | The result of a call it made and has no answer for | Says "The page said: <content>" and finishes |
 *
 * That it refuses the result of any other call is the agent's own to test (FORMA-467).
 */
export function pageToolRoundTrip(name: string, connect: () => typeof fetch): void {
  const open = (run: (args: unknown) => unknown) => {
    const registry = createToolRegistry({ consent: () => true });
    registry.register({ name: 'book', description: 'Books seats.', parameters: { type: 'object', properties: { seats: { type: 'integer', minimum: 1, maximum: 9 } }, required: ['seats'], additionalProperties: false } }, run, 'side-effects');
    const client = createAgUiClient({ url: '/agent', families: [text(), tools(registry)], fetch: connect() });
    const threadId = crypto.randomUUID();
    const events: AgUiEvent[] = [];
    return {
      client, registry, events,
      ask: (...added: Message[]) => client.run({ threadId, runId: crypto.randomUUID(), messages: [...client.store.conversation(), ...added] }, { onEvent: event => events.push(event) }),
    };
  };
  const user = (content: string): Message => ({ id: crypto.randomUUID(), role: 'user', content });

  describe(`a page tool, against ${name}`, () => {
    it('the agent calls it, the page runs it, and the next run has the result', async () => {
      const booked: unknown[] = [];
      const { client, registry, events, ask } = open(args => { booked.push(args); return { seat: '12A' }; });
      expect(await ask(user('book 2'))).toEqual({ status: 'finished' });
      const pending = selectPendingToolCalls(client.store);
      expect(pending).toMatchObject([{ function: { name: 'book' }, args: { seats: 2 }, open: false }]);
      expect(client.store.outcome()).toEqual({ type: 'success', pendingToolCallIds: pending.map(({ id }) => id) });
      expect(events.filter(({ type }) => type === 'TOOL_CALL_ARGS').length).toBeGreaterThan(1);

      await Promise.all(pending.map(registry.run));
      expect(await ask()).toEqual({ status: 'finished' });
      expect(booked).toEqual([{ seats: 2 }]);
      expect(selectMessages(client.store).at(-1)).toMatchObject({ role: 'assistant', content: 'The page said: {"seat":"12A"}' });
      expect(selectToolCalls(client.store)).toMatchObject([{ result: { role: 'tool', content: '{"seat":"12A"}' } }]);
      expect([selectPendingToolCalls(client.store), registry.results(), client.store.warnings()]).toEqual([[], [], []]);
    });

    it('a result that a server could not read or take does not close the conversation', async () => {
      const seats: string[] = ['12A \u{1F600}'.slice(0, 5), 'x'.repeat(3_000_000)];
      const { client, registry, ask } = open(() => ({ seat: seats.shift() }));
      for (const said of ['The page said: {"seat":"12A \ufffd"}', 'The page said: the result is too large']) {
        await ask(user('book 2'));
        await Promise.all(selectPendingToolCalls(client.store).map(registry.run));
        expect(await ask()).toEqual({ status: 'finished' });
        expect(selectMessages(client.store).at(-1)?.content).toBe(said);
        expect(registry.results()).toEqual([]);
      }
    });

    it('arguments the tool does not take are answered with the reason, and the agent goes on', async () => {
      const booked: unknown[] = [];
      const { client, registry, ask } = open(args => { booked.push(args); });
      await ask(user('book 40'));
      await Promise.all(selectPendingToolCalls(client.store).map(registry.run));
      expect(await ask()).toEqual({ status: 'finished' });
      expect(booked).toEqual([]);
      expect(selectMessages(client.store).at(-1)?.content).toBe('The page said: the arguments do not fit: /seats maximum 9');
    });
  });
}

/** An agent as the table above has it, that keeps the unanswered calls of each thread. */
export function scriptedAgent(): typeof fetch {
  const issued = new Map<string, Set<string>>();
  let count = 0;
  const answer = ({ threadId, runId, messages, tools: offered = [] }: RunAgentInput): object[] => {
    const started = { type: 'RUN_STARTED', threadId, runId };
    const calls = issued.get(threadId) ?? new Set();
    issued.set(threadId, calls);
    const last = messages.at(-1);
    const say = (text: string) => {
      const messageId = `message-${++count}`;
      return [{ type: 'TEXT_MESSAGE_CHUNK', messageId, delta: text.slice(0, 4) }, { type: 'TEXT_MESSAGE_CHUNK', delta: text.slice(4) }];
    };
    if (last?.role === 'tool') {
      if (!calls.delete(last.toolCallId)) return [started, { type: 'RUN_ERROR', message: 'the call is not known, or it was answered before' }];
      return [started, ...say(`The page said: ${String(last.content)}`), { type: 'RUN_FINISHED', threadId, runId }];
    }
    if (!offered.some(tool => tool.name === 'book')) return [started, { type: 'RUN_ERROR', message: 'the page has no tool to book with' }];
    const toolCallId = `call-${++count}`;
    calls.add(toolCallId);
    const json = JSON.stringify({ seats: Number(/^book (\d+)$/.exec(String(last?.role === 'user' ? last.content : ''))?.[1]) });
    return [
      started, ...say('One moment.'),
      { type: 'TOOL_CALL_CHUNK', toolCallId, toolCallName: 'book', delta: json.slice(0, 5) }, { type: 'TOOL_CALL_CHUNK', delta: json.slice(5) },
      { type: 'RUN_FINISHED', threadId, runId, outcome: { type: 'success', pendingToolCallIds: [toolCallId] } },
    ];
  };
  return async (_url, init) => {
    const body = String(init?.body);
    // As a server with a body cap and a strict parser.
    if (body.length > 2_097_152) return new Response(null, { status: 413 });
    if (/(?<!\\)(\\\\)*\\ud[89a-f]/.test(body)) return new Response(null, { status: 400 });
    return new Response(
      answer(JSON.parse(body) as RunAgentInput).map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  };
}
