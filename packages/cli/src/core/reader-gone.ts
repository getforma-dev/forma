// BB-079 (D68(e)): when the reader of stdout or stderr has gone (a pager
// closed early, a harness that dropped the pipe, `forma docs | true`), forma
// writes nothing more and the process ends with the status the command
// reached. Node reports the gone reader as an 'error' event on the stream,
// after the write and outside any try/catch; with no listener it throws it,
// and the process dies with a stack and exit 1.
//
// Any other failure to write stdout (a descriptor that takes no writes, a disk
// that is full or fills mid-answer) means the answer was lost while somebody
// still waits for it: a tool failure, said in one line on stderr, and never
// exit 0. It is answered here, not thrown: run() in src/cli.ts drops what is
// thrown after the answer (BB-069), and cannot tell this from it. What stderr
// cannot take is let go: a refusal has its status to say it with, and a
// warning of Node's fails no run.
//
// One place owns the process's streams: run() in src/cli.ts, when no streams
// were handed in, calls quietWhenReaderGoes for each, and writes its answer,
// once, with writeAnswer.

import { fstatSync, writeFileSync, writeSync } from 'node:fs';
import { EXIT } from './codes.js';

/** The stream error codes that say the other end no longer reads. */
const GONE = new Set(['EPIPE', 'EOF', 'ECONNRESET', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END']);

/** Whether a stream's error says its reader has gone. */
export function readerGone(err: unknown): boolean {
  const code = codeOf(err);
  return code !== null && GONE.has(code);
}

function codeOf(err: unknown): string | null {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : null;
}

/** Whether this process's answer was not, or not wholly, written to stdout. */
let lost = false;

function answerLost(err: unknown): void {
  if (lost) return;
  lost = true;
  const code = codeOf(err);
  try {
    writeSync(2, `forma: the answer could not be written to stdout${code === null ? '' : ` (${code})`}\n`);
  } catch {
    // Neither stream takes a write: the exit status says it alone.
  }
}

/** `status`, the status a run reached; 1 in place of 0 when its answer was lost. */
export function statusWritten(status: number): number {
  return lost && status === EXIT.ok ? EXIT.failure : status;
}

/**
 * Writes `text` to the process's stdout. A file takes all of it or the answer
 * is lost: Node's own stream drops what a short write to a file did not take,
 * and raises no error.
 */
export function writeAnswer(text: string): void {
  let file = false;
  try {
    file = fstatSync(1).isFile();
  } catch {
    // No such descriptor: the stream's own error says it.
  }
  if (!file) {
    process.stdout.write(text);
    return;
  }
  try {
    writeFileSync(1, text);
  } catch (err) {
    answerLost(err);
  }
}

const quiet = new WeakSet<object>();

/**
 * Takes a gone reader of `stream` in silence, once per stream however often it
 * is asked. Any other error of stdout ends the process, its answer lost; any
 * other error of stderr is let go.
 */
export function quietWhenReaderGoes(stream: NodeJS.WritableStream): void {
  if (quiet.has(stream)) return;
  quiet.add(stream);
  stream.on('error', (err: unknown) => {
    if (stream !== process.stdout || readerGone(err)) return;
    answerLost(err);
    process.exit(process.exitCode || EXIT.failure);
  });
}
