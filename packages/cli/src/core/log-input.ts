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
// - a log in more than one of those encodings (PowerShell 5.1's `2>>` appends
//   UTF-16 to a UTF-8 file) is read line by line, each line in its own, and an
//   info line says so; when a coded line still cannot be read, the log is
//   refused by name, never answered "no findings" (BB-076, D68(f));
// - invalid UTF-8 (or UTF-16) becomes U+FFFD, and an info line says so;
// - nothing in it is executed or echoed: only coded lines become findings, and
//   every quoted part of them goes through the renderer.

import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { SERVER_CODE } from './bind-parse.js';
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
  return { text: whole, read: end, to, info };
}

/** A stretch of whole lines of a log in one encoding: the bytes [from, to). */
interface Run {
  encoding: LogEncoding;
  from: number;
  to: number;
}

const ENCODING_NAME: Record<LogEncoding, string> = { 'utf-8': 'UTF-8', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE' };
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Whether the 0x0A byte at `lf` ends a line that starts at `pos` in
 * `encoding`: for UTF-16 it must be a whole code unit, 0A 00 (LE) or 00 0A
 * (BE), on the line's own alignment. `atEnd` says whether a 0A that is the
 * log's last byte counts for UTF-16 LE (its 00 was not written, or was cut).
 */
function endsLine(bytes: Uint8Array, pos: number, lf: number, encoding: LogEncoding, atEnd: boolean): boolean {
  if (encoding === 'utf-16le') return (lf - pos) % 2 === 0 && (lf + 1 < bytes.length ? bytes[lf + 1] === 0 : atEnd);
  if (encoding === 'utf-16be') return (lf - pos) % 2 === 1 && bytes[lf - 1] === 0;
  return true;
}

/**
 * The 0x0A byte that ends the evidence of the line at `pos`, read after lines
 * in `mode`; -1 when the log ends first. In UTF-8 it is the next 0x0A. In
 * UTF-16 a 0x0A byte is also half of a character (U+4E0A is 0A 4E in
 * little-endian, U+0A4E in big-endian), so a 0x0A on a code unit's first
 * byte with a byte that is not zero after it is such a half, and no line
 * break, when the text goes on as the mode's UTF-16: the next NUL byte is
 * where the mode has the high byte of a character below U+0100. Then a UTF-8
 * line could only end there before a part in the other byte order. With no
 * NUL byte after it, or one in the other place, UTF-8 lines follow, and the
 * 0x0A ends the first. Until a mark or a line's own NUL bytes showed UTF-16
 * (`shown`), the mode is only the count over the log's head, which a UTF-8
 * line before UTF-16 ones turns: then only a 0x0A that is the line's first
 * byte is taken for a half (as UTF-8 the line would be empty).
 * (A 0x0A on a code unit's second byte stays a candidate: UTF-8 lines of an
 * even length before UTF-16 ones have the same bytes.)
 * Linear: the NUL byte is looked for again only past the last one found.
 */
function evidenceEnd(bytes: Buffer, pos: number, mode: LogEncoding, shown: boolean): number {
  let lf = bytes.indexOf(0x0a, pos);
  if (mode === 'utf-8') return lf;
  const high = mode === 'utf-16le' ? 1 : 0;
  let nul = -2;
  for (; lf >= 0; lf = bytes.indexOf(0x0a, lf + 2)) {
    if ((lf - pos) % 2 === 1 || lf + 1 >= bytes.length || bytes[lf + 1] === 0) return lf;
    if (!shown && lf !== pos) return lf;
    if (nul !== -1 && nul < lf + 2) nul = bytes.indexOf(0, lf + 2);
    if (nul < 0 || (nul - pos) % 2 !== high) return lf;
  }
  return -1;
}

/**
 * The encoding of the line that starts at `pos`, after lines read as `mode`
 * (BB-076). The bytes up to the 0x0A that ends it (evidenceEnd) are the
 * evidence, by the rule logEncoding has for a whole log, counted from the
 * line's own start (so the number of bytes before it never decides):
 * - NUL bytes in every second place (40% of the pairs on one side, at most
 *   10% on the other) and a line break that is a whole code unit: UTF-16;
 * - no NUL byte at all after UTF-16 lines: UTF-8, unless the line may still
 *   be UTF-16. A UTF-16 line with no character below U+0100 has no NUL byte
 *   either: it ends in the UTF-16 line break, so a line that does is left as
 *   it is, and so is a last line with no line break that names no server
 *   code (nothing in it could be a finding; one odd last byte is such a
 *   line). When a mark or an earlier line showed UTF-16 (`shown`), the bytes
 *   must be valid UTF-8 too; when only logEncoding's count of the whole
 *   log's head said UTF-16, this line has nothing for it;
 * - anything else: as the lines before it (a stray NUL, a hole of them, a
 *   UTF-16 line that is mostly not ASCII).
 * `byNul` says the NUL bytes of this line named the encoding. `cut` says
 * bytes followed the log's last one: only then may a UTF-16 LE line break be
 * the last byte, its 00 cut off. In a whole log a last `a\0\n` is a UTF-8
 * line with a stray NUL, as it was before.
 * Linear: the line's bytes are read once here and once by lineEnd.
 */
function lineEncoding(bytes: Buffer, pos: number, mode: LogEncoding, shown: boolean, cut: boolean): { encoding: LogEncoding; byNul: boolean } {
  const lf = evidenceEnd(bytes, pos, mode, shown);
  const stop = lf < 0 ? bytes.length : lf + 1;
  const pairs = (stop - pos) >> 1;
  let even = 0;
  let odd = 0;
  for (let i = pos; i + 1 < stop; i += 2) {
    if (bytes[i] === 0) even++;
    if (bytes[i + 1] === 0) odd++;
  }
  const unpaired = (stop - pos) % 2 === 1 && bytes[stop - 1] === 0;
  const same = { encoding: mode, byNul: false };
  if (even === 0 && odd === 0 && !unpaired) {
    if (mode === 'utf-8') return same;
    if (lf < 0 ? !SERVER_CODE.test(bytes.toString('latin1', pos, stop)) : endsLine(bytes, pos, lf, mode, false)) return same;
    if (!shown) return { encoding: 'utf-8', byNul: false };
    try {
      STRICT_UTF8.decode(bytes.subarray(pos, stop));
      return { encoding: 'utf-8', byNul: false };
    } catch {
      return same;
    }
  }
  if (pairs > 0 && odd >= pairs * 0.4 && even <= pairs * 0.1 && (lf < 0 || endsLine(bytes, pos, lf, 'utf-16le', cut))) return { encoding: 'utf-16le', byNul: true };
  if (pairs > 0 && even >= pairs * 0.4 && odd <= pairs * 0.1 && (lf < 0 || endsLine(bytes, pos, lf, 'utf-16be', true))) return { encoding: 'utf-16be', byNul: true };
  return same;
}

/** Where the line that starts at `pos` in `encoding` ends (after its line break), and whether it has one. */
function lineEnd(bytes: Uint8Array, pos: number, encoding: LogEncoding): { end: number; whole: boolean } {
  for (let lf = bytes.indexOf(0x0a, pos); lf >= 0; lf = bytes.indexOf(0x0a, lf + 1)) {
    if (encoding === 'utf-8') return { end: lf + 1, whole: true };
    if (lf + 1 < bytes.length && endsLine(bytes, pos, lf, encoding, false)) return { end: encoding === 'utf-16le' ? lf + 2 : lf + 1, whole: true };
  }
  return { end: bytes.length, whole: false };
}

/**
 * The log's bytes as runs of whole lines, each run in one encoding, and where
 * its last whole line ends. The log starts in the encoding logEncoding names
 * (a byte order mark is honoured there only, and is in no run); each line
 * after that is read by lineEncoding. A log in one encoding is one run.
 */
function logRuns(bytes: Buffer, cut: boolean): { runs: Run[]; lastLine: number } {
  let mode = logEncoding(bytes);
  const mark = bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));
  // Whether a mark or a line's own NUL bytes showed UTF-16, not only the count over the log's head.
  let shown = mark;
  const runs: Run[] = [];
  let lastLine = 0;
  for (let pos = mark ? 2 : 0; pos < bytes.length; ) {
    const line = lineEncoding(bytes, pos, mode, shown, cut);
    mode = line.encoding;
    shown ||= line.byNul;
    const { end, whole } = lineEnd(bytes, pos, mode);
    const run = runs[runs.length - 1];
    if (run && run.encoding === mode) run.to = end;
    else runs.push({ encoding: mode, from: pos, to: end });
    if (whole) lastLine = end;
    pos = end;
  }
  return { runs, lastLine };
}

/**
 * The text of a log in more than one encoding: each run decoded in its own.
 * A cut ends after the last whole line (a log with two runs has one). Invalid
 * bytes become U+FFFD as in a log of one encoding, and the info lines name
 * the encodings read, in the order they first appear.
 */
function decodeRuns(bytes: Buffer, runs: Run[], end: number, cut: boolean): Decoded {
  const seen: LogEncoding[] = [];
  let text = '';
  let badUtf8 = false;
  let badUtf16 = false;
  for (const run of runs) {
    const to = Math.min(run.to, end);
    if (to <= run.from) break;
    if (!seen.includes(run.encoding)) seen.push(run.encoding);
    const part = bytes.subarray(run.from, to);
    if (run.encoding === 'utf-8') {
      try {
        text += STRICT_UTF8.decode(part);
      } catch {
        text += new TextDecoder('utf-8').decode(part);
        badUtf8 = true;
      }
      continue;
    }
    const units = Buffer.from(part.subarray(0, part.length & ~1));
    if (run.encoding === 'utf-16be') units.swap16();
    let decoded = units.toString('utf16le');
    if (decoded.charCodeAt(0) === 0xfeff) decoded = decoded.slice(1);
    const whole = decoded.replace(LONE_SURROGATE, '\ufffd') + (part.length % 2 === 1 ? '\ufffd' : '');
    if (whole !== decoded) badUtf16 = true;
    text += whole;
  }
  const info: string[] = [];
  if (seen.length > 1) info.push(`log: it mixes text encodings (${seen.map((e) => ENCODING_NAME[e]).join(', ')}); each line was read in its own`);
  else if (seen.length === 1 && seen[0] !== 'utf-8') info.push(`log: read as ${ENCODING_NAME[seen[0]]} text`);
  if (badUtf8) info.push('log: invalid UTF-8 was replaced with U+FFFD');
  if (badUtf16) info.push('log: invalid UTF-16 was replaced with U+FFFD');
  return { text, read: end, to: cut ? 'line' : 'character', info };
}

const SERVER_CODES = new RegExp(SERVER_CODE.source, 'g');
/** How many server codes `text` names. */
const codeCount = (text: string) => text.match(SERVER_CODES)?.length ?? 0;
/**
 * How many server codes `bytes` spell, in UTF-8 or as UTF-16 code units
 * starting on either byte (the codes are ASCII, so little-endian units from
 * the next byte are the big-endian ones). A code with a stray NUL inside it
 * is in none of the three, as it is in no text read from the bytes.
 */
const codesInBytes = (bytes: Buffer) => codeCount(bytes.toString('latin1')) + codeCount(bytes.toString('utf16le')) + codeCount(bytes.subarray(1).toString('utf16le'));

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
 * A log whose lines are not all in one encoding is read run by run (logRuns,
 * BB-076). The server's codes are ASCII, so every code in the log shows in
 * its bytes, as UTF-8 or as UTF-16 code units (codesInBytes), whatever mix
 * wrote them: when the bytes spell more codes than the text read from them,
 * a coded line was read in the wrong encoding, and the log is refused by
 * `name` (D68(f)), never answered with fewer findings than it holds. A code
 * broken by a stray NUL is no such line: the log is no mix, and the info
 * line about NUL bytes speaks for it.
 */
function decodeLog(bytes: Buffer, cut: boolean, name: string): Decoded {
  const encoding = logEncoding(bytes);
  const { runs, lastLine } = logRuns(bytes, cut);
  let decoded: Decoded;
  if (runs.length > 1 || (runs.length === 1 && runs[0].encoding !== encoding)) {
    decoded = decodeRuns(bytes, runs, cut && lastLine > 0 ? lastLine : bytes.length, cut && lastLine > 0);
  } else if (encoding === 'utf-8') {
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
    decoded = { text, read: kept.length, to, info };
  } else {
    decoded = decodeUtf16(bytes, encoding, cut);
  }
  if (decoded.text.includes('\0')) {
    if (!SERVER_CODE.test(decoded.text)) {
      throw new UsageError('the log holds NUL bytes and names no Forma code: it is not text forma can read (UTF-8 or UTF-16)', [LOG_TEXT_NEXT]);
    }
    decoded.info.push('log: it holds NUL bytes, which are not text; a line with one may give no finding');
  }
  if (bytes.includes(0) && codesInBytes(bytes.subarray(0, decoded.read)) > codeCount(decoded.text)) {
    throw new UsageError(`the log ${name} mixes text encodings; save it as UTF-8 and run it again`, [LOG_TEXT_NEXT]);
  }
  return decoded;
}

/**
 * The text of a log, cut and decoded by the input rules. Throws CLI-002 for a
 * path outside the root or through a link that does not resolve, CLI-019 for
 * a log a permission stops forma from reading (a folder on its way or the
 * file itself, BB-029), and a usage refusal for a missing file, one that is
 * not a regular file, '-' without stdin, bytes that are not text, or a log
 * in more than one encoding with a coded line that could not be read.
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
  const decoded = decodeLog(bytes, cut, src.log === LOG_STDIN ? 'on stdin' : shown(logName(src)));
  if (cut) {
    info.push(`log cut at 1 MiB: read the first ${decoded.read} of ${total} bytes, to the last whole ${decoded.to}; the rest was not read`);
  }
  info.push(...decoded.info);
  return { text: decoded.text, info };
}
