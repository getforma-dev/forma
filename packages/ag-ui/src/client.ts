import { createChunkExpander } from './chunks.js';
import { MalformedEventError, enforce, enforceInput } from './enforce.js';
import { ReaderError, messageOf } from './failure.js';
import type { Event as AgUiEvent, RunAgentInput } from './generated/types.js';
import { present, toJson } from './json.js';
import { keepWithin, resolveLimits, type Limits } from './limits.js';
import { createRunSequence } from './sequence.js';
import { createSseDecoder } from './sse.js';
import { openRunSignal, type RunSignal } from './stop.js';
import { createRunStore, safely, writeTo, type EventFamily, type RunFailure, type RunStatus, type RunStore, type Settlement } from './store.js';
import { startTimeouts, type Timeouts } from './timeout.js';
import { buildInput, openStream, readChunks, untilAborted, type RunRequest } from './transport.js';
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
  /**
   * In place of the browser's. Hand on what it is given and give back what came, also an answer of the type
   * `opaqueredirect`: after a request that got no answer a second one goes out, without a body and with
   * `redirect: 'manual'`, to learn whether the address redirects.
   */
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
  const isKnown = error instanceof ReaderError;
  // Only a defect in the page needs its stack.
  if (!isKnown) globalThis.reportError?.(error);
  return { status: 'rejected', failure: isKnown ? error.failure : { kind: 'internal', message: messageOf(error) } };
}

export function createAgUiClient(options: ClientOptions): AgUiClient {
  const { url, families, middleware = [], store = createRunStore() } = options;
  const limits = resolveLimits(options.limits);
  const writer = writeTo(store, families, limits);
  // The state and the conversation belong to a thread, so the first request settles which.
  let thread: string | undefined;
  // The standard allows each run id once on a thread.
  const sentIds = new Set<string>();
  let active: RunSignal | undefined;

  /** Sends the request and reads the answer. Gives nothing for a stream that was cut before its end. */
  const read = async (request: RunRequest, hooks: RunHooks, signal: AbortSignal, timeouts: Timeouts): Promise<Settled | undefined> => {
    const offers = families.map(family => family.input?.(store.state(family)) ?? {});
    writer.begin();
    if (signal.aborted) return undefined;
    // As JSON has it: a member set to undefined is absent, and the store's own messages stay out of reach.
    const input = buildInput(request, offers, value => enforceInput(JSON.parse(toJson(value) ?? 'null'), limits.maxJsonDepth, writer.warn));
    const { threadId, runId } = input;
    if (thread !== undefined && threadId !== thread) throw new MalformedEventError('request/threadId: this client serves another thread');
    if (sentIds.has(runId)) throw new MalformedEventError('request/runId: it was used before on this thread');
    for (const family of families) family.checkRequest?.(input, store.state(family));
    thread = threadId;
    sentIds.add(runId);
    const body = JSON.stringify(input);
    safely(() => hooks.onRequest?.(input));
    const stream = await openStream(url, body, limits, signal, timeouts.heard, options.fetch);
    if (!stream) return undefined;

    const expand = createChunkExpander();
    const checkOrder = createRunSequence(families, store);
    const decoder = createSseDecoder(limits);
    // How the last run ended. A response may replay earlier runs before the one that was asked for.
    let ended: Settled | undefined;
    // The request as it was sent, until a run has started.
    let sent: RunAgentInput | undefined = JSON.parse(body);
    let isReplay = false;
    let bytes = 0;
    let events = 0;
    let turnDue = performance.now() + LONGEST_STRETCH_MS;

    const accept = (event: AgUiEvent) => {
      checkOrder(event);
      if (event.type === 'RUN_STARTED') {
        const newer = versionWarning(event.protocolVersion);
        if (newer) writer.warn(newer);
        writer.startRun(sent);
        sent = ended = undefined;
        isReplay = event.runId !== runId;
      } else if (event.type === 'RUN_FINISHED') {
        const { outcome = { type: 'success' }, result } = event;
        ended = present({ status: 'finished', outcome, result });
      } else if (event.type === 'RUN_ERROR') {
        const { message, code, metadata } = event;
        ended = { status: 'failed', failure: present({ kind: 'run-error', message, code, metadata }) };
      }
      writer.reduce(event);
      writer.notify();
      safely(() => hooks.onEvent?.(event));
    };

    const receive = (data: string): AgUiEvent[] => {
      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        throw new MalformedEventError('an event is not JSON');
      }
      for (const translate of middleware) {
        payload = translate(payload);
        if (payload === null) return [];
      }
      const event = enforce(payload, limits.maxJsonDepth, writer.warn);
      const expanded = event ? expand(event) : [];
      // Nothing came of it but perhaps a warning.
      if (expanded.length === 0) writer.notify();
      return expanded;
    };

    // Chunks that are queued arrive without a turn of the event loop, and then stop() and the timeouts could not work.
    const giveTurn = async () => {
      // The page was slow, not the server.
      timeouts.heard();
      // By a message and not by a timer, because browsers hold back the timers of a hidden tab.
      const channel = new MessageChannel();
      await new Promise(resolve => {
        channel.port1.onmessage = resolve;
        channel.port2.postMessage(0);
      });
      // An open port keeps a process alive.
      channel.port1.close();
      turnDue = performance.now() + LONGEST_STRETCH_MS;
    };
    // Asked before any await: an await lets the page's microtasks run, and the renderer counts its work until they do.
    // The wait for a chunk counts too: the microtasks of the page's subscribers run in it.
    const isTurnDue = () => performance.now() > turnDue;

    for await (const chunk of readChunks(stream, signal, timeouts.heard)) {
      keepWithin(limits, 'maxResponseBytes', bytes += chunk.length);
      safely(() => hooks.onBytes?.(bytes));
      for (const data of decoder.push(chunk)) {
        // Ended with an event left unread, which may have changed how the run ended.
        if (signal.aborted) return undefined;
        keepWithin(limits, 'maxResponseEvents', ++events);
        for (const event of receive(data)) {
          // A family may have a file to fetch before it can read the event. Only then is there an await for an event.
          for (const family of families) {
            const file = family.load?.(event);
            if (file) {
              // Whoever ended the run meanwhile decides how it settles. A file that did not come is reported, and rejects it.
              await untilAborted(file, signal).catch((error: unknown) => { if (!signal.aborted) throw error; });
              if (signal.aborted) return undefined;
            }
          }
          accept(event);
        }
        if (isTurnDue()) await giveTurn();
      }
      if (isTurnDue()) await giveTurn();
    }
    // A request that was ended after a replayed run never got its own.
    return ended && !decoder.pending && !(isReplay && signal.aborted) ? ended : undefined;
  };

  return {
    store,
    async run(request, hooks = {}) {
      if (active) throw new RunActiveError();
      const current = active = openRunSignal();
      const timeouts = startTimeouts(limits, current.end);
      // A subscriber that hears the end may call this. The others hear of the end first.
      await undefined;
      let settled: Settled = await read(request, hooks, current.signal, timeouts).catch(rejected) ?? { status: 'truncated' };
      // Whoever ended the request decides how the run settles, not the error the ending caused. A run that had ended stays as it was.
      if (current.signal.aborted && settled.status !== 'finished' && settled.status !== 'failed') {
        const { reason } = current.signal as { reason: unknown };
        if (!(reason instanceof ReaderError)) settled = { status: 'aborted' };
        // The server had refused the request, and only its reason was still coming.
        else if (settled.failure?.kind !== 'http') settled = { status: 'truncated', failure: reason.failure };
      }
      timeouts.clear();
      current.release();
      // Free before the subscribers hear of it, so that one of them may start the next run.
      active = undefined;
      const { outcome, ...result } = settled;
      writer.settle(settled);
      return result;
    },
    stop: () => active?.end(),
    dispose() {
      active?.end();
      writer.dropListeners();
    },
  };
}
