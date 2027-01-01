// Files `forma check` hands to other readers (BB-022, plan §10 A2: a
// read-only command must answer). The CLI's own reads are bounded by
// readRegular (project.ts), but the compiler layer and the types layer run the
// app's compiler, esbuild and TypeScript, which read with a plain blocking
// read: a FIFO never returns, a device never ends, a huge file fills memory.
// So a file that is not a regular file, or is over the cap, is found here
// with stat (which opens nothing) before any of them can read it:
//
// - oddSourceFrom walks what the compiler reads before esbuild loads anything:
//   @getforma/compiler's module loader follows every relative import from the
//   entry (the first of path, .ts/.tsx/.jsx/.js, index.* that exists and is
//   not a directory) and reads it whole. The walk also covers what esbuild's
//   resolver reads on its own account for those files: a tsconfig.json (and
//   what it extends, by path or from a package), jsconfig.json, package.json
//   and the Yarn PnP manifests in each directory up to the app root, and the
//   package.json of a folder a file imports.
// - loadGuardPlugin is an esbuild onLoad that runs before esbuild's own read
//   of anything else it resolves (a tsconfig paths alias, an asset).
// - the types layer asks oddFile from its compiler host (types.ts).
//
// The walk is not the bound (BB-030). esbuild's resolver reads the same names
// in every folder ABOVE the app root too, and through names only it resolves (a
// tsconfig paths alias to a folder), so no list is complete. The bound is the
// deadline on each entry's esbuild.build (compiler.ts): what the walk misses
// costs the page its deadline, not the command its answer. What the walk finds
// is answered at once, and by name.

import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { readRegular } from './project.js';
import { isInsideRel } from './render.js';

/** The most of one source file a layer of check lets a tool read. */
export const SOURCE_FILE_CAP = 4 * 1024 * 1024;
/** The most of one tsconfig.json the walk reads to follow `extends`. */
const CONFIG_FILE_CAP = 1_048_576;
/** Bound on the files one entry's walk visits. */
export const GUARD_MAX_FILES = 5000;
const EXTENDS_DEPTH = 8;

export type OddWhy = 'not-file' | 'too-large';

export interface OddFile {
  file: string;
  why: OddWhy;
}

/**
 * Why `file` must not be read, or null. It exists (links followed) and is not
 * a regular file (a FIFO, device or socket), or it is larger than `cap`.
 * Opens nothing. A missing file and a directory are null: a resolver passes
 * over both.
 */
export function oddFile(file: string, cap: number = SOURCE_FILE_CAP): OddWhy | null {
  let st;
  try {
    st = statSync(file);
  } catch {
    return null;
  }
  if (st.isDirectory()) return null;
  if (!st.isFile()) return 'not-file';
  return st.size > cap ? 'too-large' : null;
}

/** The words for an info line. */
export const ODD_REASON: Readonly<Record<OddWhy, string>> = Object.freeze({
  'not-file': 'is not a regular file',
  'too-large': 'is larger than the CLI reads',
});

function existsNotDirectory(file: string): boolean {
  try {
    return !statSync(file).isDirectory();
  } catch {
    return false;
  }
}

/** A relative or absolute specifier as @getforma/compiler 3.2 resolves it: the first candidate that exists and is not a directory. */
function resolveAsCompiler(fromDir: string, specifier: string): string | null {
  const base = path.resolve(fromDir, specifier);
  const candidates = [base, ...['.ts', '.tsx', '.jsx', '.js'].map((ext) => base + ext), ...['index.ts', 'index.tsx', 'index.jsx', 'index.js'].map((i) => path.join(base, i))];
  return candidates.find(existsNotDirectory) ?? null;
}

// Every quoted specifier that starts with "." or "/" after from, import or
// require. A scan, not a parse: it must also see type-only imports (the
// compiler resolves those too) and files the parser would refuse. A specifier
// it finds in a comment costs one stat.
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([./][^'"\n]*)\1/g;
const SCANNED = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);
const CONFIG_NAMES = ['tsconfig.json', 'jsconfig.json', 'package.json', '.pnp.cjs', '.pnp.js', '.pnp.data.json'];
/** Bound on the folders searched upward for the node_modules of a package a tsconfig.json extends. */
const PACKAGE_SEARCH_DEPTH = 32;

function insideRoot(root: string, file: string): boolean {
  try {
    return isInsideRel(path.relative(root, realpathSync.native(file)));
  } catch {
    return false;
  }
}

/** The candidates for a tsconfig.json `extends` that names a package: each node_modules upward, as esbuild looks. */
function packageExtends(fromDir: string, specifier: string): string[] {
  const out: string[] = [];
  let at = fromDir;
  for (let i = 0; i < PACKAGE_SEARCH_DEPTH; i++) {
    const base = path.join(at, 'node_modules', specifier);
    out.push(base, `${base}.json`, path.join(base, 'tsconfig.json'));
    const up = path.dirname(at);
    if (up === at) break;
    at = up;
  }
  return out;
}

/** The files a tsconfig.json extends, by path or from a package, followed. */
function oddExtends(config: string, depth: number): OddFile | null {
  if (depth >= EXTENDS_DEPTH) return null;
  const read = readRegular(config, CONFIG_FILE_CAP);
  if (!read.ok) return null;
  const field = /"extends"\s*:\s*(\[[^\]]*\]|"[^"\n]*")/.exec(read.text);
  if (!field) return null;
  for (const m of field[1].matchAll(/"([^"\n]*)"/g)) {
    if (m[1] === '') continue;
    const byPath = m[1].startsWith('.') || path.isAbsolute(m[1]);
    const base = path.resolve(path.dirname(config), m[1]);
    for (const file of byPath ? [base, `${base}.json`] : packageExtends(path.dirname(config), m[1])) {
      const why = oddFile(file);
      if (why) return { file, why };
      if (existsNotDirectory(file)) {
        const odd = oddExtends(file, depth + 1);
        if (odd) return odd;
        break;
      }
    }
  }
  return null;
}

/** The config files esbuild's resolver reads for a file in `dir`: one per directory up to `root`. */
function oddConfigAbove(dir: string, root: string, checked: Set<string>): OddFile | null {
  for (let at = dir; !checked.has(at); at = path.dirname(at)) {
    const rel = path.relative(root, at);
    if (rel !== '' && !isInsideRel(rel)) break;
    checked.add(at);
    for (const name of CONFIG_NAMES) {
      const file = path.join(at, name);
      const why = oddFile(file);
      if (why) return { file, why };
    }
    const odd = oddExtends(path.join(at, 'tsconfig.json'), 0);
    if (odd) return odd;
    if (rel === '') break;
  }
  return null;
}

/**
 * The first file the compiler or esbuild would read for `entry` that is not a
 * regular file or is over SOURCE_FILE_CAP, or null. `root` is the real app
 * root: a file whose real path is outside it is checked but not read here
 * (plan §10 A1), so the walk does not go on through it.
 * The walk visits at most `maxFiles` files (GUARD_MAX_FILES); when it stops
 * there with files still to look at, `onBound` is called with the bound.
 * With `modules: false` a module that is odd is passed over: only what
 * esbuild's resolver reads on its own account is looked for (a package.json, a
 * tsconfig.json and what it extends), for a caller whose onLoad hook keeps
 * esbuild from the modules (bundle.ts).
 */
export function oddSourceFrom(entry: string, root: string, opts: { maxFiles?: number; onBound?: (max: number) => void; modules?: boolean } = {}): OddFile | null {
  const max = opts.maxFiles ?? GUARD_MAX_FILES;
  const seen = new Set<string>();
  const dirs = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    if (seen.size >= max) {
      // The walk stops here; the caller says so (an info line), because the
      // files past the bound were not looked at.
      if (queue.some((file) => !seen.has(file))) opts.onBound?.(max);
      break;
    }
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const why = oddFile(file);
    if (why && opts.modules === false) continue;
    if (why) return { file, why };
    const config = oddConfigAbove(path.dirname(file), root, dirs);
    if (config) return config;
    if (!SCANNED.has(path.extname(file).toLowerCase()) || !insideRoot(root, file)) continue;
    const read = readRegular(file, SOURCE_FILE_CAP);
    if (!read.ok) {
      // It changed between the stat and the open.
      if (opts.modules !== false && (read.why === 'not-file' || read.why === 'too-large')) return { file, why: read.why };
      continue;
    }
    for (const m of read.text.matchAll(SPECIFIER)) {
      // A folder import: esbuild reads the folder's package.json (for `main`).
      const manifest = path.join(path.resolve(path.dirname(file), m[2]), 'package.json');
      const why = oddFile(manifest);
      if (why) return { file: manifest, why };
      const next = resolveAsCompiler(path.dirname(file), m[2]);
      if (next !== null && !seen.has(next)) queue.push(next);
    }
  }
  return null;
}

/** The name esbuild gives the guard's errors (`pluginName`), and the head of their text. */
export const LOAD_GUARD = 'forma-check-load-guard';

/**
 * An esbuild plugin, placed before the compiler's: its onLoad sees every file
 * esbuild is about to load and answers with an error, instead of letting
 * esbuild read it, when the file is odd. `onOdd` gets each one; the error
 * stops the page's bundle, and checkEntry keeps it out of the findings.
 */
export function loadGuardPlugin(onOdd: (odd: OddFile) => void): { name: string; setup(build: unknown): void } {
  return {
    name: LOAD_GUARD,
    setup(build) {
      const api = build as { onLoad(options: { filter: RegExp; namespace?: string }, fn: (args: { path: string }) => unknown): void };
      api.onLoad({ filter: /.*/, namespace: 'file' }, (args) => {
        const why = oddFile(args.path);
        if (why === null) return undefined;
        onOdd({ file: args.path, why });
        return { errors: [{ text: `${LOAD_GUARD}: not read, it ${ODD_REASON[why]}` }] };
      });
    },
  };
}
