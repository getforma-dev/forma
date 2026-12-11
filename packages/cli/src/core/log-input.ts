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
// - UTF-16 text (a byte order mark, or NUL bytes in every second place: what
//   Windows PowerShell 5.1 writes for `2> file`) is read as UTF-16, and an
//   info line says so; text that still holds NUL bytes and names no server
//   code (UTF-32, a binary file) is refused, never answered "no findings"
//   (BB-040);
// - a log is read in one encoding, the whole file. When that gives no finding
//   and the log has a byte order mark or NUL bytes, its bytes are searched
//   for a server code as UTF-8 and as UTF-16 of either byte order, from an
//   even and from an odd byte (PowerShell 5.1's `2>>` appends UTF-16 to a
//   UTF-8 file, cmd's `2>>` UTF-8 to a UTF-16 one): a code another reading
//   spells and the text does not makes the log a mix of encodings, refused by
//   name, never answered "no findings"; so does a code the text spells where
//   the parser reads none, unless the text is known to be one encoding's: a
//   UTF-16 text of characters up to U+00FF, which has a NUL byte in every
//   second place from its first byte to its last. In such a log a code
//   beside its own text (`code=BIND-101`, `DOWNLOAD-2025`) is no mix, and the
//   log is answered as its UTF-8 is (BB-076, D69(b));
// - invalid UTF-8 (or UTF-16) becomes U+FFFD, and an info line says so;
// - nothing in it is executed or echoed: only coded lines become findings, and
//   every quoted part of them goes through the renderer.

import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { codePlaces, codesShown, parseServerLog, SERVER_CODE } from './bind-parse.js';
import { CliRefusal, isPermissionError, UsageError } from './codes.js';
import { containedPath, containmentReason, ContainmentRefusal, PATH_DENIED_REASON } from './project.js';
import { displayPath, quoteExact } from './render.js';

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

/** The path as it was given, its spaces kept (BB-049): ' server.log' is not server.log. */
const shown = (value: string) => quoteExact(value, 120);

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

/** An errno or Node error code as a token (`ENAMETOOLONG`, `ERR_INVALID_ARG_VALUE`); never free text. */
const ERROR_TOKEN = /^[A-Z][A-Z0-9_]{1,39}$/;
// A C0 control character or DEL in a path: a NUL makes Node throw before any
// system call, and no door prints the others.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

/** A log a permission stops forma from reading (D62c): the environment, CLI-019, at the path check, the stat and the open alike (BB-029). */
function deniedLog(given: string): CliRefusal {
  return new CliRefusal('CLI-019', `forma cannot read the log file ${shown(given)}: ${PATH_DENIED_REASON}`);
}

/**
 * The refusal for whatever stopped the read of the log file `given` (the path
 * as the user gave it, rendered). The one place a file-system error of the log
 * path becomes an answer, so none leaves as an internal error with Node's text
 * and the absolute path (BB-037, BB-038):
 * - EACCES, EPERM, EROFS: CLI-019 (D62c), for the file or a folder on the way;
 * - a missing file, or a link swapped in: the usage refusals they had;
 * - anything else (ENAMETOOLONG, EINVAL, EISDIR, EIO, ...): a usage refusal
 *   that names the path and the error's code token, nothing of its message.
 */
function readRefusal(err: unknown, given: string): CliRefusal | UsageError {
  if (err instanceof CliRefusal || err instanceof UsageError) return err;
  if (isPermissionError(err)) return deniedLog(given);
  const raw = err instanceof Error ? (err as NodeJS.ErrnoException).code : undefined;
  const code = typeof raw === 'string' && ERROR_TOKEN.test(raw) ? raw : 'error';
  if (code === 'ENOENT' || code === 'ENOTDIR') return new UsageError(`no log file ${shown(given)}`, [LOG_NEXT]);
  if (code === 'ELOOP') return new UsageError(`the log file ${shown(given)} became a link while it was read; forma reads no log through a link`, [LOG_NEXT]);
  return new UsageError(`cannot read the log file ${shown(given)} (${code})`, [LOG_NEXT]);
}

/**
 * The bytes of the log file at `src.log`, by the input rules: a path with a
 * control character is refused before any file-system call; the real path must
 * be inside the root (CLI-002, with the containment check's own reason:
 * outside, a dangling link, a link loop; BB-029, BB-038), and it is the real
 * path of the path as written, `..` after a link included (BB-077); a path a permission
 * stops the check on is CLI-019, and one it could not resolve for another
 * errno is the usage refusal that names the errno;
 * the containment check, the stat, the open, the fstat and the read are one
 * read to the user, and every error of theirs leaves through readRefusal.
 */
/** The log file as a refusal names it: an absolute path is root-relative, or its basename outside the root (plan §10 A1's <outside-root>). */
function logName(src: LogSource): string {
  return path.isAbsolute(src.log) ? displayPath(src.log, { root: src.root, aliases: [src.root] }) : src.log;
}

function readLogFile(src: LogSource, max: number): { bytes: Buffer; size: number } {
  if (CONTROL.test(src.log)) throw new UsageError(`the log path ${shown(src.log)} holds a control character; forma reads no such path`, [LOG_NEXT]);
  const named = logName(src);
  // The path as it was written, joined to the launch folder and not folded
  // (BB-077). path.resolve would take `link/..` out as text before any link
  // is resolved; the containment check walks the segments as the system does
  // (project.ts: `link/..` is the parent of the link's target), so it reads
  // the file the path names to the system, or refuses it as outside.
  const written = path.isAbsolute(src.log) ? src.log : `${src.cwd}${path.sep}${src.log}`;
  try {
    return readRegularCapped(containedPath(src.root, written), named, max);
  } catch (err) {
    if (err instanceof ContainmentRefusal) {
      // The refusal names the log as the caller gave it, with the check's own
      // reason (BB-029): only a log that resolves outside is "outside", and a
      // link loop is a link loop (BB-038).
      if (err.why === 'denied') throw deniedLog(named);
      // A path the file system rejects (a name too long): the usage refusal with its errno (BB-038).
      if (err.why === 'unresolved') throw new UsageError(`cannot read the log file ${shown(named)} (${err.errno ?? 'error'})`, [LOG_NEXT]);
      throw new CliRefusal('CLI-002', `the log file ${shown(named)} ${containmentReason(err.why)}`);
    }
    throw readRefusal(err, named);
  }
}

function readRegularCapped(real: string, given: string, max: number): { bytes: Buffer; size: number } {
  // A FIFO or a device would block the open itself: only a regular file is opened.
  const pre = statSync(real, { throwIfNoEntry: false });
  if (pre && !pre.isFile()) throw new UsageError(`the log ${shown(given)} is not a regular file`, [LOG_NEXT]);
  // O_NOFOLLOW: the real path was checked; a link swapped in since is refused.
  // It guards the last path component only: a parent folder swapped for a
  // link between containedPath's realpath and this open is followed. That
  // needs another process of the same user racing the check; the risk is
  // accepted (a log is only read, never written or run).
  // O_NONBLOCK: a FIFO swapped in after the stat does not block the open;
  // fstat below refuses it, as it refuses any non-regular file.
  const fd = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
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

/** How a log's bytes are read as text. */
export type LogEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

/** The next line when a log is not text forma reads: constants only. */
export const LOG_TEXT_NEXT = 'Save the server log as UTF-8 text in a file inside the app root, then run forma check --log <file> again';

/** The bytes at the head of a log that the UTF-16 test without a byte order mark reads. */
const SNIFF_BYTES = 4096;

/**
 * The encoding of a log (BB-040). Windows PowerShell 5.1 writes `2> file` as
 * UTF-16 LE with a byte order mark; read as UTF-8 that text is NUL-interleaved,
 * no pattern matches it, and the check would say "no findings".
 * - A byte order mark decides: FF FE is UTF-16 LE, FE FF is UTF-16 BE.
 * - Without one, the head decides by where its NUL bytes are: text that is
 *   mostly ASCII has them in every second byte, the high one (odd offsets for
 *   LE, even for BE). At least 40% of the pairs on one side and at most 10% on
 *   the other is UTF-16.
 * - Anything else is UTF-8, as before (D59: invalid UTF-8 is replaced).
 */
export function logEncoding(bytes: Uint8Array): LogEncoding {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  const n = Math.min(bytes.length, SNIFF_BYTES) & ~1;
  const pairs = n / 2;
  if (pairs === 0) return 'utf-8';
  let even = 0;
  let odd = 0;
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) even++;
    if (bytes[i + 1] === 0) odd++;
  }
  if (odd >= pairs * 0.4 && even <= pairs * 0.1) return 'utf-16le';
  if (even >= pairs * 0.4 && odd <= pairs * 0.1) return 'utf-16be';
  return 'utf-8';
}

// A surrogate without its other half: invalid UTF-16.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

interface Decoded {
  text: string;
  /** The one encoding the bytes were read in. */
  encoding: LogEncoding;
  /** Bytes kept: all of them, or up to the cut. */
  read: number;
  /** Where a cut ended. */
  to: 'line' | 'character';
  /** Info lines about the decoding. */
  info: string[];
}

/**
 * UTF-16 bytes as text. A cut ends after the last line break, or else on a
 * whole character (never between a code unit's two bytes or a pair's two
 * halves), as the UTF-8 cut does. A lone surrogate, and an odd last byte of
 * an uncut log, become U+FFFD with the info line invalid UTF-8 gets.
 */
function decodeUtf16(bytes: Buffer, encoding: 'utf-16le' | 'utf-16be', cut: boolean): Decoded {
  const le = encoding === 'utf-16le';
  const info = [`log: read as UTF-16 ${le ? 'LE' : 'BE'} text`];
  const unit = (i: number) => (le ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1]);
  let end = bytes.length & ~1;
  let to: Decoded['to'] = 'character';
  if (cut) {
    // Whole code units only, read from the end: the last line break, or none.
    let nl = -1;
    for (let i = end - 2; i >= 0; i -= 2) {
      if (unit(i) === 0x0a) {
        nl = i;
        break;
      }
    }
    if (nl >= 0) {
      end = nl + 2;
      to = 'line';
    } else if (end >= 2 && unit(end - 2) >= 0xd800 && unit(end - 2) <= 0xdbff) {
      end -= 2;
    }
  }
  const units = Buffer.from(bytes.subarray(0, end));
  if (!le) units.swap16();
  let text = units.toString('utf16le');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const odd = !cut && bytes.length % 2 === 1;
  const whole = text.replace(LONE_SURROGATE, '�') + (odd ? '�' : '');
  if (whole !== text) info.push('log: invalid UTF-16 was replaced with U+FFFD');
  return { text: whole, encoding, read: end, to, info };
}

/**
 * The text of a log's bytes, UTF-8 or UTF-16 (logEncoding). `cut` says more
 * bytes followed: the rest is not read, and a line cut in two would parse as
 * a shorter finding, so the text ends after its last line break; with none,
 * on a whole character, so a valid log is never reported as invalid (D60).
 * Text that still holds a NUL character may be no text at all (UTF-32, a
 * binary file, UTF-16 this test did not know): when it names no server code
 * either, it is refused, never answered "no findings"; when it does (a log
 * with a hole, as a truncating log rotation leaves), its findings are given
 * and an info line names the NUL bytes.
 */
function decodeLog(bytes: Buffer, cut: boolean): Decoded {
  const encoding = logEncoding(bytes);
  let decoded: Decoded;
  if (encoding === 'utf-8') {
    let kept = bytes;
    let to: Decoded['to'] = 'character';
    if (cut) {
      const nl = bytes.lastIndexOf(0x0a);
      kept = bytes.subarray(0, nl >= 0 ? nl + 1 : wholeUtf8(bytes));
      if (nl >= 0) to = 'line';
    }
    const info: string[] = [];
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(kept);
    } catch {
      text = new TextDecoder('utf-8').decode(kept);
      info.push('log: invalid UTF-8 was replaced with U+FFFD');
    }
    decoded = { text, encoding, read: kept.length, to, info };
  } else {
    decoded = decodeUtf16(bytes, encoding, cut);
  }
  if (decoded.text.includes('\0')) {
    if (!SERVER_CODE.test(decoded.text)) {
      throw new UsageError('the log holds NUL bytes and names no Forma code: it is not text forma can read (UTF-8 or UTF-16)', [LOG_TEXT_NEXT]);
    }
    decoded.info.push('log: it holds NUL bytes, which are not text; a line with one may give no finding');
  }
  return decoded;
}

/** Whether `bytes` start with a UTF-16 byte order mark. */
const hasMark = (bytes: Uint8Array) => bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));

/** One reading of a log's bytes, and the byte of the first letter of each code it spells. */
interface CodeReading {
  encoding: LogEncoding;
  /** The byte the reading starts from: 0, or 1 for UTF-16 from an odd byte. */
  from: 0 | 1;
  places: number[];
}

/**
 * Where `bytes` spell a server code's letters (codePlaces), in each of five
 * readings: UTF-8, and UTF-16 LE and BE, each from an even byte and from an
 * odd one. The codes are ASCII, so every code a log holds is in one of them,
 * whatever mix of encodings wrote the log (as UTF-8 the bytes are read one
 * to a character: a code's letters are the same). A place is the byte of a
 * code's first letter, so a code is the same place in every reading that
 * shows it: ASCII text in UTF-16 LE is the same text in UTF-16 BE one byte
 * on. Linear: each reading is one pass over the bytes.
 */
function codeReadings(bytes: Buffer): CodeReading[] {
  const readings: CodeReading[] = [{ encoding: 'utf-8', from: 0, places: codePlaces(bytes.toString('latin1')) }];
  for (const from of [0, 1] as const) {
    const units = Buffer.from(bytes.subarray(from, from + ((bytes.length - from) & ~1)));
    // Little-endian: the letter is a code unit's first byte.
    readings.push({ encoding: 'utf-16le', from, places: codePlaces(units.toString('utf16le')).map((i) => from + 2 * i) });
    // Big-endian: its second.
    units.swap16();
    readings.push({ encoding: 'utf-16be', from, places: codePlaces(units.toString('utf16le')).map((i) => from + 2 * i + 1) });
  }
  return readings;
}

// A character that is not U+0001 to U+00FF: a NUL, a replaced byte (U+FFFD), or a character whose two UTF-16 bytes hold no NUL.
// eslint-disable-next-line no-control-regex
const NOT_ONE_BYTE = /[^\x01-\xff]/;

/**
 * Whether `bytes` hold a server code that was not read: `text` is what they
 * decode to in `encoding`, the one encoding of the whole log, and it gave no
 * finding.
 * - A code another reading spells, at a byte where the decoded reading
 *   spells none: a line in another encoding, or one whose code has another
 *   encoding's bytes before it. Its letters are enough; what stands beside
 *   them may be the other encoding's bytes.
 * - A code the decoded reading itself spells, where the parser reads none
 *   (codesShown): what stands beside it may be another encoding's bytes
 *   (x4: 26 bytes of UTF-8 are 13 UTF-16 characters, and the code of the
 *   appended line stands after the last). Not so in a text that is one
 *   encoding's for certain: UTF-16 whose every character is U+0001 to
 *   U+00FF. Each has a NUL byte in the same half, from the log's first byte
 *   to its last; no UTF-8 text, no UTF-16 of the other byte order and no
 *   UTF-16 one byte off has that. There `code=BIND-101`, `(BIND-101)` and
 *   the letters LOAD-202 in `DOWNLOAD-2025` stand beside the log's own
 *   text: they give no finding in a UTF-8 log, and none here.
 * A text read as UTF-8 comes here with a NUL byte, so it is never such a
 * text. What this cannot tell: bytes of two encodings that are, byte for
 * byte, one UTF-16 text of characters up to U+00FF (U+4E00 in one byte
 * order is the letter N in the other) are read as that text.
 */
function unreadCode(bytes: Buffer, text: string, encoding: LogEncoding): boolean {
  const readings = codeReadings(bytes);
  // The decoded reading: a byte order mark, a replaced surrogate and a UTF-8 sequence spell no code, so it shows the codes `text` does.
  const own = new Set(readings.find((r) => r.encoding === encoding && r.from === 0)?.places);
  if (readings.some((r) => r.places.some((place) => !own.has(place)))) return true;
  if (encoding !== 'utf-8' && !NOT_ONE_BYTE.test(text)) return false;
  return codePlaces(text).length > codesShown(text);
}

/**
 * Refuses a log in more than one text encoding that would be answered "no
 * findings" (BB-076, D68(f), D69(b)). `decoded` is what `bytes` decode to,
 * in the one encoding of the whole log; every finding it gives is given, and
 * a log with one is never refused here. With none, a log that has a byte
 * order mark or a NUL byte may hold a coded line in another encoding, or a
 * coded line with another encoding's bytes before its code: when the bytes
 * hold a code that was not read (unreadCode), the log is refused by `name`.
 * A log with no mark and no NUL byte is UTF-8 and nothing else (a UTF-16
 * code unit of an ASCII letter has a NUL byte), so it is never searched.
 */
function refuseMix(bytes: Buffer, decoded: Decoded, name: string, root: string): void {
  if (!hasMark(bytes) && !bytes.includes(0)) return;
  if (parseServerLog(decoded.text, { manifest: null, config: null, root }).length > 0) return;
  if (unreadCode(bytes, decoded.text, decoded.encoding)) {
    throw new UsageError(`the log ${name} mixes text encodings; save it as UTF-8 and run it again`, [LOG_TEXT_NEXT]);
  }
}

/**
 * The text of a log, cut and decoded by the input rules. Throws CLI-002 for a
 * path outside the root or through a link that does not resolve, CLI-019 for
 * a log a permission stops forma from reading (a folder on its way or the
 * file itself, BB-029), and a usage refusal for a missing file, one that is
 * not a regular file, '-' without stdin, bytes that are not text, or a log
 * that gives no finding and holds a code in another encoding.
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
    const r = readLogFile(src, max);
    cut = r.bytes.length > max;
    bytes = cut ? r.bytes.subarray(0, max) : r.bytes;
    total = String(r.size);
  }
  const decoded = decodeLog(bytes, cut);
  // Of a cut log, the bytes that were read; of a whole one, every byte (an odd last byte of UTF-16 is no code unit, and may be a code's last digit).
  refuseMix(cut ? bytes.subarray(0, decoded.read) : bytes, decoded, src.log === LOG_STDIN ? 'on stdin' : shown(logName(src)), src.root);
  if (cut) {
    info.push(`log cut at 1 MiB: read the first ${decoded.read} of ${total} bytes, to the last whole ${decoded.to}; the rest was not read`);
  }
  info.push(...decoded.info);
  return { text: decoded.text, info };
}
