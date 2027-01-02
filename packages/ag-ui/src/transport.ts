import { ReaderError, messageOf } from './failure.js';
import type { Message, RunAgentInput } from './generated/types.js';
import { isContainer } from './json.js';
import type { Limits } from './limits.js';
import { placeMissing } from './messages.js';
import type { RunFailure } from './store.js';
import { AG_UI_PROTOCOL_VERSION } from './version.js';

/** What one request asks. The client adds the version it speaks. */
export type RunRequest = Omit<RunAgentInput, 'protocolVersion'>;

// The standard forbids sending an activity: it is what the page draws, not what was said.
const isSent = (message: Message | null | undefined): boolean => message?.role !== 'activity';

/** Where Forma's own members of a request are. */
interface Additions { readonly forma?: object }

/**
 * The request with what the families offer. What the caller set wins, except that messages add up, and so do the
 * members of `forwardedProps.forma`.
 * `enforce` holds the caller's part to the standard before anything reads it, and then the whole.
 */
export function buildInput(request: RunRequest, offers: readonly Partial<RunAgentInput>[], enforce: (input: unknown) => RunAgentInput): RunAgentInput {
  const { messages: own } = request;
  let input = enforce({ ...request, messages: Array.isArray(own) ? own.filter(isSent) : own, protocolVersion: AG_UI_PROTOCOL_VERSION });
  for (const { messages = [], forwardedProps: ours, ...offer } of offers) {
    const own = input.forwardedProps ?? {};
    input = { ...offer, ...input, messages: placeMissing(input.messages, messages.filter(isSent)) };
    // Both may have something to say under `forma`. What is no object is the caller's alone.
    if (ours && isContainer(own) && !Array.isArray(own)) {
      const { forma = {} } = own as Additions;
      if (isContainer(forma)) input.forwardedProps = { ...own, forma: { ...(ours as Additions).forma, ...forma } };
    }
  }
  return enforce(input);
}

/** Whether `url` is on the page's own origin. Outside a page a relative address is, and nothing else that exists: `.invalid` is no host's name. */
function isSameOrigin(url: string): boolean {
  const { origin = 'http://page.invalid', href = origin } = (globalThis.location ?? {}) as Partial<Location>;
  try {
    // An opaque origin, written "null", equals nothing.
    return origin !== 'null' && new URL(url, globalThis.document?.baseURI ?? href).origin === origin;
  } catch {
    return false;
  }
}

/** Settles as `promise` does, or rejects once `signal` aborts, whether or not the other side listens to it. */
export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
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
      if (!next?.value) return;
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
    // The answer is of another address than the one that was asked: the page of a sign-in, usually, or its 401 or 403.
    // Not from 404 on: then that address is the agent's own route, which has moved, and is not there, takes no POST,
    // or is busy or down. A code of the server's own stands.
    ...(response.redirected && response.status < 404 && { code: 'REDIRECTED' }),
  };
  // A number of seconds, or a date, which HTTP always writes in GMT. No more than 23 days, because a timer waits hardly longer
  // and one that is set for more goes at once.
  const after = response.headers.get('Retry-After') ?? '';
  const seconds = /GMT$/.test(after) ? (Date.parse(after) - Date.now()) / 1000 : /^\d+$/.test(after) ? +after : NaN;
  if (seconds < 2e6) failure.retryAfter = Math.ceil(Math.max(seconds, 0));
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

/**
 * Sends the request. Gives the body of an event stream, or `null` for one without a body. Throws the failure for anything else.
 *
 * A browser refuses a redirect to another origin with the error of a network that fails. So after such an error the address is
 * asked once more, without the request and without following. If it redirects, that is the reason: most often it leads to a
 * sign-in on a host of its own. The request itself never goes out twice, because its run may have begun.
 */
export async function openStream(
  url: string, body: string, limits: Limits, signal: AbortSignal, heard: () => void, send = fetch,
): Promise<ReadableStream<Uint8Array> | null> {
  if (!isSameOrigin(url)) throw new ReaderError({ kind: 'network', message: "the endpoint is not on the page's own origin" });
  /** With a body it is the run. Without one it only asks whether the address redirects. */
  const ask = async (body?: string) => untilAborted(send(url, {
    method: 'POST',
    headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
    body,
    // The browser then refuses to follow a redirect to another origin as well.
    mode: 'same-origin',
    redirect: body ? undefined : 'manual',
    signal,
  }), signal);
  let response: Response;
  try {
    response = await ask(body);
  } catch (error) {
    let isRedirect: boolean | undefined;
    if (!signal.aborted) try {
      response = await ask();
      isRedirect = response.type === 'opaqueredirect';
      // Nobody reads it, and it need not end. Not awaited: a body need not answer.
      response.body?.cancel().catch(() => undefined);
    } catch {
      // Nothing answers this either.
    }
    throw new ReaderError({ kind: 'network', message: messageOf(error), ...(isRedirect && { code: 'REDIRECTED' }) });
  }
  // The head alone is a sign of life.
  heard();
  if (response.ok && /^text\/event-stream\s*(;|$)/i.test(response.headers.get('Content-Type') ?? '')) return response.body;
  throw new ReaderError(await refusal(response, limits, signal, heard));
}
