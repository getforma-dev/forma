// The types layer of `forma check` (plan §4 types.ts, step 1.5).
//
// The app's own `typescript` (never this CLI's), over the app's own
// tsconfig.json with noEmit. TypeScript is CommonJS, so createRequire from
// the app's package.json resolves it; its real path must lie under the real
// path of the app's node_modules (a typescript found further up, or through
// a link out of the app, is not loaded). With no typescript installed the
// layer is n/a (D15: never a suggestion to install it). Any other failure of
// the layer (a typescript without the JS API, an exception inside TypeScript,
// an odd tsconfig) also makes it n/a with one info line naming the reason, so
// the compiler and lint findings are kept; only the CLI-002 containment
// refusal stops the check.
//
// Warm (spike 0.1): a session per app keeps a compiler host whose SourceFile
// cache survives between calls (keyed by path and a hash of the file's
// content, so an edit that keeps the size and the mtime is still seen) and a
// createSemanticDiagnosticsBuilderProgram, so a later check in the same
// process (the MCP door keeps it) re-checks only what changed: 13-19 ms
// unchanged on the three templates, against 0.6-0.7 s cold. Each call makes a
// new program, so every import is resolved again (BB-111). The tsconfig is
// re-read every call, so added files and changed options are seen; changed
// options start a new session.
//
// At both doors this runs in a worker thread (BB-153, types-host.ts), and the
// sessions live there.
//
// Each diagnostic becomes `TS<number>` at file:line:col with its flattened
// message, rendered like every other finding.
//
// Containment (plan §10 A1, D58.2): TypeScript may read out of the root (a
// link, an import, a declaration file that tsconfig names: BB-110), but a file
// whose real path is outside the app root is never type-checked and never
// reported. A source file there (not a declaration file) gets one info line
// naming it as `<outside-root>/<basename>`, as the compiler layer names a
// skipped entry; the files of a package that npm links in get one for the
// package (BB-242). One whose real path has a node_modules segment (an
// installed or hoisted package) is skipped without a line. An error in the
// configuration is always reported, in a base above the root too (BB-154).
//
// Bounded reads (BB-022): TypeScript reads with a blocking read, so a FIFO at
// tsconfig.json, at a file it extends or at a source file would never return.
// The tsconfig.json itself is checked first (n/a with one info line); the
// config parser and the compiler host then answer "missing" for any file that
// is not a regular file or is over TYPES_FILE_CAP, without opening it, and
// each such file is named in one info line.

import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { CliRefusal } from './codes.js';
import { inNodeModules, linkedPackages, realOrNull } from './linked-packages.js';
import { notReadInfo, notReadReason, outsideModulesRefusal, readJsonFile, readRegular, type Project } from './project.js';
import { eventHandler, standardAttribute, svgSpelling } from './html-attributes.js';
import { ODD_REASON, oddFile, type OddWhy } from './source-guard.js';
import { shownVersion } from './versions.js';
import { isInsideRel, projectPath, projectText, stripUnsafe, type CatalogueEntry, type LayerState, type RawDiagnostic } from './render.js';

type TypeScript = typeof TS;

const TYPES_CATALOGUE_ENTRY: CatalogueEntry = Object.freeze({
  title: 'TypeScript error',
  why: "The app's own TypeScript, over its tsconfig.json with noEmit, reports this error: what tsc --noEmit reports.",
  fix: "Fix the type error the message names at its file:line; the code (TS<number>) is TypeScript's own.",
});

/** The property a TS2322 says one of jsx.d.ts's attribute types lacks, or null. */
function lackingAttribute(message: string): string | null {
  return /Property '([^']+)' does not exist on type '\w*(?:HTML|SVG)Attributes\b/.exec(message)?.[1] ?? null;
}

/** Whether that type is one of an SVG element's (SVGAttributes<SVGPathElement>), not an HTML element's. */
function onSvgType(message: string): boolean {
  return /does not exist on type '\w*SVG\w*Attributes\b/.test(message);
}

/** The errors Forma 3.2's own types give for code its rules ask for, by a part of their message, and the form that passes (BB-117, BB-118). */
const FORMA_TYPE_FIXES: readonly { codes: readonly string[]; message: string | ((message: string) => boolean); fix: string | ((message: string) => string) }[] = [
  {
    // TS2345 where the row is a function with a block body.
    codes: ['TS2322', 'TS2345'],
    message: "Type 'Element' is not assignable to type 'string | number | HTMLElement'",
    fix: "In a createList row, cast the JSX it returns: (<li>…</li>) as HTMLElement (Forma 3.2's types need it)",
  },
  {
    codes: ['TS2786'],
    message: "Its return type 'unknown' is not a valid JSX element",
    fix: "Type the browserOnly component: browserOnly(Impl) as (props: Props) => HTMLElement (Forma 3.2's types need it)",
  },
  {
    // A camelCase SVG name (vectorEffect): in an <svg> the compiler refuses it (BUILD-610), so the line names SVG's spelling.
    codes: ['TS2322'],
    message: (message) => onSvgType(message) && svgSpelling(lackingAttribute(message) ?? '') !== null,
    fix: (message) =>
      `Write it ${svgSpelling(lackingAttribute(message) ?? '')}, as SVG does (in an <svg> the compiler reads only that spelling); if TypeScript still lacks it, declare that spelling in admin/src/jsx.d.ts as \`forma docs recipes/form-post\` shows`,
  },
  {
    // A standard attribute the page still renders (inputmode, datetime), on one of jsx.d.ts's attribute types.
    codes: ['TS2322'],
    message: (message) => standardAttribute(lackingAttribute(message) ?? '', onSvgType(message)),
    fix: "Forma 3.2's JSX types lack some standard attributes; use the spelling TypeScript suggests, or declare it in admin/src/jsx.d.ts as `forma docs recipes/form-post` shows",
  },
  {
    // An event handler Forma wires that its types lack (onToggle, onDragStart): kept, and declared (BB-214).
    codes: ['TS2322'],
    message: (message) => eventHandler(lackingAttribute(message) ?? ''),
    fix: (message) => {
      const name = lackingAttribute(message);
      // A spelling TypeScript suggests (onMousemove: 'Did you mean onMouseMove?') is the fix it names first.
      const suggested = /Did you mean '([A-Za-z][\w-]*)'\?/.exec(message)?.[1];
      const wired = `Forma wires ${name} as an event handler, but its JSX types lack it: keep it, and declare it on HTMLAttributes in admin/src/jsx.d.ts as a function (${name}?: (e: Event) => void), as \`forma docs recipes/form-post\` shows`;
      return suggested === undefined ? wired : `Write it ${suggested}, the spelling TypeScript suggests. If ${name} is the one you mean, ${wired}`;
    },
  },
  {
    // Any other name there (React's key and defaultValue, a misspelt name): the page would ship it dead (BB-197).
    codes: ['TS2322'],
    message: (message) => lackingAttribute(message) !== null,
    fix: "This is no attribute of HTML that Forma renders: correct its spelling, or remove it; React's defaultValue is value= in Forma, and a row's key is createList's key function",
  },
];

/**
 * Forma's own JSX file compiles clean: an error placed in it (TS2430 'incorrectly
 * extends', TS2717) comes of a name the app declares in its jsx.d.ts (BB-205).
 */
const FORMA_JSX_FIX =
  "Your admin/src/jsx.d.ts causes this error in Forma's jsx.d.ts: a name on the base HTMLAttributes must take a type every element's own type for it fits (for max and value: string | number | (() => string | number)), or declare it on the element's own interface";

/** Whether a file is @getforma/core's dist/jsx.d.ts, in a node_modules folder. */
function inFormaJsx(file: string): boolean {
  return /(?:^|[\\/])node_modules[\\/]@getforma[\\/]core[\\/]dist[\\/]jsx\.d\.ts$/.test(file);
}

/**
 * For an error inside an installed package, where the next npm ci undoes an
 * edit (D82a, BB-299). skipLibCheck passes over the type errors of every .d.ts
 * file, the app's own too, but not over what TypeScript cannot parse, nor over
 * source that a package ships as .ts.
 */
function packageFix(file: string): string {
  return /\.d\.(?:[^\\/]+\.)?[cm]?ts$/.test(file)
    ? 'This error is in an installed package\'s own types, not the app\'s to edit. Set "skipLibCheck": true under compilerOptions in admin/tsconfig.json: TypeScript then passes over errors in .d.ts files, except syntax errors. Or install another version of the package'
    : "This error is in an installed package's own source, not the app's to edit. Install another version of the package";
}

/**
 * The catalogue entry of a TypeScript error; a TypeScript-only app has no
 * admin/ folder, so its fix lines name src/ and tsconfig.json at the app root.
 * `file`: from the app root, which may itself stand in a node_modules folder.
 */
export function typesCatalogue(code: string, message = '', mode?: Project['mode'], file = ''): CatalogueEntry {
  const known = ['TS2430', 'TS2717'].includes(code) && inFormaJsx(file)
    ? { fix: FORMA_JSX_FIX }
    : inNodeModules(file)
      ? { fix: packageFix(file) }
      : FORMA_TYPE_FIXES.find((f) => f.codes.includes(code) && (typeof f.message === 'string' ? message.includes(f.message) : f.message(message)));
  if (!known) return TYPES_CATALOGUE_ENTRY;
  const fix = typeof known.fix === 'string' ? known.fix : known.fix(message);
  return { ...TYPES_CATALOGUE_ENTRY, fix: mode === 'ts-only' ? fix.replace(/admin\/(?=src\/|tsconfig\.json)/g, '') : fix };
}

/** Whether a code is a TypeScript diagnostic code (TS<number>). */
export const TS_CODE = /^TS\d{1,5}$/;

export interface TypesLayer {
  state: LayerState;
  info: string[];
  diagnostics: RawDiagnostic[];
  /** Wall time of the check itself (TypeScript loaded), in ms; for the warm measurement. */
  ms?: number;
  /** Whether this call reused a warm session. */
  warm?: boolean;
  version?: string;
}

/**
 * The most of one file the types layer lets TypeScript read. Above the 4 MiB
 * source cap of the compiler layer: generated declaration files of real
 * packages run to several MiB, and a file treated as missing is a TS2307.
 */
export const TYPES_FILE_CAP = 16 * 1024 * 1024;

/** Files TypeScript asked for that it was not given, by resolved path. A warm program does not ask again, so they are kept while they stay odd. */
type Unread = Map<string, OddWhy>;

/** False, and noted in `unread`, for a file TypeScript must not open. */
function readable(file: string, unread: Unread): boolean {
  const why = oddFile(file, TYPES_FILE_CAP);
  if (why !== null) unread.set(path.resolve(file), why);
  return why === null;
}

interface Session {
  ts: TypeScript;
  optionsKey: string;
  host: TS.CompilerHost;
  unread: Unread;
  builder?: TS.SemanticDiagnosticsBuilderProgram;
  /** Where the imports of the builder's program resolved to. */
  resolved?: Resolutions | null;
  /** The files of the builder's program that declare for other files: see declaring(). */
  declaring?: string;
}

/** Where each import of a program resolved to ('' for nowhere), by file, name and mode. */
type Resolutions = Map<string, string>;

/**
 * The resolutions of a program, or null when TypeScript does not show them:
 * Program.resolvedModules is its own field (5.3 and later), read and never
 * written, and without it every check of a session is a full one.
 */
function resolutions(program: TS.Program): Resolutions | null {
  type Names = { forEach(each: (found: { resolvedModule?: { resolvedFileName: string } }, name: string, mode: unknown) => void): void };
  const files = (program as TS.Program & { resolvedModules?: Map<string, Names> }).resolvedModules;
  if (!(files instanceof Map)) return null;
  const out: Resolutions = new Map();
  files.forEach((names, file) => names.forEach((found, name, mode) => out.set(JSON.stringify([file, name, mode]), found.resolvedModule?.resolvedFileName ?? '')));
  return out;
}

/** Whether every import that is in both programs resolved to the same file: a new import is in a file that changed. */
function sameResolutions(before: Resolutions, now: Resolutions): boolean {
  for (const [key, file] of now) if ((before.get(key) ?? file) !== file) return false;
  return true;
}

/**
 * The files of a program that declare names for files that do not import them
 * (a script, `declare global`, `declare module '...'`), each with its version.
 * TypeScript's builder does not see every file that a change to one reaches.
 */
function declaring(ts: TypeScript, program: TS.Program): string {
  const widely = (st: TS.Statement): boolean => ts.isModuleDeclaration(st) && (ts.isStringLiteral(st.name) || (st.flags & ts.NodeFlags.GlobalAugmentation) !== 0);
  const files = program.getSourceFiles().filter((sf) => !ts.isExternalModule(sf) || sf.statements.some(widely));
  return JSON.stringify(files.map((sf) => [sf.fileName, (sf as TS.SourceFile & { version?: string }).version]));
}

const sessions = new Map<string, Session>();

/** Drops every warm session (tests; a door that changes root). */
export function resetTypesSessions(): void {
  sessions.clear();
}

/** The types layer cannot run on this install; the layer is n/a with this reason (not a refusal). */
export class TypesUnavailable extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'TypesUnavailable';
  }
}

/**
 * The app's own typescript, or null when it is not installed in its
 * node_modules. Refuses with CLI-002 when it resolves outside them; throws
 * TypesUnavailable when it cannot be resolved or has no JS API.
 */
export interface LoadedTypeScript {
  ts: TypeScript;
  /** Real path of the loaded module. */
  file: string;
}

export function loadTypeScript(npmDir: string): LoadedTypeScript | null {
  const nodeModules = path.join(npmDir, 'node_modules');
  const packageJson = path.join(nodeModules, 'typescript', 'package.json');
  if (!existsSync(packageJson)) return null;
  // Node's own resolver reads typescript/package.json; a FIFO or device there
  // would block it for good (BB-026), so the layer is n/a instead.
  const oddPackage = oddFile(packageJson, TYPES_FILE_CAP);
  if (oddPackage !== null) throw new TypesUnavailable(notReadInfo('node_modules/typescript/package.json', oddPackage));
  // BB-059: the entry comes from typescript's own package.json. Asking Node to
  // resolve 'typescript' from admin/package.json makes its resolver read that
  // file as the requiring package's scope, so a broken admin/package.json
  // failed the lookup of a typescript that is installed, and the reason given
  // named the wrong thing. Each failure below names its own cause.
  const read = readJsonFile(packageJson, TYPES_FILE_CAP);
  if (!read.ok) {
    const why = read.why === 'not-json' ? 'it is not valid JSON' : notReadReason(read.why === 'missing' ? 'unreadable' : read.why);
    throw new TypesUnavailable(`node_modules/typescript/package.json was not read: ${why}`);
  }
  const { main, version } = read.value !== null && typeof read.value === 'object' ? (read.value as { main?: unknown; version?: unknown }) : {};
  const nativeApi = typeof version === 'string' && Number(/^(\d+)\./.exec(version)?.[1]) >= 7
    ? `TypeScript ${projectText(stripUnsafe(version), 80)} has no JavaScript API for forma; TypeScript 5 or 6 has one`
    : null;
  if (typeof main !== 'string' || main === '') {
    throw new TypesUnavailable(nativeApi ?? 'node_modules/typescript/package.json names no main entry');
  }
  const shownMain = projectText(stripUnsafe(main), 80);
  let file: string;
  let realModules: string;
  try {
    file = realpathSync.native(path.resolve(path.dirname(packageJson), main));
    realModules = realpathSync.native(nodeModules);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new TypesUnavailable(
      code === 'ENOENT' || code === 'ENOTDIR'
        ? `typescript's entry ${shownMain} is missing from node_modules`
        : `typescript's entry ${shownMain} could not be resolved (${errnoName(err)})`,
    );
  }
  const rel = path.relative(realModules, file);
  if (rel === '' || !isInsideRel(rel)) {
    throw outsideModulesRefusal(npmDir, 'typescript', file);
  }
  let ts: TypeScript;
  try {
    // Required from its own file: no other package's package.json is read on the way.
    ts = createRequire(file)(file) as TypeScript;
  } catch (err) {
    throw new TypesUnavailable(`the installed typescript failed to load (${errorName(err)})`);
  }
  if (typeof ts?.createSemanticDiagnosticsBuilderProgram !== 'function') {
    throw new TypesUnavailable(nativeApi ?? 'the installed typescript has no JS API (createSemanticDiagnosticsBuilderProgram)');
  }
  return { ts, file };
}

/** An errno code for an info line (EACCES, ELOOP), or `error`: never the message, which may hold a path. */
function errnoName(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && /^E[A-Z0-9_]{1,30}$/.test(code) ? code : 'error';
}

/** An error's class name for an info line: never its message, which may quote project text or paths. */
function errorName(err: unknown): string {
  const name = err instanceof Error ? err.name : typeof err;
  return /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(name) ? name : 'error';
}

/** A hash of the file's content, or null when it cannot be read (or must not be: BB-022). */
function stamp(fileName: string): string | null {
  try {
    // One descriptor (BB-032): the size is checked on the file that is read.
    const read = readRegular(fileName, TYPES_FILE_CAP);
    return read.ok ? createHash('sha256').update(read.text).digest('base64') : null;
  } catch {
    return null;
  }
}

/**
 * A compiler host whose SourceFiles survive between calls while the file is
 * unchanged. Its readFile and fileExists answer "missing" for a file that is
 * not a regular file or is over the cap (getSourceFile and module resolution
 * both go through them), noting it in `unread`.
 */
function cachingHost(ts: TypeScript, options: TS.CompilerOptions, unread: Unread): TS.CompilerHost {
  const host = ts.createCompilerHost(options, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (fileName) => (readable(fileName, unread) ? readFile(fileName) : undefined);
  host.fileExists = (fileName) => readable(fileName, unread) && fileExists(fileName);
  const cache = new Map<string, { stamp: string; sf: TS.SourceFile }>();
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
    const lang =
      typeof languageVersionOrOptions === 'object'
        ? `${languageVersionOrOptions.languageVersion}:${languageVersionOrOptions.impliedNodeFormat ?? ''}`
        : String(languageVersionOrOptions);
    const key = `${lang}|${fileName}`;
    const now = stamp(fileName);
    const hit = cache.get(key);
    if (hit && now !== null && hit.stamp === now && !shouldCreateNewSourceFile) return hit.sf;
    const sf = read(fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
    if (sf && now !== null) {
      (sf as TS.SourceFile & { version?: string }).version = now;
      cache.set(key, { stamp: now, sf });
    } else cache.delete(key);
    return sf;
  };
  return host;
}

// Options that only concern emit (or its bookkeeping) and that TypeScript
// ties to one another: one set, so that none is left without the option it
// needs (BB-109: declarationDir without declaration is TS5069).
const EMIT_ONLY = [
  'composite',
  'incremental',
  'tsBuildInfoFile',
  'declaration',
  'declarationDir',
  'declarationMap',
  'emitDeclarationOnly',
  'isolatedDeclarations',
  'sourceMap',
  'inlineSourceMap',
  'inlineSources',
  'sourceRoot',
  'mapRoot',
  'outFile',
] as const;

// Options that only make TypeScript print (BB-152: traceResolution writes to
// the process's stdout).
const PRINT_ONLY = ['traceResolution', 'explainFiles', 'listFiles', 'listEmittedFiles', 'diagnostics', 'extendedDiagnostics', 'generateCpuProfile', 'generateTrace'] as const;

/** One TS diagnostic as a finding; one with no file (a global one such as TS2318) is located at the tsconfig. */
function toRaw(ts: TypeScript, d: TS.Diagnostic, configPath: string): RawDiagnostic | null {
  if (d.category !== ts.DiagnosticCategory.Error && d.category !== ts.DiagnosticCategory.Warning) return null;
  const out: RawDiagnostic = {
    layer: 'types',
    code: `TS${d.code}`,
    strict: d.category === ts.DiagnosticCategory.Error,
    page: '',
    file: configPath,
    line: 0,
    column: 0,
    message: ts.flattenDiagnosticMessageText(d.messageText, ' '),
  };
  if (d.file) {
    out.file = path.resolve(d.file.fileName);
    out.quotes = out.file;
    if (d.start !== undefined) {
      const p = d.file.getLineAndCharacterOfPosition(d.start);
      out.line = p.line + 1;
      out.column = p.character + 1;
    }
  }
  return out;
}

/**
 * Runs the app's TypeScript over its tsconfig.json, warm when this process
 * checked the app before. Any failure but the CLI-002 refusal makes the layer
 * n/a with one info line. `load` resolves the app's typescript; the MCP door
 * passes its session's, which resolves it once (src/core/toolchain.ts).
 */
export function typesLayer(project: Project, load: (npmDir: string) => LoadedTypeScript | null = loadTypeScript): TypesLayer {
  let sessionKey: string | undefined;
  try {
    return runTypes(project, load, (key) => (sessionKey = key));
  } catch (err) {
    if (err instanceof CliRefusal) throw err;
    if (sessionKey !== undefined) sessions.delete(sessionKey);
    const reason = err instanceof TypesUnavailable ? err.message : `the app's typescript threw an error (${errorName(err)})`;
    return { state: 'n/a', info: [`types layer n/a: ${reason}`], diagnostics: [] };
  }
}

/** Whether a file's real path is outside the real app root (memoized for one call). */
export function outsideRoot(root: string): (file: string) => string | null {
  const realRoot = realOrNull(root) ?? root;
  const memo = new Map<string, string | null>();
  return (file) => {
    if (memo.has(file)) return memo.get(file)!;
    const real = realOrNull(file);
    const out = real !== null && !isInsideRel(path.relative(realRoot, real)) ? real : null;
    memo.set(file, out);
    return out;
  };
}

/** A script by its name: not JSON, which TypeScript has as a source file too. */
const SCRIPT = /\.[cm]?[jt]sx?$/i;

function runTypes(project: Project, load: (npmDir: string) => LoadedTypeScript | null, onSession: (key: string) => void): TypesLayer {
  const layer: TypesLayer = { state: 'n/a', info: [], diagnostics: [] };
  const npmDir = project.npmDir;
  const where = project.mode === 'stack' ? 'admin/' : 'the app root';
  const loaded = load(npmDir);
  if (!loaded) {
    layer.info.push(`types layer n/a: typescript is not installed in ${where}`);
    return layer;
  }
  const { ts } = loaded;
  const configPath = path.join(npmDir, 'tsconfig.json');
  if (!existsSync(configPath)) {
    layer.info.push(`types layer n/a: no tsconfig.json in ${where}`);
    return layer;
  }
  // A FIFO or device at tsconfig.json would block TypeScript's read (BB-022).
  const oddConfig = oddFile(configPath, TYPES_FILE_CAP);
  if (oddConfig !== null) {
    layer.info.push(`types layer n/a: ${notReadInfo('tsconfig.json', oddConfig)}`);
    return layer;
  }
  const t0 = performance.now();
  const sessionKey = `${loaded.file}|${configPath}`;
  // Kept from the session's earlier calls while each file is still odd.
  const unread: Unread = new Map([...(sessions.get(sessionKey)?.unread ?? [])].filter(([file, why]) => oddFile(file, TYPES_FILE_CAP) === why));
  // The config parser reads what the tsconfig extends through this. What it
  // was not given is kept apart from the source files: see below.
  const configUnread: Unread = new Map();
  const configSys: TS.System = {
    ...ts.sys,
    readFile: (file, encoding) => (readable(file, configUnread) ? ts.sys.readFile(file, encoding) : undefined),
    fileExists: (file) => readable(file, configUnread) && ts.sys.fileExists(file),
  };
  // BB-052: a tsconfig.json that could not be read (EACCES) has no config at
  // all. tsc prints TS5083 and stops; TypeScript's API hands back an empty
  // config, and going on with default options would report errors the app
  // does not have. One that does not parse still has a config and goes on, as
  // tsc does.
  const own = readRegular(configPath, TYPES_FILE_CAP);
  if (!own.ok) {
    layer.info.push(own.why === 'missing' ? `types layer n/a: no tsconfig.json in ${where}` : `types layer n/a: ${notReadInfo('tsconfig.json', own.why)}`);
    return layer;
  }
  // TypeScript is given the path with `/` separators, as tsc gives it: its
  // JSON parser names the source file as written and the parse diagnostics by
  // the normalized name, then asserts that the two are equal, so a backslash
  // path (Windows) and a syntax error in tsconfig.json threw a Debug Failure
  // and the layer was n/a where macOS reports the TS1xxx (BB-052, round 2).
  const tsConfigPath = configPath.split(path.sep).join('/');
  const read = ts.readConfigFile(tsConfigPath, configSys.readFile);
  const parsed = ts.parseJsonConfigFileContent(read.config ?? {}, configSys, npmDir.split(path.sep).join('/'), undefined, tsConfigPath);
  // The same when the CLI itself withheld a config in the `extends` chain (a
  // FIFO, a file over the cap): TypeScript saw it as missing and went on with
  // part of the options, which are then not the app's.
  if (configUnread.size > 0) {
    layer.info.push("types layer n/a: tsconfig.json extends a config that was not read, so the options are not the app's");
    for (const [file, why] of [...configUnread].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      layer.info.push(`types layer skipped ${projectPath(file, { root: project.root })}: it ${ODD_REASON[why]}`);
    }
    return layer;
  }
  const options: TS.CompilerOptions = { ...parsed.options, noEmit: true };
  for (const key of [...EMIT_ONLY, ...PRINT_ONLY]) delete options[key];
  const optionsKey = JSON.stringify(options);
  // What parseJsonConfigFileContent leaves out: with it, as tsc has it, a
  // program reports what it finds in the tsconfig.json of a referenced
  // project too, and an option's error where the option is (BB-154).
  options.configFile = ts.readJsonConfigFile(tsConfigPath, configSys.readFile);
  onSession(sessionKey);
  let session = sessions.get(sessionKey);
  const warm = session !== undefined && session.optionsKey === optionsKey && session.ts === ts;
  if (!warm) {
    session = { ts, optionsKey, host: cachingHost(ts, options, unread), unread };
    sessions.set(sessionKey, session);
  } else {
    // The warm host notes into the session's own map: carry this call's over.
    session!.unread.clear();
    for (const [file, why] of unread) session!.unread.set(file, why);
  }
  const s = session!;
  const configErrors = [...(read.error ? [read.error] : []), ...parsed.errors];
  const outside = outsideRoot(project.root);
  const skipped = new Set<string>();
  const packages = linkedPackages(project);
  // An installed package (its real path is under a node_modules) is skipped
  // without a line, and a linked one has one line for all its files, so
  // packages cannot flood the answer (BB-242). TypeScript names a linked
  // package's file by its real path, and knows that a package's name led there.
  const skip = (file: string, real: string, byName: boolean) => {
    if (inNodeModules(real)) return;
    const unread = packages.unread(real, byName || inNodeModules(file));
    if (unread === null) skipped.add(`types layer skipped ${projectPath(real, { root: project.root })}: its real path is outside the app root`);
    else if (SCRIPT.test(real)) skipped.add(unread);
  };
  // A root name outside the app stays: what it declares is the app's too (BB-110).
  const rootNames = parsed.fileNames.filter((f) => readable(f, s.unread));
  // A new program every time, over the cached source files: one that is given
  // the old program takes the old resolutions of unchanged files from it
  // (BB-111). The old builder's findings are taken over only while the imports
  // resolve as they did and no file that declares for the others changed.
  const program = ts.createProgram({
    rootNames,
    options,
    host: s.host,
    configFileParsingDiagnostics: configErrors,
    ...(parsed.projectReferences ? { projectReferences: parsed.projectReferences } : {}),
  });
  const resolved = resolutions(program);
  const declares = declaring(ts, program);
  const same = resolved !== null && s.resolved != null && sameResolutions(s.resolved, resolved) && s.declaring === declares;
  s.resolved = resolved;
  s.declaring = declares;
  s.builder = ts.createSemanticDiagnosticsBuilderProgram(program, s.host, same ? s.builder : undefined, configErrors);
  const b = s.builder;
  // The builder has taken over the findings of every unchanged file. This
  // drops those of the files a changed one reaches, which it does only when
  // asked for the affected files one by one; none is checked here.
  b.getSemanticDiagnosticsOfNextAffectedFile(undefined, () => true);
  const inside: TS.SourceFile[] = [];
  for (const sf of b.getProgram().getSourceFiles()) {
    const real = outside(sf.fileName);
    if (real === null) inside.push(sf);
    else if (!sf.isDeclarationFile) skip(sf.fileName, real, b.getProgram().isSourceFileFromExternalLibrary(sf));
  }
  const config = [...b.getConfigFileParsingDiagnostics(), ...b.getOptionsDiagnostics()];
  const all = [
    ...config,
    ...b.getGlobalDiagnostics(),
    ...inside.flatMap((sf) => b.getSyntacticDiagnostics(sf)),
    ...inside.flatMap((sf) => b.getSemanticDiagnostics(sf)),
  ];
  const seen = new Set<string>();
  for (const d of all) {
    const raw = toRaw(ts, d, configPath);
    if (!raw) continue;
    // An error in the configuration is the app's wherever its file is (BB-154).
    if (d.file && outside(d.file.fileName) !== null && !config.includes(d)) continue;
    const k = JSON.stringify([raw.code, raw.file, raw.line, raw.column, raw.message]);
    if (seen.has(k)) continue;
    seen.add(k);
    layer.diagnostics.push(raw);
  }
  for (const [file, why] of s.unread) {
    if (inNodeModules(file)) continue;
    skipped.add(`types layer skipped ${projectPath(file, { root: project.root })}: it ${ODD_REASON[why]}`);
  }
  layer.info.push(...[...skipped].sort());
  // BB-140: a run that had none of the app's own files checked nothing.
  if (inside.some((sf) => !inNodeModules(path.relative(project.root, sf.fileName)))) layer.state = 'ran';
  else layer.info.unshift(`types layer n/a: ${parsed.fileNames.length > 0 ? '' : `tsconfig.json lists no file${parsed.projectReferences?.length ? ', only references' : ''}, so `}TypeScript had no file of the app to check`);
  layer.ms = Math.round((performance.now() - t0) * 10) / 10;
  layer.warm = warm;
  layer.version = shownVersion(String(ts.version));
  return layer;
}
