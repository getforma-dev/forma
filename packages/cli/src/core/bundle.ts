// The bundle of the pages (FORMA-586): the first pass of the app's build, made
// by `forma check` in memory.
//
// Before @getforma/build 3.2 makes anything, it bundles every entry of
// build.ts once with plain esbuild, installed packages included
// (assertNoServerFunctions, called with sharedOptions). What esbuild refuses
// there fails the build. So the app's own esbuild is the judge of what the
// build takes: check makes that pass itself, with the same options, and what
// esbuild refuses is CHECK-001 (lint.ts turns the errors into findings). The
// lint layer guesses nothing: it reads the files that this bundle took.
//
// One onLoad hook sees every file. It
// 1. keeps esbuild from a file that is not a regular file or is over the cap
//    (source-guard.ts; 4 MB for the app's own, 64 MB for an installed
//    package's);
// 2. notes each file of the app's own that is loaded, by its real path;
// 3. gives a stand-in for a file that is neither the app's nor an installed
//    package's: its real path is outside the app root and has no node_modules
//    segment (D58.2). It is not read. A file that esbuild has no loader for is
//    left to esbuild, which says so by the file's name alone (BB-257).
//
// Passes. esbuild does not link where a file failed, so one error hides
// others. When a bundle fails, its errors are noted, what they refuse is left
// out, and the bundle is made again: at most MAX_PASSES times, until one is
// clean or nothing new can be left out. The clean pass gives the import graph.
//
//   Could not resolve "S", placed in F     that import of F is marked external
//   No loader is configured for ".x" ...   files that end in .x are loaded empty
//   No matching export in "T" for ...      T is replaced by the stand-in
//   anything else placed in a loaded file  that file is replaced by the stand-in
//   no place, or a file that was not       nothing (a package.json or a
//   loaded                                 tsconfig.json, which esbuild reads itself)
//
// The options are those of the build's first pass, and nothing else: its
// `alias` for `formajs` too, where build.ts gives a `formaAlias`.
//
// The stand-in re-exports everything from a name that is marked external, so
// that every form of import of it links. Nothing else does: in a package with
// "type": "module", an empty module and esbuild's loaders for data all give
// false "No matching export" errors.
//
// Never call build.resolve() from a hook for many imports: with 2,900 modules
// it did not end within a minute. The one onResolve hook has a filter that
// holds exactly the names that were not resolved.
//
// Nothing is written and nothing of the app runs. The passes share one
// deadline; a build that passes it, or a service that died, is given up as
// checkEntry gives it up (compiler.ts runBuild).

import path from 'node:path';
import { runBuild, type EsbuildMessage, type LoadedEsbuild } from './compiler.js';
import { inNodeModules, realOrNull } from './linked-packages.js';
import { isInsideRel } from './render.js';
import { oddFile, SOURCE_FILE_CAP, type OddFile } from './source-guard.js';

/** How long all passes of one bundle may take together: a large app takes well under a second. */
export const BUNDLE_DEADLINE_MS = 10_000;
/** The most bundles of one run. */
export const MAX_PASSES = 5;
/** The most of one file of an installed package that esbuild is let to read. */
export const PACKAGE_FILE_CAP = 64 * 1024 * 1024;

/** The name that the stand-in re-exports from: no package has it, and the bundle marks it external. */
const LEFT_OUT = 'forma-left-out';
const STAND_IN = `export * from '${LEFT_OUT}'; export { default } from '${LEFT_OUT}';`;

/** The extensions esbuild loads with no `loader` option, as it compares them: by case (BB-184). A file with none is JavaScript. */
const BUILD_LOADERS = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.cts', '.mts', '.tsx', '.css', '.json', '.txt']);

/** Whether the app's build has a loader for a file, by its name. @getforma/build 3.2 takes no loader or plugin from build.ts. */
export function hasLoader(file: string): boolean {
  const ext = path.extname(file);
  return ext === '' || BUILD_LOADERS.has(ext);
}

export interface BundleRequest {
  /** The folder that the app's build runs in. */
  npmDir: string;
  /** The app root, by its real path. */
  root: string;
  /** The entry files, absolute, each once, in the order of build.ts. */
  entries: string[];
  /**
   * What build.ts gives as `formaAlias`: the build resolves a bare `formajs`
   * import to it, so this bundle does too. null: it gives one that was not
   * read, so where such an import leads is not known, and it is left out.
   */
  formajs?: string | null;
  /** The deadline of all passes together; BUNDLE_DEADLINE_MS when absent. */
  deadlineMs?: number;
}

/** One error of esbuild's, as plain data. */
export interface BundleError {
  text: string;
  /** The file it is placed in, as esbuild loaded it or else by its real path; '' when esbuild gives no file. */
  file: string;
  /** esbuild's own: the line from 1, the column in bytes from 0. */
  line: number;
  column: number;
  lineText?: string;
  /** The plugin that gave it; '' for esbuild's own. */
  plugin: string;
}

/** One import of a file of the bundle. */
export interface BundleImport {
  /** The file that it leads to, by its real path; '' when it was left outside the bundle. */
  file: string;
  /** As it is written. */
  original: string;
  external: boolean;
}

export interface BundleInput {
  file: string;
  imports: BundleImport[];
}

/** What the passes gave. */
export interface PageBundle {
  kind: 'bundle';
  /** What esbuild refused, over all passes, each error once. */
  errors: BundleError[];
  /** The files of the clean pass with their imports; null when no pass was clean. */
  inputs: BundleInput[] | null;
  /** The files of the app's own that esbuild loaded in any pass, by real path. */
  own: string[];
  /** The files outside the app root that were not read, by real path. */
  outside: string[];
  /** The files that esbuild was kept from (source-guard.ts). */
  unread: OddFile[];
  /** The files that an error is placed in, or that lack a name that is imported, and that a later pass left out for it. */
  replaced: string[];
  passes: number;
}

/**
 * Why there is no bundle: the service did not answer by the deadline (`ms`) or
 * died, the machine had no handle left, or esbuild answered without a metafile,
 * which only a stand-in of the tests does.
 */
export interface NoBundle {
  kind: 'none';
  why: 'stalled' | 'service' | 'machine' | 'stand-in';
  errno?: string;
  ms?: number;
}

export type Bundled = PageBundle | NoBundle;

/** A string as esbuild quotes it in a message (Go's %q), read back. */
function unquoted(inner: string): string {
  try {
    return String(JSON.parse(`"${inner}"`));
  } catch {
    return inner;
  }
}

const QUOTED = String.raw`"((?:[^"\\]|\\.)*)"`;
const NOT_RESOLVED = new RegExp(`^Could not resolve ${QUOTED}`);
const NO_LOADER = new RegExp(`^No loader is configured for ${QUOTED} files: `);
const NO_EXPORT = new RegExp(`^No matching export in ${QUOTED} for import `);

/** The name that an error says was not resolved, or null. */
export function unresolvedName(text: string): string | null {
  const m = NOT_RESOLVED.exec(text);
  return m && unquoted(m[1]);
}

/** The extension and the file, by its path from the build's folder, of an error that says no loader is configured; or null. */
export function noLoaderFor(text: string): { ext: string; file: string } | null {
  const m = NO_LOADER.exec(text);
  return m && { ext: unquoted(m[1]), file: text.slice(m[0].length) };
}

/** A filter for esbuild (a Go regular expression) that holds exactly these names; every name, where one cannot be written in it. */
function namesFilter(names: string[]): RegExp {
  // eslint-disable-next-line no-control-regex
  if (names.some((name) => /[\x00-\x1f\x7f]/.test(name)) || names.join('').length > 60_000) return /.*/;
  return new RegExp(`^(?:${names.map((name) => name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')})$`);
}

type Loaded = { contents: string; loader: string } | undefined;

interface BuildApi {
  onLoad(options: { filter: RegExp; namespace?: string }, fn: (args: { path: string }) => Loaded): void;
  onResolve(options: { filter: RegExp }, fn: (args: { path: string; importer: string }) => { path: string; external: true } | undefined): void;
}

/**
 * The first pass of the app's build over `request.entries`, in memory, with
 * `esbuild`, the app's own. `lateError` is EntryBounds'.
 */
export async function bundlePages(esbuild: LoadedEsbuild, request: BundleRequest, lateError?: () => Promise<unknown>): Promise<Bundled> {
  // esbuild names each file by its path from this folder: its real one, as the files' own are.
  const npmDir = realOrNull(request.npmDir) ?? request.npmDir;
  const { root } = request;
  const budget = request.deadlineMs ?? BUNDLE_DEADLINE_MS;
  const ends = Date.now() + budget;

  const loaded = new Set<string>();
  const own = new Set<string>();
  const outside = new Set<string>();
  const unread = new Map<string, OddFile>();
  /** What the next pass leaves out. */
  const standIns = new Set<string>();
  const empty = new Set<string>();
  const external = new Map<string, Set<string>>();

  const standIn = (file: string): Loaded => (path.extname(file).toLowerCase() === '.css' ? { contents: '', loader: 'css' } : { contents: STAND_IN, loader: 'js' });
  const load = (file: string): Loaded => {
    loaded.add(file);
    const rel = path.relative(root, file);
    const inside = isInsideRel(rel);
    const installed = inNodeModules(inside ? rel : file);
    const why = oddFile(file, installed ? PACKAGE_FILE_CAP : SOURCE_FILE_CAP);
    if (why !== null) {
      unread.set(file, { file, why });
      return standIn(file);
    }
    if (inside && !installed) own.add(file);
    else if (!inside && !installed) {
      if (!hasLoader(file)) return undefined;
      outside.add(file);
      return standIn(file);
    }
    if (standIns.has(file)) return standIn(file);
    for (const ext of empty) if (file.endsWith(ext)) return { contents: '', loader: 'empty' };
    return undefined;
  };

  const errors: BundleError[] = [];
  const seen = new Set<string>();
  /** Notes an error, and leaves out what it refuses; whether that is something new. */
  const note = (m: EsbuildMessage): boolean => {
    const text = String(m.text ?? '');
    const named = m.location?.file;
    const placed = typeof named === 'string' && named !== '' && !named.startsWith('<') ? path.resolve(npmDir, named) : '';
    // By the name that esbuild loaded it by, which on some disks is the import's own letter case; a package.json that it read through a link, by its real path.
    const file = placed === '' || loaded.has(placed) ? placed : (realOrNull(placed) ?? placed);
    const line = Number(m.location?.line) || 0;
    const column = m.location?.column === undefined ? -1 : Number(m.location.column) || 0;
    const key = JSON.stringify([file, line, column, text]);
    if (!seen.has(key)) {
      seen.add(key);
      errors.push({ text, file, line, column, ...(typeof m.location?.lineText === 'string' ? { lineText: m.location.lineText } : {}), plugin: String(m.pluginName ?? '') });
    }
    // A file that no hook saw is one that esbuild reads on its own account: nothing of it can be left out.
    if (file === '' || !loaded.has(file)) return false;
    const add = <T>(set: Set<T>, value: T): boolean => !set.has(value) && !!set.add(value);
    const name = unresolvedName(text);
    if (name !== null) {
      if (!external.has(file)) external.set(file, new Set());
      return add(external.get(file)!, name);
    }
    const loader = noLoaderFor(text);
    if (loader !== null) return loader.ext !== '' && add(empty, loader.ext);
    const exporter = NO_EXPORT.exec(text);
    if (exporter !== null) {
      const to = path.resolve(npmDir, unquoted(exporter[1]));
      const target = realOrNull(to) ?? to;
      return loaded.has(target) ? add(standIns, target) : add(standIns, file);
    }
    return add(standIns, file);
  };

  for (let pass = 1; ; pass++) {
    const names = [...new Set([...external.values()].flatMap((set) => [...set]))];
    const plugin = {
      name: 'forma-check-bundle',
      setup(build: unknown) {
        const api = build as BuildApi;
        if (request.formajs === null) api.onResolve({ filter: /^formajs(?:\/|$)/ }, (args) => ({ path: args.path, external: true }));
        if (names.length > 0) api.onResolve({ filter: namesFilter(names) }, (args) => (external.get(args.importer)?.has(args.path) ? { path: args.path, external: true } : undefined));
        api.onLoad({ filter: /.*/, namespace: 'file' }, (args) => load(args.path));
      },
    };
    const end = await runBuild(
      esbuild,
      {
        // The options of the build's first pass, and nothing else.
        absWorkingDir: npmDir,
        entryPoints: request.entries.map((file, i) => ({ in: file, out: `entry-${i}` })),
        bundle: true,
        write: false,
        metafile: true,
        // write:false, so nothing lands here.
        outdir: path.join(npmDir, 'forma-check-never-written'),
        format: 'esm',
        target: 'es2022',
        jsx: 'transform',
        jsxFactory: 'h',
        jsxFragment: 'Fragment',
        minify: false,
        sourcemap: false,
        logLevel: 'silent',
        ...(typeof request.formajs === 'string' ? { alias: { formajs: request.formajs } } : {}),
        external: [LEFT_OUT],
        plugins: [plugin],
      },
      Math.max(1, ends - Date.now()),
      lateError,
    );
    if (end.kind === 'stalled') return { kind: 'none', why: 'stalled', ms: budget };
    if (end.kind === 'service' || end.kind === 'machine') return { kind: 'none', why: end.kind, ...(end.errno !== undefined ? { errno: end.errno } : {}) };
    const found = (inputs: BundleInput[] | null): PageBundle => ({ kind: 'bundle', errors, inputs, own: [...own], outside: [...outside], unread: [...unread.values()], replaced: [...standIns], passes: pass });
    if (end.kind === 'built') {
      const inputs = inputsOf(end.result, npmDir);
      return inputs === null ? { kind: 'none', why: 'stand-in' } : found(inputs);
    }
    // Every error is noted, whatever the first of them leaves out.
    const fresh = end.messages.map(note).some(Boolean);
    if (!fresh || pass === MAX_PASSES || Date.now() >= ends) return found(null);
  }
}

/** The files of a build's metafile with their imports, by real path; null when the build gave none. */
function inputsOf(result: unknown, npmDir: string): BundleInput[] | null {
  const metafile = (result as { metafile?: { inputs?: unknown } } | null)?.metafile;
  const inputs = metafile?.inputs;
  if (inputs === null || typeof inputs !== 'object') return null;
  // A name in angle brackets is no file (a data: URL).
  const fileOf = (name: string) => (name.startsWith('<') ? name : path.resolve(npmDir, name));
  return Object.entries(inputs as Record<string, { imports?: Array<{ path?: unknown; original?: unknown; external?: unknown }> }>).map(([name, input]) => ({
    file: fileOf(name),
    imports: (Array.isArray(input?.imports) ? input.imports : []).map((to) => {
      const external = to.external === true;
      const named = typeof to.path === 'string' ? to.path : '';
      return { file: external ? '' : fileOf(named), original: typeof to.original === 'string' ? to.original : external ? named : '', external };
    }),
  }));
}

/** Where a file of the bundle is reached from. */
export interface Reach {
  /** The index of the first entry, in the order they were given, that reaches it. */
  entry: number;
  /**
   * For a file that is not the app's own: the import by which the app's own
   * files lead to it, the last such one on the shortest way from that entry.
   */
  from?: { file: string; original: string };
}

/**
 * For each file of the clean pass, how it is reached (`entries` and `own` by
 * real path). A file that no entry reaches is not in the answer.
 */
export function reaches(inputs: readonly BundleInput[], entries: readonly string[], own: ReadonlySet<string>): Map<string, Reach> {
  const imports = new Map(inputs.map((input) => [input.file, input.imports]));
  const found = new Map<string, Reach>();
  entries.forEach((start, entry) => {
    if (found.has(start) || !imports.has(start)) return;
    found.set(start, { entry });
    // Breadth first: the first way found to a file is a shortest one.
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const file = queue[i];
      const via = found.get(file)!.from;
      for (const to of imports.get(file) ?? []) {
        if (to.external || to.file === '' || found.has(to.file)) continue;
        const from = own.has(to.file) ? undefined : own.has(file) ? { file, original: to.original } : via;
        found.set(to.file, { entry, ...(from ? { from } : {}) });
        queue.push(to.file);
      }
    }
  });
  return found;
}
