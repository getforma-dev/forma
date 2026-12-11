// The crates of an app (BB-144): the root's own and those inside the app root
// that a Cargo.toml names by path, a dependency or a workspace member, and so
// on from each of them. The Cargo.toml files are read (cargo.ts's readToml);
// cargo is not run. A crate outside the root is not the app's and is not read.

import { realpathSync } from 'node:fs';
import path from 'node:path';
import { CARGO_TOML_CAP, crateFolders, PATH_CRATES, readToml, type TomlTable, type TomlValue } from './cargo.js';
import { readRegular } from './project.js';
import { isInsideRel, projectPath } from './render.js';

export interface AppCrates {
  /** The folder of each crate (a real path), the root's own first. A workspace with no package of its own has no root crate. */
  dirs: string[];
  /** Their libraries' names, as a Rust path starts with them. */
  names: string[];
  /** What was not read, so that a crate may be missing from `dirs`: one short line each. */
  unread: string[];
}

/** The crates of the app at `root`, a real path. */
export function appCrates(root: string): AppCrates {
  const dirs: string[] = [];
  const names: string[] = [];
  const unread: string[] = [];
  const queue = [root];
  for (const dir of queue) {
    const file = path.join(dir, 'Cargo.toml');
    const shown = projectPath(file, { root });
    const read = readInside(root, file);
    // No Cargo.toml: no crate there (a target's source file). The app's own sources are read whatever its Cargo.toml is.
    if (read === 'missing') {
      if (dir === root) dirs.push(dir);
      continue;
    }
    const doc = read === 'unread' ? null : readToml(read.text);
    if (doc === null) {
      unread.push(`${shown} could not be read`);
      if (dir === root) dirs.push(dir);
      continue;
    }
    if (doc.package !== undefined || doc.workspace === undefined) dirs.push(dir);
    const name = libName(doc);
    if (name !== null) names.push(name);
    const notes: string[] = [];
    const named = crateFolders(dir, doc, notes);
    if (notes.length || named.length > PATH_CRATES) unread.push(`${shown} names crates that the scan does not follow`);
    for (const rel of named.slice(0, PATH_CRATES)) {
      const real = realInside(root, path.resolve(dir, rel));
      if (real === 'unread') unread.push(`${projectPath(path.resolve(dir, rel), { root })} could not be read`);
      else if (real !== null && !queue.includes(real)) {
        if (queue.length > PATH_CRATES) {
          unread.push(`more than ${PATH_CRATES} crates; ${projectPath(real, { root })} and later ones were not read`);
          return { dirs, names, unread };
        }
        queue.push(real);
      }
    }
  }
  return { dirs, names, unread };
}

/** The name of a crate's library in Rust: `[lib] name`, or the package's with its hyphens as underscores. */
function libName(doc: TomlTable): string | null {
  const nameIn = (table: TomlValue | undefined) => (typeof table === 'object' && table !== null && !Array.isArray(table) && typeof table.name === 'string' ? table.name : null);
  return nameIn(doc.lib) ?? nameIn(doc.package)?.replace(/-/g, '_') ?? null;
}

/** The real path of a folder a Cargo.toml names; null when there is none inside the root, 'unread' when that cannot be told. */
function realInside(root: string, folder: string): string | null | 'unread' {
  if (folder.includes('\0')) return null;
  try {
    const real = realpathSync.native(folder);
    return real === root || isInsideRel(path.relative(root, real)) ? real : null;
  } catch (err) {
    return isMissing(err) || !isInsideRel(path.relative(root, folder)) ? null : 'unread';
  }
}

/** The text of a Cargo.toml whose real path is inside the root. */
function readInside(root: string, file: string): { text: string } | 'missing' | 'unread' {
  try {
    const real = realpathSync.native(file);
    const read = isInsideRel(path.relative(root, real)) ? readRegular(real, CARGO_TOML_CAP) : null;
    return read?.ok ? { text: read.text } : 'unread';
  } catch (err) {
    return isMissing(err) ? 'missing' : 'unread';
  }
}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}
