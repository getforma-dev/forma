// The inputs of a verify run, for stale:true (plan §5 step 5; BB-063).
//
// An input is a file a step of the run reads, and it changed when its content
// did (its size and a hash of its bytes, as fileStamp compares the manifest):
// - the frontend build reads the files under the npm folder, outside
//   node_modules and the build's own output;
// - the cargo step reads Cargo.toml, Cargo.lock, build.rs, the cargo config
//   and the sources cargo's own record names: the dep-info of the root crate's
//   targets (target/debug/<name>.d lists every source and include file rustc
//   read). With no dep-info yet (a first build), the .rs files in the tree
//   stand in.
// A file a child of the run writes beside its sources (a log, a database in
// the app root) is not an input, and a file rewritten with the same bytes did
// not change. A build that writes new bytes into a file under the npm folder
// on every run stays stale, by name: verify cannot tell that from an edit made
// while it ran.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { cargoDebugDir, crateArtifacts, depInfoTarget } from './cargo.js';
import { CONFIG_FILE_CAP, readRegular, readRegularBytes } from './project.js';

/** What tells one content of an input from another. */
export interface InputStamp {
  size: number;
  hash: string;
  /** Set when only the dep-info names the file: nothing else would have found it before the dep-info did. */
  listed?: true;
}
export type InputSnapshot = Map<string, InputStamp>;

/** Which steps the run has, and so which files are its inputs. */
export interface InputSources {
  /** The npm folder (admin/ in a stack app, the root in a TypeScript-only one): the frontend build's inputs. */
  npmDir?: string;
  /** False when the run has no cargo step (verify build, a TypeScript-only app). */
  rust?: boolean;
  /** The environment cargo runs in, which says where its dep-info is; without it no dep-info is read. */
  env?: NodeJS.ProcessEnv;
}

/** Folders that hold no input wherever they are: installed packages and tool state. */
const NEVER = new Set(['node_modules', '.git', '.forma']);
const SNAPSHOT_CAP = 50_000;
/** The most of one input hashed; a larger file is told apart by its size and mtime. */
const HASH_CAP = 64 * 1024 * 1024;
/** The most of one dep-info file read (as cargo.ts reads it). */
const DEP_INFO_CAP = 16 * 1024 * 1024;
/** The files cargo reads in the app root besides the sources. */
const CARGO_FILES = ['Cargo.toml', 'Cargo.lock', 'build.rs', '.cargo/config.toml', '.cargo/config'];

const under = (dir: string, file: string): boolean => {
  const rel = path.relative(dir, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * The files a cargo dep-info text names after each target
 * (`<target>: <file> <file> ...`, a space in a path written "\ ").
 */
export function depInfoFiles(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#')) continue;
    const target = depInfoTarget(line);
    if (target === null) continue;
    const rest = line.slice(target.replace(/ /g, '\\ ').length + 1);
    for (const m of rest.match(/(?:\\ |\S)+/g) ?? []) out.push(m.replace(/\\ /g, ' '));
  }
  return out;
}

/**
 * What the dep-info of the root crate's targets names, with the folder cargo
 * writes to; `files` is null when there is no dep-info to read (no build yet,
 * a target folder that cannot be worked out, relative paths).
 */
function cargoRecord(root: string, env: NodeJS.ProcessEnv | undefined): { files: string[] | null; debugDir: string | null } {
  if (!env) return { files: null, debugDir: null };
  const debug = cargoDebugDir(root, env);
  if ('unknown' in debug) return { files: null, debugDir: null };
  let names: string[] = [];
  try {
    const toml = readRegular(path.join(root, 'Cargo.toml'), CONFIG_FILE_CAP);
    if (toml.ok) names = crateArtifacts(root, toml.text);
  } catch {
    // Not read: no names, so the .rs files stand in.
  }
  let files: string[] | null = null;
  for (const name of new Set(names)) {
    const read = readRegular(path.join(debug.dir, `${name}.d`), DEP_INFO_CAP);
    if (!read.ok) continue;
    const listed = depInfoFiles(read.text).filter((f) => path.isAbsolute(f));
    if (listed.length) (files ??= []).push(...listed);
  }
  return { files, debugDir: debug.dir };
}

/**
 * The stamp of every input as it is now. `skip` is what the run itself
 * writes (the build's output folder, its diagnostics JSON).
 */
export function snapshotInputs(root: string, skip: readonly string[] = [], sources: InputSources = {}): InputSnapshot {
  const out: InputSnapshot = new Map();
  const base = path.resolve(root);
  const record = sources.rust === false ? { files: null, debugDir: null } : cargoRecord(base, sources.env);
  // Written by the run, never read as a source: the output, cargo's target and verify's own files under target/.
  const written = [...skip.map((s) => path.resolve(s)), path.join(base, 'target'), ...(record.debugDir ? [record.debugDir] : [])];
  const add = (file: string, listed: boolean) => {
    if (out.size >= SNAPSHOT_CAP || out.has(file) || written.some((w) => under(w, file))) return;
    // The bounded read: a regular file only, so a FIFO at an input's name is never opened to block (BB-026).
    const read = readRegularBytes(file, HASH_CAP);
    let stamp: InputStamp;
    if (read.ok) stamp = { size: read.bytes.length, hash: createHash('sha256').update(read.bytes).digest('hex') };
    else if (read.why === 'too-large') {
      try {
        const s = statSync(file);
        stamp = { size: s.size, hash: `mtime ${s.mtimeMs}` };
      } catch {
        return;
      }
    } else return; // Gone or not a regular file: not stamped, so a file that was there before counts as changed.
    out.set(file, listed ? { ...stamp, listed: true } : stamp);
  };
  const walk = (dir: string, take: (file: string) => boolean, leave: readonly string[]) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (out.size >= SNAPSHOT_CAP) return;
      const p = path.join(dir, name);
      if (NEVER.has(name) || leave.includes(p) || written.some((w) => under(w, p))) continue;
      let isDir: boolean;
      try {
        isDir = statSync(p).isDirectory();
      } catch {
        continue;
      }
      if (isDir) walk(p, take, leave);
      else if (take(p)) add(p, false);
    }
  };
  const npmDir = sources.npmDir ? path.resolve(sources.npmDir) : null;
  if (npmDir) walk(npmDir, () => true, []);
  if (sources.rust !== false) {
    for (const rel of CARGO_FILES) add(path.join(base, ...rel.split('/')), false);
    // The .rs files stand in until a build has written the dep-info, and a
    // source made while verify ran is among them before the dep-info names it.
    walk(base, (file) => file.endsWith('.rs'), npmDir && npmDir !== base ? [npmDir] : []);
    // cargo names a file by the root's real path: under a root spelled through a link it is the same file.
    let real = base;
    try {
      real = realpathSync.native(base);
    } catch {
      // As spelled, then.
    }
    for (const listed of record.files ?? []) {
      const file = path.normalize(listed);
      add(real !== base && under(real, file) ? path.join(base, path.relative(real, file)) : file, true);
    }
  }
  return out;
}

/**
 * The inputs whose content differs between two snapshots, in name order: a
 * file that is new, gone or of another size or hash. A file only the dep-info
 * names counts when both snapshots hold it, or when it was deleted: one the
 * first build's dep-info brought in has no earlier stamp to compare.
 */
export function changedInputs(before: InputSnapshot, after: InputSnapshot): string[] {
  const changed: string[] = [];
  for (const [file, stamp] of after) {
    const was = before.get(file);
    if (!was ? !stamp.listed : was.size !== stamp.size || was.hash !== stamp.hash) changed.push(file);
  }
  for (const [file, stamp] of before) {
    if (!after.has(file) && (!stamp.listed || !existsSync(file))) changed.push(file);
  }
  return changed.sort();
}

export function inputsChanged(before: InputSnapshot, after: InputSnapshot): boolean {
  return changedInputs(before, after).length > 0;
}
