// The main thread's side of the compiler worker (BB-068, BB-069).
//
// The app's compiler and esbuild are third-party code that can block the
// thread they run on: the compiler's esbuild.transformSync waits in
// Atomics.wait, with no timeout, for a service that cannot start when the
// machine has few file handles left. A deadline that is a timer on the same
// thread never fires then (BB-030's did not). So the compiler layer's builds
// run in a worker thread the CLI owns (compiler-worker.ts), and the deadline
// lives here, on the main thread, where nothing of the app's toolchain runs:
// a request the worker has not answered by its deadline ends with
// worker.terminate(), which stops a thread whatever it is doing.
//
// The worker runs the same engine as a caller on its own thread (checkEntry,
// with its own deadline for a build that never settles while the thread stays
// free), and keeps the session's one esbuild service (D57 as D65d updates it:
// the worker's own sessionToolchain counts the holds). One worker serves a
// session's calls and is kept across them. It is replaced only after a stall
// (terminated here) or an error of its own: at once when the call that met it
// is the only holder, else when the last holder lets go, and the next call
// starts a new one. Nothing but plain data crosses: requests name an entry, and
// answers carry findings, the files left unread and the reason a page was
// skipped. The worker's stdout and stderr are not forwarded (plan section 10;
// in an MCP session stdout is the JSON-RPC channel).

import { Worker } from 'node:worker_threads';
import { CliRefusal, type CliCode } from './codes.js';
import { ENTRY_DEADLINE_MS, serviceRefusal, type EntryBounds, type OnUnread } from './compiler.js';
import type { SsrEntry } from './entries.js';
import type { RawDiagnostic } from './render.js';
import type { OddWhy } from './source-guard.js';

/** How long past an entry's own deadline the worker may take to say so, before it is terminated. */
export const WORKER_GRACE_MS = 1_000;
/** How long a worker gets to stop its esbuild service when the session ends. */
const CLOSE_MS = 2_000;

export type WorkerRequest =
  | { id: number; kind: 'entry'; npmDir: string; entry: SsrEntry; deadlineMs: number }
  | { id: number; kind: 'close' };

export type WorkerReply =
  | {
      id: number;
      kind: 'entry';
      found: RawDiagnostic[];
      unread: Array<{ file: string; why: OddWhy }>;
      /** The deadline the bundle passed while the worker's thread stayed free (BB-030). */
      stalledMs?: number;
      /** The errno of the machine's state the bundle stopped on (BB-031). */
      machine?: string;
    }
  | { id: number; kind: 'refusal'; code: CliCode; message: string; next: string[]; detail?: Record<string, unknown> }
  | { id: number; kind: 'failed'; message: string }
  | { id: number; kind: 'closed' };

/** What a request ends with when the worker did not answer it. */
type Lost = { kind: 'stalled' } | { kind: 'died'; error: unknown };

export interface CompilerWorker {
  /** One SSR entry, as checkEntry: its findings, with `onUnread` and `bounds`' callbacks told on this thread. */
  entry(npmDir: string, entry: SsrEntry, onUnread?: OnUnread, bounds?: EntryBounds): Promise<RawDiagnostic[]>;
  /** Ends the session: the worker stops its esbuild service and goes, once no call holds it. */
  close(): Promise<void>;
}

/** The worker's entry file, beside this module in dist/ (tsup.config.ts). */
const WORKER_FILE = new URL('./compiler-worker.js', import.meta.url);

interface Live {
  worker: Worker;
  pending: Map<number, (answer: WorkerReply | Lost) => void>;
  /** Requests in flight. */
  held: number;
  /** A call met a stall or an error on it: it goes when the last holder lets go. */
  abandoned: boolean;
  gone: boolean;
}

/** A compiler worker, started on first use. `file` is the worker's entry; tests pass the built one. */
export function compilerWorker(file: URL = WORKER_FILE): CompilerWorker {
  let current: Live | null = null;
  let closing = false;
  let nextId = 1;

  function start(): Live {
    // Its stdout and stderr are streams here, read and dropped: nothing the
    // toolchain prints reaches the doors raw.
    const worker = new Worker(file, { stdout: true, stderr: true });
    worker.stdout.resume();
    worker.stderr.resume();
    // The deadline's timer holds the process while a request is out; an idle worker does not.
    worker.unref();
    const live: Live = { worker, pending: new Map(), held: 0, abandoned: false, gone: false };
    const lose = (lost: Lost) => {
      live.gone = true;
      if (current === live) current = null;
      for (const settle of [...live.pending.values()]) settle(lost);
    };
    worker.on('message', (reply: WorkerReply) => live.pending.get(reply.id)?.(reply));
    worker.on('error', (error) => lose({ kind: 'died', error }));
    worker.on('exit', () => lose({ kind: 'died', error: null }));
    return live;
  }

  function stop(live: Live): void {
    if (current === live) current = null;
    if (live.gone) return;
    live.gone = true;
    void live.worker.terminate();
  }

  /** Sends one request; the answer, or how it was lost: no answer in `ms` (the thread is blocked), or the worker died. */
  function request(live: Live, message: WorkerRequest, ms: number): Promise<WorkerReply | Lost> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle({ kind: 'stalled' }), ms);
      const settle = (answer: WorkerReply | Lost) => {
        clearTimeout(timer);
        live.pending.delete(message.id);
        resolve(answer);
      };
      live.pending.set(message.id, settle);
      try {
        live.worker.postMessage(message);
      } catch (error) {
        settle({ kind: 'died', error });
      }
    });
  }

  /** The session's end for one worker: it stops its esbuild service, then goes whether it answered or not. */
  async function shut(live: Live): Promise<void> {
    if (current === live) current = null;
    if (live.gone) return;
    await request(live, { id: nextId++, kind: 'close' }, CLOSE_MS);
    stop(live);
  }

  return {
    async entry(npmDir, entry, onUnread, bounds = {}) {
      const deadlineMs = bounds.deadlineMs ?? ENTRY_DEADLINE_MS;
      let live: Live;
      try {
        live = current ??= start();
      } catch (error) {
        // The thread could not start: the same answer as one that died.
        throw serviceRefusal(error, npmDir);
      }
      live.held++;
      try {
        const answer = await request(live, { id: nextId++, kind: 'entry', npmDir, entry, deadlineMs }, deadlineMs + WORKER_GRACE_MS);
        switch (answer.kind) {
          case 'entry':
            for (const odd of answer.unread) onUnread?.(entry.page, odd.file, odd.why);
            if (answer.machine !== undefined) {
              bounds.onMachine?.(entry.page, answer.machine);
              return [];
            }
            if (answer.stalledMs !== undefined) {
              bounds.onStalled?.(entry.page, answer.stalledMs);
              return [];
            }
            return answer.found;
          case 'stalled':
            // The worker's thread is blocked: nothing it holds is trusted any more.
            live.abandoned = true;
            bounds.onStalled?.(entry.page, deadlineMs);
            return [];
          case 'died':
            live.abandoned = true;
            throw serviceRefusal(answer.error, npmDir);
          case 'refusal':
            throw new CliRefusal(answer.code, answer.message, answer.next, answer.detail);
          case 'failed':
            throw new Error(answer.message);
          default:
            throw new Error('the compiler worker gave an answer forma does not know');
        }
      } finally {
        live.held--;
        // D65d's rule, for the worker: at once when this call was the only
        // holder, else when the last holder lets go.
        if (live.held === 0 && live.abandoned) stop(live);
        else if (live.held === 0 && closing) await shut(live);
      }
    },
    async close() {
      closing = true;
      const live = current;
      if (live && live.held === 0) await shut(live);
    },
  };
}
