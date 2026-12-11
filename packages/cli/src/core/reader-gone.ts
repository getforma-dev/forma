// BB-079 (D68(e)): when the reader of stdout or stderr has gone (a pager
// closed early, a harness that dropped the pipe, `forma docs | true`), forma
// writes nothing more and the process ends with the status the command
// reached. Node reports the gone reader as an 'error' event on the stream,
// after the write and outside any try/catch; with no listener it throws it,
// and the process dies with a stack and exit 1.
//
// One place owns the process's streams: run() in src/cli.ts, when no streams
// were handed in, calls quietWhenReaderGoes for each. No write site is
// wrapped: forma writes its answer once, and there is nobody left to tell.

/** The stream error codes that say the other end no longer reads. */
const GONE = new Set(['EPIPE', 'EOF', 'ECONNRESET', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END']);

/** Whether a stream's error says its reader has gone. */
export function readerGone(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && GONE.has(code);
}

const quiet = new WeakSet<object>();

/**
 * Takes a gone reader of `stream` in silence, once per stream however often it
 * is asked. Any other error of the stream stays what it was: thrown, a tool
 * failure.
 */
export function quietWhenReaderGoes(stream: NodeJS.WritableStream): void {
  if (quiet.has(stream)) return;
  quiet.add(stream);
  stream.on('error', (err: unknown) => {
    if (!readerGone(err)) throw err;
  });
}
