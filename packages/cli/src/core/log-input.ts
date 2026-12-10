// The input of `forma check --log <file|->` (step 2.4, D59): a server log the
// agent's shell captured. A log is untrusted data (plan §10 A3), so:
// - a file must be a regular file whose real path is inside the app root
//   (CLI-002 otherwise; CLI-019 when a permission denies the path or the
//   file), opened without following a last-moment link and without blocking
//   on a last-moment FIFO;
// - '-' reads stdin, and only the shell door has one (the MCP tool takes a path);
//   a terminal stdin is refused (it would wait for an EOF);
// - at most LOG_MAX_BYTES are read; a longer log is cut at its last whole line
//   within them (its last whole UTF-8 character when no line ends there), and
//   an info line says so;
// - invalid UTF-8 becomes U+FFFD, and an info line says so;
// - nothing in it is executed or echoed: only coded lines become findings, and
//   every quoted part of them goes through the renderer.

import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliRefusal, isPermissionError, UsageError } from './codes.js';
import { containedPath, containmentReason, ContainmentRefusal, PATH_DENIED_REASON } from './project.js';
import { cap, displayPath, quote, stripUnsafe } from './render.js';

/** The most bytes of a log that are read (1 MiB). */
export const LOG_MAX_BYTES = 1024 * 1024;
/** The --log value that reads stdin. */
export const LOG_STDIN = '-';

export interface LogText {
  text: string;
  /** Info lines about the input: a cut, replaced bytes. Rendered already. */
  info: string[];
}

/** A log file or stdin, as the check reads it. */
export interface LogSource {
  /** The --log value as given. */
  log: string;
  /** Where a relative path starts: the directory the command was run from. */
  cwd: string;
  root: string;
  /** stdin, for '-', opened only when read; absent in the MCP door. */
  stdin?: () => NodeJS.ReadableStream;
}

const shown = (value: string) => quote(cap(stripUnsafe(value), 120));

/** The NEXT line of a log refusal: constants only. */
export const LOG_NEXT = 'Write the server log to a file inside the app root and pass its path (forma check --log <file>), or pipe it to forma check --log -';

/** Up to `max` bytes of a stream, and whether more followed. */
export async function readStream(stream: NodeJS.ReadableStream, max: number): Promise<{ bytes: Buffer; more: boolean }> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    const b = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    if (n + b.length > max) {
      chunks.push(b.subarray(0, max - n));
      return { bytes: Buffer.concat(chunks), more: true };
    }
    chunks.push(b);
    n += b.length;
  }
  return { bytes: Buffer.concat(chunks), more: false };
}

/** The length of `bytes` without a UTF-8 character cut short at its end (a lead byte and fewer continuation bytes than it needs). */
export function wholeUtf8(bytes: Uint8Array): number {
  let i = bytes.length;
  let tail = 0;
  while (i > 0 && tail < 3 && (bytes[i - 1] & 0xc0) === 0x80) {
    i--;
    tail++;
  }
  if (i === 0) return bytes.length;
  const lead = bytes[i - 1];
  const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return need > tail + 1 ? i - 1 : bytes.length;
}

/** A log a permission stops forma from reading (D62c): the environment, CLI-019, at the path check, the stat and the open alike. */
function deniedLog(given: string): CliRefusal {
  return new CliRefusal('CLI-019', `forma cannot read the log file ${shown(given)}: ${PATH_DENIED_REASON}`);
}

/** The refusal for a stat or an open of the log that failed: CLI-019 for a permission (EACCES, EPERM, EROFS), else a usage refusal that names the errno. */
function unreadLog(err: unknown, given: string): CliRefusal | UsageError {
  if (isPermissionError(err)) return deniedLog(given);
  return new UsageError(`cannot read the log file ${shown(given)} (${(err as NodeJS.ErrnoException).code ?? 'error'})`, [LOG_NEXT]);
}

function readFileCapped(real: string, given: string, max: number): { bytes: Buffer; size: number } {
  // A FIFO or a device would block the open itself: only a regular file is opened.
  let pre: ReturnType<typeof statSync> | undefined;
  try {
    pre = statSync(real, { throwIfNoEntry: false });
  } catch (err) {
    // A folder closed between the path check and here: a refusal, never a raw errno (BB-029).
    throw unreadLog(err, given);
  }
  if (pre && !pre.isFile()) throw new UsageError(`the log ${shown(given)} is not a regular file`, [LOG_NEXT]);
  let fd: number;
  try {
    // O_NOFOLLOW: the real path was checked; a link swapped in since is refused.
    // It guards the last path component only: a parent folder swapped for a
    // link between containedPath's realpath and this open is followed. That
    // needs another process of the same user racing the check; the risk is
    // accepted (a log is only read, never written or run).
    // O_NONBLOCK: a FIFO swapped in after the stat does not block the open;
    // fstat below refuses it, as it refuses any non-regular file.
    fd = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new UsageError(`no log file ${shown(given)}`, [LOG_NEXT]);
    if (code === 'ELOOP') throw new UsageError(`the log file ${shown(given)} became a link while it was read; forma reads no log through a link`, [LOG_NEXT]);
    throw unreadLog(err, given);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new UsageError(`the log ${shown(given)} is not a regular file`, [LOG_NEXT]);
    const want = Math.min(st.size, max + 1);
    const bytes = Buffer.alloc(want);
    let got = 0;
    while (got < want) {
      const r = readSync(fd, bytes, got, want - got, got);
      if (r === 0) break;
      got += r;
    }
    return { bytes: bytes.subarray(0, got), size: Math.max(st.size, got) };
  } finally {
    closeSync(fd);
  }
}

/**
 * The text of a log, cut and decoded by the input rules. Throws CLI-002 for a
 * path outside the root or through a link that does not resolve, CLI-019 for
 * a log a permission stops forma from reading (a folder on its way or the
 * file itself, BB-029), and a usage refusal for a missing or otherwise
 * unreadable file or for '-' without stdin.
 */
export async function readLog(src: LogSource, max: number = LOG_MAX_BYTES): Promise<LogText> {
  const info: string[] = [];
  let bytes: Buffer;
  let cut = false;
  let total: string;
  if (src.log === LOG_STDIN) {
    if (!src.stdin) throw new UsageError('the MCP check tool reads a log file: pass a path inside the app root, not -', [LOG_NEXT]);
    const stdin = src.stdin();
    // A terminal never ends a log: refuse rather than wait for an EOF the user may not know to type.
    if ((stdin as NodeJS.ReadableStream & { isTTY?: boolean }).isTTY) {
      throw new UsageError('--log - reads a piped log, and stdin is a terminal', [LOG_NEXT]);
    }
    const r = await readStream(stdin, max);
    bytes = r.bytes;
    cut = r.more;
    total = `more than ${max}`;
  } else {
    // An absolute path is named root-relative, or by its basename outside the root (plan §10 A1's <outside-root>).
    const named = path.isAbsolute(src.log) ? displayPath(src.log, { root: src.root, aliases: [src.root] }) : src.log;
    let real: string;
    try {
      real = containedPath(src.root, path.resolve(src.cwd, src.log));
    } catch (err) {
      if (!(err instanceof ContainmentRefusal)) throw err;
      // The refusal names the log as the caller gave it, with the check's own
      // reason (BB-029): only a log that resolves outside is "outside".
      if (err.why === 'denied') throw deniedLog(named);
      throw new CliRefusal('CLI-002', `the log file ${shown(named)} ${containmentReason(err.why)}`);
    }
    const r = readFileCapped(real, named, max);
    cut = r.bytes.length > max;
    bytes = cut ? r.bytes.subarray(0, max) : r.bytes;
    total = String(r.size);
  }
  if (cut) {
    // The rest is not read; a line cut in two would parse as a shorter finding.
    // With no newline in the part read, the cut ends on a whole UTF-8
    // character, so a valid log is never reported as invalid UTF-8 (D60).
    const nl = bytes.lastIndexOf(0x0a);
    bytes = bytes.subarray(0, nl >= 0 ? nl + 1 : wholeUtf8(bytes));
    const to = nl >= 0 ? 'line' : 'character';
    info.push(`log cut at 1 MiB: read the first ${bytes.length} of ${total} bytes, to the last whole ${to}; the rest was not read`);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('utf-8').decode(bytes);
    info.push('log: invalid UTF-8 was replaced with U+FFFD');
  }
  return { text, info };
}
