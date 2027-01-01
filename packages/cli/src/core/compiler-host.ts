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
// starts a new one. One whose compiler or esbuild failed to load serves no
// later call at all: Node would give them the same failure (BB-113). Nothing
// but plain data crosses: requests name an entry, or the entries of one bundle
// of the pages (bundle.ts), and answers carry findings, the files left unread
// and the reason a page was skipped, or what that bundle gave. The worker's stdout and stderr are not forwarded (plan section 10;
// in an MCP session stdout is the JSON-RPC channel).
//
// Errors (BB-069): an uncaught exception in the worker never reaches this
// thread's process, so it cannot replace the exit code of an answer. The
// worker holds it and says so; a worker that could not start, or died, is
// read by its errno: EMFILE and ENFILE are the machine's state (the page is
// skipped with BB-031's line, D66f). A missing worker entry is the CLI's
// own interrupted installation; other worker deaths keep their service semantics.

import { closeSync, existsSync, openSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { brokenInstall, CliRefusal, type CliCode } from './codes.js';
import { BUNDLE_DEADLINE_MS, type BundleRequest, type Bundled } from './bundle.js';
import { catalogueOf, ENTRY_DEADLINE_MS, errnoOf, noHandleLeft, serviceRefusal, type CompilerFacts, type EntryBounds, type OnUnread, type TransformVerdict } from './compiler.js';
import type { SsrEntry } from './entries.js';
import type { RunsIn } from './project.js';
import type { CatalogueEntry, RawDiagnostic } from './render.js';
import type { OddWhy } from './source-guard.js';

/** How long past an entry's own deadline the worker may take to say so, before it is terminated. */
export const WORKER_GRACE_MS = 1_000;
/** How long a worker gets to stop its esbuild service when the session ends. */
const CLOSE_MS = 2_000;

export type WorkerRequest =
  | { id: number; kind: 'compiler'; npmDir: string; at?: RunsIn }
  | { id: number; kind: 'entry'; npmDir: string; entry: SsrEntry; deadlineMs: number; at?: RunsIn }
  | { id: number; kind: 'bundle'; request: BundleRequest; at?: RunsIn }
  | { id: number; kind: 'transform'; npmDir: string; file: string; deadlineMs: number }
  | { id: number; kind: 'close' };

export type WorkerReply =
  | { id: number; kind: 'compiler'; compiler: (Omit<CompilerFacts, 'catalogue'> & { rows: Array<[string, CatalogueEntry]> }) | null; reason?: string }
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
  | { id: number; kind: 'bundle'; bundled: Bundled }
  | { id: number; kind: 'transform'; answer: TransformVerdict }
  | { id: number; kind: 'refusal'; code: CliCode; message: string; next: string[]; detail?: Record<string, unknown>; /** The compiler or esbuild did not load (BB-113). */ load?: true }
  | { id: number; kind: 'failed'; message: string }
  | { id: number; kind: 'closed' }
  /** Not an answer (id 0): the worker's thread caught an uncaught exception (BB-069). */
  | { id: 0; kind: 'caught'; errno?: string };

/** What a request ends with when the worker did not answer it. */
type Lost = { kind: 'stalled' } | { kind: 'died'; error: unknown };

export interface CompilerWorker {
  /** One SSR entry, as checkEntry: its findings, with `onUnread` and `bounds`' callbacks told on this thread. */
  entry(npmDir: string, entry: SsrEntry, onUnread?: OnUnread, bounds?: EntryBounds): Promise<RawDiagnostic[]>;
  /** The bundle of the pages, as bundlePages (bundle.ts); a worker that stalled or died is why there is none. `at` is for the line of a refusal. Absent on a worker that a test made before it was there. */
  bundle?(request: BundleRequest, at?: RunsIn): Promise<Bundled>;
  /** What the installed esbuild's transform says of one source file, as transformVerdict (BB-073); 'unknown' when the worker could not say. Nothing asks it any more. */
  transform?(npmDir: string, file: string): Promise<TransformVerdict>;
  /** Ends the session: the worker stops its esbuild service and goes, once no call holds it. */
  close(): Promise<void>;
}

/** A worker that also says what it loaded: the session's (toolchain.ts). */
export interface LoadingWorker extends CompilerWorker {
  bundle(request: BundleRequest, at?: RunsIn): Promise<Bundled>;
  transform(npmDir: string, file: string): Promise<TransformVerdict>;
  /** The app's compiler as loadCompiler gives it, loaded by the worker. `lost`: the worker did not say, and what an entry is told next says why. */
  compiler(npmDir: string, at?: RunsIn): Promise<{ compiler: CompilerFacts | null; reason?: string; lost?: true }>;
  /** Lets go of the worker, and what it loaded: the next call starts another. */
  drop(): void;
}

/** How many file handles a stalled run tries to open, to tell a machine out of handles from any other stall. */
const HANDLE_PROBE = 16;

/**
 * Whether the process is out of file handles: EMFILE or ENFILE when it cannot
 * open HANDLE_PROBE more, else undefined. Asked only after a worker's thread
 * passed its deadline. The triage's stall is this state (esbuild's sync
 * service waits for good for a child that cannot start), and D66(f) rules it
 * the machine's, so the page's line names it and not a file of the page.
 */
export function handleProbe(): string | undefined {
  const fds: number[] = [];
  try {
    for (let i = 0; i < HANDLE_PROBE; i++) fds.push(openSync(process.execPath, 'r'));
    return undefined;
  } catch (err) {
    const errno = errnoOf(err);
    return noHandleLeft(errno) ? errno : undefined;
  } finally {
    for (const fd of fds) {
      try {
        closeSync(fd);
      } catch {
        // Nothing to give back.
      }
    }
  }
}

export interface CompilerWorkerOptions {
  /** The worker's entry file; tests pass the built one. */
  file?: URL;
  /** handleProbe; tests pass their own. */
  probe?: () => string | undefined;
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

/** A compiler worker, started on first use. */
export function compilerWorker(options: CompilerWorkerOptions = {}): LoadingWorker {
  const file = options.file ?? WORKER_FILE;
  const probe = options.probe ?? handleProbe;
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
    worker.on('message', (reply: WorkerReply) => {
      if (reply.kind !== 'caught') return void live.pending.get(reply.id)?.(reply);
      // Its thread caught an error of the toolchain's: it answers what it
      // holds, then goes (now, when nothing holds it).
      live.abandoned = true;
      if (live.held === 0) stop(live);
    });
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

  /** After a load that failed, or drop(): the calls that hold the worker end on it, and the next one starts another (BB-113). */
  function retire(live: Live): void {
    live.abandoned = true;
    if (current === live) current = null;
  }

  /** Sends one request; the answer, or how it was lost: no answer in `ms` (the thread is blocked), or the worker died. */
  async function request(live: Live, message: WorkerRequest, ms: number): Promise<WorkerReply | Lost> {
    const answer = await new Promise<WorkerReply | Lost>((resolve) => {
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
    if (answer.kind === 'died' && message.kind !== 'close') {
      const code = (answer.error as NodeJS.ErrnoException | null)?.code;
      // The app's toolchain can also lose a module. Only an absent CLI entry
      // calls for reinstalling the npm project that owns the running CLI.
      if ((code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND') && !existsSync(file)) throw brokenInstall();
    }
    return answer;
  }

  /** The session's end for one worker: it stops its esbuild service, then goes whether it answered or not. */
  async function shut(live: Live): Promise<void> {
    if (current === live) current = null;
    if (live.gone) return;
    await request(live, { id: nextId++, kind: 'close' }, CLOSE_MS);
    stop(live);
  }

  /** After a call's request: D65d's rule for the worker, at once when this call was the only holder, else when the last holder lets go. */
  async function release(live: Live): Promise<void> {
    live.held--;
    if (live.held === 0 && live.abandoned) stop(live);
    else if (live.held === 0 && closing) await shut(live);
  }

  return {
    async compiler(npmDir, at) {
      const lost = { compiler: { version: '', file: '', catalogue: catalogueOf(new Map()), reportsReactiveReads: false }, lost: true as const };
      let live: Live;
      try {
        live = current ??= start();
      } catch {
        return lost;
      }
      live.held++;
      try {
        const answer = await request(live, { id: nextId++, kind: 'compiler', npmDir, at }, ENTRY_DEADLINE_MS + WORKER_GRACE_MS);
        switch (answer.kind) {
          case 'compiler': {
            if (answer.compiler === null) {
              retire(live);
              return { compiler: null, ...(answer.reason !== undefined ? { reason: answer.reason } : {}) };
            }
            const { rows, ...facts } = answer.compiler;
            return { compiler: { ...facts, catalogue: catalogueOf(new Map(rows)) } };
          }
          case 'stalled':
          case 'died':
            live.abandoned = true;
            return lost;
          case 'refusal':
            if (answer.load) retire(live);
            throw new CliRefusal(answer.code, answer.message, answer.next, answer.detail);
          case 'failed':
            throw new Error(answer.message);
          default:
            throw new Error('the compiler worker gave an answer forma does not know');
        }
      } finally {
        await release(live);
      }
    },
    async entry(npmDir, entry, onUnread, bounds = {}) {
      const deadlineMs = bounds.deadlineMs ?? ENTRY_DEADLINE_MS;
      /** A worker that could not start, or died: the machine's state by its errno, else the environment's refusal. */
      const lost = (error: unknown): RawDiagnostic[] => {
        const errno = errnoOf(error);
        if (!noHandleLeft(errno)) throw serviceRefusal(errno, npmDir, bounds.at);
        bounds.onMachine?.(entry.page, errno);
        return [];
      };
      let live: Live;
      try {
        live = current ??= start();
      } catch (error) {
        return lost(error);
      }
      live.held++;
      try {
        const answer = await request(live, { id: nextId++, kind: 'entry', npmDir, entry, deadlineMs, at: bounds.at }, deadlineMs + WORKER_GRACE_MS);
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
            bounds.onStalled?.(entry.page, deadlineMs, probe());
            return [];
          case 'died':
            live.abandoned = true;
            return lost(answer.error);
          case 'refusal':
            if (answer.load) retire(live);
            throw new CliRefusal(answer.code, answer.message, answer.next, answer.detail);
          case 'failed':
            throw new Error(answer.message);
          default:
            throw new Error('the compiler worker gave an answer forma does not know');
        }
      } finally {
        await release(live);
      }
    },
    async bundle(asked, at) {
      const deadlineMs = asked.deadlineMs ?? BUNDLE_DEADLINE_MS;
      /** A worker that could not start, or died: the machine's state by its errno, else a service that did not run. */
      const lost = (error: unknown): Bundled => {
        const errno = errnoOf(error);
        return { kind: 'none', why: noHandleLeft(errno) ? 'machine' : 'service', ...(errno !== undefined ? { errno } : {}) };
      };
      let live: Live;
      try {
        live = current ??= start();
      } catch (error) {
        return lost(error);
      }
      live.held++;
      try {
        const answer = await request(live, { id: nextId++, kind: 'bundle', request: { ...asked, deadlineMs }, ...(at ? { at } : {}) }, deadlineMs + WORKER_GRACE_MS);
        switch (answer.kind) {
          case 'bundle':
            return answer.bundled;
          case 'stalled': {
            // The worker's thread is blocked: nothing it holds is trusted any more.
            live.abandoned = true;
            const errno = probe();
            return errno !== undefined ? { kind: 'none', why: 'machine', errno } : { kind: 'none', why: 'stalled', ms: deadlineMs };
          }
          case 'died':
            live.abandoned = true;
            return lost(answer.error);
          case 'refusal':
            // esbuild is installed and did not load: the refusal that it is for a server-rendered page.
            if (answer.load) retire(live);
            throw new CliRefusal(answer.code, answer.message, answer.next, answer.detail);
          case 'failed':
            throw new Error(answer.message);
          default:
            throw new Error('the compiler worker gave an answer forma does not know');
        }
      } finally {
        await release(live);
      }
    },
    async transform(npmDir, file) {
      let live: Live;
      try {
        live = current ??= start();
      } catch {
        return { verdict: 'unknown' };
      }
      live.held++;
      try {
        const answer = await request(live, { id: nextId++, kind: 'transform', npmDir, file, deadlineMs: ENTRY_DEADLINE_MS }, ENTRY_DEADLINE_MS + WORKER_GRACE_MS);
        if (answer.kind === 'transform') return answer.answer;
        // A worker that stalled or died: the file's line says it was not checked, and the answer says the service is lost.
        if (answer.kind === 'stalled' || answer.kind === 'died') {
          live.abandoned = true;
          return { verdict: 'unknown', lost: true };
        }
        // No esbuild to ask (a refusal): the file's line says it was not checked.
        if (answer.kind === 'refusal' && answer.load) retire(live);
        return { verdict: 'unknown' };
      } finally {
        await release(live);
      }
    },
    drop() {
      const live = current;
      if (!live) return;
      retire(live);
      if (live.held === 0) stop(live);
    },
    async close() {
      closing = true;
      const live = current;
      if (live && live.held === 0) await shut(live);
    },
  };
}
