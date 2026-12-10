// Project discovery and path containment (plan §4, "Project modes").
//
// Stack mode: the nearest ancestor directory holding a Cargo.toml beside an
// admin/package.json; the npm packages live under admin/. TS-only mode: when no
// ancestor is a stack app, the nearest package.json that depends on
// @getforma/core; the npm packages live beside it. Neither: CLI-003.

import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliRefusal } from './codes.js';
import { parseJson } from './json.js';

export type ProjectMode = 'stack' | 'ts-only';

export interface Project {
  /** Real path of the app root: the stack directory, or the TS-only package directory. */
  root: string;
  mode: ProjectMode;
  /** Real path of the directory whose node_modules holds the Forma packages. */
  npmDir: string;
}

/** The line that starts a new app; step 3.3 switches it to `forma new`. */
export const CREATE_APP_LINE = 'npx -y @getforma/create-app@3.2.0 <name> --template minimal';

/**
 * The next line for a command that needs a Forma Stack app and found a
 * TS-only package (BB-057): `npm ci`, CLI-003's default, cannot clear that.
 */
export const STACK_APP_LINE = `cd to a Forma Stack app root (Cargo.toml beside admin/package.json), or create one: ${CREATE_APP_LINE}`;

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function dependsOnCore(packageJson: string): boolean {
  const read = readJsonFile(packageJson);
  if (!read.ok) return false;
  const pkg = read.value;
  if (pkg === null || typeof pkg !== 'object') return false;
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const deps = (pkg as Record<string, unknown>)[field];
    if (deps !== null && typeof deps === 'object' && Object.hasOwn(deps, '@getforma/core')) return true;
  }
  return false;
}

function ancestors(start: string): string[] {
  const out: string[] = [];
  let dir = start;
  for (;;) {
    out.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) return out;
    dir = parent;
  }
}

/**
 * Stands in for the working directory when process.cwd() fails because the
 * folder was deleted (BB-001). findProject and realWorkingDir refuse it with
 * CLI-003, so commands that need no folder (--version, docs, explain) answer.
 */
export const MISSING_CWD = '\0forma:working-folder-missing';

/** process.cwd(), or MISSING_CWD when the working folder no longer exists. */
export function currentDir(): string {
  try {
    return process.cwd();
  } catch {
    return MISSING_CWD;
  }
}

function missingCwd(next: string[], message = 'No Forma app found: the working folder no longer exists'): CliRefusal {
  return new CliRefusal('CLI-003', message, next);
}

/**
 * The real path of the working folder `cwd`; CLI-003 when it is gone.
 * `message` is for a command that needs the folder but no app in it (forma
 * new): it says what the command wanted there.
 */
export function realWorkingDir(cwd: string, next: string[], message?: string): string {
  if (cwd === MISSING_CWD) throw missingCwd(next, message);
  try {
    return realpathSync.native(cwd);
  } catch {
    throw missingCwd(next, message);
  }
}

/** Finds the app that contains `cwd`, or refuses with CLI-003. */
export function findProject(cwd: string): Project {
  if (cwd === MISSING_CWD) throw missingCwd([CREATE_APP_LINE]);
  let start: string;
  try {
    start = realpathSync.native(cwd);
  } catch {
    throw new CliRefusal('CLI-003', `No Forma app found: ${cwd} does not exist`, [CREATE_APP_LINE]);
  }
  const chain = ancestors(start);
  for (const dir of chain) {
    if (isFile(path.join(dir, 'Cargo.toml')) && isFile(path.join(dir, 'admin', 'package.json'))) {
      return { root: dir, mode: 'stack', npmDir: path.join(dir, 'admin') };
    }
  }
  for (const dir of chain) {
    const pkg = path.join(dir, 'package.json');
    if (isFile(pkg) && dependsOnCore(pkg)) return { root: dir, mode: 'ts-only', npmDir: dir };
  }
  throw new CliRefusal(
    'CLI-003',
    'No Forma app found here: no Cargo.toml beside admin/package.json, and no package.json that depends on @getforma/core',
    [CREATE_APP_LINE],
  );
}

/**
 * Real path of `target` relative to the real directory `base`, resolving one
 * segment at a time as the operating system would: every existing prefix goes
 * through realpathSync.native before the next segment (so `link/..` is the
 * parent of the link's target, not `base`), and segments below a missing
 * directory are joined as written (nothing there can be a link).
 */
function realpathAllowMissing(base: string, target: string): string {
  let current: string;
  let rest: string;
  if (path.isAbsolute(target)) {
    const { root } = path.parse(target);
    current = realpathSync.native(root);
    rest = target.slice(root.length);
  } else {
    current = base;
    rest = target;
  }
  for (const segment of rest.split(/[\\/]+/)) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      current = path.dirname(current);
      continue;
    }
    const next = path.join(current, segment);
    if (!entryExists(next)) {
      current = next;
      continue;
    }
    try {
      current = realpathSync.native(next);
    } catch {
      // A link whose target is missing: where a write would land is not provable.
      throw new CliRefusal('CLI-002', `Path goes through a dangling link: ${target}`, []);
    }
  }
  return current;
}

function entryExists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves `target` (relative to `root` unless absolute) and returns its real
 * path if it lies inside `root`; otherwise refuses with CLI-002. Both sides go
 * through realpathSync.native, so a symlink or junction that points out of the
 * root is refused.
 */
export function containedPath(root: string, target: string): string {
  const realRoot = realpathSync.native(root);
  const real = realpathAllowMissing(realRoot, target);
  const rel = path.relative(realRoot, real);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new CliRefusal('CLI-002', `Path is outside the app root: ${target}`, []);
  }
  return real;
}

/** Why a bounded read returned no text (BB-002). */
export type NotRead = 'missing' | 'outside' | 'not-file' | 'too-large' | 'unreadable';

export type BoundedRead = { ok: true; text: string } | { ok: false; why: NotRead };

// O_NONBLOCK makes opening a FIFO return at once instead of waiting for a
// writer; Windows has no such flag and no FIFOs to open.
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

/**
 * The UTF-8 text of `file` when it is a regular file of at most `cap` bytes.
 * The file is opened once and checked through its descriptor, so a FIFO, a
 * device or a file that grows past the cap is never read whole and never
 * blocks. No containment: see readContained.
 */
export function readRegular(file: string, cap: number): BoundedRead {
  let fd: number;
  try {
    fd = openSync(file, OPEN_FLAGS);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: false, why: 'missing' };
    // ENXIO: a socket; anything else (EACCES, ELOOP) is unreadable.
    return { ok: false, why: code === 'ENXIO' ? 'not-file' : 'unreadable' };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { ok: false, why: 'not-file' };
    if (st.size > cap) return { ok: false, why: 'too-large' };
    // Sized from the file, not the cap (a 16 MiB cap would otherwise cost
    // 16 MiB for a 2 KiB Cargo.lock); one byte over, so a full read ends on
    // n === 0. A file that grew after the fstat gets more room, never past
    // the cap.
    let buf = Buffer.alloc(st.size + 1);
    let got = 0;
    for (;;) {
      if (got === buf.length) {
        const bigger = Buffer.alloc(Math.min(cap + 1, Math.max(buf.length * 2, 4096)));
        buf.copy(bigger, 0, 0, got);
        buf = bigger;
      }
      const n = readSync(fd, buf, got, buf.length - got, null);
      if (n === 0) break;
      got += n;
      if (got > cap) return { ok: false, why: 'too-large' };
    }
    return { ok: true, text: buf.toString('utf8', 0, got) };
  } catch {
    return { ok: false, why: 'unreadable' };
  } finally {
    closeSync(fd);
  }
}

/**
 * readRegular for a file the CLI reads on its own account (build.ts,
 * Cargo.lock): its real path must lie inside `root` (plan §4), else 'outside'.
 */
export function readContained(root: string, file: string, cap: number): BoundedRead {
  let real: string;
  try {
    real = containedPath(root, file);
  } catch (err) {
    if (err instanceof CliRefusal) return { ok: false, why: 'outside' };
    throw err;
  }
  return readRegular(real, cap);
}

/**
 * The most of a JSON or config file the CLI reads on its own account
 * (BB-026): a package.json, Cargo.toml. npm's own are a few KB.
 */
export const CONFIG_FILE_CAP = 4 * 1024 * 1024;

export type JsonRead = { ok: true; value: unknown } | { ok: false; why: NotRead | 'not-json'; error?: string };

/**
 * The parsed JSON of `file` (a leading BOM dropped, as parseJson does), read
 * through readRegular: only when it is a regular file of at most `cap` bytes.
 * Every JSON file the CLI reads under the app or its node_modules comes
 * through here (BB-026), so a FIFO, a device or a huge file at a package.json
 * is "not read" with a reason, never a hang. No containment: see readContained.
 */
export function readJsonFile(file: string, cap: number = CONFIG_FILE_CAP): JsonRead {
  const read = readRegular(file, cap);
  if (!read.ok) return read;
  try {
    return { ok: true, value: parseJson(read.text) };
  } catch (err) {
    return { ok: false, why: 'not-json', error: err instanceof Error ? err.message.split('\n')[0] : 'it is not JSON' };
  }
}

const NOT_READ_REASON: Record<Exclude<NotRead, 'missing'>, string> = {
  outside: 'its real path is outside the app root',
  'not-file': 'it is not a regular file',
  'too-large': 'it is larger than the CLI reads',
  unreadable: 'it could not be read',
};

/** Why a file that exists was not read, as the end of a sentence: `it is not a regular file`. */
export function notReadReason(why: Exclude<NotRead, 'missing'>): string {
  return NOT_READ_REASON[why];
}

/** The info line for a file the CLI did not read: `<label> was not read: <why>`. */
export function notReadInfo(label: string, why: Exclude<NotRead, 'missing'>): string {
  return `${label} was not read: ${NOT_READ_REASON[why]}`;
}

/**
 * The info line for an app whose own package.json (admin/package.json in a
 * stack app) is there and is not a JSON object the CLI can read (BB-059), or
 * null: `admin/package.json was not read: it is not valid JSON`.
 */
export function appPackageInfo(project: Project): string | null {
  const label = project.mode === 'stack' ? 'admin/package.json' : 'package.json';
  const read = readJsonFile(path.join(project.npmDir, 'package.json'));
  if (!read.ok) {
    if (read.why === 'missing') return null;
    return read.why === 'not-json' ? `${label} was not read: it is not valid JSON` : notReadInfo(label, read.why);
  }
  const isObject = read.value !== null && typeof read.value === 'object' && !Array.isArray(read.value);
  return isObject ? null : `${label} was not read: it is not a JSON object`;
}

/** True when `file` exists and is not a regular file (a FIFO, device, socket or directory). Never opens it. */
export function existsNotRegular(file: string): boolean {
  try {
    return !statSync(file).isFile();
  } catch {
    return false;
  }
}
