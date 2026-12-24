import type { Message, RunAgentInput } from './generated/types.js';
import type { Limits } from './limits.js';
import type { RunFailure } from './store.js';
import { AG_UI_PROTOCOL_VERSION } from './version.js';

/** What one request asks. The client adds the version it speaks. */
export type RunRequest = Omit<RunAgentInput, 'protocolVersion'>;

/** The request got no event stream. */
export class RequestError extends Error {
  constructor(readonly failure: RunFailure) {
    super(failure.message);
  }
}

/** Puts a tool result after the message that holds its call and the results already there, and any other message at the end. */
export function place(messages: Message[], message: Message): void {
  let at = message.role === 'tool'
    ? messages.findIndex(each => each.role === 'assistant' && each.toolCalls?.some(call => call.id === message.toolCallId)) + 1
    : 0;
  if (at === 0) at = messages.length;
  else while (messages[at]?.role === 'tool') at++;
  messages.splice(at, 0, message);
}

/** Places each message whose id `messages` does not hold yet. */
export function placeMissing(messages: readonly Message[], added: readonly Message[]): Message[] {
  const placed = [...messages];
  const held = new Set(messages.map(({ id }) => id));
  for (const message of added) if (!held.has(message.id)) {
    held.add(message.id);
    place(placed, message);
  }
  return placed;
}

// The standard forbids sending an activity: it is what the page draws, not what was said.
const isSent = (message: Message | null | undefined): boolean => message?.role !== 'activity';

/**
 * The request with what the families offer. What the caller set wins, except that messages add up.
 * `enforce` holds the caller's part to the standard before anything reads it, and then the whole.
 */
export function buildInput(request: RunRequest, offers: readonly Partial<RunAgentInput>[], enforce: (input: unknown) => RunAgentInput): RunAgentInput {
  const { messages: own } = request;
  const input = enforce({ ...request, messages: Array.isArray(own) ? own.filter(isSent) : own, protocolVersion: AG_UI_PROTOCOL_VERSION });
  const members = input as unknown as Record<string, unknown>;
  // A call is answered once, so the caller's answer to one stands and an offered one is left out.
  const answered = new Set(input.messages.flatMap(message => (message.role === 'tool' ? message.toolCallId : [])));
  const isWanted = (message: Message) => isSent(message) && !(message.role === 'tool' && answered.has(message.toolCallId));
  for (const { messages = [], ...offer } of offers) {
    input.messages = placeMissing(input.messages, messages.filter(isWanted));
    for (const [name, value] of Object.entries(offer)) members[name] ??= value;
  }
  return enforce(input);
}

/** Whether `url` is on the page's own origin. Outside a page only an address without an origin is. */
function isSameOrigin(url: string): boolean {
  const page = globalThis.location?.href ?? 'http://localhost';
  try {
    const { origin } = new URL(page);
    // An opaque origin, written "null", equals nothing.
    return origin !== 'null' && new URL(url, globalThis.document?.baseURI ?? page).origin === origin
      && (globalThis.location !== undefined || !URL.canParse(url));
  } catch {
    return false;
  }
}

/** Settles as `promise` does, or rejects once `signal` aborts, whether or not the other side listens to it. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort);
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** The chunks of a body until it ends, fails or is aborted: the reader judges a cut by what is missing. Leaving early cancels it. `heard` is called for each. */
export async function* readChunks(body: ReadableStream<Uint8Array>, signal: AbortSignal, heard: () => void): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  try {
    for (;;) {
      const next = await untilAborted(reader.read(), signal).catch(() => undefined);
      if (!next || next.done) return;
      heard();
      yield next.value;
    }
  } finally {
    // Not awaited: a body need not answer.
    reader.cancel().catch(() => undefined);
  }
}

/** Why the server gave no stream. A JSON body may say so, in `error` and `code`. */
async function refusal(response: Response, limits: Limits, signal: AbortSignal, heard: () => void): Promise<RunFailure> {
  const failure: RunFailure = {
    kind: 'http', status: response.status,
    message: response.ok ? 'the response is not text/event-stream' : `HTTP ${response.status}`,
  };
  const text = new TextDecoder();
  let bytes = 0;
  let body = '';
  if (response.body) for await (const chunk of readChunks(response.body, signal, heard)) {
    bytes += chunk.length;
    if (bytes > limits.maxEventBytes) return failure;
    body += text.decode(chunk, { stream: true });
  }
  try {
    const { error, code } = JSON.parse(body) as { error?: unknown; code?: unknown };
    if (typeof error === 'string' && error) failure.message = error;
    if (typeof code === 'string') failure.code = code;
  } catch {
    // Not JSON: the status says enough.
  }
  return failure;
}

/** Sends the request. Gives the body of an event stream, or `null` for one without a body. Throws `RequestError` for anything else. */
export async function openStream(
  url: string, body: string, send: typeof fetch, limits: Limits, signal: AbortSignal, heard: () => void,
): Promise<ReadableStream<Uint8Array> | null> {
  if (!isSameOrigin(url)) throw new RequestError({ kind: 'network', message: "the endpoint is not on the page's own origin" });
  let response: Response;
  try {
    response = await untilAborted(send(url, {
      method: 'POST',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body,
      // The browser then refuses a redirect to another origin as well.
      mode: 'same-origin',
      signal,
    }), signal);
  } catch (error) {
    throw new RequestError({ kind: 'network', message: error instanceof Error ? error.message : 'the request failed' });
  }
  const type = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  if (!response.ok || type !== 'text/event-stream') throw new RequestError(await refusal(response, limits, signal, heard));
  return response.body;
}
