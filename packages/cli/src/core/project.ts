// Project discovery and path containment (plan §4, "Project modes").
//
// Stack mode: the nearest ancestor directory holding a Cargo.toml beside an
// admin/package.json; the npm packages live under admin/. TS-only mode: when no
// ancestor is a stack app, the nearest package.json that depends on
// @getforma/core; the npm packages live beside it. Neither: CLI-003.

import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliRefusal } from './codes.js';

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

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function dependsOnCore(packageJson: string): boolean {
  let pkg: unknown;
  try {
    pkg = JSON.parse(readFileSync(packageJson, 'utf8'));
  } catch {
    return false;
  }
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

function missingCwd(next: string[]): CliRefusal {
  return new CliRefusal('CLI-003', 'No Forma app found: the working folder no longer exists', next);
}

/** The real path of the working folder `cwd`; CLI-003 when it is gone. */
export function realWorkingDir(cwd: string, next: string[]): string {
  if (cwd === MISSING_CWD) throw missingCwd(next);
  try {
    return realpathSync.native(cwd);
  } catch {
    throw missingCwd(next);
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
