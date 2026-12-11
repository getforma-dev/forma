// Writes inside an app root that never follow a link (plan §10, Controls):
// every directory on the way to a target and the target itself are checked
// with lstat, a symlink anywhere or a target with more than one hard link is
// refused with CLI-017 (as is a target that is not a regular file, or a file
// where a folder is needed, each in its own words: BB-081), and a write is a
// temp file in the same directory plus a rename, which replaces the directory
// entry and never writes through it.
// Several files are staged first and renamed only when every one of them is
// staged (writeAllSafe, BB-035), so a refusal leaves each as it was.

import { chmodSync, constants, lstatSync, mkdirSync, renameSync, rmdirSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { CliRefusal, isPermissionError } from './codes.js';
import { readRegularBytes } from './project.js';
import { SOURCE_FILE_CAP } from './source-guard.js';

/**
 * The most of one file of its own the CLI reads back before it merges into it
 * (AGENTS.md, CLAUDE.md, a client config, a skill copy): 4 MiB, far above any
 * real one (BB-032).
 */
export const SAFE_READ_CAP = SOURCE_FILE_CAP;

/** readSafeBytes's (and readSafe's) answer for a file over the cap: it exists and was not read. */
export const TOO_LARGE: unique symbol = Symbol('too-large');

/**
 * lstat of `p`, null when nothing is there. Any other failure (a folder on
 * the way that cannot be searched, a link loop) refuses CLI-019 naming `rel`,
 * the root-relative path, never the absolute one (D62c, BB-032).
 */
function lstatOrNull(p: string, rel: string): Stats | null {
  try {
    return lstatSync(p);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw cannotRead(rel, err);
  }
}

function cannotRead(rel: string, err?: unknown): CliRefusal {
  const code = err === undefined || isPermissionError(err) ? undefined : (err as NodeJS.ErrnoException).code;
  return new CliRefusal('CLI-019', `forma cannot read ${rel}${typeof code === 'string' && /^E[A-Z]+$/.test(code) ? ` (${code})` : ''}`);
}

/**
 * What safeTarget found in the way of a write (BB-081). Each fault has its
 * own sentence and next line: only the first three are links.
 */
type Unsafe =
  | { kind: 'symlink'; at: 'file' | 'folder' }
  | { kind: 'hard-links'; count: number }
  /** A directory where forma writes a file. */
  | { kind: 'directory' }
  /** Anything else that is not a regular file there (a FIFO, a socket, a device). */
  | { kind: 'not-file' }
  /** A file (or anything that is not a directory) where a folder is needed on the way. */
  | { kind: 'not-folder' };

function unsafe(rel: string, fault: Unsafe): CliRefusal {
  switch (fault.kind) {
    case 'symlink':
      return new CliRefusal('CLI-017', `${rel} is a symlink; forma writes no file through a link`, [
        `Check ${rel}: replace the link with a plain ${fault.at}, then re-run`,
      ]);
    case 'hard-links':
      return new CliRefusal('CLI-017', `${rel} has ${fault.count} hard links; forma writes no file through a link`, [
        `Check ${rel}: replace the link with a plain file, then re-run`,
      ]);
    case 'directory':
      return new CliRefusal('CLI-017', `${rel} is a directory, not a regular file; forma writes only a plain file there`, [
        `Move or remove the ${rel} directory, then re-run`,
      ]);
    case 'not-file':
      return new CliRefusal('CLI-017', `${rel} is not a regular file; forma writes only a plain file there`, [`Move or remove what is at ${rel}, then re-run`]);
    case 'not-folder':
      return new CliRefusal('CLI-017', `${rel} is not a directory; forma needs a folder there`, [
        `Move or remove the file at ${rel} (a folder is needed there), then re-run`,
      ]);
  }
}

/** Splits a root-relative path written with `/` into its segments. */
function segments(rel: string): string[] {
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..') || path.isAbsolute(rel)) {
    throw new Error(`not a plain root-relative path: ${rel}`);
  }
  return parts;
}

/**
 * The absolute path of `rel` (root-relative, `/`-separated) under the real
 * directory `root`, after checking that no existing directory on the way is a
 * symlink, that the target is not a symlink, a directory or a file with more
 * than one hard link (unless `allowHardLinks`: verify's lock and pidfile are
 * each briefly hard-linked to a claim file while a claim is made). Refuses
 * with CLI-017.
 */
export function safeTarget(root: string, rel: string, opts: { allowHardLinks?: boolean } = {}): string {
  const parts = segments(rel);
  let dir = root;
  for (let i = 0; i < parts.length - 1; i++) {
    dir = path.join(dir, parts[i]);
    const shown = parts.slice(0, i + 1).join('/');
    const st = lstatOrNull(dir, shown);
    if (st === null) break;
    if (st.isSymbolicLink()) throw unsafe(shown, { kind: 'symlink', at: 'folder' });
    if (!st.isDirectory()) throw unsafe(shown, { kind: 'not-folder' });
  }
  const abs = path.join(root, ...parts);
  const st = lstatOrNull(abs, rel);
  if (st !== null) {
    if (st.isSymbolicLink()) throw unsafe(rel, { kind: 'symlink', at: 'file' });
    if (!st.isFile()) throw unsafe(rel, { kind: st.isDirectory() ? 'directory' : 'not-file' });
    if (st.nlink > 1 && !opts.allowHardLinks) throw unsafe(rel, { kind: 'hard-links', count: st.nlink });
  }
  return abs;
}

/**
 * The bytes of `rel` under `root`; null when it does not exist; TOO_LARGE when
 * it is over `cap` bytes (it is then not read: BB-032). Checked as safeTarget,
 * then read through one descriptor that follows no link and never blocks
 * (readRegularBytes). A file that cannot be read refuses CLI-019, naming it
 * (BB-024, D62c); one that stopped being a regular file refuses CLI-017.
 * Bytes, never decoded text (BB-050): a file forma reads to write back is
 * spliced by bytes, so no byte outside its own region goes through a lossy
 * decode.
 */
export function readSafeBytes(root: string, rel: string, cap: number = SAFE_READ_CAP): Buffer | null | typeof TOO_LARGE {
  const abs = safeTarget(root, rel);
  const read = readRegularBytes(abs, cap, constants.O_NOFOLLOW ?? 0);
  if (read.ok) return read.bytes;
  if (read.why === 'missing') return null;
  if (read.why === 'too-large') return TOO_LARGE;
  if (read.why === 'not-file') throw unsafe(rel, { kind: 'not-file' });
  throw cannotRead(rel);
}

/** One file of a staged write: its root-relative path and its whole new content (a string as UTF-8, or bytes as they are: BB-050). */
export interface SafeFile {
  rel: string;
  text: string | Uint8Array;
}

/**
 * Writes several files under `root` so that a refusal leaves every one of
 * them as it was (BB-035). Two phases:
 *
 * - Stage: for each file in order, the target is checked (CLI-017), its
 *   missing folders are made, and its new text is written to a temp file
 *   beside it (O_EXCL, the existing file's mode kept). Any failure here
 *   removes every temp file and every folder this call made, and refuses
 *   naming the target that failed (CLI-019 for a permission): nothing was
 *   half-written.
 * - Commit: only when every temp file exists, each is renamed over its
 *   target, in order. A rename that still fails (the folder changed in
 *   between) removes the temp files left, and its refusal lists the files
 *   already written, in the message and in `files`.
 *
 * Returns the paths written, in order.
 */
export function writeAllSafe(root: string, files: readonly SafeFile[]): string[] {
  const staged: Array<{ rel: string; abs: string; tmp: string }> = [];
  const madeDirs: string[] = [];
  const dropTemps = () => {
    for (const s of staged) rmSync(s.tmp, { force: true });
  };
  try {
    for (const { rel, text } of files) {
      const abs = safeTarget(root, rel);
      const dir = path.dirname(abs);
      // The folders mkdir is about to make, outermost first, so a failure can take them back.
      const missing: string[] = [];
      for (let at = dir; at !== root && at !== path.dirname(at) && lstatOrNull(at, rel) === null; at = path.dirname(at)) missing.unshift(at);
      try {
        mkdirSync(dir, { recursive: true });
      } catch (err) {
        // mkdir may have made the first of them before it failed.
        madeDirs.push(...missing);
        throw cannotWrite(rel, err);
      }
      madeDirs.push(...missing);
      // mkdir may have created directories; check the way again before writing.
      safeTarget(root, rel);
      const before = lstatOrNull(abs, rel);
      const tmp = path.join(dir, `.${path.basename(abs)}.forma-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
      try {
        writeFileSync(tmp, text, { flag: 'wx' });
        staged.push({ rel, abs, tmp });
        if (before !== null) chmodSync(tmp, before.mode & 0o7777);
      } catch (err) {
        rmSync(tmp, { force: true });
        throw cannotWrite(rel, err);
      }
    }
  } catch (err) {
    dropTemps();
    // Innermost first; a folder that was never made, or is not empty, stays.
    for (const dir of madeDirs.reverse()) {
      try {
        rmdirSync(dir);
      } catch {
        // Not there, or not ours alone.
      }
    }
    throw err;
  }
  const written: string[] = [];
  for (const s of staged) {
    try {
      renameSync(s.tmp, s.abs);
      written.push(s.rel);
    } catch (err) {
      dropTemps();
      const refused = cannotWrite(s.rel, err);
      if (!(refused instanceof CliRefusal) || written.length === 0) throw refused;
      // Past the point of "nothing was written": say exactly what was.
      throw new CliRefusal(refused.code, `${refused.message}; already written: ${written.join(', ')}`, refused.next, { ...(refused.detail ?? {}), files: written });
    }
  }
  return written;
}

/** readSafeBytes decoded as UTF-8, for a caller that only reads. Never write this text back (BB-050). */
export function readSafe(root: string, rel: string, cap: number = SAFE_READ_CAP): string | null | typeof TOO_LARGE {
  const bytes = readSafeBytes(root, rel, cap);
  return bytes === null || bytes === TOO_LARGE ? bytes : bytes.toString('utf8');
}

/**
 * Writes `text` (a string as UTF-8, or bytes as they are) to `rel` under `root`: checks the target (CLI-017), creates
 * missing directories, writes a temp file beside the target with O_EXCL, keeps
 * an existing file's mode, and renames it over the target. One file of
 * writeAllSafe.
 */
export function writeSafe(root: string, rel: string, text: string | Uint8Array): void {
  writeAllSafe(root, [{ rel, text }]);
}

/**
 * D61 (BB-006): a permission failure (EACCES, EPERM, EROFS) becomes CLI-019,
 * exit 3, naming the target and never the temp file; anything else is
 * rethrown as it was.
 */
function cannotWrite(rel: string, err: unknown): unknown {
  if (!isPermissionError(err)) return err;
  // The code's meaning already says "Permission denied": name only a read-only file system.
  const why = (err as NodeJS.ErrnoException).code === 'EROFS' ? ' (read-only file system)' : '';
  return new CliRefusal('CLI-019', `forma cannot write ${rel} or its folder${why}`);
}
