import { MalformedEventError, enforce, enforceInput } from './enforce.js';
import type { Event as AgUiEvent, RunAgentInput, RunFinishedEvent } from './generated/types.js';
import { LimitError, resolveLimits, type Limits } from './limits.js';
import { ProtocolViolation, createRunSequence } from './sequence.js';
import { SseDecoder } from './sse.js';
import { openRunSignal, type RunSignal } from './stop.js';
import { createRunStore, safely, writeTo, type EventFamily, type RunFailure, type RunStatus, type RunStore, type Settlement } from './store.js';
import { startTimeouts, type Timeouts } from './timeout.js';
import { RequestError, buildInput, openStream, placeMissing, readChunks, type RunRequest } from './transport.js';

/** Sees each parsed payload first, before anything is checked, so it can translate a shape. `null` drops it. */
export type Middleware = (payload: unknown) => unknown;

export interface ClientOptions {
  /** The run endpoint, on the page's own origin. */
  url: string;
  /** The event families this page reads. The others reach `onEvent` and are not reduced. */
  families: readonly EventFamily[];
  limits?: Partial<Limits>;
  middleware?: readonly Middleware[];
  fetch?: typeof fetch;
  store?: RunStore;
}

export interface RunHooks {
  /** The request as it is sent. */
  onRequest?(input: RunAgentInput): void;
  /** Each event, after the store has it and its subscribers were told. */
  onEvent?(event: AgUiEvent): void;
  /** The bytes received so far. */
  onBytes?(total: number): void;
}

export interface RunResult {
  status: Exclude<RunStatus, 'idle' | 'running'>;
  failure?: RunFailure;
  result?: unknown;
}

export interface AgUiClient {
  readonly store: RunStore;
  /** Sends one request and reads its response. Rejects only with `RunActiveError`. */
  run(request: RunRequest, hooks?: RunHooks): Promise<RunResult>;
  /** Ends the open run, which settles as `aborted`. */
  stop(): void;
  /** Stops, and drops every listener of the store. */
  dispose(): void;
}

/** `run()` was called while a run is open. Nothing was sent. */
export class RunActiveError extends Error {
  constructor() {
    super('a run is already open on this client');
  }
}

type Settled = Settlement & RunResult;

function rejected(error: unknown): Settled {
  const message = error instanceof Error ? error.message : 'a stage of the reader failed';
  const failure: RunFailure = error instanceof RequestError ? error.failure
    : error instanceof LimitError ? { kind: 'limit', message, limit: error.limit }
    : error instanceof ProtocolViolation ? { kind: 'protocol', message, rule: error.rule }
    : { kind: error instanceof MalformedEventError ? 'malformed' : 'internal', message };
  // Only an internal failure is a defect in the page, so only it needs its stack.
  if (failure.kind === 'internal') globalThis.reportError?.(error);
  return { status: 'rejected', failure };
}

export function createAgUiClient(options: ClientOptions): AgUiClient {
  const { url, families, middleware = [], store = createRunStore(), fetch: send = (input, init) => globalThis.fetch(input, init) } = options;
  const limits = resolveLimits(options.limits);
  const writer = writeTo(store, families, limits);
  // Every run id sent, with its thread: the standard allows each one once.
  const sentIds = new Set<string>();
  let active: RunSignal | undefined;

  const read = async (request: RunRequest, hooks: RunHooks, signal: AbortSignal, timeouts: Timeouts): Promise<Settled> => {
    const offers = families.map(family => family.input?.(store.state(family)) ?? {});
    writer.begin();
    // As JSON has it: a member set to undefined is absent, and the store's own messages stay out of reach.
    const input = enforceInput(JSON.parse(JSON.stringify(buildInput(request, offers))), limits.maxJsonDepth, writer.warn);
    const id = JSON.stringify([input.threadId, input.runId]);
    if (sentIds.has(id)) throw new MalformedEventError('request/runId: it was used before on this thread');
    sentIds.add(id);
    const body = JSON.stringify(input);
    safely(() => hooks.onRequest?.(input));
    const stream = await openStream(url, body, send, limits, signal);
    if (!stream) return { status: 'truncated' };

    const sequence = createRunSequence(families, store);
    const decoder = new SseDecoder(limits);
    let finished: RunFinishedEvent | undefined;
    let runError: RunFailure | undefined;
    let sent: string | undefined = body;
    let bytes = 0;
    let events = 0;

    const accept = (event: AgUiEvent) => {
      sequence.check(event);
      if (event.type === 'RUN_STARTED') {
        // FORMA-471: the warning for a newer `event.protocolVersion` goes here.
        // The request has begun to count, so what the page sent is now part of the conversation.
        if (sent) writer.replaceConversation(placeMissing(store.conversation(), (JSON.parse(sent) as RunAgentInput).messages));
        sent = undefined;
      }
      if (event.type === 'RUN_FINISHED') finished = event;
      if (event.type === 'RUN_ERROR') {
        runError = { kind: 'run-error', message: event.message };
        if (event.code !== undefined) runError.code = event.code;
      }
      writer.reduce(event);
      writer.notify();
      safely(() => hooks.onEvent?.(event));
    };

    const receive = (data: string) => {
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        throw new MalformedEventError('an event is not JSON');
      }
      for (const translate of middleware) {
        payload = translate(payload);
        if (payload === null) return;
      }
      const event = enforce(payload, limits.maxJsonDepth, writer.warn);
      // FORMA-470: chunk expansion goes here, and each event it gives is accepted in turn.
      if (event) accept(event);
      else writer.notify();
    };

    for await (const chunk of readChunks(stream, signal)) {
      timeouts.heard();
      bytes += chunk.length;
      if (bytes > limits.maxResponseBytes) throw new LimitError('maxResponseBytes', limits.maxResponseBytes);
      safely(() => hooks.onBytes?.(bytes));
      for (const data of decoder.push(chunk)) {
        if (signal.aborted) break;
        if (++events > limits.maxResponseEvents) throw new LimitError('maxResponseEvents', limits.maxResponseEvents);
        receive(data);
      }
    }
    if (!sequence.closed() || decoder.pending) return { status: 'truncated' };
    if (runError) return { status: 'failed', failure: runError };
    const settled: Settled = { status: 'finished', outcome: finished?.outcome ?? { type: 'success' } };
    if (finished?.result !== undefined) settled.result = finished.result;
    return settled;
  };

  return {
    store,
    async run(request, hooks = {}) {
      if (active) throw new RunActiveError();
      const current = active = openRunSignal();
      const timeouts = startTimeouts(limits, current.end);
      let settled = await read(request, hooks, current.signal, timeouts).catch(rejected);
      // Whoever ended the request decides how the run settles, not the error the ending caused.
      if (current.signal.aborted) {
        const { reason } = current.signal as { reason: unknown };
        settled = reason instanceof LimitError
          ? { status: 'truncated', failure: { kind: 'timeout', message: reason.message, limit: reason.limit } }
          : { status: 'aborted' };
      }
      timeouts.clear();
      current.release();
      // Free before the subscribers hear of it, so that one of them may start the next run.
      active = undefined;
      const { outcome, ...result } = settled;
      writer.settle(outcome ? { status: result.status, outcome } : { ...result });
      return result;
    },
    stop: () => active?.end(),
    dispose() {
      active?.end();
      writer.dropListeners();
    },
  };
}
