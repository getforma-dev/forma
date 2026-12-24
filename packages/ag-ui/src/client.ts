import { createChunkExpander } from './chunks.js';
import { MalformedEventError, enforce, enforceInput } from './enforce.js';
import type { Event as AgUiEvent, RunAgentInput } from './generated/types.js';
import { LimitError, resolveLimits, type Limits } from './limits.js';
import { ProtocolViolation, createRunSequence } from './sequence.js';
import { SseDecoder } from './sse.js';
import { openRunSignal, type RunSignal } from './stop.js';
import { createRunStore, safely, writeTo, type EventFamily, type RunFailure, type RunStatus, type RunStore, type Settlement } from './store.js';
import { startTimeouts, type Timeouts } from './timeout.js';
import { RequestError, buildInput, openStream, placeMissing, readChunks, type RunRequest } from './transport.js';
import { versionWarning } from './version.js';

/**
 * Sees each parsed payload first, before anything is checked, so it can translate a shape. `null` drops it.
 * What it gives is checked as JSON is, so leave an absent member out: one set to `undefined` is malformed.
 */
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

/** One client, with its store, serves one thread. Another conversation needs another client. */
export interface AgUiClient {
  readonly store: RunStore;
  /** Sends one request and reads its response. Rejects only with `RunActiveError`. */
  run(request: RunRequest, hooks?: RunHooks): Promise<RunResult>;
  /** Ends the open run, which settles as `aborted` unless its last event was already there. */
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

/** How long queued events may keep the page from a timer, a press or a paint. */
const LONGEST_STRETCH_MS = 50;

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
  // The state and the conversation belong to a thread, so the first request settles which.
  let thread: string | undefined;
  // The standard allows each run id once on a thread.
  const sentIds = new Set<string>();
  let active: RunSignal | undefined;

  const read = async (request: RunRequest, hooks: RunHooks, signal: AbortSignal, timeouts: Timeouts): Promise<Settled> => {
    const offers = families.map(family => family.input?.(store.state(family)) ?? {});
    writer.begin();
    if (signal.aborted) return { status: 'truncated' };
    // As JSON has it: a member set to undefined is absent, and the store's own messages stay out of reach.
    const input = buildInput(request, offers, value => enforceInput(JSON.parse(JSON.stringify(value)), limits.maxJsonDepth, writer.warn));
    const { threadId, runId } = input;
    if (thread !== undefined && threadId !== thread) throw new MalformedEventError('request/threadId: this client serves another thread');
    if (sentIds.has(runId)) throw new MalformedEventError('request/runId: it was used before on this thread');
    thread = threadId;
    sentIds.add(runId);
    const body = JSON.stringify(input);
    safely(() => hooks.onRequest?.(input));
    const stream = await openStream(url, body, send, limits, signal, timeouts.heard);
    if (!stream) return { status: 'truncated' };

    const expand = createChunkExpander();
    const checkOrder = createRunSequence(families, store);
    const decoder = new SseDecoder(limits);
    // How the last run ended. A response may replay earlier runs before the one that was asked for.
    let ended: Settled | undefined;
    let isReplay = false;
    let sent: string | undefined = body;
    let bytes = 0;
    let events = 0;
    let lastTurn = performance.now();

    const accept = (event: AgUiEvent) => {
      checkOrder(event);
      if (event.type === 'RUN_STARTED') {
        const newer = versionWarning(event.protocolVersion);
        if (newer) writer.warn(newer);
        // The request has begun to count, so what the page sent is now part of the conversation.
        const first = sent === undefined ? undefined : JSON.parse(sent) as RunAgentInput;
        if (first) writer.replaceConversation(placeMissing(store.conversation(), first.messages));
        writer.startRun(first);
        sent = ended = undefined;
        isReplay = event.runId !== runId;
      } else if (event.type === 'RUN_FINISHED') {
        const { outcome = { type: 'success' }, result } = event;
        ended = { status: 'finished', outcome, ...(result !== undefined && { result }) };
      } else if (event.type === 'RUN_ERROR') {
        const { message, code } = event;
        ended = { status: 'failed', failure: { kind: 'run-error', message, ...(code !== undefined && { code }) } };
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
      const expanded = event ? expand(event) : [];
      expanded.forEach(accept);
      // Nothing came of it but perhaps a warning.
      if (expanded.length === 0) writer.notify();
    };

    // Chunks that are queued arrive without a turn of the event loop, and then stop() and the timeouts could not work.
    const giveTurn = async () => {
      // The page was slow, not the server.
      timeouts.heard();
      await new Promise(resolve => setTimeout(resolve));
      lastTurn = performance.now();
    };
    // The wait for a chunk counts too: the microtasks of the page's subscribers run in it.
    const isTurnDue = () => performance.now() - lastTurn > LONGEST_STRETCH_MS;

    for await (const chunk of readChunks(stream, signal, timeouts.heard)) {
      bytes += chunk.length;
      if (bytes > limits.maxResponseBytes) throw new LimitError('maxResponseBytes', limits.maxResponseBytes);
      safely(() => hooks.onBytes?.(bytes));
      for (const data of decoder.push(chunk)) {
        // Ended with an event left unread, which may have changed how the run ended.
        if (signal.aborted) return { status: 'truncated' };
        if (++events > limits.maxResponseEvents) throw new LimitError('maxResponseEvents', limits.maxResponseEvents);
        receive(data);
        if (isTurnDue()) await giveTurn();
      }
      if (isTurnDue()) await giveTurn();
    }
    // A request that was ended after a replayed run never got its own.
    return ended && !decoder.pending && !(isReplay && signal.aborted) ? ended : { status: 'truncated' };
  };

  return {
    store,
    async run(request, hooks = {}) {
      if (active) throw new RunActiveError();
      const current = active = openRunSignal();
      const timeouts = startTimeouts(limits, current.end);
      // A subscriber that hears the end may call this. The others hear of the end first.
      await undefined;
      let settled = await read(request, hooks, current.signal, timeouts).catch(rejected);
      // Whoever ended the request decides how the run settles, not the error the ending caused. A run that had ended stays as it was.
      if (current.signal.aborted && settled.status !== 'finished' && settled.status !== 'failed') {
        const { reason } = current.signal as { reason: unknown };
        if (!(reason instanceof LimitError)) settled = { status: 'aborted' };
        // The server had refused the request, and only its reason was still coming.
        else if (settled.failure?.kind !== 'http') settled = { status: 'truncated', failure: { kind: 'timeout', message: reason.message, limit: reason.limit } };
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
