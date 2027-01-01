// The page's side of a conversation with an agent, as the page for work by hand has it: the published client and bridge. The test is
// the agent. It sees each request as it leaves the page, and answers it with events.
import { createSurfaceBridge } from '@getforma/a2ui/ag-ui';
import type { MessageProcessor, UserAction } from '@getforma/a2ui';
import { activities, createAgUiClient, selectMessages, snapshots, state, text, type RunAgentInput, type RunResult } from '@getforma/ag-ui';
import { scriptAgent, type ScriptStep } from '@getforma/ag-ui/testing';

/** How a run ended, all that the agent has said so far, and what the reader did not like. */
export interface Answered { status: string; said: unknown[]; warnings: readonly string[] }

export function converse(processor: MessageProcessor) {
  const bridge = createSurfaceBridge(processor);
  const pressed: UserAction[] = [];
  processor.onAction(action => pressed.push(action));

  let respond: (events: ScriptStep[]) => void;
  const agent = scriptAgent();
  const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state()], fetch: agent.fetch });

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
        agent.answer(request => {
          resolve(request);
          return new Promise(resolve => { respond = resolve; });
        });
        run = client.run({ threadId: 'thread', runId, messages, ...parts }, bridge.hooks(client.store));
        run.catch(reject);
      });
    },
    async answer(events: unknown[]): Promise<Answered> {
      respond(events as ScriptStep[]);
      const result = await run;
      bridge.settled(result);
      return { status: result.status, said: selectMessages(client.store).filter(({ role }) => role === 'assistant').map(({ content }) => content), warnings: client.store.warnings() };
    },
  };
}
export type Conversation = ReturnType<typeof converse>;
