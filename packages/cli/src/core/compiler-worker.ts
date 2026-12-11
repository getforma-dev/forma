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

import { parentPort } from 'node:worker_threads';
import { CliRefusal } from './codes.js';
import { checkEntry } from './compiler.js';
import type { WorkerReply, WorkerRequest } from './compiler-host.js';
import type { OddWhy } from './source-guard.js';
import { sessionToolchain } from './toolchain.js';

const toolchain = sessionToolchain();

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
  try {
    const found = await checkEntry(compiler, esbuild, req.entry, req.npmDir, (_page, file, why) => unread.push({ file, why }), {
      deadlineMs: req.deadlineMs,
      onStalled: (_page, ms) => void (stalledMs = ms ?? req.deadlineMs),
      onMachine: (_page, errno) => void (machine = errno),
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

async function answer(req: WorkerRequest): Promise<WorkerReply> {
  try {
    if (req.kind === 'entry') return await entry(req);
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
