// The compiler layer of `forma check` (plan §4 compiler.ts, D14, D15, D36).
//
// Loading (D14): the app's own @getforma/compiler is imported from the file its
// package.json names in exports['.'].import, after checking that the file's
// real path lies under the real path of the app's node_modules. createRequire
// cannot resolve it: the package exports only `import`. esbuild is loaded from
// the app's node_modules the same way (its package.json has `main` and no
// `exports`). Nothing is installed and nothing outside node_modules is imported.
//
// Engine (D36): each SSR entry goes through the app's exported
// formaSsrPlugin({navigationOwner, onDiagnostics}) inside the app's
// esbuild.build({write:false, bundle:true, packages:'external'}). That runs the
// compiler and esbuild only: no app module is evaluated, build.ts, npm and
// cargo never run, and nothing is written. Navigation-owner outlet rules,
// which generateRealIr misses at 3.2.0, are caught.
//
// Catch-inside (plan §4): a PropsSchemaError or EntryPolicyError thrown by the
// walk must not lose the diagnostics reported before it. The plugin reports
// the thrown one into the open collector and hands the whole array to
// onDiagnostics before esbuild fails the build; the build's rejection is caught
// here, the array kept, and a coded error the array lacks (matched on its code,
// the classes are not exported) is added. Findings are deduped on
// [code, file, line, column, message], as the plugin does.

import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliRefusal } from './codes.js';
import type { CatalogueEntry, CatalogueLookup, RawDiagnostic } from './render.js';
import type { SsrEntry } from './entries.js';
import { LOAD_GUARD, loadGuardPlugin, SOURCE_FILE_CAP, type OddFile, type OddWhy } from './source-guard.js';
import { esbuildFolder, outsideModulesRefusal, readJsonFile, readRegular, reinstallLine, type RunsIn } from './project.js';
import { projectText } from './render.js';
import { lostPackage, shownVersion, versionInText } from './versions.js';

/** A diagnostic as @getforma/compiler 3.2 hands it to onDiagnostics. */
interface CompilerDiagnostic {
  code: string;
  file: string;
  line: number;
  column: number;
  message: string;
  strict?: boolean;
  chain?: Array<{ component: string; file: string; line: number; column: number }>;
}

export interface EsbuildMessage {
  id?: string;
  text?: string;
  pluginName?: string;
  location?: { file?: string; line?: number; column?: number; lineText?: string } | null;
}

// The plugin and build shapes the engine relies on; the real types live in the
// app's packages, which are not dependencies of the CLI.
export type SsrPluginFactory = (options: Record<string, unknown>) => unknown;
export type EsbuildBuild = (options: Record<string, unknown>) => Promise<unknown>;

export interface LoadedCompiler {
  version: string;
  /** Real path of the imported module. */
  file: string;
  formaSsrPlugin: SsrPluginFactory;
  catalogue: CatalogueLookup;
  /** The catalogue's rows by code, for the worker's answer (compiler-host.ts): plain data, as a lookup is not. */
  rows?: ReadonlyMap<string, CatalogueEntry>;
  /** It exports analyzeReactiveReadsFrom (3.3 and later), so it reports BUILD-304 itself. */
  reportsReactiveReads: boolean;
  /** Its getSsrEntryProducts: what the plugin recorded of each entry's product on a build's result (BB-204). */
  entryProducts?: (result: unknown) => unknown;
}

/** What a run needs of a compiler that is loaded on another thread. */
export type CompilerFacts = Omit<LoadedCompiler, 'formaSsrPlugin' | 'rows' | 'entryProducts'>;

export interface LoadedEsbuild {
  version: string;
  file: string;
  build: EsbuildBuild;
  stop?: () => unknown;
  /**
   * Says a build this handle started will never settle (its deadline passed,
   * BB-030) or that the service died (BB-031): the service is stopped, which
   * kills its child, and the next build() starts a new one. A session's handle
   * stops it at once when it is the only holder, and otherwise when the last
   * other call releases the service (D57 as D65d updates it, toolchain.ts);
   * where it is absent (the shell door's one run) stop() does the same.
   */
  abandon?: () => unknown;
}

/** A finding that is not a compiler code: the entry could not be bundled at all. */
export const BUNDLE_FAILURE = 'CHECK-001';
/** What a CHECK-001 says after esbuild's words of a module of Node.js that was not resolved. */
export const NODE_ONLY = 'a module of Node.js, which a browser does not have';
/** What a CHECK-001 says of a path that a style sheet writes with a slash in front. */
export const SERVER_ROOT = "a path from the server's root";
/**
 * What to write in place of a page's import of a style sheet: tried with
 * @getforma/build 3.2.0, the templates' server and a browser (BB-303). That
 * build takes the first input alone with `tailwind: true`, so each sheet has an
 * entry of its own; it copies a sheet as it is, and the browser passes over an
 * @import that stands after a rule, so the sheet that it names comes first; the
 * server's policy allows data: for pictures and not for fonts; and in a sheet of
 * its own Tailwind knows an @apply only by an @reference (BB-309). It names no
 * package: a page need not build with the one that is the example (BB-317).
 * With TAKES and the code's own fix line it fills CATALOGUE_CAP (render.ts).
 */
export const SHEET_FIX = `In place of a style sheet's import, put { input: 'node_modules/<package>/<file>.css', outfile: 'widget.css' } in cssEntries of build.ts, and 'widget' in the css list of its routes. It is copied as it is: write pictures as data: URLs, fonts as url("/_assets/<file>.woff2"), with the files in fontDir. A sheet that it @imports is not followed: name that one too, before it, as input: ['a.css', 'b.css']. Only an entry with tailwind: true, of one file, follows an @import and knows @apply, after an @reference to the app's Tailwind sheet.`;
const TAKES = 'The build takes only .ts, .tsx, .js, .jsx, .json, .css and .txt.';
/** What to write in place of a page's import of a picture: tried with the templates' servers and a browser (BB-305). */
export const PICTURE_FIX = `${TAKES} The server gives a picture: in src/main.rs, add #[derive(Embed)] #[folder = "admin/src/pictures/"] struct Pictures; and .route("/pictures/{*filename}", get(assets::serve_asset::<Pictures>)). Write <img src="/pictures/<file>"> in the page; in a navigation group, which takes no <img>, a CSS background.`;
/** The same in an app without a Rust server (BB-311). */
export const OWN_SERVER_PICTURE_FIX = `${TAKES} The app's own server gives a picture: let it serve a folder of them at /pictures/, and write <img src="/pictures/<file>"> in the page.`;
/** The languages of style sheets that the build does not know, by the extension of a file. */
export const SHEET_LANGUAGES: ReadonlyMap<string, string> = new Map([['.scss', 'Sass'], ['.sass', 'Sass'], ['.less', 'Less'], ['.styl', 'Stylus']]);
/** What to do with a file in one of them (BB-310): an entry of cssEntries copies it as it is, and no rule of it works. */
export const compiledSheetFix = (language: string): string =>
  `The build knows no ${language}: compile the file to .css first, or take the .css that its package brings. In place of the import, put { input: 'src/styles/page.css', outfile: 'page.css' } in cssEntries of build.ts, and 'page' in the css list of its routes.`;
/** What to do with a sheet that begins with Tailwind and that a page imports (BB-322): people took that line out. */
export const TAILWIND_FIX =
  "Only an entry of cssEntries with tailwind: true knows Tailwind. Where one makes this sheet already, take the import of it out of the page. Else put the sheet there in place of its import, with its name in the css list of the page's routes, and with an @reference to the app's Tailwind sheet in place of this line.";
export const CLI_CATALOGUE: Readonly<Record<string, CatalogueEntry>> = Object.freeze({
  [BUNDLE_FAILURE]: {
    title: 'An entry could not be compiled',
    why: "The app's build stops here. esbuild or the compiler refused a page's entry, or something that the page imports: a syntax error, an import or a file that is not there, a name that the other file does not export, a file type or a package that cannot be bundled for a browser, a build.ts that the build refuses, or an uncoded compiler failure. Other findings of the same file may be hidden behind it.",
    fix: 'Fix the error the message names; forma verify build reports the same failure from the real build.',
  },
});

/** The finding for an entry that build.ts declares and that names no file (BB-126): the build fails on that path. */
export function missingEntry(layer: 'compiler' | 'lint', page: string, file: string): RawDiagnostic {
  return { layer, code: BUNDLE_FAILURE, strict: true, page, file, line: 0, column: 0, message: 'build.ts names this entry, but it does not exist' };
}

function readPackageJson(dir: string): Record<string, unknown> | null {
  // Through the bounded read (BB-026): the package.json of a tool under the app's node_modules.
  const read = readJsonFile(path.join(dir, 'package.json'));
  return read.ok && read.value !== null && typeof read.value === 'object' ? (read.value as Record<string, unknown>) : null;
}

/** The ESM entry a package declares: exports['.'].import (or a string export), else `main` when allowed; or that of another `entry`. */
export function importTarget(pkg: Record<string, unknown>, allowMain: boolean, entry = '.'): string | null {
  const exp = pkg.exports;
  if (typeof exp === 'string') return entry === '.' ? exp : null;
  if (exp !== null && typeof exp === 'object') {
    const dot = (exp as Record<string, unknown>)[entry];
    if (typeof dot === 'string') return dot;
    if (dot !== null && typeof dot === 'object') {
      const imp = (dot as Record<string, unknown>).import;
      if (typeof imp === 'string') return imp;
      if (imp !== null && typeof imp === 'object' && typeof (imp as Record<string, unknown>).default === 'string') {
        return (imp as Record<string, unknown>).default as string;
      }
      if (allowMain && typeof (dot as Record<string, unknown>).default === 'string') return (dot as Record<string, unknown>).default as string;
    }
    return null;
  }
  if (allowMain && typeof pkg.main === 'string') return pkg.main;
  return null;
}

/** CLI-003 for a package that cannot be used as it is installed: `what`, the install that restores it (or `instead`), then `after` in the message. */
function reinstall(npmDir: string, at: RunsIn | undefined, what: string, detail?: Record<string, unknown>, after = '', instead?: string): CliRefusal {
  const { says, run, next, why } = reinstallLine(npmDir, at, process.env, true, instead);
  return new CliRefusal('CLI-003', `${what}; ${says(`run ${run}${after}${why}`)}`, [next], detail);
}

/**
 * Resolves `node_modules/<name>`'s entry file, or that of `pkgDir`, and checks
 * that its real path lies under the real path of `npmDir/node_modules`; refuses
 * with CLI-002 otherwise. Returns null when the package is not installed.
 */
export function resolveInstalled(npmDir: string, name: string, allowMain: boolean, at?: RunsIn, pkgDir: string = path.join(npmDir, 'node_modules', ...name.split('/')), entry = '.'): { file: string; version: string } | null {
  const nodeModules = path.join(npmDir, 'node_modules');
  if (!existsSync(path.join(pkgDir, 'package.json'))) return null;
  const pkg = readPackageJson(pkgDir);
  if (!pkg) throw reinstall(npmDir, at, `${name} in node_modules has an unreadable package.json`);
  const target = importTarget(pkg, allowMain, entry);
  if (!target && entry !== '.') {
    throw new CliRefusal('CLI-003', `the installed ${name} ${versionInText(String(pkg.version))} has no ${name}${entry.slice(1)}, which this command needs`, [`Update ${name} to a version that has it`]);
  }
  if (!target) throw reinstall(npmDir, at, `${name} in node_modules declares no ESM entry (exports['.'].import)`);
  let file: string;
  let realModules: string;
  try {
    file = realpathSync.native(path.join(pkgDir, target));
    realModules = realpathSync.native(nodeModules);
  } catch (err) {
    // "Missing" only when it is (BB-059): a folder without permission or a link loop is named by its errno.
    const code = (err as NodeJS.ErrnoException).code;
    const gone = code === 'ENOENT' || code === 'ENOTDIR';
    const why = gone ? 'is missing from node_modules' : `could not be resolved in node_modules (${typeof code === 'string' && /^E[A-Z0-9_]{1,30}$/.test(code) ? code : 'error'})`;
    // The target is text from the installed package.json (BB-043, BB-120).
    throw reinstall(npmDir, at, `${name}'s entry ${projectText(target, 80)} ${why}`, { untrusted_fields: ['message'] });
  }
  const rel = path.relative(realModules, file);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw outsideModulesRefusal(npmDir, name, file);
  }
  // The version is text from the installed package.json: rendered here, once (BB-043).
  return { file, version: typeof pkg.version === 'string' ? shownVersion(pkg.version) : '' };
}

function catalogueRows(mod: Record<string, unknown>): Map<string, CatalogueEntry> {
  const rows = new Map<string, CatalogueEntry>();
  const table = mod.DIAGNOSTIC_CATALOGUE;
  if (Array.isArray(table)) {
    for (const row of table) {
      if (row === null || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      if (typeof r.code !== 'string') continue;
      rows.set(r.code, {
        title: typeof r.title === 'string' ? r.title : '',
        why: typeof r.why === 'string' ? r.why : '',
        fix: typeof r.fix === 'string' ? r.fix : '',
      });
    }
  }
  return rows;
}

/**
 * Findings whose message names a rule a recipe states: their fix line gives
 * that rule first, then the catalogue's own fix (DOC-23); the compiler's, and
 * the server's in verify and a log (DOC-28).
 */
const MESSAGE_FIXES: readonly { code: string; message: string; fix: string }[] = [
  {
    code: 'BUILD-827',
    message: 'requires native island declarations',
    fix: 'Keep only native islands in a navigation owner; put a browserOnly widget on a page outside the group.',
  },
  {
    code: 'BUILD-610',
    message: 'unsupported pre-return expression or mutation',
    fix: "Code that runs in the browser on load (a timer, onMount, localStorage, a createEffect that sets something) goes in an element's `ref`, not before return (`forma docs recipes/add-island`).",
  },
  {
    // forma-server 3.2.0's check of render_owner's reuse key (DOC-28).
    code: 'RENDER-601',
    message: 'owner reuse key requires',
    fix: "render_owner's reuse key (its third argument) is 1 to 128 of A-Z a-z 0-9 - _ . : (no / or space): a fixed name per owner, never the route path.",
  },
  {
    // forma-server 3.2.0's check of a layout's outlet div.
    code: 'RENDER-601',
    message: 'owner outlet must be',
    fix: `The outlet in the layout's page file is exactly <div data-forma-outlet="main"></div>, with no other attribute, no children and not inside an island; put a class on an element around it.`,
  },
  {
    // What the bundle of the pages refuses (bundle.ts): esbuild's words, or forma's own after them.
    code: BUNDLE_FAILURE,
    message: 'No loader is configured for',
    fix: `${TAKES} ${SHEET_FIX}`,
  },
  {
    code: BUNDLE_FAILURE,
    message: NODE_ONLY,
    fix: 'A page runs in a browser, which has no module of Node.js: use another package, or do this work in the Rust server.',
  },
  {
    // Tried with @getforma/build 3.2.0: a style sheet of cssEntries is not bundled, and keeps such a path.
    code: BUNDLE_FAILURE,
    message: SERVER_ROOT,
    fix: 'Put the rule in a style sheet of cssEntries in build.ts: it is copied as it is.',
  },
  ...['/jsx-runtime"', '/jsx-dev-runtime"'].map((message) => ({
    code: BUNDLE_FAILURE,
    message,
    fix: `Forma's JSX needs "jsx": "react" (or "preserve") with "jsxFactory": "h" and "jsxFragmentFactory": "Fragment" in tsconfig.json: another "jsx" setting makes the build look for a JSX runtime package.`,
  })),
];

/** `entry` with the fix line of the rule its finding's message names first (MESSAGE_FIXES). */
export function withMessageFix(entry: CatalogueEntry | null, code: string, message = ''): CatalogueEntry | null {
  const known = entry && MESSAGE_FIXES.find((f) => f.code === code && message.includes(f.message));
  return known ? { ...entry, fix: entry.fix ? `${known.fix} ${entry.fix}` : known.fix } : entry;
}

/** The lookup over a compiler's rows and the CLI's own. */
export function catalogueOf(rows: ReadonlyMap<string, CatalogueEntry>): CatalogueLookup {
  return (code, message = '') => withMessageFix(rows.get(code) ?? CLI_CATALOGUE[code] ?? null, code, message);
}

export const NOT_INSTALLED = '@getforma/compiler is not installed';

/** An error's class name for a message: never its text, which holds absolute paths. */
export function errorClass(err: unknown): string {
  const name = err instanceof Error ? err.name : typeof err;
  return /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(name) ? name : 'error';
}

/**
 * Imports the entry file resolveInstalled found for the installed `name`: the
 * one place the app's compiler and esbuild are loaded (BB-072). A module that
 * does not load or link (a dependency an interrupted install left out, a file
 * cut short) is the 'no install' half of CLI-003 with `npm ci`, not an
 * internal error. Only the error's class is named: its message carries the
 * absolute path of the file.
 */
export async function importInstalled(found: { file: string }, name: string, npmDir: string, at?: RunsIn): Promise<Record<string, unknown>> {
  try {
    return (await import(pathToFileURL(found.file).href)) as Record<string, unknown>;
  } catch (err) {
    const lost = lostPackage(npmDir);
    if (lost?.command !== undefined) throw reinstall(npmDir, at, lost.why, undefined, '', lost.command);
    throw reinstall(npmDir, at, `the installed ${name} failed to load (${errorClass(err)})`);
  }
}

/** Whether the app has a compiler at all (the dashboard template has none). */
export function compilerInstalled(npmDir: string): boolean {
  return existsSync(path.join(npmDir, 'node_modules', '@getforma', 'compiler', 'package.json'));
}

/**
 * The app's own compiler, or null when it is not installed (the dashboard
 * template: the layer is n/a, D15). Also null when the installed compiler has
 * no formaSsrPlugin, with the reason.
 */
export async function loadCompiler(npmDir: string, at?: RunsIn): Promise<{ compiler: LoadedCompiler | null; reason?: string }> {
  const found = resolveInstalled(npmDir, '@getforma/compiler', false, at);
  if (!found) return { compiler: null, reason: NOT_INSTALLED };
  const mod = await importInstalled(found, '@getforma/compiler', npmDir, at);
  if (typeof mod.formaSsrPlugin !== 'function') {
    return { compiler: null, reason: `the installed @getforma/compiler ${versionInText(found.version)} has no formaSsrPlugin` };
  }
  const rows = catalogueRows(mod);
  return {
    compiler: {
      version: found.version,
      file: found.file,
      formaSsrPlugin: mod.formaSsrPlugin as SsrPluginFactory,
      catalogue: catalogueOf(rows),
      rows,
      reportsReactiveReads: typeof mod.analyzeReactiveReadsFrom === 'function',
      ...(typeof mod.getSsrEntryProducts === 'function' ? { entryProducts: mod.getSsrEntryProducts as (result: unknown) => unknown } : {}),
    },
  };
}

/**
 * The installed compiler's version when it reports BUILD-304 itself (it
 * exports analyzeReactiveReadsFrom, 3.3 and later), so CHECK-101 is left to
 * it; null otherwise, and when it cannot be loaded. The module cache makes
 * the import free after the compiler layer's.
 */
export async function compilerReportsReactiveReads(npmDir: string): Promise<string | null> {
  if (!compilerInstalled(npmDir)) return null;
  try {
    const found = resolveInstalled(npmDir, '@getforma/compiler', false);
    if (!found) return null;
    const mod = await importInstalled(found, '@getforma/compiler', npmDir);
    return typeof mod.analyzeReactiveReadsFrom === 'function' ? found.version || 'installed' : null;
  } catch {
    // A compiler that cannot be loaded covers nothing; the compiler layer
    // reports the install problem where it needs the compiler.
    return null;
  }
}

/**
 * Stops the copy of esbuild that the compiler loaded for its transforms, where
 * npm keeps two and it is not the build's, `own` (BB-294): a program of its own,
 * which would stay as long as this process.
 */
function stopCompilers(npmDir: string, own: string): unknown {
  try {
    const file = realpathSync.native(path.join(esbuildFolder(npmDir, 'compiler'), 'lib', 'main.js'));
    const loaded = createRequire(file).cache[file]?.exports as { stop?: () => unknown } | undefined;
    return file === own ? undefined : loaded?.stop?.();
  } catch {
    return undefined; // Not installed.
  }
}

/** The app's own esbuild: the one that its build loads (esbuildFolder). */
export async function loadEsbuild(npmDir: string, at?: RunsIn): Promise<LoadedEsbuild> {
  const found = resolveInstalled(npmDir, 'esbuild', true, at, esbuildFolder(npmDir));
  if (!found) throw reinstall(npmDir, at, 'esbuild is not installed beside @getforma/compiler', { dir: npmDir, untrusted_fields: ['dir'] });
  const mod = (await importInstalled(found, 'esbuild', npmDir, at)) as Record<string, unknown> & { default?: Record<string, unknown> };
  const build = (mod.build ?? mod.default?.build) as EsbuildBuild | undefined;
  const stop = (mod.stop ?? mod.default?.stop) as (() => unknown) | undefined;
  if (typeof build !== 'function') throw reinstall(npmDir, at, 'the installed esbuild has no build()');
  return { version: found.version, file: found.file, build, ...(typeof stop === 'function' ? { stop: () => Promise.all([stop(), stopCompilers(npmDir, found.file)]) } : {}) };
}

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;

/** How many quietly() calls are running, and the console they found. */
let quietDepth = 0;
let quietSaved: Array<(typeof console)[(typeof CONSOLE_METHODS)[number]]> = [];

/**
 * Runs `fn` with the console silenced: the compiler prints `IR:` lines and
 * progress through it, and no tool output reaches the doors raw (in an MCP
 * session stdout is the JSON-RPC channel). The same findings arrive through
 * onDiagnostics. Reference-counted: calls may overlap (two check calls in one
 * MCP session), so the first saves the console and the last gives it back.
 */
export async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  if (quietDepth++ === 0) {
    quietSaved = CONSOLE_METHODS.map((m) => console[m]);
    for (const m of CONSOLE_METHODS) console[m] = () => {};
  }
  try {
    return await fn();
  } finally {
    if (--quietDepth === 0) {
      CONSOLE_METHODS.forEach((m, i) => (console[m] = quietSaved[i]));
      quietSaved = [];
    }
  }
}

const LEADING_CODE = /^\s*(BUILD-\d{3})\b[:\s]*/;

function key(d: RawDiagnostic): string {
  return JSON.stringify([d.code, d.file, d.line, d.column, d.message]);
}

function fromCompiler(d: CompilerDiagnostic, page: string): RawDiagnostic {
  const out: RawDiagnostic = {
    layer: 'compiler',
    code: String(d.code),
    strict: d.strict !== false,
    page,
    file: typeof d.file === 'string' ? d.file : '',
    line: Number(d.line) || 0,
    column: Number(d.column) || 0,
    message: String(d.message ?? ''),
  };
  if (Array.isArray(d.chain)) out.chain = d.chain;
  return out;
}

/** A Node file-system error code leading a message: esbuild or a plugin could not read a file. */
const FS_ERROR = /^\s*(?:ENOENT|EACCES|EPERM|EISDIR|ENOTDIR|ELOOP|EMFILE|ENAMETOOLONG)\b/;

/**
 * Whether esbuild's location for an error is not the app's: a place inside
 * node_modules (esbuild builds it from the JS stack of an fs error thrown
 * while loading the entry, BB-020) or any place for an fs error.
 */
function foreignLocation(file: string, text: string): boolean {
  return FS_ERROR.test(text) || file.split(/[\\/]/).includes('node_modules');
}

/**
 * The line of `file` that an error esbuild put at `line` is on (BB-108).
 * esbuild's place is in the text a plugin gave it, and the compiler's adds
 * lines to a page with an island: when the file's own line there is not the
 * one esbuild quotes, it is the one line that equals the quote, or 0 (no
 * place) when several do or none. A BOM is of the file, not of its first line.
 */
function authoredLine(file: string, line: number, lineText: string): number {
  const lines = sourceLines(file);
  if (lines === null) return line;
  if (lines.length) lines[0] = lines[0].replace(/^\uFEFF/, '');
  if (lines[line - 1] === lineText) return line;
  const at = lines.indexOf(lineText);
  return at !== -1 && lines.indexOf(lineText, at + 1) === -1 ? at + 1 : 0;
}

/** The lines of source file `file`, as esbuild splits them, retaining the first line’s byte order mark; null when it cannot be read. */
function sourceLines(file: string): string[] | null {
  const read = readRegular(file, SOURCE_FILE_CAP);
  return read.ok ? read.text.split(/\r\n|[\r\n\u2028\u2029]/) : null;
}

/** Line `line` (from 1) of source file `file`; null when it cannot be read. */
export function sourceLine(file: string, line: number): string | null {
  return line >= 1 ? (sourceLines(file)?.[line - 1] ?? null) : null;
}

/**
 * The column a finding shows for esbuild's, which counts UTF-8 bytes from 0
 * (BB-202): the 1-based character column of `lineText`, the line it is on
 * (UTF-16 code units, as TypeScript and Babel count), and 0 (no column) when
 * the line is shorter than that or unavailable.
 */
export function esbuildColumn(byteColumn: number, lineText: string | null): number {
  if (lineText === null) return 0;
  // The first `byteColumn` characters hold at least that many bytes: a line of megabytes costs no more than its head.
  const head = lineText.slice(0, byteColumn);
  if (head.length === byteColumn && Buffer.byteLength(head, 'utf8') === byteColumn) return byteColumn + 1;
  const bytes = Buffer.from(head, 'utf8');
  return byteColumn > bytes.length ? 0 : bytes.subarray(0, byteColumn).toString('utf8').length + 1;
}

function esbuildSourceLine(file: string, line: number, quoted?: unknown): string | null {
  if (typeof quoted !== 'string') return sourceLine(file, line);
  if (line === 1) {
    const first = sourceLine(file, line);
    if (first === '\uFEFF' + quoted) return first;
  }
  return quoted;
}

/**
 * The place of one of esbuild's own errors as a finding shows it, for a file
 * that the CLI may read: the line that holds the text esbuild quotes
 * (authoredLine), and the column in characters (BB-202). What the bundle of
 * the pages keeps of an error (bundle.ts): the quoted line itself goes no
 * further.
 */
export function placeOf(file: string, line: number, byteColumn: number | undefined, lineText: string | undefined): { line: number; column: number } {
  const at = lineText !== undefined && line > 0 ? authoredLine(file, line, lineText) : line;
  return { line: at, column: at === 0 || byteColumn === undefined ? 0 : esbuildColumn(byteColumn, esbuildSourceLine(file, at, lineText)) };
}

/** A coded or uncoded error from esbuild's rejection, as a finding. */
function fromEsbuild(m: EsbuildMessage, entry: SsrEntry, npmDir: string): RawDiagnostic {
  const text = String(m.text ?? '');
  const coded = (typeof m.id === 'string' && /^BUILD-\d{3}$/.test(m.id) ? m.id : null) ?? LEADING_CODE.exec(text)?.[1] ?? null;
  let loc = m.location ?? null;
  let file = loc?.file ? path.resolve(npmDir, loc.file) : '';
  // The file esbuild read, before the place may move: its text may be quoted (BB-177).
  const quotes = !coded && file !== '' && !FS_ERROR.test(text) ? file : undefined;
  if (!coded && foreignLocation(file, text)) {
    // Not the app's place: the finding belongs to the entry itself, page-level.
    loc = null;
    file = entry.entry;
  } else if (!coded && !m.pluginName && loc?.line && typeof loc.lineText === 'string') {
    // esbuild's own error; a plugin's is placed by the plugin, in the file.
    const line = authoredLine(file, loc.line, loc.lineText);
    loc = line === 0 ? null : { ...loc, line };
  }
  return {
    layer: 'compiler',
    code: coded ?? BUNDLE_FAILURE,
    strict: true,
    page: entry.page,
    file,
    line: Number(loc?.line) || 0,
    // esbuild's own column counts bytes (BB-202); a plugin's is the plugin's, in characters.
    column: loc?.column === undefined ? 0 : coded || m.pluginName ? (Number(loc.column) || 0) + 1 : esbuildColumn(Number(loc.column) || 0, esbuildSourceLine(file, Number(loc.line) || 0, loc.lineText)),
    message: coded ? text.replace(LEADING_CODE, '') : text,
    ...(quotes !== undefined ? { quotes } : {}),
  };
}

/** Whether esbuild error `d` repeats the reported finding `f`. */
function isCopyOf(d: RawDiagnostic, f: RawDiagnostic): boolean {
  if (f.code !== d.code) return false;
  if (d.line !== 0) return f.line === d.line;
  return d.message.trim() !== '' && f.message.trim() === d.message.trim();
}

/**
 * The machine's state leading an esbuild error, not the page's: a handle it
 * ran out of (EMFILE: this process; ENFILE: the system), or a path longer
 * than it allows (ENAMETOOLONG: the same app in a shorter folder builds).
 */
const MACHINE_STATE = /^\s*(EMFILE|ENFILE|ENAMETOOLONG)\b/;
/**
 * The same handles in esbuild's own words. It reads most files in its Go
 * process, whose errors carry Go's text for the errno and no code:
 * `Cannot read file "src/home/list.ts": too many open files` (EMFILE), or
 * `... too many open files in system` (ENFILE). Only at the end of esbuild's
 * own message about a file or folder, after the quoted path: a file that is
 * NAMED so is not read as this.
 */
const MACHINE_STATE_GO = /^\s*Cannot read (?:file|directory) "(?:[^"\\]|\\.)*": too many open files( in system)?\s*$/;

/** The errno of the machine's state an esbuild message reports (EMFILE, ENFILE, ENAMETOOLONG), or undefined. */
function machineState(text: string): string | undefined {
  const node = MACHINE_STATE.exec(text)?.[1];
  if (node !== undefined) return node;
  const go = MACHINE_STATE_GO.exec(text);
  return go ? (go[1] ? 'ENFILE' : 'EMFILE') : undefined;
}

/**
 * Whether a rejection of esbuild.build says nothing about the page (BB-031):
 * it carries no errors[] and no compiler code. esbuild rejects a build whose
 * sources are wrong with errors[]; a bare Error is its service that could not
 * start or died ('The service was stopped: spawn ... ENOENT', 'The service is
 * no longer running: write EPIPE'). That is the environment (CLI-003), never
 * CHECK-001, which D43 keeps for an entry that could not be compiled.
 */
function serviceFailure(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return true;
  const errors = (err as { errors?: unknown }).errors;
  if (Array.isArray(errors) && errors.length) return false;
  const code = (err as { code?: unknown }).code;
  return !(typeof code === 'string' && /^BUILD-\d{3}$/.test(code));
}

/** An errno as Node names it (EMFILE, ENOENT, EPIPE): no Node error code such as ERR_WORKER_INIT_FAILED. */
const ERRNO = /^E[A-Z0-9]{2,14}$/;

/**
 * The errno of a failure outside the page: the error's own `code` field when
 * it has one (BB-069: a spawn that failed carries it there), else the errno
 * its message names, as esbuild words a service that died ('write EPIPE').
 */
export function errnoOf(err: unknown): string | undefined {
  const code = err !== null && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  if (typeof code === 'string' && ERRNO.test(code)) return code;
  const text = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return /\b(E[A-Z]{3,12})\b/.exec(text)?.[1];
}

/** Whether an errno is the machine's state, not the install's: no file handle left, here or system-wide (D66f). */
export function noHandleLeft(errno: string | undefined): errno is 'EMFILE' | 'ENFILE' {
  return errno === 'EMFILE' || errno === 'ENFILE';
}

/**
 * The errno of a service failure: the machine's state wherever it shows, in
 * the rejection or in what the thread caught after it, then the rejection's
 * own errno, then the late error's.
 */
function serviceErrno(thrown: unknown, late: unknown): string | undefined {
  const own = errnoOf(thrown);
  const after = late === undefined || late === null ? undefined : errnoOf(late);
  return [own, after].find(noHandleLeft) ?? own ?? after;
}

/** The refusal for a build service that failed; names an errno when there is one, never a path. */
export function serviceRefusal(errno: string | undefined, npmDir: string, at?: RunsIn): CliRefusal {
  return reinstall(npmDir, at, `esbuild's build service did not run${errno ? ` (${errno})` : ''}, so no page was checked`, { dir: npmDir }, ', then forma check again');
}

/** Errors carried by a rejected esbuild.build (or by any thrown error). */
function thrownMessages(err: unknown): EsbuildMessage[] {
  if (err !== null && typeof err === 'object') {
    const errors = (err as { errors?: unknown }).errors;
    if (Array.isArray(errors) && errors.length) return errors as EsbuildMessage[];
    const code = (err as { code?: unknown }).code;
    const message = (err as { message?: unknown }).message;
    return [{ id: typeof code === 'string' ? code : undefined, text: typeof message === 'string' ? message : String(err) }];
  }
  return [{ text: String(err) }];
}

/** Told of a file esbuild was about to load that the load guard refused (BB-022). */
export type OnUnread = (page: string, file: string, why: OddWhy) => void;

// The bound on esbuild's own reads (BB-030). esbuild's resolver opens files no
// plugin sees and no list can name in full: package.json, tsconfig.json,
// jsconfig.json and the Yarn PnP manifests in the working folder and in EVERY
// folder above it, up to the file system's root. One of them that is a FIFO
// blocks esbuild's child for good, and the build's promise never settles. Node's
// event loop stays free, so a timer bounds it: each entry's build gets a
// deadline, and a build that passes it is abandoned (the service is stopped,
// which kills the blocked child) and its page skipped with an info line.
/** How long one entry's bundle may take: a real one takes well under a second. */
export const ENTRY_DEADLINE_MS = 6_000;
/** The same, once a bundle of this run has passed its deadline: what blocked it usually blocks the next page too. */
export const ENTRY_DEADLINE_AFTER_STALL_MS = 2_000;
/** After this many bundles of one run passed their deadline, the pages left are skipped unbuilt, so check answers in bounded time whatever the page count. */
export const MAX_STALLED_ENTRIES = 3;

/**
 * Told of a page whose bundle was abandoned. `ms` is the deadline it passed,
 * or null for a page that was not built because MAX_STALLED_ENTRIES earlier
 * bundles of the run had passed theirs. `errno` is set when the process was
 * found out of file handles as the deadline passed (EMFILE, ENFILE; BB-068):
 * the stall is then the machine's state, and the page's line says so.
 */
export type OnStalled = (page: string, ms: number | null, errno?: string) => void;

/** Told of a page whose bundle stopped on the machine's state: no file handle left (EMFILE, ENFILE) or a path too long for it (ENAMETOOLONG); BB-031. */
export type OnMachine = (page: string, errno: string) => void;

export interface EntryBounds {
  /** This entry's deadline; ENTRY_DEADLINE_MS when absent. */
  deadlineMs?: number;
  onStalled?: OnStalled;
  onMachine?: OnMachine;
  /**
   * What this thread caught as an uncaught exception, once the ticks pending
   * now have run (BB-069). A spawn that failed tells its errno there, as an
   * 'error' event on a child esbuild does not listen to, a tick after build()
   * threw without one. Given by a thread that holds such a guard (the
   * worker); absent, the rejection's own text is all there is.
   */
  lateError?: () => Promise<unknown>;
  /** Where forma runs, for the line of a refusal. */
  at?: RunsIn;
}

export interface RunBounds {
  deadlineMs?: number;
  afterStallMs?: number;
  maxStalled?: number;
  onStalled?: OnStalled;
  onMachine?: OnMachine;
  lateError?: () => Promise<unknown>;
  at?: RunsIn;
}

/** Whether an esbuild error is the load guard's refusal: reported through OnUnread, never a finding. */
function fromLoadGuard(m: EsbuildMessage): boolean {
  return m.pluginName === LOAD_GUARD || String(m.text ?? '').startsWith(`${LOAD_GUARD}:`);
}

/**
 * Whether an esbuild error is esbuild's own: a module it could not resolve, read,
 * parse or link. esbuild marks those with an empty pluginName, a plugin's with
 * the plugin's name; a message with neither is not known to be esbuild's.
 */
function fromEsbuildItself(m: EsbuildMessage): boolean {
  return m.pluginName === '';
}

/** How one build of the app's esbuild ended. */
export type BuildEnd =
  /** It did not settle by its deadline (BB-030): the service was given up. */
  | { kind: 'stalled' }
  /** The service could not start, or died (BB-031), and was given up: its errno, where one is known. */
  | { kind: 'service'; errno?: string }
  /** It stopped on the machine's state, not the sources': no file handle left (EMFILE, ENFILE) or a path too long for it (ENAMETOOLONG). */
  | { kind: 'machine'; errno: string }
  | { kind: 'built'; result: unknown }
  /** esbuild, or a plugin, refused the sources. */
  | { kind: 'refused'; messages: EsbuildMessage[] };

/**
 * One esbuild.build, bounded: what checkEntry and the bundle of the pages
 * (bundle.ts) share. The build is raced with its deadline. One that passes it
 * will never settle, and a service that is dead answers every later build the
 * same way: the service is given up (a session starts a new one on its next
 * call). `lateError` is EntryBounds'.
 */
export async function runBuild(esbuild: LoadedEsbuild, options: Record<string, unknown>, deadlineMs: number, lateError?: () => Promise<unknown>): Promise<BuildEnd> {
  let thrown: unknown = null;
  let result: unknown = null;
  let stalled = false;
  await quietly(async () => {
    // The build's own promise: it settles here whatever happens, so a late
    // rejection after the deadline is nobody's unhandled rejection.
    const built = (async () => {
      try {
        result = await esbuild.build(options);
      } catch (err) {
        thrown = err;
      }
      return 'built' as const;
    })();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<'stalled'>((resolve) => {
      timer = setTimeout(() => resolve('stalled'), deadlineMs);
    });
    try {
      stalled = (await Promise.race([built, deadline])) === 'stalled';
    } finally {
      clearTimeout(timer);
    }
  });
  if (stalled) {
    // Stopping the service kills its child, the one blocked on the read.
    await (esbuild.abandon ?? esbuild.stop)?.();
    return { kind: 'stalled' };
  }
  if (thrown === null) return { kind: 'built', result };
  if (serviceFailure(thrown)) {
    // Nothing here is a finding against the sources.
    const errno = serviceErrno(thrown, await lateError?.());
    await (esbuild.abandon ?? esbuild.stop)?.();
    return { kind: 'service', ...(errno !== undefined ? { errno } : {}) };
  }
  const messages = thrownMessages(thrown);
  const errno = messages.map((m) => machineState(String(m.text ?? ''))).find((e) => e !== undefined);
  return errno !== undefined ? { kind: 'machine', errno } : { kind: 'refused', messages };
}

/**
 * One SSR entry through formaSsrPlugin inside esbuild.build, write:false.
 * Returns every finding, the earlier ones kept when the walk throws; but of a
 * page that esbuild itself could not read whole, esbuild's alone (BB-138): what
 * the compiler said of it may be false, and the build prints none of it. A file
 * esbuild resolves that is not a regular file, or is over the source cap, is
 * never loaded (source-guard.ts): `onUnread` is told, and the page's bundle
 * stops there. A bundle that does not finish by its deadline is abandoned
 * (BB-030): `bounds.onStalled` is told, the esbuild service is stopped, and the
 * page has no findings.
 */
export async function checkEntry(
  compiler: LoadedCompiler,
  esbuild: LoadedEsbuild,
  entry: SsrEntry,
  npmDir: string,
  onUnread?: OnUnread,
  bounds: EntryBounds = {},
): Promise<RawDiagnostic[]> {
  const deadlineMs = bounds.deadlineMs ?? ENTRY_DEADLINE_MS;
  const unread = new Map<string, OddFile>();
  const guard = loadGuardPlugin((odd) => unread.set(odd.file, odd));
  const reported: CompilerDiagnostic[] = [];
  // write:false, so nothing lands here; the plugin only names its .ir output after it.
  const outDir = path.join(os.tmpdir(), 'forma-check-never-written');
  const plugin = compiler.formaSsrPlugin({
    page: entry.page,
    outDir,
    entryPoint: entry.entry,
    clientEntryPoint: entry.client,
    ...(entry.navigationOwner ? { navigationOwner: true } : {}),
    onDiagnostics: (diagnostics: CompilerDiagnostic[]) => {
      if (Array.isArray(diagnostics)) reported.push(...diagnostics);
    },
  });
  const found: RawDiagnostic[] = [];
  const seen = new Set<string>();
  const add = (d: RawDiagnostic) => {
    const k = key(d);
    if (seen.has(k)) return;
    seen.add(k);
    found.push(d);
  };
  const end = await runBuild(
    esbuild,
    {
      absWorkingDir: npmDir,
      entryPoints: [entry.entry],
      bundle: true,
      write: false,
      packages: 'external',
      outdir: outDir,
      format: 'esm',
      target: 'es2022',
      jsx: 'transform',
      jsxFactory: 'h',
      jsxFragment: 'Fragment',
      logLevel: 'silent',
      // The guard first: esbuild asks onLoad callbacks in this order.
      plugins: [guard, plugin],
    },
    deadlineMs,
    bounds.lateError,
  );
  if (end.kind === 'stalled') {
    // What the page reported so far is dropped with the service: a half-built
    // page has no trustworthy findings.
    bounds.onStalled?.(entry.page, deadlineMs);
    return [];
  }
  if (end.kind === 'service') {
    if (noHandleLeft(end.errno)) {
      // The machine's state, not the install's (D66f): the page is skipped
      // with BB-031's line, and nothing says npm ci.
      bounds.onMachine?.(entry.page, end.errno);
      return [];
    }
    // The environment: the command refuses.
    throw serviceRefusal(end.errno, npmDir, bounds.at);
  }
  if (end.kind === 'machine') {
    // The machine's state, not the page's: the page is skipped with an info
    // line, as the types layer does with what it cannot run.
    bounds.onMachine?.(entry.page, end.errno);
    return [];
  }
  const messages = end.kind === 'refused' ? end.messages : [];
  const own = messages.filter(fromEsbuildItself);
  if (own.length > 0) {
    for (const m of own) add(fromEsbuild(m, entry, npmDir));
  } else {
    for (const d of reported) add(fromCompiler(d, entry.page));
    for (const m of messages) {
      if (fromLoadGuard(m)) continue;
      const d = fromEsbuild(m, entry, npmDir);
      // The plugin already reported a coded refusal into onDiagnostics; esbuild's
      // copy of it adds nothing: the same code at the same line, or, for a copy
      // with no location, the same code and message. A page-level error the
      // plugin never reported (BUILD-610 sources changed while compiling) stays.
      if (d.code !== BUNDLE_FAILURE && found.some((f) => isCopyOf(d, f))) continue;
      add(d);
    }
  }
  if (end.kind === 'built' && entry.navigationOwner) for (const d of nonNativeIslands(compiler, end.result, entry)) add(d);
  for (const odd of unread.values()) onUnread?.(entry.page, odd.file, odd.why);
  return found;
}

/**
 * The islands of a navigation owner's product that are not native (BB-204):
 * the build refuses each with BUILD-827 (@getforma/build's
 * validateNavigationProduct), in these words. Read from what the plugin
 * recorded on check's own result; at the island's declaration
 * (`<file>\0[browser:]<offset>`), or the owner's entry where that is not read.
 */
function nonNativeIslands(compiler: LoadedCompiler, result: unknown, entry: SsrEntry): RawDiagnostic[] {
  let products: unknown;
  try {
    products = compiler.entryProducts?.(result);
  } catch {
    return []; // No product to read: the build's own error speaks.
  }
  if (!Array.isArray(products)) return [];
  const found: RawDiagnostic[] = [];
  for (const product of products as Array<{ islands?: unknown }>) {
    if (!Array.isArray(product?.islands)) continue;
    for (const island of product.islands as Array<{ name?: unknown; mode?: unknown; declaration?: unknown }>) {
      if (island?.mode === 'ssr') continue;
      found.push({
        layer: 'compiler',
        code: 'BUILD-827',
        strict: true,
        page: entry.page,
        ...declarationPlace(island.declaration, entry.entry),
        message: `owner ${entry.page} requires native island declarations: ${String(island.name)} is ${String(island.mode)}`,
      });
    }
  }
  return found;
}

/** The place of an island's declaration, `<file>\0[browser:]<offset>`; the entry, page-level, where it is not read. */
function declarationPlace(declaration: unknown, entryFile: string): { file: string; line: number; column: number } {
  const m = typeof declaration === 'string' ? /^([^\0]+)\0(?:browser:)?(\d+)$/.exec(declaration) : null;
  const read = m && path.isAbsolute(m[1]) ? readRegular(m[1], SOURCE_FILE_CAP) : null;
  if (!m || !read?.ok || Number(m[2]) > read.text.length) return { file: entryFile, line: 0, column: 0 };
  const before = read.text.slice(0, Number(m[2])).split(/\r\n|[\r\n\u2028\u2029]/);
  return { file: m[1], line: before.length, column: before[before.length - 1].length + 1 };
}

/** One entry's run, as checkEntries drives it: checkEntry on this thread, or the same in the CLI's worker (compiler-host.ts). */
export type RunEntry = (entry: SsrEntry, bounds: EntryBounds) => Promise<RawDiagnostic[]>;

/**
 * Runs every entry through `run` and dedupes across pages (a shared component
 * reports once). The first bundle that passes its deadline shortens the
 * deadline of the pages after it, and after MAX_STALLED_ENTRIES of them the
 * rest are not built, so the run is bounded whatever the page count (BB-030).
 */
export async function checkEntriesWith(run: RunEntry, entries: SsrEntry[], bounds: RunBounds = {}): Promise<RawDiagnostic[]> {
  const out: RawDiagnostic[] = [];
  const seen = new Set<string>();
  const maxStalled = bounds.maxStalled ?? MAX_STALLED_ENTRIES;
  let stalled = 0;
  for (const entry of entries) {
    if (stalled >= maxStalled) {
      bounds.onStalled?.(entry.page, null);
      continue;
    }
    const entryBounds: EntryBounds = {
      deadlineMs: stalled === 0 ? (bounds.deadlineMs ?? ENTRY_DEADLINE_MS) : (bounds.afterStallMs ?? ENTRY_DEADLINE_AFTER_STALL_MS),
      onStalled: (page, ms, errno) => {
        stalled++;
        bounds.onStalled?.(page, ms, errno);
      },
      ...(bounds.onMachine ? { onMachine: bounds.onMachine } : {}),
      ...(bounds.lateError ? { lateError: bounds.lateError } : {}),
      ...(bounds.at ? { at: bounds.at } : {}),
    };
    for (const d of await run(entry, entryBounds)) {
      const k = key(d);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(d);
    }
  }
  return out;
}

/** checkEntriesWith on the calling thread: every entry through checkEntry with the loaded compiler and esbuild. */
export function checkEntries(
  compiler: LoadedCompiler,
  esbuild: LoadedEsbuild,
  entries: SsrEntry[],
  npmDir: string,
  onUnread?: OnUnread,
  bounds: RunBounds = {},
): Promise<RawDiagnostic[]> {
  return checkEntriesWith((entry, entryBounds) => checkEntry(compiler, esbuild, entry, npmDir, onUnread, entryBounds), entries, bounds);
}
