/** Helpers for an application's own tests. Never part of a page. */
import type { RunAgentInput } from './generated/types.js';

export interface ReplayFetch {
  /** Give this to `createAgUiClient` as `fetch`. */
  fetch: typeof fetch;
  /** The body of each request so far. */
  requests: RunAgentInput[];
}

/** Answers the first request with the first list of events, the second with the second, and so on, over the real framing. */
export function replayFetch(...responses: readonly (readonly unknown[])[]): ReplayFetch {
  const requests: RunAgentInput[] = [];
  return {
    requests,
    async fetch(_url, init) {
      const events = responses[requests.length];
      if (!events) throw new Error(`replayFetch has ${responses.length} responses and got one more request`);
      requests.push(JSON.parse(String(init?.body)) as RunAgentInput);
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
    },
  };
}
