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
// process (the MCP door keeps it) re-checks only what changed: 2.4-3.7 ms
// unchanged, against 0.7-1.2 s cold. The tsconfig is re-read every call, so
// added files and changed options are seen; changed options start a new
// session.
//
// Each diagnostic becomes `TS<number>` at file:line:col with its flattened
// message, rendered like every other finding.
//
// Containment (plan §10 A1, D58.2): TypeScript may read through a link out of
// the root (an import, a declaration), but a file whose real path is outside
// the app root is never type-checked and never reported. A source file there
// (not a declaration file) gets one info line naming it as
// `<outside-root>/<basename>`, as the compiler layer names a skipped entry,
// unless it sits under a node_modules path segment (a hoisted or linked
// package): that one is skipped without a line.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as TS from 'typescript';
import { CliRefusal } from './codes.js';
import type { Project } from './project.js';
import { displayPath, isInsideRel, quote, type CatalogueEntry, type LayerState, type RawDiagnostic } from './render.js';

type TypeScript = typeof TS;

export const TYPES_CATALOGUE_ENTRY: CatalogueEntry = Object.freeze({
  title: 'TypeScript error',
  why: "The app's own TypeScript, over its tsconfig.json with noEmit, reports this error: what tsc --noEmit reports.",
  fix: "Fix the type error the message names at its file:line; the code (TS<number>) is TypeScript's own.",
});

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

interface Session {
  ts: TypeScript;
  optionsKey: string;
  host: TS.CompilerHost;
  builder?: TS.SemanticDiagnosticsBuilderProgram;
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
  if (!existsSync(path.join(nodeModules, 'typescript', 'package.json'))) return null;
  let file: string;
  let realModules: string;
  try {
    file = realpathSync.native(createRequire(path.join(npmDir, 'package.json')).resolve('typescript'));
    realModules = realpathSync.native(nodeModules);
  } catch {
    throw new TypesUnavailable("typescript in the app's node_modules cannot be resolved");
  }
  const rel = path.relative(realModules, file);
  if (rel === '' || !isInsideRel(rel)) {
    throw new CliRefusal('CLI-002', "typescript resolves outside the app's node_modules; it is not loaded", []);
  }
  let ts: TypeScript;
  try {
    ts = createRequire(path.join(npmDir, 'package.json'))(file) as TypeScript;
  } catch (err) {
    throw new TypesUnavailable(`the installed typescript failed to load (${errorName(err)})`);
  }
  if (typeof ts?.createSemanticDiagnosticsBuilderProgram !== 'function') {
    throw new TypesUnavailable('the installed typescript has no JS API (createSemanticDiagnosticsBuilderProgram)');
  }
  return { ts, file };
}

/** An error's class name for an info line: never its message, which may quote project text or paths. */
function errorName(err: unknown): string {
  const name = err instanceof Error ? err.name : typeof err;
  return /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(name) ? name : 'error';
}

/** A hash of the file's content, or null when it cannot be read. */
function stamp(fileName: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(fileName)).digest('base64');
  } catch {
    return null;
  }
}

/** A compiler host whose SourceFiles survive between calls while the file is unchanged. */
function cachingHost(ts: TypeScript, options: TS.CompilerOptions): TS.CompilerHost {
  const host = ts.createCompilerHost(options, true);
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

// Options that make no sense without emit, or that ask for emit bookkeeping.
const EMIT_ONLY = ['composite', 'incremental', 'tsBuildInfoFile', 'emitDeclarationOnly', 'declaration', 'declarationMap'] as const;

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

/** The real path of a file, or null when it cannot be resolved (missing, a dangling link). */
function realOrNull(file: string): string | null {
  try {
    return realpathSync.native(file);
  } catch {
    return null;
  }
}

/** Whether a file's real path is outside the real app root (memoized for one call). */
function outsideRoot(root: string): (file: string) => string | null {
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

/** Whether a path has a node_modules segment. */
function inNodeModules(file: string): boolean {
  return file.split(/[\\/]/).includes('node_modules');
}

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
  const t0 = performance.now();
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(read.config ?? {}, ts.sys, npmDir, undefined, configPath);
  const options: TS.CompilerOptions = { ...parsed.options, noEmit: true };
  for (const key of EMIT_ONLY) delete options[key];
  const optionsKey = JSON.stringify(options);
  const sessionKey = `${loaded.file}|${configPath}`;
  onSession(sessionKey);
  let session = sessions.get(sessionKey);
  const warm = session !== undefined && session.optionsKey === optionsKey && session.ts === ts;
  if (!warm) {
    session = { ts, optionsKey, host: cachingHost(ts, options) };
    sessions.set(sessionKey, session);
  }
  const s = session!;
  const configErrors = [...(read.error ? [read.error] : []), ...parsed.errors];
  const outside = outsideRoot(project.root);
  const skipped = new Set<string>();
  // A package under node_modules (hoisted or linked out of the root) is skipped
  // without a line, so such packages cannot flood the answer. TypeScript names
  // a linked package's file by its real path, so a file it loaded as an
  // external library counts too.
  const skip = (file: string, real: string) => {
    if (inNodeModules(file) || inNodeModules(real)) return;
    skipped.add(`types layer skipped ${quote(displayPath(real, { root: project.root }))}: its real path is outside the app root`);
  };
  const rootNames = parsed.fileNames.filter((f) => {
    const real = outside(f);
    if (real !== null) skip(f, real);
    return real === null;
  });
  s.builder = ts.createSemanticDiagnosticsBuilderProgram(rootNames, options, s.host, s.builder, configErrors, parsed.projectReferences);
  const b = s.builder;
  const inside: TS.SourceFile[] = [];
  for (const sf of b.getProgram().getSourceFiles()) {
    const real = outside(sf.fileName);
    if (real === null) inside.push(sf);
    else if (!sf.isDeclarationFile && !b.getProgram().isSourceFileFromExternalLibrary(sf)) skip(sf.fileName, real);
  }
  const all = [
    ...b.getConfigFileParsingDiagnostics(),
    ...b.getOptionsDiagnostics(),
    ...b.getGlobalDiagnostics(),
    ...inside.flatMap((sf) => b.getSyntacticDiagnostics(sf)),
    ...inside.flatMap((sf) => b.getSemanticDiagnostics(sf)),
  ];
  const seen = new Set<string>();
  for (const d of all) {
    const raw = toRaw(ts, d, configPath);
    if (!raw) continue;
    if (d.file && outside(d.file.fileName) !== null) continue;
    const k = JSON.stringify([raw.code, raw.file, raw.line, raw.column, raw.message]);
    if (seen.has(k)) continue;
    seen.add(k);
    layer.diagnostics.push(raw);
  }
  layer.info.push(...[...skipped].sort());
  layer.state = 'ran';
  layer.ms = Math.round((performance.now() - t0) * 10) / 10;
  layer.warm = warm;
  layer.version = ts.version;
  return layer;
}
