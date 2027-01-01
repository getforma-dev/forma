// Which checkout the units in a cargo target folder were compiled from (BB-278).
// cargo takes a unit that another checkout built for fresh when its files are
// newer than this checkout's sources: a target/ copied from a worktree, or one
// CARGO_TARGET_DIR for several. verify full may say done only of what was
// built from the sources here, so it asks each unit, and never assumes:
//
// - rustc's dep-info beside a unit names the folder that it was compiled into;
// - a library's metadata and a proc macro name the sources, a bin of rust-embed
//   its #[folder]: what is left where checkouts share the folder.
//
// Where these files are is cargo's own business and has changed, so what is not
// found is not proven: cargo names every unit it reuses (reusedUnits), and one
// that nothing here has shown to be from this checkout is built again.

import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { DEP_INFO_CAP, depInfoTarget, type PackageUnits, type ReusedUnit } from './cargo.js';
import { embedEvidence, embedFoldersOf, readBinary } from './cargo-binary.js';
import { readRegular } from './project.js';

export type UnitKind = 'lib' | 'bin' | 'script';

/** The kind of a target as cargo names it (`lib`, `proc-macro`, `cdylib`, `custom-build` ...). */
export function unitKind(kinds: readonly string[]): UnitKind {
  return kinds.includes('custom-build') ? 'script' : kinds.includes('bin') ? 'bin' : 'lib';
}

/** The most bytes looked back from a crate's folder for the start of the path that holds it. */
const PATH_BYTES = 4096;

/** Whether `bytes` hold a path in the folder `dir` that is in none of `besides` (folders of other crates, the target folder). */
function holdsPathIn(bytes: Buffer, dir: string, besides: readonly string[]): boolean {
  const prefix = Buffer.from(dir + path.sep);
  const others = besides.map((other) => Buffer.from(other + path.sep));
  for (let at = bytes.indexOf(prefix); at !== -1; at = bytes.indexOf(prefix, at + 1)) {
    if (!others.some((other) => bytes.subarray(at, at + other.length).equals(other))) return true;
  }
  return false;
}

/** The workspace folder of another checkout, there now, from which `bytes` name a source of the crate in `rel` ('' for the root's own); null when they name none. */
function otherWorkspace(bytes: Buffer, rel: string, here: string): string | null {
  const tail = Buffer.from(`${path.sep}${rel === '' ? '' : rel + path.sep}src${path.sep}`);
  for (let at = bytes.indexOf(tail); at !== -1; at = bytes.indexOf(tail, at + 1)) {
    let from = at;
    while (from > 0 && at - from < PATH_BYTES && bytes[from - 1] >= 0x20) from--;
    const text = bytes.subarray(from, at).toString('utf8');
    // The path starts somewhere in the run of text before it: a length or another text can stand there too.
    for (const start of text.matchAll(/[A-Za-z]:\\|\//g)) {
      const dir = text.slice(start.index);
      if (!path.isAbsolute(dir)) continue;
      try {
        const real = realpathSync.native(dir);
        if (real !== here && statSync(path.join(real, rel, 'Cargo.toml')).isFile()) return real;
      } catch {
        // No folder of that name.
      }
    }
  }
  return null;
}

/** One unit in a debug folder, by its dep-info file. `pkg` is null where only the target's name says whose it is. */
interface Unit {
  info: string;
  /** The debug folder it is in. */
  debugDir: string;
  pkg: string | null;
  /** The name of its target as Rust writes it; null for a build script. */
  target: string | null;
}

const HASHED = /^(.+)-[0-9a-f]{1,64}$/;

function list(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * The units in a debug folder, in both layouts of cargo:
 * `deps/<target>-<hash>.d` with `build/<package>-<hash>/build_script_*.d`, and
 * `build/<package>/<hash>/out/<target>[-<hash>].d`.
 */
function unitsIn(debugDir: string): Unit[] {
  const units: Unit[] = [];
  const infos = (dir: string) => list(dir).filter((f) => f.endsWith('.d'));
  for (const f of infos(path.join(debugDir, 'deps'))) {
    const target = HASHED.exec(f.slice(0, -2))?.[1];
    if (target) units.push({ info: path.join(debugDir, 'deps', f), debugDir, pkg: null, target });
  }
  for (const folder of list(path.join(debugDir, 'build'))) {
    const at = path.join(debugDir, 'build', folder);
    const pkg = HASHED.exec(folder)?.[1];
    if (pkg) for (const f of infos(at)) if (f.startsWith('build_script_')) units.push({ info: path.join(at, f), debugDir, pkg, target: null });
    for (const hash of list(at)) {
      if (!/^[0-9a-f]{1,64}$/.test(hash)) continue;
      for (const f of infos(path.join(at, hash, 'out'))) {
        const name = f.slice(0, -2);
        units.push({ info: path.join(at, hash, 'out', f), debugDir, pkg: folder, target: name.startsWith('build_script_') ? null : (HASHED.exec(name)?.[1] ?? name) });
      }
    }
  }
  return units;
}

/** The library's file beside a dep-info file, the smallest that holds its metadata first, else its executable; null when neither is there. */
function artifactOf(info: string): { file: string; lib: boolean } | null {
  const dir = path.dirname(info);
  const base = path.basename(info, '.d');
  for (const name of [`lib${base}.rmeta`, `lib${base}.rlib`, `lib${base}.dylib`, `lib${base}.so`, `${base}.dll`]) if (existsSync(path.join(dir, name))) return { file: path.join(dir, name), lib: true };
  for (const name of [base, `${base}.exe`]) if (existsSync(path.join(dir, name))) return { file: path.join(dir, name), lib: false };
  return null;
}

/** `elsewhere`: a unit of the package is not shown to be from here, `scriptOnly` where that is a build script alone; `origin` is the name of the folder it is from, where it says. `shown`: the kinds of which every unit is. */
export interface PackageOrigin {
  elsewhere: boolean;
  scriptOnly: boolean;
  origin: string | null;
  shown: ReadonlySet<UnitKind>;
}

export interface UnitOrigins {
  of(pkg: PackageUnits): PackageOrigin;
  /** Whether a unit that cargo reused is shown to be from here: by what `of` found, or by the files that cargo names. */
  proven(unit: ReusedUnit): boolean;
}

/** The name of the app folder that a debug folder is of: target/debug's grandparent. */
export const targetOwner = (debugDir: string): string => path.basename(path.dirname(path.dirname(debugDir)));

/**
 * Reads the units in `debugDirs` (real paths) for the packages of the
 * workspace at `workspace` (a real path). In a `shared` folder, one outside
 * the workspace, the dep-info of every checkout names that folder, so there
 * each unit has to name this checkout itself.
 */
export function unitOrigins(debugDirs: readonly string[], workspace: string, packages: readonly PackageUnits[], shared: boolean): UnitOrigins {
  const units = debugDirs.flatMap(unitsIn);
  const rust = (name: string) => name.replace(/-/g, '_');
  const targetDirs = debugDirs.map((dir) => path.dirname(dir));
  const holdsHere = (bytes: Buffer, dir: string): boolean =>
    holdsPathIn(bytes, dir, [...targetDirs, ...packages.map((p) => p.dir).filter((other) => other !== dir && other.startsWith(dir + path.sep))]);

  /** Null when the unit is shown to be from here; else the name of the folder it is from, or '' where it does not say. */
  const judge = (unit: Unit, pkg: PackageUnits, artifact: ReturnType<typeof artifactOf>): string | null => {
    const read = readRegular(unit.info, DEP_INFO_CAP);
    const target = read.ok ? depInfoTarget(read.text) : null;
    const into = target !== null && path.isAbsolute(target) ? path.dirname(target) : null;
    if (into !== null) {
      let same = false;
      try {
        same = path.relative(realpathSync.native(into), realpathSync.native(path.dirname(unit.info))) === '';
      } catch {
        // The folder it was built in is gone: its own spelling stands.
      }
      if (!same) {
        const below = path.sep + path.relative(unit.debugDir, path.dirname(unit.info));
        return targetOwner(into.endsWith(below) ? into.slice(0, -below.length) : into);
      }
      if (!shared && !artifact?.lib) return null;
    }
    const bytes = artifact ? readBinary(artifact.file) : null;
    if (bytes?.ok && holdsHere(bytes.bytes, pkg.dir)) return null;
    // A bin holds the paths of what it links too, so of its paths only that of its #[folder] says whose it is.
    let other: string | null = null;
    const rel = path.relative(workspace, pkg.dir);
    if (bytes?.ok && !rel.startsWith('..')) {
      if (artifact?.lib) other = otherWorkspace(bytes.bytes, rel, workspace);
      else {
        const evidence = embedEvidence(bytes.bytes, embedFoldersOf([pkg.dir]), { own: packages.map((p) => p.dir) });
        if (evidence.kind === 'elsewhere') other = evidence.otherCrate;
      }
    }
    if (other !== null) return path.basename(other);
    // In the workspace's own folder the dep-info has said it already, where the library does not (remapped paths).
    return into !== null && !shared ? null : '';
  };

  const known = new Map<string, PackageOrigin>();
  const of = (pkg: PackageUnits): PackageOrigin => {
    const before = known.get(pkg.dir);
    if (before) return before;
    const lib = pkg.lib === null ? null : rust(pkg.lib);
    const targets = new Set([...(lib === null ? [] : [lib]), ...pkg.bins.map(rust)]);
    const shown = new Set<UnitKind>();
    const not = new Set<UnitKind>();
    let origin: string | null = null;
    for (const unit of units) {
      if (unit.pkg !== null && unit.pkg !== pkg.name) continue;
      if (unit.target !== null && !targets.has(rust(unit.target))) continue;
      // cargo builds none of a crate that has no build script now, and cargo clean -p leaves what an earlier one left (BB-293).
      if (unit.target === null && pkg.script === false) continue;
      const artifact = artifactOf(unit.info);
      // cargo compiles a unit whose files are gone; its dep-info alone can still say where the folder was filled.
      if (artifact === null && shared) continue;
      const kind = unit.target === null ? 'script' : artifact ? (artifact.lib ? 'lib' : 'bin') : rust(unit.target) === lib ? 'lib' : 'bin';
      const from = judge(unit, pkg, artifact);
      if (from === null) shown.add(kind);
      else {
        not.add(kind);
        origin ??= from === '' ? null : from;
      }
    }
    for (const kind of not) shown.delete(kind);
    const result = { elsewhere: not.size > 0, scriptOnly: not.size === 1 && not.has('script'), origin, shown };
    known.set(pkg.dir, result);
    return result;
  };

  return {
    of,
    proven({ manifest, kind, files }) {
      let dir = path.dirname(manifest);
      try {
        dir = realpathSync.native(dir);
      } catch {
        // As cargo spells it.
      }
      // Outside the workspace's folder cargo has the crate's whole path in the name of its units (D68a).
      if (path.relative(workspace, dir).split(path.sep)[0] === '..' || path.isAbsolute(path.relative(workspace, dir))) return true;
      const pkg = packages.find((p) => p.dir === dir);
      if (pkg && of(pkg).shown.has(kind)) return true;
      if (pkg && of(pkg).elsewhere) return false;
      return files.some((file) => {
        const read = readBinary(file);
        return read.ok && holdsHere(read.bytes, dir);
      });
    },
  };
}
