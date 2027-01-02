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
//    left to esbuild in the first pass, which says so by the file's name alone
//    (BB-257).
//
// Passes. esbuild does not link where a file failed, so one error hides
// others. When a bundle fails, its errors are noted, what they refuse is left
// out, and the bundle is made again: at most MAX_PASSES times, until one is
// clean or nothing new can be left out. The clean pass gives the import graph.
//
//   Could not resolve "S", placed in F     that import of F is marked external
//   Could not resolve import("./p/*"), F   F is loaded without that pattern
//   No loader is configured for ".x" ...   files that end in .x are loaded empty
//   No matching export in "T" for ...      T is replaced by the stand-in
//   Cannot read file "T": ...              T is replaced by the stand-in
//   anything else placed in a loaded file  that file is replaced by the stand-in
//   no place, or a file that was not       nothing (a package.json or a
//   loaded                                 tsconfig.json, which esbuild reads itself)
//
// The options are those of the build's first pass, and nothing else: its
// `alias` for `formajs` too, where build.ts gives a `formaAlias`.
//
// What the build writes comes from its second step, which minifies: esbuild has
// "production" for process.env.NODE_ENV there, takes the branches that are for
// production alone, and drops more of the others. So where the clean pass took a
// style sheet, or a file of the app has such a branch, that step is made too,
// with the same things left out, in passes of its own (BB-302): what it refuses
// is noted as in the first, and its clean pass says which style sheets are
// written (CHECK-104). It is the build's own step, so it does not bundle a file
// that only the server renders from, and a server-rendered page goes without the
// statement of its mount(), which the compiler takes out: what stands there
// alone is no fault of an app that builds.
//
// The files of the installed packages are read beside esbuild for two things
// that it does not say: a style sheet in a branch of their own by NODE_ENV, which
// asks for the second step too, and the words "use server", for which the build
// has a guard of its own (lint.ts serverWords). Only where they are few
// (PACKAGE_FILES_READ): a file costs 20 µs or more, and a page with the icons of
// lucide and lodash-es has 2,900. A branch of a package that leads nowhere is not
// looked for: the second step would be made for most packages. Where a style
// sheet of a page may take the place of the app's own, or stop the build of a
// navigation group, it is made without a look: that is never to be missed
// (BB-320). It costs 20 ms, and 200 with those 2,900 files.
//
// A pattern of files whose folder is not there is taken out of its file by one
// character: esbuild takes only what starts with ./ or ../ for a pattern, and
// leaves any other import of a computed name as it is. So no place in the file
// moves, and what the pattern uses is still used: a TypeScript import of a name
// that nothing uses is dropped, with all that lies below it. In esbuild's account
// of a bundle a pattern is an import that leads nowhere; here it is one of each
// file that it matches (BB-320).
//
// The stand-in re-exports everything from a name that is marked external, so
// that every form of import of it links. Nothing else does: in a package with
// "type": "module", an empty module and esbuild's loaders for data all give
// false "No matching export" errors. For a style sheet it is an empty one.
// The stand-in of a file of the app's own that an error replaced keeps the
// file's imports (`export * as … from`, which esbuild never drops; a style
// sheet's head, as it is written), so that what lies below it stays in the
// graph and is judged. A require() and an import() stay what they are: a
// package may give a require() another file, and a file that a call loads is a
// CommonJS module, in which no name is missing. An import that esbuild refuses
// in the stand-in as it did in the file is kept in another form, or else left
// out.
//
// An error that a stand-in makes is check's own, and is never noted: one that
// is placed in a stand-in, or that says of a stand-in that it lacks a name or
// cannot be a URL. A CSS module's stand-in is given the name as a class, a
// file that a style sheet names in url() is loaded empty, and where neither
// helps, the file that imports the stand-in is left out without a word.
//
// Never call build.resolve() from a hook for many imports: with 2,900 modules
// it did not end within a minute. The one onResolve hook has a filter that
// holds exactly the names that were not resolved.
//
// Nothing is written and nothing of the app runs. The passes share one
// deadline; a build that passes it, or a service that died, is given up as
// checkEntry gives it up (compiler.ts runBuild). What the passes before it
// found stands. An error keeps its words and its place, and no line of the
// source: a file of one line of megabytes has many errors, each with the line.

import path from 'node:path';
import { filesTried, isFile } from './app-imports.js';
import { esbuildColumn, placeOf, runBuild, type EsbuildMessage, type LoadedEsbuild } from './compiler.js';
import { inNodeModules, realOrNull } from './linked-packages.js';
import { readRegular, readRegularBytes } from './project.js';
import { isInsideRel } from './render.js';
import { oddFile, SOURCE_FILE_CAP, type OddFile } from './source-guard.js';

/** How long all passes of one bundle may take together: a large app takes well under a second. */
export const BUNDLE_DEADLINE_MS = 10_000;
/** The most bundles of one run. */
export const MAX_PASSES = 8;
/** The most of one file of an installed package that esbuild is let to read. */
export const PACKAGE_FILE_CAP = 64 * 1024 * 1024;

/** The most scripts of installed packages that are read for what esbuild does not say of them: with more, none is. */
export const PACKAGE_FILES_READ = 1_000;

/** What the build's guard against server functions reads, by the name of a file (@getforma/build 3.2 serverDirectiveGuard). */
export const SCRIPT = /\.[cm]?[jt]sx?$/;

/** A file that a script loads by a call, by its relative path. */
const LOADS = /\b(?:require|import)\s*\(\s*["'](\.[^"'\\]*)["']/g;

/** The folder that the bundle's outputs are named in. */
const NEVER = 'forma-check-never-written';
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
  /** The entries, by their index, that the build's second step does not bundle: files that only the server renders from. */
  server?: number[];
  /** What that step does not have of an entry: the statement of a server-rendered page's mount(), from one byte of the file to another. */
  mounts?: Array<{ entry: number; start: number; end: number }>;
  /** The second step is made whatever the first one shows: a style sheet of a page may take the place of the app's own, or stop the build of its navigation group, and that step alone says so (BB-320). */
  secondStep?: boolean;
  /** The deadline of all passes together; BUNDLE_DEADLINE_MS when absent. */
  deadlineMs?: number;
}

/** An import that the build keeps of a file: as it is written, and the call that loads it, where it is no statement. */
export interface KeptImport {
  specifier: string;
  call?: 'require' | 'import';
}

/** What the engine asks of the thread that it runs on. */
export interface BundleHelp {
  /** EntryBounds' lateError. */
  lateError?: () => Promise<unknown>;
  /** The imports that the build keeps of a file of the app's own (lint.ts keptImports); null where the file was not read. Absent: none. */
  importsOf?: (file: string) => KeptImport[] | null;
}

/** One error of esbuild's, as plain data: its words and its place, and no line of the source. */
export interface BundleError {
  text: string;
  /** The file it is placed in, as esbuild loaded it or else by its real path; '' when esbuild gives no file. */
  file: string;
  /** Both from 1, the column in characters; 0 where there is none. */
  line: number;
  column: number;
}

/** One import of a file of the bundle. */
export interface BundleImport {
  /** The file that it leads to, by its real path; '' when it was left outside the bundle. */
  file: string;
  /** As it is written; an import by a pattern (`pattern`) as esbuild writes it, `./themes/**\/*.css`, and there is one for each file that it matches. */
  original: string;
  external: boolean;
  pattern?: true;
}

export interface BundleInput {
  file: string;
  imports: BundleImport[];
}

/** Why the passes ended without an answer of esbuild's: it did not answer by the deadline (`ms`), its service died, or the machine had no handle left. */
export interface Lost {
  why: 'stalled' | 'service' | 'machine';
  errno?: string;
  ms?: number;
}

/** What the passes gave. */
export interface PageBundle {
  kind: 'bundle';
  /** What esbuild refused, over all passes of both steps, each error once. */
  errors: BundleError[];
  /** The files of the first step's clean pass with their imports; null when no pass was clean. */
  inputs: BundleInput[] | null;
  /**
   * With `inputs`, and only where that step may take what the first does not, or
   * a style sheet may come of it: what the build's second step makes of the
   * pages, which alone is written. Its files, and for each entry the style sheets
   * that go to one beside its script, one before those that it imports. Null when
   * no pass of it was clean.
   */
  second?: { inputs: BundleInput[]; sheets: string[][] } | null;
  /** The files of the app's own that esbuild loaded in any pass or in the second step, by real path. */
  own: string[];
  /** The files outside the app root that were not read, by real path. */
  outside: string[];
  /** The files that esbuild was kept from (source-guard.ts). */
  unread: OddFile[];
  /** The scripts of installed packages that hold the words "use server"; absent where there is none. */
  serverWords?: string[];
  /** The files that an error is placed in, that lack a name that is imported or that cannot be read, and that a later pass left out for it. */
  replaced: string[];
  /** Those of the first step. */
  passes: number;
  /** Set when a pass after the first was lost: what the passes before it found stands, and there is no graph of its step. */
  lost?: Lost;
}

/**
 * Why there is no bundle: esbuild was lost in the first pass (Lost), it
 * answered without a metafile, which only a stand-in of the tests does, or
 * the bundle itself failed (`what`, the error's class).
 */
export interface NoBundle {
  kind: 'none';
  why: Lost['why'] | 'stand-in' | 'failed';
  errno?: string;
  ms?: number;
  what?: string;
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
const NO_PATTERN = new RegExp(String.raw`^Could not resolve (?:import|require)\(${QUOTED}\)`);
const NO_READ = new RegExp(`^Cannot read file ${QUOTED}: `);
const NO_LOADER = new RegExp(`^No loader is configured for ${QUOTED} files: `);
const NO_EXPORT = new RegExp(`^No matching export in ${QUOTED} for import ${QUOTED}`);
const NO_CLASS = new RegExp(`^The name ${QUOTED} never appears in ${QUOTED}`);
const NO_URL = new RegExp(`^Cannot use ${QUOTED} as a URL`);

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

/**
 * The file that an error is about, other than the one it is placed in, by its
 * path from the build's folder: one that lacks a name (`name`), or that
 * cannot be used as a URL. Null for any other error.
 */
export function subjectOf(text: string): { file: string; name?: string; quoted: string } | null {
  const lacks = NO_EXPORT.exec(text);
  if (lacks) return { file: unquoted(lacks[1]), name: unquoted(lacks[2]), quoted: lacks[1] };
  const never = NO_CLASS.exec(text);
  if (never) return { file: unquoted(never[2]), name: unquoted(never[1]), quoted: never[2] };
  const url = NO_URL.exec(text);
  return url && { file: unquoted(url[1]), quoted: url[1] };
}

/** A filter for esbuild (a Go regular expression) that holds exactly these names; every name, where one cannot be written in it. */
function namesFilter(names: string[]): RegExp {
  // A control character, or a line separator, which RegExp writes in a form that Go does not take.
  // eslint-disable-next-line no-control-regex
  if (names.some((name) => /[\x00-\x1f\x7f\u2028\u2029]/.test(name)) || names.join('').length > 60_000) return /.*/;
  return new RegExp(`^(?:${names.map((name) => name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')})$`);
}

/** A class name as a style sheet writes it. */
function cssName(name: string): string {
  return [...name].map((ch, i) => (/[A-Za-z_]/.test(ch) || (i > 0 && /[\w-]/.test(ch)) || ch.codePointAt(0)! > 0x7f ? ch : `\\${ch.codePointAt(0)!.toString(16)} `)).join('');
}

const CSS_COMMENT = /\/\*[^]*?(?:\*\/|$)/g;
/**
 * The statements at the head of a style sheet of the app, each on one line; none
 * where it is not read. They are what stands before the first block, so all the
 * @imports that the build takes are among them. It passes over others, by what
 * stands before each; in the stand-in esbuild does so again.
 */
export function cssHead(file: string): string[] {
  const read = readRegular(file, SOURCE_FILE_CAP);
  if (!read.ok) return [];
  const [head] = `${read.text.replace(CSS_COMMENT, ' ').replace(/[\r\n]+/g, ' ')};`.split('{');
  return head.slice(0, head.lastIndexOf(';') + 1).split(/(?<=;)\s*(?=@|$)/);
}

/**
 * The lines by which the stand-in of a script may keep an import: one in the
 * form that the file has it, and for a require() an import(), since esbuild
 * refuses a require() of a module with a top-level await.
 */
function keepingLines({ specifier, call }: KeptImport, i: number): string[] {
  const name = JSON.stringify(specifier);
  if (call === undefined) return [`export * as forma_left_out_${i} from ${name};`];
  return [...(call === 'require' ? [`require(${name});`] : []), `import(${name});`];
}

/** The end of a line, as esbuild ends one (U+2028 and U+2029 do too), in a text of which each character is a byte. */
const LINE_END = /\r\n|[\r\n]|\xe2\x80[\xa8\xa9]/g;

/**
 * The bytes of a file without the pattern that esbuild places there (a line
 * from 1, a byte of it from 0), which starts with another character then; null
 * where the file holds none there. `bytes`: what is left of the file, where
 * another pattern is gone already.
 */
function withoutPattern(file: string, line: number, byte: number, bytes?: Buffer): Buffer | null {
  const read = bytes ? null : readRegularBytes(file, PACKAGE_FILE_CAP);
  const left = read?.ok ? read.bytes : bytes;
  if (!left) return null;
  const text = left.toString('latin1');
  LINE_END.lastIndex = 0;
  for (let n = 1; n < line; n++) if (!LINE_END.test(text)) return null;
  const at = LINE_END.lastIndex + byte + 1;
  if (!/^["'`]\./.test(text.slice(at - 1, at + 1))) return null;
  left[at] = '?'.charCodeAt(0);
  return left;
}

/** The bytes of a file with nothing but spaces and the ends of its lines from one byte to another, so that no other place in it moves. */
function blanked(bytes: Buffer, start: number, end: number): Buffer {
  const cut = bytes.toString('latin1', start, end).replace(/(\r\n|[\r\n]|\xe2\x80[\xa8\xa9])|[^]/g, (_, lineEnd?: string) => lineEnd ?? ' ');
  return Buffer.concat([bytes.subarray(0, start), Buffer.from(cut, 'latin1'), bytes.subarray(end)]);
}

type Loaded = { contents: string | Uint8Array; loader: string } | undefined;

interface BuildApi {
  onLoad(options: { filter: RegExp; namespace?: string }, fn: (args: { path: string; with?: Record<string, string> }) => Loaded): void;
  onResolve(options: { filter: RegExp }, fn: (args: { path: string; importer: string }) => { path: string; external: true } | undefined): void;
}

/**
 * The first pass of the app's build over `request.entries`, and what goes with
 * it of the second, in memory, with `esbuild`, the app's own.
 */
export async function bundlePages(esbuild: LoadedEsbuild, request: BundleRequest, help: BundleHelp = {}): Promise<Bundled> {
  // esbuild names each file by its path from this folder: its real one, as the files' own are.
  const npmDir = realOrNull(request.npmDir) ?? request.npmDir;
  const { root } = request;
  const budget = request.deadlineMs ?? BUNDLE_DEADLINE_MS;
  const ends = Date.now() + budget;

  const loaded = new Set<string>();
  const own = new Set<string>();
  const outside = new Set<string>();
  const unread = new Map<string, OddFile>();
  /** The scripts of installed packages, and what was found in those that were read. */
  const packaged = new Set<string>();
  const looked = new Set<string>();
  const serverWords: string[] = [];
  let ownBranch = false;
  /** What the next pass leaves out. */
  const standIns = new Set<string>();
  const empty = new Set<string>();
  const external = new Map<string, Set<string>>();
  /** The files inside the root that hold a refused pattern, without it. */
  const edited = new Map<string, Buffer>();
  /** In the second step, the entries of server-rendered pages without their mount(). */
  const mountless = new Map<string, Buffer>();
  /** What a stand-in needs to be for what imports it: the names of a CSS module's, and a file that a style sheet uses as a URL. */
  const classes = new Map<string, Set<string>>();
  const asUrl = new Set<string>();
  /** The lines of a stand-in that esbuild refused: the next one does without them. */
  const refused = new Map<string, Set<string>>();
  /** The files that this pass gave a stand-in for, with the lines that keep their imports. */
  let stood = new Map<string, string[]>();
  /** Those that were edited before this pass: it loads them so. */
  let editedBefore = new Set<string>();
  let pass = 1;

  /** The lines by which the stand-in of a file keeps its imports: for each the first that esbuild has not refused. */
  const keeping = (file: string, sheet: boolean): string[] => {
    const ways = sheet ? cssHead(file).map((statement) => [statement]) : (help.importsOf?.(file) ?? []).map(keepingLines);
    return ways.flatMap((way) => way.find((line) => !refused.get(file)?.has(line)) ?? []);
  };
  /** The stand-in of a file; with `kept`, one that keeps the file's imports. */
  const standIn = (file: string, kept = false): Loaded => {
    const sheet = path.extname(file).toLowerCase() === '.css';
    const lines = kept && !asUrl.has(file) ? keeping(file, sheet) : [];
    stood.set(file, lines);
    if (asUrl.has(file)) return { contents: '', loader: 'empty' };
    if (sheet) {
      const names = [...(classes.get(file) ?? [])].map((name) => `.${cssName(name)}{}`);
      return { contents: [...lines, ...names].join('\n'), loader: /\.module\.css$/i.test(file) ? 'local-css' : 'css' };
    }
    return { contents: [...lines, STAND_IN].join('\n'), loader: 'js' };
  };
  const load = (file: string, attributes: object = {}): Loaded => {
    loaded.add(file);
    const rel = path.relative(root, file);
    const inside = isInsideRel(rel);
    const installed = inNodeModules(inside ? rel : file);
    const why = oddFile(file, installed ? PACKAGE_FILE_CAP : SOURCE_FILE_CAP);
    if (why !== null) {
      unread.set(file, { file, why });
      return standIn(file);
    }
    if (installed && SCRIPT.test(file)) packaged.add(file);
    if (inside && !installed) own.add(file);
    else if (!inside && !installed && hasLoader(file)) {
      outside.add(file);
      return standIn(file);
    }
    if (standIns.has(file)) return standIn(file, inside && !installed);
    for (const ext of empty) if (file.endsWith(ext)) return { contents: '', loader: 'empty' };
    // Not for an import with attributes, which choose another loader: a file that is loaded as text holds no import.
    const contents = Object.keys(attributes).length === 0 ? (edited.get(file) ?? mountless.get(file)) : undefined;
    return contents && { contents, loader: 'default' };
  };

  const errors: BundleError[] = [];
  const seen = new Set<string>();
  /** A file of a message, as esbuild loaded it, which on some disks is the import's own letter case; a package.json that it read through a link, by its real path. */
  const fileOf = (named: unknown): string => {
    if (typeof named !== 'string' || named === '' || named.startsWith('<')) return '';
    const placed = fileNamed(npmDir, named);
    return loaded.has(placed) ? placed : (realOrNull(placed) ?? placed);
  };
  const add = <T>(set: Set<T>, value: T): boolean => !set.has(value) && !!set.add(value);
  /** Notes an error, and leaves out what it refuses; whether that is something new. */
  const note = (m: EsbuildMessage): boolean => {
    const text = String(m.text ?? '');
    const file = fileOf(m.location?.file);
    const about = subjectOf(text);
    const subject = about === null ? '' : fileOf(about.file);
    // An error that a stand-in makes is check's own: the build does not say it.
    const ours = stood.has(subject);
    const pattern = NO_PATTERN.test(text);
    const inside = file !== '' && isInsideRel(path.relative(root, file));
    const line = Number(m.location?.line) || 0;
    const byte = m.location?.column === undefined ? undefined : Number(m.location.column) || 0;
    const quoted = typeof m.location?.lineText === 'string' ? m.location.lineText : undefined;
    // The build says one pattern once of a file: another import by the same one is refused when the first is gone.
    if (!ours && !stood.has(file) && !(pattern && editedBefore.has(file))) {
      // An edited file is not as esbuild quotes it, and no line of it has moved.
      const lineText = editedBefore.has(file) || mountless.has(file) ? undefined : quoted;
      // The file is compared with what esbuild quotes of it only where the CLI may read it.
      const at = file === '' ? { line: 0, column: 0 } : inside ? placeOf(file, line, byte, lineText) : { line, column: byte === undefined || lineText === undefined ? 0 : esbuildColumn(byte, lineText) };
      const key = JSON.stringify([file, at.line, at.column, text]);
      if (add(seen, key)) errors.push({ text, file, ...at });
    }
    const unreadable = fileOf(unquoted(NO_READ.exec(text)?.[1] ?? ''));
    if (loaded.has(unreadable)) return add(standIns, unreadable);
    // A file that no hook saw is one that esbuild reads on its own account: nothing of it can be left out.
    if (file === '' || !loaded.has(file)) return false;
    if (ours && about !== null) {
      if (about.name === undefined) return add(asUrl, subject);
      if (/\.module\.css$/i.test(subject)) {
        if (!classes.has(subject)) classes.set(subject, new Set());
        return add(classes.get(subject)!, about.name);
      }
      // No stand-in has that name to give: what imports it is left out, without a word.
      return !stood.has(file) && add(standIns, file);
    }
    const name = unresolvedName(text);
    if (name !== null) {
      if (!external.has(file)) external.set(file, new Set());
      return add(external.get(file)!, name);
    }
    const loader = noLoaderFor(text);
    if (loader !== null) return loader.ext !== '' && add(empty, loader.ext);
    const lines = stood.get(file);
    if (lines !== undefined) {
      if (!refused.has(file)) refused.set(file, new Set());
      return quoted !== undefined && lines.includes(quoted) && add(refused.get(file)!, quoted);
    }
    // In the later passes the whole file goes: where one pattern is in many places of it, each pass shows one of them.
    const bytes = pattern && inside && pass <= MAX_PASSES / 2 ? withoutPattern(file, line, byte ?? 0, edited.get(file) ?? mountless.get(file)) : null;
    if (bytes !== null) return !!edited.set(file, bytes);
    // A name that a file lacks: that file, where it is one of the bundle's. Anything else: the file that the error is placed in.
    return add(standIns, about?.name !== undefined && NO_EXPORT.test(text) && loaded.has(subject) ? subject : file);
  };

  /** The bundle of the pages without what was left out so far, as the build's first step makes it, or its second (`minify`). */
  const bundle = (minify: boolean) => {
    const names = [...new Set([...external.values()].flatMap((set) => [...set]))];
    const plugin = {
      name: 'forma-check-bundle',
      setup(build: unknown) {
        const api = build as BuildApi;
        if (request.formajs === null) api.onResolve({ filter: /^formajs(?:\/|$)/ }, (args) => ({ path: args.path, external: true }));
        if (names.length > 0) api.onResolve({ filter: namesFilter(names) }, (args) => (external.get(args.importer)?.has(args.path) ? { path: args.path, external: true } : undefined));
        api.onLoad({ filter: /.*/, namespace: 'file' }, (args) => load(args.path, args.with));
      },
    };
    return runBuild(
      esbuild,
      {
        // The build's own options, and nothing else.
        absWorkingDir: npmDir,
        entryPoints: request.entries.map((file, i) => ({ in: file, out: `entry-${i}` })).filter((_, i) => !minify || !request.server?.includes(i)),
        bundle: true,
        write: false,
        metafile: true,
        // write:false, so nothing lands here.
        outdir: path.join(npmDir, NEVER),
        format: 'esm',
        target: 'es2022',
        jsx: 'transform',
        jsxFactory: 'h',
        jsxFragment: 'Fragment',
        minify,
        sourcemap: false,
        logLevel: 'silent',
        ...(typeof request.formajs === 'string' ? { alias: { formajs: request.formajs } } : {}),
        external: [LEFT_OUT],
        plugins: [plugin],
      },
      Math.max(1, ends - Date.now()),
      help.lateError,
    );
  };
  /** One step of the build, made again without what it refuses, until a bundle is clean or nothing new can be left out: what the clean one gave, or why a pass had no answer. */
  const step = async (minify: boolean): Promise<{ result?: unknown; lost?: Lost }> => {
    for (pass = 1; ; pass++) {
      stood = new Map();
      editedBefore = new Set(edited.keys());
      const end = await bundle(minify);
      if (end.kind === 'built') return { result: end.result };
      if (end.kind === 'stalled') return { lost: { why: end.kind, ms: budget } };
      if (end.kind !== 'refused') return { lost: { why: end.kind, ...(end.errno !== undefined ? { errno: end.errno } : {}) } };
      // Every error is noted, whatever the first of them leaves out.
      const fresh = end.messages.map(note).some(Boolean);
      if (!fresh || pass === MAX_PASSES || Date.now() >= ends) return {};
    }
  };
  /** Whether the second step may take more for a file than the first: a style sheet, or what the app itself has in a branch by NODE_ENV, the one thing by which they differ. */
  const differs = (file: string): boolean => {
    const read = own.has(file) && readRegular(file, SOURCE_FILE_CAP);
    return /\.css$/i.test(file) || (read && read.ok && read.text.includes('NODE_ENV'));
  };
  /** Whether a script of a package has a branch by NODE_ENV that may bring a style sheet: it names one, or a file that it loads does, where the step did not take that file. */
  const brings = (file: string, bytes: Buffer): boolean => {
    if (!bytes.includes('NODE_ENV')) return false;
    if (bytes.includes('.css')) return true;
    return [...bytes.toString('latin1').matchAll(LOADS)].some(([, name]) => {
      const tried = filesTried(path.resolve(path.dirname(file), name));
      const to = tried.some((at) => loaded.has(at)) ? undefined : tried.find(isFile);
      const read = to === undefined ? null : readRegularBytes(to, PACKAGE_FILE_CAP);
      return read !== null && read.ok && read.bytes.includes('.css');
    });
  };
  /** Reads the packages' scripts that no step before this one took. */
  const look = (): void => {
    for (const file of packaged.size > PACKAGE_FILES_READ ? [] : packaged) {
      const read = add(looked, file) && readRegularBytes(file, PACKAGE_FILE_CAP);
      if (!read || !read.ok) continue;
      if (read.bytes.includes('use server')) serverWords.push(file);
      ownBranch ||= brings(file, read.bytes);
    }
  };

  const first = await step(false);
  const passes = pass;
  look();
  const found = (inputs: BundleInput[] | null, more: Pick<PageBundle, 'second' | 'lost'> = {}): PageBundle => ({ kind: 'bundle', errors, inputs, own: [...own], outside: [...outside], unread: [...unread.values()], ...(serverWords.length > 0 ? { serverWords } : {}), replaced: [...standIns], passes, ...more });
  const lost = ({ lost }: { lost?: Lost }) => (lost ? { lost } : {});
  if (!('result' in first)) {
    // What the passes before a lost one found is esbuild's verdict already.
    return first.lost && errors.length === 0 ? { kind: 'none', ...first.lost } : found(null, lost(first));
  }
  const inputs = inputsOf(first.result, npmDir);
  if (inputs === null) return { kind: 'none', why: 'stand-in' };
  if (!request.secondStep && !ownBranch && ![...loaded].some(differs)) return found(inputs);

  // A name that the first step did not resolve may stand in another place of the file, for production alone.
  external.clear();
  for (const { entry, start, end } of request.mounts ?? []) {
    const file = realOrNull(request.entries[entry]) ?? request.entries[entry];
    const read = edited.has(file) ? null : readRegularBytes(file, SOURCE_FILE_CAP);
    const bytes = read?.ok ? read.bytes : edited.get(file);
    if (bytes) (edited.has(file) ? edited : mountless).set(file, blanked(bytes, start, end));
  }
  const second = await step(true);
  look();
  const graph = 'result' in second ? inputsOf(second.result, npmDir) : null;
  if (graph === null) return found(inputs, { second: null, ...lost(second) });
  const { outputs } = (second.result as { metafile: { outputs?: Record<string, { inputs: object }> } }).metafile;
  // esbuild names a style sheet after those that it imports.
  const sheets = request.entries.map((_, i) => Object.keys(outputs?.[`${NEVER}/entry-${i}.css`]?.inputs ?? {}).map((name) => fileNamed(npmDir, name)).reverse());
  return found(inputs, { second: { inputs: graph, sheets } });
}

/** The file of a name that esbuild gives, without the query that an import may add to it (`./page.css?inline`). A name in angle brackets is no file (a data: URL), and stays as it is. */
function fileNamed(npmDir: string, name: string): string {
  if (name.startsWith('<')) return name;
  const file = path.resolve(npmDir, name);
  if (!/[?#]/.test(name) || isFile(file)) return file;
  return [...file.matchAll(/[?#]/g)].map(({ index }) => file.slice(0, index)).find(isFile) ?? file;
}

/** An import by a pattern, in esbuild's account of a bundle: one that leads nowhere, by a path with a `*` in it. */
const PATTERN = /^\.\.?\/.*\*/;

/** Whether a file is one that a pattern in a file of the folder `dir` matches: its `**\/*` is any path, and its `*` a part of a name. */
function matcher(dir: string, pattern: string): (file: string) => boolean {
  const slashes = (file: string) => file.split(path.sep).join('/');
  const whole = path.posix.join(slashes(dir), pattern).replace(/[\\^$+?.()|[\]{}]/g, '\\$&').replace(/\*\*\/\*|\*/g, (star) => (star === '*' ? '[^/]*' : '.*'));
  const test = new RegExp(`^${whole}$`);
  return (file) => test.test(slashes(file));
}

/** The files of a build's metafile with their imports, by real path; null when the build gave none. */
function inputsOf(result: unknown, npmDir: string): BundleInput[] | null {
  const metafile = (result as { metafile?: { inputs?: unknown } } | null)?.metafile;
  const inputs = metafile?.inputs;
  if (inputs === null || typeof inputs !== 'object') return null;
  const fileOf = (name: string) => fileNamed(npmDir, name);
  const files = Object.keys(inputs).map(fileOf);
  return Object.entries(inputs as Record<string, { imports?: Array<{ path?: unknown; original?: unknown; external?: unknown }> }>).map(([name, input]) => ({
    file: fileOf(name),
    imports: (Array.isArray(input?.imports) ? input.imports : []).flatMap((to): BundleImport[] => {
      const external = to.external === true;
      const named = typeof to.path === 'string' ? to.path : '';
      const matched = external && PATTERN.test(named) ? files.filter(matcher(path.dirname(fileOf(name)), named)) : [];
      if (matched.length > 0) return matched.map((file) => ({ file, original: named, external: false, pattern: true }));
      return [{ file: external ? '' : fileOf(named), original: typeof to.original === 'string' ? to.original : external ? named : '', external }];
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
