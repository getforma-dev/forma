// BB-079 (D68(e)): when the reader of stdout or stderr has gone (a pager
// closed early, a harness that dropped the pipe, `forma docs | true`), forma
// writes nothing more and the process ends with the status the command
// reached. Node reports the gone reader as an 'error' event on the stream,
// after the write and outside any try/catch; with no listener it throws it,
// and the process dies with a stack and exit 1.
//
// Any other error of the stream (a descriptor that takes no writes, a full
// disk) means the answer was lost while somebody still waits for it: a tool
// failure, said in one line where a stream is left to say it on, and never
// exit 0. It is answered here, not thrown: run() in src/cli.ts drops what is
// thrown after the answer (BB-069), and cannot tell this from it.
//
// One place owns the process's streams: run() in src/cli.ts, when no streams
// were handed in, calls quietWhenReaderGoes for each. No write site is
// wrapped: forma writes its answer once, and there is nobody left to tell.

import { writeSync } from 'node:fs';
import { EXIT } from './codes.js';

/** The stream error codes that say the other end no longer reads. */
const GONE = new Set(['EPIPE', 'EOF', 'ECONNRESET', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END']);

/** Whether a stream's error says its reader has gone. */
export function readerGone(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && GONE.has(code);
}

const quiet = new WeakSet<object>();

/** Ends the process that could not write its answer to `stream`: the status it reached, or 1 where that is 0. */
function answerLost(stream: NodeJS.WritableStream, err: unknown): never {
  if (stream === process.stdout) {
    const code = (err as { code?: unknown } | null | undefined)?.code;
    try {
      writeSync(2, `forma: the answer could not be written to stdout${typeof code === 'string' ? ` (${code})` : ''}\n`);
    } catch {
      // Neither stream takes a write: the exit status says it alone.
    }
  }
  process.exit(process.exitCode || EXIT.failure);
}

/**
 * Takes a gone reader of `stream` in silence, once per stream however often it
 * is asked. Any other error of the stream ends the process: its answer was
 * not written (answerLost).
 */
export function quietWhenReaderGoes(stream: NodeJS.WritableStream): void {
  if (quiet.has(stream)) return;
  quiet.add(stream);
  stream.on('error', (err: unknown) => {
    if (!readerGone(err)) answerLost(stream, err);
  });
}
