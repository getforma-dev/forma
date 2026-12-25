import { createAgUiClient, selectPendingToolCalls, text, tools, type RunRequest, type ToolMessage, type ToolRegistry } from '../../src/index.js';
import { scriptAgent, type Answer } from '../../src/testing.js';
import { REQUEST } from '../support.js';

export const call = (id: string, name: string, json = '{"amount":2}'): unknown[] => [
  { type: 'TOOL_CALL_START', toolCallId: id, toolCallName: name }, { type: 'TOOL_CALL_ARGS', toolCallId: id, delta: json }, { type: 'TOOL_CALL_END', toolCallId: id },
];
export const answers = (messages: readonly { role: string }[] | undefined) => (messages ?? []).filter((each): each is ToolMessage => each.role === 'tool');
export const saysWhy = (id: string, error: string): ToolMessage => ({ id: `${id}-result`, role: 'tool', toolCallId: id, content: error, error });

/** A page with a registry, and a server that gives one list of events for each request. */
export function page(registry: ToolRegistry, ...responses: Answer[]) {
  const replay = scriptAgent(...responses);
  const client = createAgUiClient({ url: '/run', families: [text(), tools(registry)], fetch: replay.fetch });
  let count = 0;
  return {
    client, requests: replay.requests,
    run: (more: Partial<RunRequest> = {}) => client.run({ ...REQUEST, runId: `r${count++}`, messages: client.store.conversation(), ...more }),
    answerAll: () => Promise.all(selectPendingToolCalls(client.store).map(registry.run)),
  };
}
