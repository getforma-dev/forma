// Writes inside an app root that never follow a link (plan §10, Controls):
// every directory on the way to a target and the target itself are checked
// with lstat, a symlink anywhere or a target with more than one hard link is
// refused with CLI-017, and a write is a temp file in the same directory plus
// a rename, which replaces the directory entry and never writes through it.

import { chmodSync, constants, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { CliRefusal, isPermissionError } from './codes.js';
import { readRegular } from './project.js';
import { SOURCE_FILE_CAP } from './source-guard.js';

/**
 * The most of one file of its own the CLI reads back before it merges into it
 * (AGENTS.md, CLAUDE.md, a client config, a skill copy): 4 MiB, far above any
 * real one (BB-032).
 */
export const SAFE_READ_CAP = SOURCE_FILE_CAP;

/** readSafe's answer for a file over the cap: it exists and was not read. */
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

function unsafe(rel: string, why: string): CliRefusal {
  return new CliRefusal('CLI-017', `${rel} ${why}; forma writes no file through a link`, [
    `Check ${rel}: replace the link with a plain file or directory, then re-run`,
  ]);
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
    if (st.isSymbolicLink()) throw unsafe(shown, 'is a symlink');
    if (!st.isDirectory()) throw unsafe(shown, 'is not a directory');
  }
  const abs = path.join(root, ...parts);
  const st = lstatOrNull(abs, rel);
  if (st !== null) {
    if (st.isSymbolicLink()) throw unsafe(rel, 'is a symlink');
    if (!st.isFile()) throw unsafe(rel, 'is not a regular file');
    if (st.nlink > 1 && !opts.allowHardLinks) throw unsafe(rel, `has ${st.nlink} hard links`);
  }
  return abs;
}

/**
 * The text of `rel` under `root`; null when it does not exist; TOO_LARGE when
 * it is over `cap` bytes (it is then not read: BB-032). Checked as safeTarget,
 * then read through one descriptor that follows no link and never blocks
 * (readRegular). A file that cannot be read refuses CLI-019, naming it
 * (BB-024, D62c); one that stopped being a regular file refuses CLI-017.
 */
export function readSafe(root: string, rel: string, cap: number = SAFE_READ_CAP): string | null | typeof TOO_LARGE {
  const abs = safeTarget(root, rel);
  const read = readRegular(abs, cap, constants.O_NOFOLLOW ?? 0);
  if (read.ok) return read.text;
  if (read.why === 'missing') return null;
  if (read.why === 'too-large') return TOO_LARGE;
  if (read.why === 'not-file') throw unsafe(rel, 'is not a regular file');
  throw cannotRead(rel);
}

/**
 * Writes `text` to `rel` under `root`: checks the target (CLI-017), creates
 * missing directories, writes a temp file beside the target with O_EXCL, keeps
 * an existing file's mode, and renames it over the target.
 */
export function writeSafe(root: string, rel: string, text: string): void {
  const abs = safeTarget(root, rel);
  const dir = path.dirname(abs);
  try {
    mkdirSync(dir, { recursive: true });
  } catch (err) {
    throw cannotWrite(rel, err);
  }
  // mkdir may have created directories; check the way again before writing.
  safeTarget(root, rel);
  const before = lstatOrNull(abs, rel);
  const tmp = path.join(dir, `.${path.basename(abs)}.forma-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
  try {
    writeFileSync(tmp, text, { flag: 'wx' });
    if (before !== null) chmodSync(tmp, before.mode & 0o7777);
    renameSync(tmp, abs);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw cannotWrite(rel, err);
  }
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
