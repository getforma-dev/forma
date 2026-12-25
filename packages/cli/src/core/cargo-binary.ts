// What cargo and the binary themselves say about the app binary `forma verify
// full` is about to run (D68a, BB-060 and BB-061). The evidence is never a
// side file or a hand-read config:
//
// - which packages and bins the build has, and which bin is the app's, is
//   cargo's own answer, `cargo metadata --no-deps` (parseMetadata, chooseBin);
// - where the binary was built is in the binary's own bytes (embedEvidence): a
//   debug build of rust-embed holds the absolute path of each
//   `#[folder = "..."]` (the folder of the crate's Cargo.toml, as cargo saw
//   it, joined with the attribute's text), and reads that folder when it runs.
//
// Three answers, never two: the binary holds this folder's path (built here);
// it holds the same folder of ANOTHER checkout of the crate (built there:
// the server would serve that folder's files); or it holds no such path
// (rust-embed's debug-embed feature or a release-style build compiles the
// files in), which says nothing and must never be read as "another folder".

import { closeSync, fstatSync, openSync, readdirSync, readSync, realpathSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { readRegular } from './project.js';
import { parseJson } from './json.js';
import { embedFoldersIn, RUST_FILE_CAP, RUST_FILES_CAP } from './rust-scan.js';

// ── cargo metadata ──────────────────────────────────────────────────────────

/**
 * `--no-deps`: the workspace's own packages, which needs no Cargo.lock and
 * writes none; `--offline`: never the network. About 40 ms.
 */
export const METADATA_ARGS: readonly string[] = Object.freeze(['metadata', '--no-deps', '--format-version', '1', '--locked', '--offline']);

export interface CargoPackage {
  name: string;
  /** cargo's package id. */
  id: string;
  /** The absolute path of its Cargo.toml. */
  manifest: string;
  /** `default-run` of its [package], or null. */
  defaultRun: string | null;
  /** The names of its bin targets, in cargo's order. */
  bins: string[];
  /** The name of its library, where it has one (BB-278). */
  lib?: string;
}

export interface CargoMeta {
  /** The packages of the workspace (with --no-deps, its members). */
  packages: CargoPackage[];
  /** The ids `cargo build` builds in the workspace root; null when cargo does not say (before 1.71). */
  defaultMembers: string[] | null;
  /** The folder cargo names a source from (BB-148). */
  workspaceRoot?: string;
  /** Cargo's active target folder, distinct from build_directory (BB-231). */
  targetDirectory?: string;
  /** The folders cargo writes: its target folder and its build folder (BB-150). */
  writes?: string[];
}

/** The most packages and bins of one answer read. */
const META_PACKAGES = 1024;
const META_BINS = 4096;
/** What cargo calls the target of a package's library: `lib`, or its crate types. */
const LIB_KINDS: ReadonlySet<unknown> = new Set(['lib', 'rlib', 'dylib', 'cdylib', 'staticlib', 'proc-macro']);

/** Reads the stdout of `cargo metadata --format-version 1`; null when it is not that. */
export function parseMetadata(stdout: string): CargoMeta | null {
  let doc: unknown;
  try {
    doc = parseJson(stdout);
  } catch {
    return null;
  }
  if (doc === null || typeof doc !== 'object') return null;
  const raw = doc as { packages?: unknown; workspace_default_members?: unknown; workspace_root?: unknown; target_directory?: unknown; build_directory?: unknown };
  if (!Array.isArray(raw.packages)) return null;
  const packages: CargoPackage[] = [];
  for (const p of raw.packages.slice(0, META_PACKAGES)) {
    if (p === null || typeof p !== 'object') continue;
    const pkg = p as { name?: unknown; id?: unknown; manifest_path?: unknown; default_run?: unknown; targets?: unknown };
    if (typeof pkg.name !== 'string' || typeof pkg.manifest_path !== 'string') continue;
    const bins: string[] = [];
    let lib: string | undefined;
    for (const t of Array.isArray(pkg.targets) ? pkg.targets.slice(0, META_BINS) : []) {
      const target = t as { name?: unknown; kind?: unknown } | null;
      if (!target || typeof target.name !== 'string' || !Array.isArray(target.kind)) continue;
      if (target.kind.includes('bin')) bins.push(target.name);
      else if (target.kind.some((kind) => LIB_KINDS.has(kind))) lib = target.name;
    }
    packages.push({
      name: pkg.name,
      id: typeof pkg.id === 'string' ? pkg.id : '',
      manifest: pkg.manifest_path,
      defaultRun: typeof pkg.default_run === 'string' && pkg.default_run !== '' ? pkg.default_run : null,
      bins,
      ...(lib !== undefined ? { lib } : {}),
    });
  }
  const members = Array.isArray(raw.workspace_default_members) ? raw.workspace_default_members.filter((m): m is string => typeof m === 'string') : null;
  const writes = [raw.target_directory, raw.build_directory].filter((dir): dir is string => typeof dir === 'string');
  return {
    packages, defaultMembers: members, writes,
    ...(typeof raw.workspace_root === 'string' ? { workspaceRoot: raw.workspace_root } : {}),
    ...(typeof raw.target_directory === 'string' ? { targetDirectory: raw.target_directory } : {}),
  };
}

function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const norm = (p: string) => path.resolve(p).replace(/\\/g, '/').replace(/^\/private(?=\/)/, '');
  return platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

/**
 * The bin verify runs: one bin of one package, or none of several (`bins`:
 * their names), in which case verify runs nothing and says so.
 */
export type BinChoice = { kind: 'bin'; manifest: string; name: string } | { kind: 'none'; bins: string[] };

/**
 * Which bin is the app's server (BB-061), chosen as `cargo run` chooses and
 * from cargo's own answer, never by position in a list: the `default-run` of
 * the package in the app root; else its only bin; else the bin named after
 * the package (kinder than cargo run, and the rule verify always had).
 * Several bins and none of these: no bin at all. In a workspace with no root
 * package, and under a root package with no bin (a lib only), the packages
 * `cargo build` builds there stand in for it (cargo's
 * workspace_default_members: the root package alone unless `default-members`
 * names more): the one `default-run` among them, else the only bin. No bin
 * is taken there for its name.
 *
 * Null when the answer names no package to choose in, and for a bin-less
 * root package when cargo does not name its default members (before 1.71):
 * the caller keeps the choice it had.
 */
export function chooseBin(meta: CargoMeta, root: string): BinChoice | null {
  const rootManifest = path.join(root, 'Cargo.toml');
  const found = meta.packages.find((p) => samePath(p.manifest, rootManifest));
  // A root package with a bin is the only candidate; one with none is a member like the others.
  const own = found && found.bins.length > 0 ? found : undefined;
  const members = meta.defaultMembers;
  if (found && !own && members === null) return null;
  const candidates = own ? [own] : members === null ? meta.packages : meta.packages.filter((p) => members.includes(p.id));
  if (candidates.length === 0) return null;
  const all = candidates.flatMap((p) => p.bins.map((name) => ({ manifest: p.manifest, name })));
  const pick = (found: { manifest: string; name: string } | undefined): BinChoice | null => (found ? { kind: 'bin', ...found } : null);

  const defaults = candidates.filter((p) => p.defaultRun !== null);
  if (defaults.length === 1) {
    const chosen = pick(all.find((b) => b.manifest === defaults[0].manifest && b.name === defaults[0].defaultRun));
    if (chosen) return chosen;
  }
  if (all.length === 1) return pick(all[0]);
  if (own) {
    const named = pick(all.find((b) => b.name === own.name) ?? all.find((b) => b.name === own.name.replace(/-/g, '_')));
    if (named) return named;
  }
  return { kind: 'none', bins: all.map((b) => b.name) };
}

// ── The #[folder] attributes of a crate ─────────────────────────────────────

export interface EmbedFolderAt {
  /** The crate's folder (where its Cargo.toml is), symlinks resolved: rust-embed resolves the folder against it. */
  crateDir: string;
  /** The attribute's text, as written ("admin/dist/"). */
  folder: string;
  file: string;
  line: number;
}

/** The most folders walked under one crate's src/, and the most #[folder] attributes kept in all. */
const SRC_DIRS = 256;
const EMBED_FOLDERS = 64;

/**
 * Every `#[folder = "..."]` of the crates in `crateDirs` (each crate's src/,
 * a plain bounded walk; links are not followed) whose text is a relative
 * path with no `$` (rust-embed can expand one at build time). An absolute
 * folder is the same in every checkout, so it shows nothing.
 */
export function embedFoldersOf(crateDirs: readonly string[]): EmbedFolderAt[] {
  const out: EmbedFolderAt[] = [];
  const seen = new Set<string>();
  for (const dir of crateDirs) {
    let crateDir: string;
    try {
      crateDir = realpathSync.native(dir);
    } catch {
      continue;
    }
    if (seen.has(crateDir)) continue;
    seen.add(crateDir);
    const queue = [path.join(crateDir, 'src')];
    let files = 0;
    for (let dirs = 0; queue.length && dirs < SRC_DIRS; dirs++) {
      const current = queue.shift() as string;
      let entries: Dirent[];
      try {
        entries = readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const file = path.join(current, e.name);
        if (e.isDirectory()) queue.push(file);
        else if (e.isFile() && e.name.endsWith('.rs') && ++files <= RUST_FILES_CAP) {
          const read = readRegular(file, RUST_FILE_CAP);
          if (!read.ok) continue;
          try {
            for (const f of embedFoldersIn(read.text, file)) {
              if (f.folder === null || f.folder === '' || f.folder.includes('$') || f.folder.includes('\0')) continue;
              if (path.isAbsolute(f.folder) || /^[A-Za-z]:[\\/]/.test(f.folder)) continue;
              if (out.length < EMBED_FOLDERS) out.push({ crateDir, folder: f.folder, file, line: f.line });
            }
          } catch {
            // Not readable as Rust: nothing to say about this file.
          }
        }
      }
    }
  }
  return out;
}

// ── The binary's bytes ──────────────────────────────────────────────────────

/** The most of a binary read: a debug build of the template is about 11 MiB. */
export const BINARY_CAP = 512 * 1024 * 1024;

/** The bytes of the binary; `too-large` over BINARY_CAP, `unreadable` when it is no regular file or cannot be read. */
export function readBinary(file: string, capBytes = BINARY_CAP): { ok: true; bytes: Buffer } | { ok: false; why: 'too-large' | 'unreadable'; size?: number } {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const st = fstatSync(fd);
    if (!st.isFile()) return { ok: false, why: 'unreadable' };
    if (st.size > capBytes) return { ok: false, why: 'too-large', size: st.size };
    const bytes = Buffer.allocUnsafe(st.size);
    let at = 0;
    while (at < bytes.length) {
      const n = readSync(fd, bytes, at, bytes.length - at, at);
      if (n <= 0) break;
      at += n;
    }
    return { ok: true, bytes: at === bytes.length ? bytes : bytes.subarray(0, at) };
  } catch {
    return { ok: false, why: 'unreadable' };
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Already closed.
      }
    }
  }
}

// ── Which checkout a unit was compiled from ─────────────────────────────────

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

/** Where the units of a package in a target folder come from: `other` names the checkout, null where they do not say. */
export type UnitSource = { kind: 'here' } | { kind: 'elsewhere'; other: string | null };

/**
 * Tells, for each package of the workspace at `workspace` (a real path), which
 * checkout its units in `debugDir` were compiled from (BB-278). Where several
 * checkouts share a target folder every dep-info names that folder, and cargo
 * takes the unit of another one for fresh. The compiler writes the path of the
 * sources into a library's metadata and into a proc macro.
 *
 * In a `shared` folder (one outside the workspace) each unit has to name this
 * checkout: a bin or a build script that holds no path of it, or a library
 * whose paths are remapped, is taken for another's. In the workspace's own
 * folder only a library that names another checkout is, one that is there.
 */
export function unitSources(debugDir: string, workspace: string, packages: readonly { name: string; dir: string; lib: string | null; bins: readonly string[] }[], shared: boolean) {
  const list = (dir: string): string[] => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  };
  const libs = new Map<string, Map<string, string>>();
  const bins = new Map<string, string[]>();
  for (const name of list(path.join(debugDir, 'deps'))) {
    const file = path.join(debugDir, 'deps', name);
    const lib = /^(?:lib)?(.+)-([0-9a-f]{1,64})\.(rmeta|rlib|dylib|so|dll)$/.exec(name);
    const bin = lib ? null : /^(.+)-[0-9a-f]{1,64}(?:\.exe)?$/.exec(name);
    if (lib) {
      const byHash = libs.get(lib[1]) ?? new Map<string, string>();
      // The metadata alone is the smallest file that holds the path.
      if (lib[3] === 'rmeta' || !byHash.has(lib[2])) byHash.set(lib[2], file);
      libs.set(lib[1], byHash);
    } else if (bin) bins.set(bin[1], [...(bins.get(bin[1]) ?? []), file]);
  }
  const scripts = shared ? list(path.join(debugDir, 'build')) : [];
  const targetDir = path.dirname(debugDir);
  const otherEmbed = (bytes: Buffer, dir: string): string | null => {
    const evidence = embedEvidence(bytes, embedFoldersOf([dir]), { own: packages.map((p) => p.dir) });
    return evidence.kind === 'elsewhere' ? evidence.otherCrate : null;
  };
  const rust = (name: string) => name.replace(/-/g, '_');
  return (pkg: { name: string; dir: string; lib: string | null; bins: readonly string[] }): UnitSource => {
    const libFiles = pkg.lib === null ? [] : [...(libs.get(rust(pkg.lib))?.values() ?? [])];
    const files = [...libFiles];
    if (shared) {
      files.push(...pkg.bins.flatMap((name) => bins.get(rust(name)) ?? []));
      for (const dir of scripts) {
        if (/^(.+)-[0-9a-f]{1,64}$/.exec(dir)?.[1] !== pkg.name) continue;
        files.push(...list(path.join(debugDir, 'build', dir)).filter((f) => /^build_script_.+-[0-9a-f]{1,64}(?:\.exe)?$/.test(f)).map((f) => path.join(debugDir, 'build', dir, f)));
      }
    }
    const besides = [targetDir, ...packages.map((p) => p.dir).filter((dir) => dir !== pkg.dir && dir.startsWith(pkg.dir + path.sep))];
    const rel = path.relative(workspace, pkg.dir);
    let unsaid = false;
    for (const file of files) {
      const read = readBinary(file);
      if (read.ok && holdsPathIn(read.bytes, pkg.dir, besides)) continue;
      // A bin holds the paths of what it links too, so of its paths only that of its #[folder] says whose it is.
      const other = !read.ok || rel.startsWith('..') ? null : libFiles.includes(file) ? otherWorkspace(read.bytes, rel, workspace) : otherEmbed(read.bytes, pkg.dir);
      if (other !== null) return { kind: 'elsewhere', other };
      unsaid = true;
    }
    return unsaid && shared ? { kind: 'elsewhere', other: null } : { kind: 'here' };
  };
}

export type EmbedEvidence =
  | { kind: 'here' }
  | {
      kind: 'elsewhere';
      /** This folder's embed, as the binary would hold it. */
      here: string;
      /** The folder the binary holds in its place. */
      other: string;
      /** The crate folder `other` belongs to: another checkout of the crate. */
      otherCrate: string;
      /** The attribute that names the folder. */
      file: string;
      line: number;
    }
  | { kind: 'none' };

export interface EvidenceOptions {
  platform?: NodeJS.Platform;
  /** Whether `dir` holds a Cargo.toml: what makes a path found in the binary another checkout of a crate. */
  isCrate?: (dir: string) => boolean;
  /** `dir` with symlinks resolved; itself when it cannot be. */
  realpath?: (dir: string) => string;
  /**
   * The crate folders of this build beyond those of `folders`: every package
   * cargo metadata names, the app root, and every crate cargo built a unit
   * of in this run (a path dependency outside the root is linked into the
   * binary too). A path under one of them is this checkout's, whatever
   * #[folder] was or was not found in its src/.
   */
  own?: readonly string[];
}

/** The most places in the binary looked at for one folder, the bytes read back from each, and the path starts tried there. */
const OCCURRENCES = 64;
const RUN_BYTES = 1024;
const STARTS = 64;

function holdsCargoToml(dir: string): boolean {
  try {
    return statSync(path.join(dir, 'Cargo.toml')).isFile();
  } catch {
    return false;
  }
}

function resolved(dir: string): string {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
}

/** Windows' verbatim prefix, which Rust's canonicalize adds and Node's realpath does not: `\\?\C:\x` is `C:\x`. */
function plainWindows(p: string): string {
  return p.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
}

/**
 * What the bytes of a binary say about where it was built, for the
 * `#[folder]` attributes of its crates (D68a, BB-060).
 *
 * `here` when it holds the path of one of the folders as this checkout makes
 * it: `<crate folder>/<the attribute's text>` as rust-embed joins them, the
 * same with the text normalized, or the folder's real path (what an earlier
 * rust-embed compiled in).
 *
 * `elsewhere` when it does not, and holds the attribute's text at the end of
 * a path whose start is a folder with a Cargo.toml that is no crate of this
 * build: another checkout of the crate. A crate of this build (the crate of
 * any of `folders`, and `options.own`: what cargo built in this run, inside
 * the app root or outside it) is never another checkout, and a path
 * that is one of this checkout's own forms is never another checkout's: two
 * members of one workspace may hold the same attribute text, and the binary
 * of one does not link the other. The start of a path in a binary is not
 * marked (string constants lie end to end), so each start the bytes before
 * it allow is tried, the nearest first; only one that names a crate on this
 * machine counts. A path that only looks alike ("/admin/dist" in a route, in
 * an embedded file) names none, and a folder that is gone cannot be told
 * from one: both are `none`, as is a binary that holds no such path.
 *
 * Windows: the comparison folds case, takes `\` and `/` alike, and ignores
 * the verbatim prefix (`\\?\`).
 */
export function embedEvidence(bytes: Buffer, folders: readonly EmbedFolderAt[], options: EvidenceOptions = {}): EmbedEvidence {
  const platform = options.platform ?? process.platform;
  const win = platform === 'win32';
  const isCrate = options.isCrate ?? holdsCargoToml;
  const real = options.realpath ?? resolved;
  const p = win ? path.win32 : path.posix;
  // Windows paths fold case and separators; one byte per character keeps every index the binary's own.
  const fold = (s: Buffer): Buffer => (win ? Buffer.from(s.toString('latin1').toLowerCase().replace(/\//g, '\\'), 'latin1') : s);
  const hay = fold(bytes);
  const needle = (s: string): Buffer => fold(Buffer.from(win ? plainWindows(s) : s, 'utf8'));
  const trimmed = (s: string): string => s.replace(win ? /[\\/]+$/ : /\/+$/, '');

  // The forms of every folder as this checkout makes them, and the crates of this build.
  const formsOf = (f: EmbedFolderAt): string[] => {
    const written = trimmed(f.folder);
    if (written === '') return [];
    const joined = `${trimmed(f.crateDir)}${p.sep}${written}`;
    const normal = trimmed(p.normalize(joined));
    return [...new Set([joined, normal, trimmed(real(normal))])];
  };
  const ownForms = [...new Set(folders.flatMap(formsOf))].map(needle);
  const ownCrates = [...new Set([...folders.map((f) => f.crateDir), ...(options.own ?? [])])].flatMap((dir) => [...new Set([dir, real(dir)])]);
  /** Whether the path that ends at `end` in the binary is one of this checkout's own. */
  const ownPathEndsAt = (end: number): boolean => ownForms.some((form) => form.length <= end && hay.subarray(end - form.length, end).equals(form));

  let found: EmbedEvidence = { kind: 'none' };
  for (const f of folders) {
    const written = trimmed(f.folder);
    if (written === '') continue;
    const joined = `${trimmed(f.crateDir)}${p.sep}${written}`;
    if (formsOf(f).some((form) => hay.indexOf(needle(form)) >= 0)) {
      if (found.kind === 'none') found = { kind: 'here' };
      continue;
    }
    if (found.kind === 'elsewhere') continue;
    // Not this folder's. Another checkout's, then? Its path ends in the attribute's text.
    const ends = [...new Set([`${p.sep}${written}`, `${p.sep}${trimmed(p.normalize(written))}`])];
    search: for (const end of ends) {
      const tail = needle(end);
      for (let at = hay.indexOf(tail), n = 0; at >= 0 && n < OCCURRENCES; at = hay.indexOf(tail, at + 1), n++) {
        if (ownPathEndsAt(at + tail.length)) continue;
        let from = at;
        while (from > 0 && at - from < RUN_BYTES && bytes[from - 1] >= 0x20 && bytes[from - 1] !== 0x7f) from--;
        const before = bytes.toString('utf8', from, at);
        const starts: number[] = [];
        for (let i = before.length - 1; i >= 0 && starts.length < STARTS; i--) {
          if (win ? /^[A-Za-z]:[\\/]/.test(before.slice(i, i + 3)) : before[i] === '/') starts.push(i);
        }
        for (const i of starts) {
          const otherCrate = before.slice(i);
          if (otherCrate.length < 2 || !isCrate(otherCrate)) continue;
          const realCrate = real(otherCrate);
          if (ownCrates.some((dir) => samePath(realCrate, dir, platform))) continue;
          found = { kind: 'elsewhere', here: joined, other: `${otherCrate}${bytes.toString('utf8', at, at + tail.length)}`, otherCrate, file: f.file, line: f.line };
          break search;
        }
      }
    }
  }
  return found;
}
