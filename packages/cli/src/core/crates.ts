// The crates of an app (BB-144): the root's own and those inside the app root
// that a Cargo.toml names by path, a dependency or a workspace member, and so
// on from each of them. The Cargo.toml files are read (cargo.ts's readToml);
// cargo is not run. A crate outside the root is not read, and `unread` says so (D74(d)).

import { realpathSync } from 'node:fs';
import path from 'node:path';
import { CARGO_TOML_CAP, crateFolders, PATH_CRATES, readToml, type TomlTable, type TomlValue } from './cargo.js';
import { readRegular } from './project.js';
import { isInsideRel, projectPath } from './render.js';

export interface AppCrate {
  /** Its folder, a real path. */
  dir: string;
  /** Its library's file where Cargo.toml gives one (`[lib] path`); null: src/lib.rs, if there is one. */
  lib: string | null;
  /** Its library's names, as a Rust path starts with them: its own, and the one a dependency gives it. */
  names: string[];
}

export interface AppCrates {
  /** The root's own first. A workspace with no package of its own has no root crate. */
  crates: AppCrate[];
  /** What was not read, so that a crate may be missing from `crates`: one short line each. */
  unread: string[];
  /** Whether a Cargo.toml that was read leads to a crate that is not in `crates`: one outside the root, or one that the scan does not follow. */
  more: boolean;
}

/** The crates of the app at `root`, a real path. */
export function appCrates(root: string): AppCrates {
  const crates: AppCrate[] = [];
  const renamed: Array<[string, string]> = [];
  const unread: string[] = [];
  let outside = false;
  let more = false;
  const queue = [root];
  for (const dir of queue) {
    const file = path.join(dir, 'Cargo.toml');
    const shown = projectPath(file, { root });
    const read = readInside(root, file);
    // No Cargo.toml: no crate there (a target's source file). The app's own sources are read whatever its Cargo.toml is.
    if (read === 'missing') {
      if (dir === root) crates.push({ dir, lib: null, names: [] });
      continue;
    }
    const doc = read === 'unread' ? null : readToml(read.text);
    if (doc === null) {
      unread.push(`${shown} could not be read`);
      if (dir === root) crates.push({ dir, lib: null, names: [] });
      continue;
    }
    if (doc.package !== undefined || doc.workspace === undefined) {
      const lib = textIn(doc.lib, 'path');
      const name = textIn(doc.lib, 'name') ?? textIn(doc.package, 'name');
      crates.push({ dir, lib: lib === null ? null : path.resolve(dir, lib), names: name === null ? [] : [rustName(name)] });
    }
    for (const [name, rel] of renamedCrates(doc).slice(0, PATH_CRATES)) renamed.push([rustName(name), path.resolve(dir, rel)]);
    const notes: string[] = [];
    const named = crateFolders(dir, doc, notes);
    if (notes.length || named.length > PATH_CRATES) {
      unread.push(`${shown} names crates that the scan does not follow`);
      more = true;
    }
    for (const rel of named.slice(0, PATH_CRATES)) {
      const real = realInside(root, path.resolve(dir, rel));
      more ||= real === 'unread' || real === 'outside';
      if (real === 'unread') unread.push(`${projectPath(path.resolve(dir, rel), { root })} could not be read`);
      else if (real === 'outside') {
        if (!outside) unread.push('a crate outside the app was not read');
        outside = true;
      } else if (real !== null && !queue.includes(real)) {
        if (queue.length > PATH_CRATES) {
          unread.push(`more than ${PATH_CRATES} crates; ${projectPath(real, { root })} and later ones were not read`);
          return { crates, unread, more: true };
        }
        queue.push(real);
      }
    }
  }
  for (const [name, folder] of renamed) {
    const real = realInside(root, folder);
    crates.find((c) => c.dir === real)?.names.push(name);
  }
  return { crates, unread, more };
}

/** Whether the package of the app at `root` depends on `crate`, under any name; null when its Cargo.toml was not read. */
export function dependsOn(root: string, crate: string): boolean | null {
  const read = readInside(root, path.join(root, 'Cargo.toml'));
  const doc = typeof read === 'string' ? null : readToml(read.text);
  if (doc === null) return null;
  const dependencies = [doc, ...Object.values(tableOf(doc.target))].flatMap((table) => Object.entries(tableOf(tableOf(table).dependencies)));
  return dependencies.some(([name, dependency]) => (textIn(dependency, 'package') ?? name) === crate);
}

const tableOf = (v: TomlValue | undefined): TomlTable => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {});

/** The text at `key` of a value that is a table; null when there is none. */
function textIn(table: TomlValue | undefined, key: string): string | null {
  const v = tableOf(table)[key];
  return typeof v === 'string' ? v : null;
}

/** A package's name as Rust writes it. */
const rustName = (name: string) => name.replace(/-/g, '_');

/** The name and the folder of each path dependency that Cargo.toml renames (`models = { path = "..", package = "my-models" }`). */
function renamedCrates(doc: TomlTable): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const table of [doc, doc.workspace, ...Object.values(tableOf(doc.target))].map(tableOf)) {
    for (const key of ['dependencies', 'dev-dependencies', 'build-dependencies']) {
      for (const [name, dependency] of Object.entries(tableOf(table[key]))) {
        const rel = textIn(dependency, 'path');
        if (rel !== null && textIn(dependency, 'package') !== null) out.push([name, rel]);
      }
    }
  }
  return out;
}

/** The real path of a folder a Cargo.toml names; null when nothing is there, 'outside' when it is outside the root, 'unread' when that cannot be told or a folder inside leads outside. */
function realInside(root: string, folder: string): string | null | 'unread' | 'outside' {
  if (folder.includes('\0')) return null;
  const inside = (file: string) => file === root || isInsideRel(path.relative(root, file));
  try {
    const real = realpathSync.native(folder);
    if (inside(real)) return real;
  } catch (err) {
    if (isMissing(err)) return null;
  }
  return inside(folder) ? 'unread' : 'outside';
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
