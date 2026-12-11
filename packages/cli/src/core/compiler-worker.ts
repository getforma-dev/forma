// The compiler worker: the thread the app's compiler and esbuild run on
// (BB-068; the main thread's side and the reasons are in compiler-host.ts).
//
// It answers one request at a time or several at once (an MCP session's calls
// overlap), each with plain data. The engine is checkEntry, as on a caller's
// own thread, over this thread's own sessionToolchain: the compiler and esbuild
// are loaded once and kept, and one esbuild service serves every request, with
// the holds counted as D57 and D65d rule. A build that never settles while this
// thread stays free is abandoned here by checkEntry's own deadline; a thread
// that is blocked is ended from the main thread.
//
// Late errors (BB-069): esbuild leaves the 'error' event of a child it could
// not spawn unhandled, so it arrives here as an uncaught exception, a tick
// after build() threw. This thread holds it: checkEntry reads its errno to
// tell the machine's state (EMFILE, ENFILE) from a broken install, and the
// main thread is told, so this worker is replaced once its calls are answered.

import { parentPort } from 'node:worker_threads';
import { CliRefusal } from './codes.js';
import { checkEntry, errnoOf, noHandleLeft, transformVerdict } from './compiler.js';
import type { WorkerReply, WorkerRequest } from './compiler-host.js';
import type { OddWhy } from './source-guard.js';
import { sessionToolchain } from './toolchain.js';

const toolchain = sessionToolchain();

/** The uncaught exceptions of this thread, in the order they came. */
const caught: unknown[] = [];
process.on('uncaughtException', (err) => {
  caught.push(err);
  const errno = errnoOf(err);
  parentPort?.postMessage({ id: 0, kind: 'caught', ...(errno !== undefined ? { errno } : {}) } satisfies WorkerReply);
});

/** What this thread caught from `since` on, once the pending ticks have run: the one that names no handle left, else the last. */
async function caughtSince(since: number): Promise<unknown> {
  // An 'error' event Node emits on the next tick runs after the promise jobs
  // that led here; one turn of the loop is past both.
  await new Promise((resolve) => setImmediate(resolve));
  const late = caught.slice(since);
  return late.find((err) => noHandleLeft(errnoOf(err))) ?? late.at(-1);
}

/** A copy that is plain data whatever the compiler put in a diagnostic: what postMessage can always send. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

async function entry(req: Extract<WorkerRequest, { kind: 'entry' }>): Promise<WorkerReply> {
  const { compiler, reason } = await toolchain.compiler(req.npmDir);
  if (!compiler) return { id: req.id, kind: 'failed', message: `the compiler worker has no compiler: ${reason}` };
  const esbuild = await toolchain.esbuild(req.npmDir);
  const unread: Array<{ file: string; why: OddWhy }> = [];
  let stalledMs: number | undefined;
  let machine: string | undefined;
  const since = caught.length;
  try {
    const found = await checkEntry(compiler, esbuild, req.entry, req.npmDir, (_page, file, why) => unread.push({ file, why }), {
      deadlineMs: req.deadlineMs,
      onStalled: (_page, ms) => void (stalledMs = ms ?? req.deadlineMs),
      onMachine: (_page, errno) => void (machine = errno),
      lateError: () => caughtSince(since),
    });
    return {
      id: req.id,
      kind: 'entry',
      found: plain(found),
      unread,
      ...(stalledMs !== undefined ? { stalledMs } : {}),
      ...(machine !== undefined ? { machine } : {}),
    };
  } finally {
    await esbuild.stop?.();
  }
}

async function transform(req: Extract<WorkerRequest, { kind: 'transform' }>): Promise<WorkerReply> {
  const esbuild = await toolchain.esbuild(req.npmDir);
  try {
    return { id: req.id, kind: 'transform', answer: await transformVerdict(esbuild, req.file, req.deadlineMs) };
  } finally {
    await esbuild.stop?.();
  }
}

async function answer(req: WorkerRequest): Promise<WorkerReply> {
  try {
    if (req.kind === 'entry') return await entry(req);
    if (req.kind === 'transform') return await transform(req);
    await toolchain.close?.();
    return { id: req.id, kind: 'closed' };
  } catch (err) {
    if (err instanceof CliRefusal) {
      return { id: req.id, kind: 'refusal', code: err.code, message: err.message, next: [...err.next], ...(err.detail ? { detail: plain(err.detail) } : {}) };
    }
    return { id: req.id, kind: 'failed', message: err instanceof Error ? err.message : String(err) };
  }
}

parentPort?.on('message', (req: WorkerRequest) => {
  void answer(req).then((reply) => parentPort?.postMessage(reply));
});
