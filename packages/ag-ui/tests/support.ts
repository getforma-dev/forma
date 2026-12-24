import { createAgUiClient, type AgUiClient, type ClientOptions, type Event as AgUiEvent, type RunRequest, type RunResult } from '../src/index.js';

const encoder = new TextEncoder();
const bytesOf = (part: string | Uint8Array): Uint8Array => (typeof part === 'string' ? encoder.encode(part) : part);
export const byteLength = (text: string): number => encoder.encode(text).length;

export const REQUEST: RunRequest = { threadId: 't', runId: 'r', messages: [] };
export const STARTED = { type: 'RUN_STARTED', threadId: 't', runId: 'r' };
export const FINISHED = { type: 'RUN_FINISHED', threadId: 't', runId: 'r' };
export const frame = (...events: unknown[]): string => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');

/** One text message, whole. */
export const message = (id: string, ...deltas: string[]): unknown[] => [
  { type: 'TEXT_MESSAGE_START', messageId: id },
  ...deltas.map(delta => ({ type: 'TEXT_MESSAGE_CONTENT', messageId: id, delta })),
  { type: 'TEXT_MESSAGE_END', messageId: id },
];

/** A server the test drives: it sends what it is told, when it is told, and records what reached it. */
export function server(answer: { status?: number; type?: string | null; responds?: boolean } = {}) {
  const requests: { url: string; init: RequestInit }[] = [];
  let out: ReadableStreamDefaultController<Uint8Array> | undefined;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { out = controller; },
    cancel() { cancelled = true; },
  });
  return {
    requests,
    wasCancelled: () => cancelled,
    /** The signal of the last request. */
    signal: () => requests.at(-1)?.init.signal ?? undefined,
    // Once the reader has gone, sending does nothing.
    send: (...parts: (string | Uint8Array)[]) => { if (!cancelled) for (const part of parts) out?.enqueue(bytesOf(part)); },
    end: () => { if (!cancelled) out?.close(); },
    drop: () => { if (!cancelled) out?.error(new TypeError('connection reset')); },
    // It never looks at the signal, so a run that ends does so by the reader's own doing.
    fetch: ((url: string, init: RequestInit) => {
      requests.push({ url, init });
      if (answer.responds === false) return new Promise<Response>(() => undefined);
      const { type = 'text/event-stream' } = answer;
      return Promise.resolve(new Response(body, { status: answer.status ?? 200, headers: type === null ? {} : { 'Content-Type': type } }));
    }) as typeof fetch,
  };
}

/** Runs one response, given as chunks, to its end. */
export async function respond(
  chunks: readonly (string | Uint8Array)[], options: Partial<ClientOptions> = {}, request = REQUEST,
): Promise<{ result: RunResult; events: AgUiEvent[]; client: AgUiClient; source: ReturnType<typeof server> }> {
  const source = server();
  source.send(...chunks);
  source.end();
  const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch, ...options });
  const events: AgUiEvent[] = [];
  const result = await client.run(request, { onEvent: event => events.push(event) });
  return { result, events, client, source };
}
