// The page's side of a conversation with an agent, as the README has it: the published client and bridge. The test is
// the agent. It sees each request as it leaves the page, and answers it with events.
import { createSurfaceBridge } from '@getforma/a2ui/ag-ui';
import type { MessageProcessor, UserAction } from '@getforma/a2ui';
import { activities, createAgUiClient, selectMessages, snapshots, state, text, type RunAgentInput, type RunResult } from '@getforma/ag-ui';

/** How a run ended, all that the agent has said so far, and what the reader did not like. */
export interface Answered { status: string; said: unknown[]; warnings: readonly string[] }

export function converse(processor: MessageProcessor) {
  const bridge = createSurfaceBridge(processor);
  const pressed: UserAction[] = [];
  processor.onAction(action => pressed.push(action));

  let arrive: (request: RunAgentInput) => void;
  let respond: (events: unknown[]) => void;
  const fetch = (_url: unknown, init?: RequestInit): Promise<Response> => new Promise(resolve => {
    const request = JSON.parse(String(init?.body)) as RunAgentInput;
    const { threadId, runId } = request;
    respond = events => {
      const all = [{ type: 'RUN_STARTED', threadId, runId }, ...events, { type: 'RUN_FINISHED', threadId, runId }];
      resolve(new Response(all.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } }));
    };
    arrive(request);
  });
  const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state()], fetch: fetch as typeof globalThis.fetch });

  let runs = 0;
  let run: Promise<RunResult>;
  return {
    async ask(said: string | null): Promise<RunAgentInput> {
      const [action, another] = pressed.splice(0);
      if (another !== undefined) throw new Error('a request carries one press, and here are two');
      const runId = `run-${++runs}`;
      const messages: RunAgentInput['messages'] = [...client.store.conversation(), ...(said === null ? [] : [{ id: `user-${runId}`, role: 'user' as const, content: said }])];
      const parts = await bridge.input(action && { action });
      return new Promise((resolve, reject) => {
        arrive = resolve;
        run = client.run({ threadId: 'thread', runId, messages, ...parts }, bridge.hooks(client.store));
        run.catch(reject);
      });
    },
    async answer(events: unknown[]): Promise<Answered> {
      respond(events);
      const result = await run;
      bridge.settled(result);
      return { status: result.status, said: selectMessages(client.store).filter(({ role }) => role === 'assistant').map(({ content }) => content), warnings: client.store.warnings() };
    },
  };
}
export type Conversation = ReturnType<typeof converse>;
