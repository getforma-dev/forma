// The main thread's side of the types worker (BB-152, BB-153), on the pattern
// of compiler-host.ts.
//
// The app's TypeScript is third-party code that can run for minutes or fill
// the heap, on the main thread with no way to stop it, and V8 ends a process
// that is out of memory with nothing on stdout. So both doors run the types
// layer in a worker thread of its own (types-worker.ts; not the compiler
// worker, which one that dies would take along), with the deadline here and
// the heap this process has as its limit. A worker that stalls or dies makes
// the layer n/a with one info line; the next call starts another. Its stdout
// and stderr are not forwarded.
//
// A session's worker is kept, and TypeScript's warm program with it. Calls
// that overlap wait their turn in the worker and end together if it stalls.

import { getHeapStatistics } from 'node:v8';
import { Worker } from 'node:worker_threads';
import { brokenInstall, CliRefusal, type CliCode } from './codes.js';
import type { Project } from './project.js';
import type { TypesLayer } from './types.js';

/** How long TypeScript may take, over a cold 0.7 s on the templates. */
export const TYPES_DEADLINE_MS = 30_000;

export interface TypesRequest {
  id: number;
  project: Project;
}

export type TypesReply = { id: number } & ({ layer: TypesLayer } | { refusal: { code: CliCode; message: string; next: string[]; detail?: Record<string, unknown> } });

export interface TypesWorker {
  /** The types layer of an app, as typesLayer gives it; n/a when the worker stalled or died, CLI-003 when its own file is not there (BB-158). */
  layer(project: Project): Promise<TypesLayer>;
  /** Ends the session and the worker at once: a call still in it is n/a. */
  close(): Promise<void>;
}

export interface TypesWorkerOptions {
  /** The worker's entry file; tests pass the built one. */
  file?: URL;
  deadlineMs?: number;
}

/** The worker's entry file, beside this module in dist/ (tsup.config.ts). */
const WORKER_FILE = new URL('./types-worker.js', import.meta.url);

interface Live {
  worker: Worker;
  /** The calls it has not answered, each ended by its reply, or by the reason there is none. */
  pending: Map<number, (end: TypesReply | CliRefusal | string) => void>;
}

/** An error's code, in brackets, or nothing: never its message, which may hold a path. */
function shownCode(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && /^E[A-Z0-9_]{1,40}$/.test(code) ? ` (${code})` : '';
}

/** Why a worker that died gave no answer. */
function deathReason(err: unknown): CliRefusal | string {
  if (['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'].includes((err as NodeJS.ErrnoException | null)?.code ?? '')) return brokenInstall();
  if ((err as NodeJS.ErrnoException | null)?.code === 'ERR_WORKER_OUT_OF_MEMORY') return "the app's TypeScript ran out of memory";
  return `the app's TypeScript stopped before it answered${shownCode(err)}`;
}

/** Why there is no worker: start() threw, and no TypeScript ran. */
function startReason(err: unknown): string {
  return `forma could not start the thread it runs TypeScript in${shownCode(err)}`;
}

/** A types worker, started on first use. */
export function typesWorker(options: TypesWorkerOptions = {}): TypesWorker {
  const deadlineMs = options.deadlineMs ?? TYPES_DEADLINE_MS;
  let current: Live | null = null;
  let closed = false;
  let nextId = 1;

  /** Lets go of a worker: every call it holds ends with `reason`. */
  function lose(live: Live, reason: CliRefusal | string): void {
    if (current === live) current = null;
    for (const end of [...live.pending.values()]) end(reason);
  }

  function start(): Live {
    const worker = new Worker(options.file ?? WORKER_FILE, {
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: Math.floor(getHeapStatistics().heap_size_limit / (1024 * 1024)) },
    });
    worker.stdout.resume();
    worker.stderr.resume();
    // A call's deadline holds the process; an idle worker does not.
    worker.unref();
    const live: Live = { worker, pending: new Map() };
    worker.on('message', (reply: TypesReply) => live.pending.get(reply.id)?.(reply));
    worker.on('error', (err) => lose(live, deathReason(err)));
    worker.on('exit', () => lose(live, deathReason(null)));
    return live;
  }

  function ask(project: Project): Promise<TypesReply | CliRefusal | string> {
    return new Promise((resolve) => {
      const live = (current ??= start());
      const id = nextId++;
      const timer = setTimeout(() => {
        lose(live, `the app's TypeScript did not finish in ${deadlineMs / 1000} s`);
        void live.worker.terminate();
      }, deadlineMs);
      live.pending.set(id, (end) => {
        clearTimeout(timer);
        live.pending.delete(id);
        resolve(end);
      });
      live.worker.postMessage({ id, project } satisfies TypesRequest);
    });
  }

  return {
    async layer(project) {
      const end = closed ? 'the session has ended' : await ask(project).catch(startReason);
      if (typeof end === 'string') return { state: 'n/a', info: [`types layer n/a: ${end}`], diagnostics: [] };
      if (end instanceof CliRefusal) throw end;
      if ('layer' in end) return end.layer;
      const { code, message, next, detail } = end.refusal;
      throw new CliRefusal(code, message, next, detail);
    },
    async close() {
      closed = true;
      await current?.worker.terminate();
    },
  };
}
