// `forma verify build` and `forma verify full` (plan §5, steps 2.1-2.3): the
// one command that executes, and `full` is the done command.
//
// build: the app's build:ssr script (else build) through npm, its coded output
//   and diagnostics JSON as layer "build" findings. Writes admin/dist only.
// full, in order, stopping at the first level that fails:
//   1. the build level (a failed strict build leaves the old dist in place, and
//      the old binary would serve it, so nothing after it runs);
//   2. CLI-007 when the manifest serves a page build.ts declares server-rendered
//      as a browser shell;
//   3. cargo build --locked --message-format=json (rustc errors as layer "rust";
//      CLI-010 network or permission, CLI-011 an out-of-date Cargo.lock);
//   4. the binary on a free loopback port: BIND and LOAD refusals before
//      FORMA_LISTENING, BIND-201 warnings, CLI-008 off loopback;
//   5. one GET per parameterless manifest route; non-200 (but a redirect
//      elsewhere or with a cookie, 401 and 403: BB-123, BB-254) and RENDER codes;
//   6. the tree stopped, the dist mode left behind stated, stale:true when an
//      input changed while verify ran.
// Every child runs under exec.ts: own process group, pidfile, watchdog,
// forwarded signals, the 540 s bound (CLI-006). FORMA_CLI_NO_EXEC=1 refuses
// with CLI-005 before anything runs.
//
// One verify per app at a time: a second run while the first is alive is
// refused with CLI-013 before it starts or stops anything.
//
// A build step (npm or cargo, or a rustc or linker cargo ran) ended by a
// signal verify did not send (the OOM killer, a kill from outside) is CLI-014
// (decision D51), never a code finding; a signal verify forwarded keeps the
// abort path: the level it stopped adds no finding, its step is `stopped`
// (stoppable(), BB-064), and the exit is the signal's.
//
// Exit: 0 when everything ran and passed (warnings allowed); 2 on findings,
// on a verify full that did not check the dist, CLI-005, CLI-007 and CLI-008; 3 on CLI-001, CLI-006, CLI-010, CLI-011, CLI-013,
// CLI-014 (and the version and install refusals).

import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CliRefusal, CODES, EXIT, isPermissionError, type CliCode, type ExitCode } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { CLI_CATALOGUE, esbuildColumn, sourceLine, withMessageFix } from '../core/compiler.js';
import { appImports } from '../core/app-imports.js';
import { callsInfo, givenInfo, isPageSheet, pagesUnread, readBuildConfig, type BuildConfig } from '../core/entries.js';
import {
  DIST_JSON_CAP,
  blankRoutesForUnroutedPages,
  browserRoutesForSsrPages,
  buildScript,
  distMode,
  distLink,
  esbuildProgramFailure,
  isTscError,
  localRefusal,
  manifestFile,
  outputFolder,
  mergeFindings,
  npmEnvironmentFailure,
  parseBuildOutput,
  readDiagnosticsJson,
  readManifest,
  scriptLines,
  VERIFY_BUILD_FAILED,
  type Manifest,
} from '../core/build-report.js';
import { parseServerOutput, type ResolveContext } from '../core/bind-parse.js';
import {
  cargoConfigEnv,
  cargoDebugDir,
  cargoTargetDir,
  CARGO_ARGS,
  cargoOfflineBy,
  cleanPlan,
  crateName,
  packageUnits,
  type PackageUnits,
  embedCrates,
  INSTALL_RUST,
  isCargoProgress,
  parseCargo,
  parseCleanFailure,
  readToml,
  rustupOnPath,
  VERIFY_CARGO_FAILED,
  type CargoOutcome,
} from '../core/cargo.js';
import { embedEvidence, embedFoldersOf, METADATA_ARGS, parseMetadata, readBinary, type CargoMeta } from '../core/cargo-binary.js';
import { targetOwner, unitOrigins, type UnitOrigins } from '../core/cargo-units.js';
import { appCrates, type AppCrate } from '../core/crates.js';
import { DEFAULT_TIMEOUT_MS, execDisabled, ExecTimeout, LOCK_WAIT_LINE, NO_EXEC_ENV, npmCliPath, ProcessSession, SessionBusy } from '../core/exec.js';
import { changedInputs, inBuildWorking, inputsChanged, outsideCargo, runChanges, snapshotInputs, type InputSnapshot, type InputSources, type Unwatched } from '../core/inputs.js';
import { ADMIN_LINKED_NEXT } from '../core/install-links.js';
import { bundleCodes, loadBundle } from '../core/knowledge.js';
import { linkedPackages } from '../core/linked-packages.js';
import { importedSheets, LINT_CATALOGUE } from '../core/lint.js';
import { CONFIG_FILE_CAP, findProject, linkNote, notReadReason, npxLine, ownInstall, readJsonFile, readRegular, reinstallLine, restoreCommand, serverNear, type Project } from '../core/project.js';
import {
  cap,
  CHECK_NEXT,
  displayPath,
  isInsideRel,
  MESSAGE_CAP,
  projectPath,
  projectText,
  renderCatalogue,
  stripUnsafe,
  renderVerify,
  verifyText,
  type CatalogueEntry,
  type CatalogueLookup,
  type RawVerifyDiagnostic,
  type StepState,
  type VerifyData,
  type VerifyInput,
  type VerifyLayer,
  type VerifyStep,
} from '../core/render.js';
import { oldRouter } from '../core/router-release.js';
import { embedDirs, embedReport, readInPart, routeRegistered, scanRust, type RustScan } from '../core/rust-scan.js';
import { exitCause, localRefusalFinding, parameterRoutes, serveAndProbe, type ServeResult } from '../core/serve-probe.js';
import { VERIFY_CATALOGUE, VERIFY_NEVER_LISTENED, VERIFY_PAGE_STATUS, VERIFY_SERVER_EXITED, VERSIONS_FINDING } from '../core/verify-codes.js';
import { assertVersionsMatch, babelMisread, fileAbove, lostPackage, readVersions } from '../core/versions.js';
import { safeTarget } from '../core/safe-write.js';
import { runToolchain } from '../core/toolchain.js';
import { pagesBundle, rootAliases } from './check.js';
import { findingExplainDoc } from './explain.js';

const input = z
  .object({
    level: z.enum(['build', 'full']).describe('build: the real frontend build; full: build, cargo, the server and its pages (the done command)'),
    timeout: z.number().int().min(1).max(3600).optional().describe('Stop after this many seconds (default 540)'),
  })
  .strict();

// The catalogue of verify's own codes lives in core/verify-codes.ts, where
// explain reads it without reaching exec.ts (D50).
export { VERIFY_CATALOGUE };

/** The SSR build as a next line gives it: the script, and where npm runs (`in admin/`, `in the app root`). */
const ssrBuildIn = (where: string, script: 'build:ssr' | 'build' = 'build:ssr') => `npm run ${script} ${where}, then forma verify full`;
const npmCiIn = (where: string, line = 'npm ci') => (line === ADMIN_LINKED_NEXT ? line : `${line} ${where} (with network approval), then forma verify again`);

export const VERIFY_NEXT = Object.freeze({
  full: CHECK_NEXT.verifyFull,
  /** `placed`: whether a finding has a file and line (BB-129). */
  fixThenVerify: (level: 'build' | 'full', placed: boolean) => `Fix each finding${placed ? ' at its file:line' : ''}, then run forma verify ${level} again`,
  onePage:
    'The server stops at the first page whose props do not bind, so one run shows one page: fix it and run forma verify full again',
  /**
   * A MANIFEST code stopped the server at start (BB-179): this run's build has
   * just written the manifest (root-relative) from build.ts, so a rebuild
   * changes nothing; check --log has its own line, where the build may be old.
   */
  manifest: (file: string) =>
    `Correct in admin/build.ts what the finding names (for MANIFEST-102, put the Forma packages and crates on one version, which forma info lists; for MANIFEST-104, the app name) so ${file} matches the server, then run forma verify full again`,
  /** A page no route carries and a route with no script (BB-178): build.ts's routes, not a rebuild. */
  routeJs: (buildTs: string) => `Name each server-rendered page in the js list of its route under routes in ${buildTs}, then run forma verify full again`,
  /** A FRAME-1xx code stopped the server at start: its catalogue fix, which this CLI ships (a constant, not log text). */
  frame: (fix: string) => `${fix.replace(/\.$/, '')}; then run forma verify full again`,
  frameUnknown: 'Fix the preview frame setup the FRAME finding names, then run forma verify full again',
  background: 'Re-run forma verify full in the background, or with a longer --timeout',
  /** The line for the templates' layout (the npm folder is admin/); ssrBuildIn is the same line for any app (BB-067). */
  ssrBuild: ssrBuildIn('in admin/'),
  ssrBuildIn,
  /** The build writes one folder and the binary embeds another (BB-033): the two places that name it, then the app's build line. */
  oneDist: (build: string) => `Make outputDir in admin/build.ts and the #[folder = "..."] of the CLI-007 finding name the same folder; then ${build}`,
  /** build.ts does not say for certain which folder it writes, and verify did not find the build (BB-105). */
  literalOutput: (file: string) => `Write outputDir as a literal string in the build() call of ${file}, then run forma verify full`,
  /** The same, where the literal is there and a call may change it. */
  givenCopy: (line: number, file: string) => `Give the call at line ${line} of ${file} a copy of its list or object (structuredClone), then run forma verify full`,
  /** Inputs changed while verify ran: which (the first few, root-relative), and the level to run again (BB-063). */
  stale: (files: string, level: 'build' | 'full') => `Inputs changed while verify ran (${files}): run forma verify ${level} again`,
  cargoFetch: CODES['CLI-010'].next as string,
  cargoLock: CODES['CLI-011'].next as string,
  npmCi: npmCiIn('in admin/'),
  npmCiIn,
  /** npm or cargo is there and could not be started (BB-092). */
  notStarted: (program: 'npm' | 'cargo') => `Run forma verify again where ${program} can be run: check its permissions, or ask for approval outside the sandbox`,
  /** A TypeScript-only app has a Rust server near it (BB-156). */
  adminFolder: 'Put the frontend in admin/ beside that Cargo.toml, then run forma verify full',
  /** A sandbox refused the network on this machine (BB-094). */
  sandbox: (level: 'build' | 'full') =>
    `Run forma verify ${level} again outside the sandbox (with approval): it builds the app, compiles it and requests its pages on 127.0.0.1`,
  busy: (pid: number, file = 'target/forma-cli/verify.pid') =>
    `Wait for forma verify (pid ${pid}) to finish, then run forma verify again. If no forma verify is running (a reboot can reuse the pid), delete ${file} and run forma verify again.`,
  signalled: CODES['CLI-014'].next as string,
  /** A signal verify forwarded stopped the run (BB-064): nothing is wrong with the app that verify knows of. */
  again: (level: 'build' | 'full') => `Run forma verify ${level} again`,
  /**
   * The target folder came from another app folder and cargo could not clean
   * it (BB-034). Not 'cargo clean in the app root': that fails the same way.
   */
  cleanFailed: 'Fix the error cargo reports, then run forma verify full again',
  /** Several bins and no default (BB-061): verify ran none. */
  defaultRun: 'Add default-run = "<the server\'s bin>" to [package] in Cargo.toml, then run forma verify full again',
  /** The server found no frontend beside a built one (BB-060): its binary is not this folder's, or is older than the frontend. */
  noFrontend: 'Run cargo clean in the app root, then forma verify full again',
  /** The binary still holds another folder's path after verify's own clean and rebuild (BB-060). */
  otherFolder: 'Run cargo clean in the app root, then forma verify full again; if the finding stays, make the #[folder = "..."] it names resolve inside this app',
});

function catalogueFor(coreVersion: string): CatalogueLookup {
  let rows = new Map<string, CatalogueEntry>();
  try {
    rows = new Map(loadBundle(coreVersion).diagnostics.codes.map((r) => [r.code, r]));
  } catch {
    // No bundle for this version: codes keep their message, without why and fix.
  }
  return (code, message) => VERIFY_CATALOGUE[code] ?? LINT_CATALOGUE[code] ?? (code === 'CLI-001' ? VERSIONS_FINDING : CLI_CATALOGUE[code]) ?? withMessageFix(rows.get(code) ?? null, code, message);
}

/**
 * The parsed file, or null with why it could not be read: missing, not a
 * regular file or over the cap (the bounded read, BB-026), or not JSON.
 */
function readJson(file: string): { value: unknown; error: string | null; notJson?: true } {
  const read = readJsonFile(file);
  if (read.ok) return { value: read.value, error: null };
  if (read.why === 'not-json') return { value: null, error: read.error ?? 'it is not JSON', notJson: true };
  return { value: null, error: read.why === 'missing' ? 'it is missing' : notReadReason(read.why) };
}

// ---------------------------------------------------------------------------
// Inputs, for stale:true
// ---------------------------------------------------------------------------

// What an input is and when it changed lives in core/inputs.ts (BB-063).
export { changedInputs, inputsChanged, snapshotInputs };

/** The most changed inputs a stale answer names one by one; the rest are counted. */
const STALE_SHOWN = 3;

/** The changed inputs as the info line and the next line name them: the first few, root-relative, then a count. */
export function shownInputs(changed: readonly string[], ctx: { root: string }): string {
  const names = changed.slice(0, STALE_SHOWN).map((file) => projectPath(file, ctx));
  const more = changed.length - names.length;
  return more > 0 ? `${names.join(', ')} and ${more} more` : names.join(', ');
}

/** The info line for the imports that verify could not follow out of the npm folder: a file that they lead to may change unseen. */
function unwatchedInfo(places: readonly Unwatched[], ctx: { root: string }): string {
  const [{ file, line, column }, ...more] = places;
  const others = more.length === 0 ? '' : `, and at ${more.length} other place${more.length === 1 ? '' : 's'}`;
  return `not watched while verify ran: files outside the npm folder that verify could not follow the imports to, at ${projectPath(file, ctx)}${line > 0 ? `:${line}:${column}` : ''}${others}; if one changed meanwhile, run verify again`;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface RunState {
  diagnostics: RawVerifyDiagnostic[];
  info: string[];
  steps: Partial<Record<VerifyStep, StepState>>;
  next: string[];
  /** What the tool of the step that failed printed, its progress left out (BB-129). */
  printed?: NonNullable<VerifyInput['output']>;
  /** The folders cargo metadata says cargo writes (BB-150). */
  cargoWrites?: string[];
  /** The workspace target confirmed by Cargo before either build (BB-231, BB-232). */
  workspaceTarget?: string;
  /** Reads what the units in the target folder say, as they are now, of where they were compiled (BB-278). */
  readOrigins?: () => UnitOrigins;
  /** The app's Rust sources as scanned after the build: the dist step's scan, read again by the probe (rustScanOf). */
  rustScan?: RustScan;
}

/** The scan of the app's Rust sources after the build, once a run. */
function rustScanOf(project: Project, st: RunState): RustScan {
  return (st.rustScan ??= scanRust(project.root));
}

/** The codes whose finding says little more than that a step's tool failed, when it has no place. */
const TOOL_FAILED: ReadonlySet<string> = new Set([VERIFY_BUILD_FAILED, VERIFY_CARGO_FAILED, VERIFY_SERVER_EXITED, VERIFY_NEVER_LISTENED, 'CLI-010']);

/**
 * What the failed step's tool printed, when a finding of that step has no
 * file and line (BB-129): a cause verify did not recognise is never lost.
 */
function printedOf(st: RunState): RunState['printed'] {
  const layer = st.printed && ({ build: 'build', cargo: 'rust' } as Partial<Record<VerifyStep, VerifyLayer>>)[st.printed.step];
  return st.diagnostics.some((d) => d.severity === 'error' && !d.file && d.layer === (layer ?? 'serve') && TOOL_FAILED.has(d.code)) ? st.printed : undefined;
}

/** cargo's lines, for the answer's last lines: its stderr without its progress, under rustc's own text. */
function cargoLines(stderr: string, rustc: readonly string[] = []): string[] {
  return [...rustc, stderr].flatMap((text) => text.split(/\r?\n/)).filter((line) => !isCargoProgress(line));
}

/** A child ended by a signal that this session neither forwarded nor sent at a timeout (D51, CLI-014). */
export function stoppedFromOutside(r: { signal: NodeJS.Signals | null }, session: Pick<ProcessSession, 'abortedBy'>): r is { signal: NodeJS.Signals } {
  return r.signal !== null && session.abortedBy === null;
}

function cliFinding(code: CliCode, layer: VerifyLayer, message: string, extra: Partial<RawVerifyDiagnostic> = {}): RawVerifyDiagnostic {
  return { layer, code, severity: 'error', file: '', line: 0, column: 0, message, ...extra };
}

/**
 * The next lines for a cargo command the environment refused; rustup's only where rustup is on the PATH cargo ran with (BB-187).
 * Offline cargo's fetch comes after what turns its offline mode on, where a setting does (BB-206): run first, the fetch would be offline still.
 */
function cargoNext({ code, next, withoutRustup, offline }: NonNullable<CargoOutcome['environment']>, env: NodeJS.ProcessEnv, root: string): string[] {
  if (withoutRustup !== undefined && !rustupOnPath(env)) return [withoutRustup];
  const by = offline ? cargoOfflineBy(root, env) : null;
  const line = next ?? (code === 'CLI-010' ? VERIFY_NEXT.cargoFetch : code === 'CLI-011' ? VERIFY_NEXT.cargoLock : VERIFY_NEXT.signalled);
  return by === null ? [line] : [`cargo is offline by ${by}: turn that off, then run the next line`, line];
}

/** cargo is not there at all: a refusal, as it always was (bb-033.test.ts). */
function cargoMissing(): CliRefusal {
  return new CliRefusal('CLI-003', 'cargo was not found on PATH', [INSTALL_RUST]);
}

/** npm or cargo could not be started (BB-092): its step is failed with CLI-010, and what ran before it stays in the answer. */
function notStarted(program: 'npm' | 'cargo', error: NodeJS.ErrnoException, st: RunState): false {
  st.steps[program === 'npm' ? 'build' : 'cargo'] = 'failed';
  st.diagnostics.push(cliFinding('CLI-010', program === 'npm' ? 'build' : 'rust', `${program} could not be started (${projectText(error.code ?? error.message)})`));
  st.next.push(VERIFY_NEXT.notStarted(program));
  return false;
}

/** What tells one write of a file from another: its mtime, its size and a hash of its bytes. */
export interface FileStamp {
  mtimeMs: number;
  size: number;
  hash: string;
}

/**
 * The stamp of `file` as it is now, or null when it is missing or was not
 * read. The manifest is read through the bounded read (regular files only, at
 * most DIST_JSON_CAP, as readManifest reads it), so a FIFO or a device at its
 * name is "no manifest", never a read that blocks. The hash is of its text.
 */
export function fileStamp(file: string): FileStamp | null {
  const read = readRegular(file, DIST_JSON_CAP);
  if (!read.ok) return null;
  try {
    const s = statSync(file);
    return { mtimeMs: s.mtimeMs, size: s.size, hash: createHash('sha256').update(read.text).digest('hex') };
  } catch {
    return null;
  }
}

/** The coarsest mtime a file system the CLI meets keeps (FAT and exFAT: 2 s). */
const COARSE_MTIME_MS = 2000;

/**
 * Whether the run that started at `started` wrote the file, from its stamp
 * taken before the run (`before`) and after it (`after`); BB-015.
 * - No file after the run: not written.
 * - No file before it, or a changed mtime, size or content: written. The wall
 *   clock has no say, so a file system with coarse mtimes or its own clock (a
 *   network mount) cannot make a real build look stale.
 * - An unchanged stamp: not written, with one exception. On a file system
 *   that keeps whole seconds, the same bytes rewritten inside the tick of the
 *   earlier write leave the stamp as it was; there, and only when the stamp is
 *   within one coarse tick of the start, the run gets the benefit of the doubt.
 */
export function writtenInRun(before: FileStamp | null, after: FileStamp | null, started: number): boolean {
  if (!after) return false;
  if (!before) return true;
  if (after.mtimeMs !== before.mtimeMs || after.size !== before.size || after.hash !== before.hash) return true;
  return after.mtimeMs % 1000 === 0 && after.mtimeMs + COARSE_MTIME_MS >= started;
}

/** `<namespace>:<path>` before any slash; two characters at least, so a drive letter is not one. */
const NAMESPACED = /^[^\\/:]{2,}:/;

/**
 * The place of each finding the build reported, as the answer shows every
 * other finding's (BB-065, D68(g)): a file the build named relative to where
 * its script ran (the npm folder) is resolved against that folder, so
 * displayPath shows it from the app root, and the column of an esbuild error
 * line, which esbuild counts in bytes from 0, is the character column of the
 * file's line, as forma check gives it (esbuildColumn, BB-202); tsc counts from 1 (BB-096). Done here, where verify takes the findings, and not in
 * parseBuildOutput: the parser returns the build's text as printed.
 * `from` is where the findings came from: only the build's output holds
 * esbuild's and tsc's text forms (VERIFY-001 with a file); the diagnostics JSON is the
 * build's own record and its columns are 1-based.
 * A name with a namespace (`forma-virtual:entry`, esbuild's name for a
 * module no file holds) is not a path: it stays as printed.
 */
export function placeBuildFindings(findings: RawVerifyDiagnostic[], npmDir: string, from: 'output' | 'json'): RawVerifyDiagnostic[] {
  return findings.map((d) => {
    if (!d.file) return d;
    const asPrinted = path.isAbsolute(d.file) || /^[A-Za-z]:[\\/]/.test(d.file) || NAMESPACED.test(d.file);
    const file = asPrinted ? d.file : path.resolve(npmDir, d.file);
    const esbuild = from === 'output' && d.code === VERIFY_BUILD_FAILED && !isTscError(d.message);
    if (!esbuild) return { ...d, file };
    // esbuild counts bytes: the characters of the file's line (BB-202).
    return { ...d, file, column: esbuildColumn(d.column, NAMESPACED.test(d.file) ? null : sourceLine(file, d.line)) };
  });
}

/**
 * Where npm runs, as a next line says it (BB-067): `in admin/` in an app with
 * a server, `in the app root` in a TypeScript-only one, which has no admin/.
 */
export function inNpmFolder(project: Project): string {
  const shown = displayPath(project.npmDir, { root: project.root });
  return shown === '.' ? 'in the app root' : `in ${shown}/`;
}

/** The app's build as a next line gives it: the script verify ran, where it ran; an app without build:ssr has no other to name (BB-130). */
function ownScript(project: Project): 'build' | 'build:ssr' {
  return buildScript(readJson(path.join(project.npmDir, 'package.json')).value) ?? 'build';
}

function ownBuild(project: Project): string {
  return VERIFY_NEXT.ssrBuildIn(inNpmFolder(project), ownScript(project));
}

/** The folder the build writes, as a line of the answer names it: from the app root, under the configured outputDir (BB-067). */
export function outputShown(project: Project, config: BuildConfig | null): string {
  return projectPath(outputFolder(project, config), { root: project.root });
}

/**
 * The folders the server embeds, when build.ts does not say which one it
 * writes (BB-105) and the Rust sources say all of them, one the frontend's
 * own: when the run writes into none, what the server serves is an earlier
 * build's, wherever this one went. Else null.
 */
function embedsKnown(project: Project, config: BuildConfig | null): Array<{ dir: string; file: string; line: number; own: boolean }> | null {
  if (!config?.outputUnknown || project.mode !== 'stack') return null;
  const read = embedReport(scanRust(project.root));
  if (!read.whole) return null;
  const embeds = embedDirs(project.root, read.folders).map((e) => ({ ...e, own: e.dir !== project.npmDir && isInsideRel(path.relative(project.npmDir, e.dir)) }));
  return embeds.some((e) => e.own) ? embeds : null;
}

async function buildLevel(level: 'build' | 'full', project: Project, config: BuildConfig | null, manifestPath: string, session: ProcessSession, env: NodeJS.ProcessEnv, st: RunState, cwd: string): Promise<boolean> {
  const packageJson = path.join(project.npmDir, 'package.json');
  const pkg = readJson(packageJson);
  const script = buildScript(pkg.value);
  if (!script) {
    st.steps.build = 'failed';
    if (pkg.error && pkg.notJson) {
      // A fault in the app's own file, not a missing install (BB-161). V8 gives most of these a place.
      const [, line = 0, column = 0] = /\(line (\d+) column (\d+)\)$/.exec(pkg.error) ?? [];
      st.diagnostics.push({ layer: 'build', code: VERIFY_BUILD_FAILED, severity: 'error', file: packageJson, line: Number(line), column: Number(column), message: `package.json does not parse: ${projectText(pkg.error)}` });
      return false;
    }
    // A package.json that does not parse is not one without a script (BB-017).
    st.diagnostics.push(cliFinding('CLI-003', 'build', pkg.error ? `package.json could not be read: ${projectText(pkg.error)}` : 'package.json has no build:ssr or build script'));
    return false;
  }
  const npm = npmCliPath(env);
  if (!npm) {
    throw new CliRefusal('CLI-003', 'npm was not found: npm_execpath names no npm-cli.js, none ships beside node, and PATH has none', [
      // npx ships with npm: its line runs once there is one.
      'Install the npm that ships with Node.js, or put the one you have on PATH',
      npxLine(project, cwd, `verify ${level}`),
    ]);
  }
  // Taken before the script runs: what it leaves is compared with this.
  const manifestBefore = fileStamp(manifestPath);
  const embeds = embedsKnown(project, config)?.map((e) => ({ ...e, manifest: path.join(e.dir, 'manifest.json'), before: fileStamp(path.join(e.dir, 'manifest.json')) }));
  const reportPath = config?.diagnosticsJson ? path.resolve(project.npmDir, config.diagnosticsJson) : null;
  const reportBefore = reportPath ? fileStamp(reportPath) : null;
  const started = Date.now();
  const r = await session.run(`npm run ${script}`, process.execPath, [npm, 'run', script], { cwd: project.npmDir, env });
  if (r.error) return notStarted('npm', r.error, st);
  if (stoppedFromOutside(r, session)) {
    st.steps.build = 'failed';
    st.diagnostics.push(cliFinding('CLI-014', 'build', `npm run ${script} was stopped by ${r.signal}, a signal verify did not send (out of memory or killed)`));
    st.next.push(VERIFY_NEXT.signalled);
    return false;
  }
  const failed = r.code !== 0;
  if (failed) st.printed = { step: 'build', lines: scriptLines(r.stderr, r.stdout) };
  const findings = placeBuildFindings(parseBuildOutput(`${r.stderr}\n${r.stdout}`, failed, project.npmDir, r), project.npmDir, 'output');
  // The diagnostics JSON is this build's only when this run wrote it, told as
  // the manifest is (by its stamp, not by its time alone: BB-063's class). One
  // an earlier build left is not read.
  if (reportPath && writtenInRun(reportBefore, fileStamp(reportPath), started)) {
    const read = readDiagnosticsJson(reportPath, 0);
    const fromJson = read && placeBuildFindings(read, project.npmDir, 'json');
    if (fromJson) {
      // The JSON is the build's own record: its findings first, stderr fills the gaps.
      const merged = mergeFindings(fromJson.map((d) => ({ ...d, severity: failed && d.severity === 'error' ? 'error' : d.severity })), findings, project.npmDir);
      findings.splice(0, findings.length, ...merged.filter((d) => !(d.code === VERIFY_BUILD_FAILED && !d.file && merged.length > 1)));
    }
  }
  if (failed && findings.every((d) => d.code === VERIFY_BUILD_FAILED && !d.file)) {
    const program = esbuildProgramFailure(`${r.stderr}\n${r.stdout}`);
    if (program) {
      st.steps.build = 'failed';
      const install = reinstallLine(project.npmDir, { project, cwd }, env);
      if (install.cause !== '') {
        st.diagnostics.push(cliFinding('CLI-003', 'build', `esbuild cannot run from node_modules on this machine: ${install.says(`run ${install.run}${install.why}`)}`));
        st.next.push(install.next, npxLine(project, cwd, `verify ${level}`));
        return false;
      }
      st.diagnostics.push(cliFinding('CLI-003', 'build', `esbuild cannot run from node_modules on this machine: ${projectText(program)}`));
      st.next.push(VERIFY_NEXT.npmCiIn(inNpmFolder(project), restoreCommand(project.npmDir, env).line));
      return false;
    }
    // FORMA-684: @getforma/compiler or @getforma/build cannot load, so the build never began.
    const lost = lostPackage(project.npmDir, env);
    if (lost) {
      st.steps.build = 'failed';
      const install = reinstallLine(project.npmDir, { project, cwd }, env, true, lost.command);
      const fix = lost.command === undefined ? {} : { fix: 'Run the next line: npm install and npm ci do not help here.' };
      st.diagnostics.push(cliFinding('CLI-003', 'build', `${lost.why}; ${install.says(`run ${install.run}${install.why}`)}`, fix));
      st.next.push(install.next, npxLine(project, cwd, `verify ${level}`));
      return false;
    }
    const npmFailed = npmEnvironmentFailure(r.stderr);
    const refusal = npmFailed ? null : localRefusal(`${r.stderr}\n${r.stdout}`);
    if (npmFailed || refusal) {
      st.steps.build = 'failed';
      st.diagnostics.push(refusal ? localRefusalFinding('build', refusal) : cliFinding('CLI-010', 'build', `npm run ${script} failed on the network or a permission${linkNote(project.npmDir, '; ')}`));
      st.next.push(refusal ? VERIFY_NEXT.sandbox(level) : VERIFY_NEXT.npmCiIn(inNpmFolder(project), ownInstall(project.npmDir, restoreCommand(project.npmDir, env).line)));
      return false;
    }
  }
  // BB-121: a Babel the compiler misreads makes its refusals false, so one finding of ours stands in their place.
  const misread = failed && findings.some((d) => d.severity === 'error' && d.code.startsWith('BUILD-')) ? babelMisread(project, `forma verify ${level}`) : null;
  if (misread !== null) {
    findings.splice(0, findings.length, cliFinding('CLI-001', 'build', misread.message));
    st.next.push(misread.next);
  }
  st.diagnostics.push(...findings);
  st.info.push(`build: npm run ${script} ${failed ? 'failed' : 'passed'} in ${(r.ms / 1000).toFixed(1)} s`);
  st.steps.build = failed ? 'failed' : 'ok';
  const manifestAfter = fileStamp(manifestPath);
  if (failed) {
    // What the failed build left, by the folder it writes and by the manifest's
    // stamp before and after: "previous" only when an earlier build's manifest
    // was there and is as it was (BB-067).
    const folder = outputShown(project, config);
    const same = manifestBefore !== null && manifestAfter !== null && manifestAfter.mtimeMs === manifestBefore.mtimeMs && manifestAfter.size === manifestBefore.size && manifestAfter.hash === manifestBefore.hash;
    const left = same
      ? `leaves the previous ${folder} in place`
      : manifestAfter
        ? `wrote ${folder} before it failed`
        : manifestBefore
          ? `removed the previous ${folder}`
          : `wrote no ${folder}`;
    st.info.push(config?.outputUnknown ? 'the build failed; nothing after it ran' : `a failed build ${left}; nothing after the build ran`);
  }
  if (!failed) {
    if (embeds && !embeds.some((e) => writtenInRun(e.before, fileStamp(e.manifest), started))) {
      const e = embeds.find((own) => own.own)!;
      const ctx = { root: project.root };
      const left = fileStamp(e.manifest) ? 'the dist there is from an earlier build' : `there is no ${projectPath(e.manifest, ctx)}`;
      st.steps.dist = 'failed';
      st.diagnostics.push(
        cliFinding('CLI-007', 'build', `npm run ${script} passed but did not write ${projectPath(e.manifest, ctx)} in this run, and the server embeds ${projectPath(e.dir, ctx)}; ${left}`, { file: e.file, line: e.line }),
      );
      st.next.push(VERIFY_NEXT.oneDist(ownBuild(project)));
      return false;
    }
    if (!writtenInRun(manifestBefore, manifestAfter, started)) {
      // The script passed but wrote no manifest in this run (BB-015): what
      // the output folder holds, if anything, is an earlier build's, and the
      // binary would embed it.
      const rel = manifestShown(project, config);
      if (config?.outputUnknown) {
        // The folder is a guess (BB-105): no finding rests on it, and no manifest found there is this run's.
        st.steps.dist = 'skipped';
        st.info.push(`dist: verify could not read which folder build.ts writes, and this run wrote no ${rel}, so it did not check what the build wrote`);
        const file = projectPath(config.file, { root: project.root });
        if (config.handed && config.givenAt) {
          st.info.push(...givenInfo(config));
          st.next.push(VERIFY_NEXT.givenCopy(config.givenAt, file));
        } else st.next.push(VERIFY_NEXT.literalOutput(file));
        return true;
      }
      const left = manifestAfter ? 'the dist there is from an earlier build' : `there is no ${rel}`;
      st.steps.dist = 'failed';
      st.diagnostics.push(cliFinding('CLI-007', 'build', `npm run ${script} passed but did not write ${rel} in this run; ${left}`));
      st.next.push(ownBuild(project));
      return false;
    }
  }
  return !failed;
}

/**
 * After a build that passed: whether the app's own style sheets are still there
 * (CHECK-104, BB-297). The build writes the one that a page imports over the one
 * of cssEntries without a word, so check's own bundle of the pages is asked; only
 * where a page and a sheet of cssEntries share a name, or may (BB-306), which
 * takes esbuild's start and some milliseconds. What verify cannot read of
 * build.ts is one line, and no finding: a sheet may be lost, or none. Where check
 * would refuse (esbuild is a link to another folder), nothing is said of a build
 * that passed.
 */
async function sheetsLevel(project: Project, config: BuildConfig | null, st: RunState): Promise<boolean> {
  const css = config?.cssEntries;
  // Nothing can be lost where cssEntries makes nothing, or no page's file has such a name.
  if (!config || css?.length === 0 || config.codeSplitting) return true;
  const unread = pagesUnread(config);
  if (unread.length > 0) st.info.push(`build.ts: ${unread.join(', ')} is not a literal verify can read without running build.ts; the style sheets that the pages import were not checked (CHECK-104)`);
  if (css && !css.some(({ outfile }) => config.entryPoints.some(({ page }) => isPageSheet(config, outfile, page)))) return true;
  const toolchain = runToolchain();
  const found = await pagesBundle(project, config, project, toolchain)
    .then((bundle) => importedSheets(config, bundle, project, appImports(project.root, linkedPackages(project)), 'verify'), () => [])
    .finally(() => toolchain.close());
  const [maybe, ...more] = found.filter((d) => d.unsure);
  if (maybe) st.info.push(`${projectPath(maybe.file, project)}${maybe.line > 0 ? `:${maybe.line}` : ''}: ${maybe.message}${more.length > 0 ? `; ${more.length} more such import${more.length === 1 ? '' : 's'}` : ''}`);
  const lost = found.filter((d) => d.strict);
  st.diagnostics.push(...lost.map((d) => ({ ...d, layer: 'build' as const, severity: 'error' as const })));
  if (lost.length > 0) st.steps.dist = 'failed';
  return lost.length === 0;
}

function distLevel(project: Project, manifest: Manifest | null, config: BuildConfig | null, st: RunState): boolean {
  if (!manifest) {
    st.steps.dist = 'failed';
    st.diagnostics.push(cliFinding('CLI-007', 'build', `the build wrote no readable ${manifestShown(project, config)}`));
    return false;
  }
  const browser = config ? browserRoutesForSsrPages(manifest, config) : [];
  for (const { route, page } of browser) {
    st.diagnostics.push(cliFinding('CLI-007', 'build', `route ${projectText(route)} is a browser shell, but build.ts declares its page ${projectText(page)} server-rendered`, { route, page }));
  }
  const blank = config ? blankRoutesForUnroutedPages(manifest, config) : null;
  if (blank) {
    const [routes, pages] = [blank.routes, blank.pages].map((names) => names.map((n) => projectText(n)).join(', '));
    const one = blank.routes.length === 1 && blank.pages.length === 1;
    const message = `${one ? `route ${routes} is a browser shell` : `routes ${routes} are browser shells`} with no script, and no route carries ${blank.pages.length === 1 ? 'page' : 'pages'} ${pages}, which build.ts declares server-rendered: the js list of ${one ? 'that route' : 'those routes'} in build.ts does not name ${blank.pages.length === 1 ? 'it' : 'them'}`;
    st.diagnostics.push(cliFinding('CLI-007', 'build', message, one ? { route: blank.routes[0], page: blank.pages[0] } : {}));
    st.next.push(VERIFY_NEXT.routeJs(projectPath(config!.file, { root: project.root })));
  }
  const failed = browser.length > 0 || blank !== null;
  st.steps.dist = failed ? 'failed' : 'ok';
  if (browser.length) {
    st.next.push(ownScript(project) === 'build'
      ? `Make npm run build ${inNpmFolder(project)} enable SSR for the declared server-rendered pages, then run forma verify full`
      : ownBuild(project));
  }
  return !failed;
}

/**
 * The dist step's second half, for an app with a server (BB-033): the folder
 * this run's build wrote must be the folder the binary embeds, or the server
 * would be bound and probed against what an earlier build left elsewhere.
 * When the Rust sources name no folder the scan can tie to the build, or were
 * not read whole (BB-103), one info line says which and the run goes on as
 * before.
 */
export function embedLevel(project: Project, config: BuildConfig | null, st: RunState): boolean {
  const scan = rustScanOf(project, st);
  const link = distLink(project, config, scan);
  const ctx = { root: project.root };
  // A Rust file whose scan stopped at its work budget (D69(a)): what the dist step says rests on the part that was read.
  if (link.state !== 'differs') for (const file of link.partial ?? []) st.info.push(readInPart(projectPath(file, ctx)));
  if (link.state === 'same') return true;
  if (link.state === 'unknown') {
    const built = outputShown(project, config);
    st.info.push(
      config?.outputUnknown
        ? "dist: verify could not read which folder build.ts writes, so it could not tie the build's output to the folder the server embeds"
        : embedReport(scan).whole
        ? `dist: no #[folder = "..."] in the Rust sources names ${built}, so verify could not tie the build's output to the folder the server embeds`
        : `dist: verify could not read all of the Rust sources that may name the folder the server embeds, so it could not tie ${built} to it`,
    );
    return true;
  }
  st.steps.dist = 'failed';
  st.diagnostics.push(
    cliFinding(
      'CLI-007',
      'build',
      `build.ts writes ${projectPath(link.built, ctx)}, but ${projectPath(link.file, ctx)} embeds ${projectPath(link.embedded, ctx)}; the server would serve an earlier build`,
      { file: link.file, line: link.line },
    ),
  );
  st.next.push(VERIFY_NEXT.oneDist(ownBuild(project)));
  return false;
}

/** The root package's name, which names its binary; null when Cargo.toml gives none. */
function rootCrate(project: Project): string | null {
  try {
    const toml = readRegular(path.join(project.root, 'Cargo.toml'), CONFIG_FILE_CAP);
    return toml.ok ? crateName(toml.text) : null;
  } catch {
    return null;
  }
}

/** The most unread crates and names ownTarget names one by one; the rest are counted. */
const UNREAD_SHOWN = 5;

/**
 * Before cargo runs (BB-034): a target/ that was built in another folder (the
 * app was copied with its file times, or moved) holds a binary cargo calls
 * fresh and that reads the OTHER folder's dist. verify cleans the app crate's
 * own artifacts, those of each crate in the root that holds an embed struct,
 * and those of every other crate inside the root, at any depth (BB-193), and
 * of every crate of the workspace, inside the root or not (BB-278), whose own
 * units under target/debug another folder built
 * (`cargo clean -p <crate> ...`, under target/ only, where verify
 * already writes: plan §10 A2, D65a), so the cargo step rebuilds them here
 * and the bind and pages steps meet this folder's dist. Only the dep-info of
 * those crates' targets is read: the clean removes it and the build writes it
 * again, so the next run finds nothing and does not clean a second time. When
 * cargo says a name matched no package, and only then, the whole target is
 * cleaned instead. False when the clean failed: the cargo step is failed,
 * because the binary cannot be trusted. The dep-info is read where cargo
 * writes it (the environment, Cargo configs and workspace). When that
 * folder cannot be worked out, or the crate names cannot be read from
 * Cargo.toml, the check is skipped with an info line that says so, never in
 * silence; a crate, a members pattern or a target name that could not be read
 * gets an info line of its own (the first UNREAD_SHOWN, then a count), and
 * the check goes on for the rest. A failed clean is read as a failed build
 * is: CLI-011 for the lock file, CLI-010 for the network or a permission,
 * CLI-014 for a signal from outside; anything else is VERIFY-002, with
 * cargo's own first error line in the message and a next line to fix what
 * cargo reports.
 */
async function ownTarget(project: Project, session: ProcessSession, env: NodeJS.ProcessEnv, st: RunState, after?: CleanOrder): Promise<boolean> {
  const skipped = (why: string): true => {
    st.info.push(`cargo: ${why}, so verify did not check whether target/ was built in another folder`);
    return true;
  };
  const plan: true | CleanOrder = after ?? (await depInfoPlan(project, session, env, st, skipped));
  if (plan === true) return true;
  // After the build, the binary's own bytes named the other folder (builtHere, BB-060); before it, the dep-info did.
  const built = after ? 'the binary cargo reused was' : 'target/ was';
  const clean = async (args: string[]) => {
    const r = await session.run('cargo clean', 'cargo', args, { cwd: project.root, env: { ...env, CARGO_TERM_COLOR: 'never' } });
    if (r.error?.code === 'ENOENT') throw cargoMissing();
    return r;
  };
  // In groups, the first crates last (BB-278): they are the ones whose dep-info says that target/ came from
  // another folder, so a run that stops between two groups leaves that for the next one to find.
  const groups: string[][] = [];
  for (let i = 0; i < plan.crates.length; i += CLEAN_PACKAGES) groups.unshift(plan.crates.slice(i, i + CLEAN_PACKAGES));
  let r = await clean(cleanArgs(groups[0] ?? []));
  for (const group of groups.slice(1)) {
    if (r.error || r.code !== 0) break;
    r = await clean(cleanArgs(group));
  }
  if (r.error) return notStarted('cargo', r.error, st);
  let shown = ['cargo clean', ...plan.crates.slice(0, CLEAN_SHOWN).map((c) => `-p ${c}`)].join(' ');
  if (plan.crates.length > CLEAN_SHOWN) shown += ` and so on (${plan.crates.length} crates)`;
  let failure = r.code === 0 ? null : parseCleanFailure(r.stderr, project.root);
  if (failure?.unknownPackage && r.signal === null) {
    // A crate cargo does not know by that name (not in the build's graph): everything, then.
    // Only then: a lock or network refusal would meet the build too, with target/ already gone.
    shown = 'cargo clean';
    r = await clean(cleanArgs([]));
    if (r.error) return notStarted('cargo', r.error, st);
    failure = r.code === 0 ? null : parseCleanFailure(r.stderr, project.root);
  }
  if (r.code !== 0) st.printed = { step: 'cargo', lines: cargoLines(r.stderr) };
  if (stoppedFromOutside(r, session)) {
    st.steps.cargo = 'failed';
    st.diagnostics.push(cliFinding('CLI-014', 'rust', `cargo clean was stopped by ${r.signal}, a signal verify did not send (out of memory or killed)`));
    st.next.push(VERIFY_NEXT.signalled);
    return false;
  }
  if (failure?.environment) {
    // The lock file, the network or a permission: the build would be refused the same way (CLI-011, CLI-010).
    st.steps.cargo = 'failed';
    st.diagnostics.push(cliFinding(failure.environment.code, 'rust', failure.environment.message));
    st.next.push(...cargoNext(failure.environment, env, project.root));
    return false;
  }
  // The app folder it came from, by name only.
  const origin = plan.origin === null ? null : projectText(stripUnsafe(plan.origin), 80);
  const held = origin === null ? 'the target folder holds crates that do not say which checkout built them' : `the target folder held crates that were built in another folder (${origin})`;
  if (r.code !== 0) {
    st.steps.cargo = 'failed';
    st.diagnostics.push({
      layer: 'rust',
      code: VERIFY_CARGO_FAILED,
      severity: 'error',
      file: '',
      line: 0,
      column: 0,
      // cargo's own first error line, as a failed build's VERIFY-002 shows it: what to fix.
      message: `${plan.cratesOnly ? held : `${built} built in another folder (${origin}), so its binary reads that folder's dist`}, and ${shown} failed${failure?.firstError ? ` (${failure.firstError})` : ''}; ${plan.cratesOnly ? 'they were' : 'the binary was'} not rebuilt here`,
    });
    st.next.push(VERIFY_NEXT.cleanFailed);
    return false;
  }
  st.info.push(
    plan.cratesOnly
      ? `cargo: ${held}; ran ${shown} to rebuild them here`
      : `cargo: ${built} built in another folder (${origin}), so its binary read that folder's dist; ran ${shown} to rebuild it here`,
  );
  return true;
}

/** A package can explicitly join a workspace that is not an ancestor. */
function declaredWorkspace(root: string): string | null {
  const file = readRegular(path.join(root, 'Cargo.toml'), CONFIG_FILE_CAP);
  const pkg = file.ok ? readToml(file.text)?.package : null;
  const named = pkg && typeof pkg === 'object' && !Array.isArray(pkg) ? pkg.workspace : null;
  return typeof named === 'string' && named && !named.includes('\0') ? realDir(path.resolve(root, named)) : null;
}

/**
 * Only Cargo knows the complete membership (including path dependencies).
 * Confirm both the member and the workspace's default output directory.
 * This read runs under the app session, before the first build or clean.
 */
async function workspaceTarget(project: Project, session: ProcessSession, env: NodeJS.ProcessEnv): Promise<string | null> {
  const root = realDir(project.root);
  const declared = declaredWorkspace(root);
  if (!declared && !fileAbove(root, 'Cargo.toml')) return null;
  const meta = await cargoMeta(project, session, env);
  const workspace = meta?.workspaceRoot;
  if (!workspace || !path.isAbsolute(workspace)) return null;
  if (!isInsideRel(path.relative(workspace, root)) && realDir(workspace) !== declared) return null;
  if (meta.targetDirectory !== path.join(workspace, 'target')) return null;
  if (!meta.packages.some((pkg) => path.relative(root, pkg.manifest) === 'Cargo.toml')) return null;
  const dir = realDir(meta.targetDirectory);
  return dir === realDir(path.join(root, 'target')) ? null : dir;
}

/** Ignore a moved member's old .d files, retaining its target triple and debug profile (BB-231). */
function activeDebugDir(project: Project, env: NodeJS.ProcessEnv, target?: string) {
  const debug = cargoDebugDir(project.root, env);
  if (!target || 'unknown' in debug) return debug;
  const sub = path.relative(path.join(project.root, 'target'), debug.dir);
  return isInsideRel(sub) ? { dir: path.join(target, sub) } : debug;
}

/** The crates to clean, and the name of the folder that built them, null where they do not say. `cratesOnly`: the app's own binary is not known to be among them. */
interface CleanOrder {
  crates: string[];
  origin: string | null;
  cratesOnly: boolean;
}

/** What target/ says before cargo runs (ownTarget): the crates to clean, or true when there is nothing to clean. */
async function depInfoPlan(
  project: Project, session: ProcessSession, env: NodeJS.ProcessEnv, st: RunState, skipped: (why: string) => true,
): Promise<true | CleanOrder> {
  const debug = activeDebugDir(project, env, st.workspaceTarget);
  if ('unknown' in debug) return skipped(debug.unknown);
  let toml: string | null = null;
  try {
    const read = readRegular(path.join(project.root, 'Cargo.toml'), CONFIG_FILE_CAP);
    if (read.ok) toml = read.text;
  } catch {
    // Not read: cleanPlan says so.
  }
  const plan = cleanPlan(project.root, toml, debug.dir);
  // Each crate, members pattern or target name the plan left out, by name and reason (BB-034's class).
  const notes = plan.notes ?? [];
  for (const note of notes.slice(0, UNREAD_SHOWN)) st.info.push(`cargo: ${note}`);
  if (notes.length > UNREAD_SHOWN) {
    st.info.push(`cargo: ${notes.length - UNREAD_SHOWN} more crates or names were not read, so verify did not check whether they were built in another folder`);
  }
  if (plan.kind === 'unread') return skipped(plan.why);
  // BB-193, BB-278: and every other package whose units under target/ another folder built. Also where the plan says
  // `here`: a build in this folder rewrites the app's dep-info and leaves alone each unit it takes for fresh. Asked
  // for are the crates inside the root (a path dependency at any depth, embed or not, by real path), the packages of
  // the workspace, and the path crates inside the workspace's folder. A path crate outside that folder is no other
  // checkout's (D68a): cargo has its whole path in the name of its units.
  const realRoot = realDir(project.root);
  const packages: PackageUnits[] = [];
  const add = (units: PackageUnits | null): void => {
    if (units !== null && PACKAGE_NAME.test(units.name) && !packages.some((p) => p.dir === units.dir)) packages.push(units);
  };
  const addEach = (found: readonly AppCrate[]): void => {
    for (const { dir } of found) {
      try {
        const toml = readRegular(path.join(dir, 'Cargo.toml'), CONFIG_FILE_CAP);
        if (toml.ok) add(packageUnits(dir, toml.text));
      } catch {
        // Not read: the others are cleaned.
      }
    }
  };
  let workspace = realRoot;
  const own = appCrates(realRoot);
  addEach(own.crates);
  // Cargo is asked only where the workspace can hold a package that the walk above did not reach.
  if (own.more || declaredWorkspace(realRoot) !== null || fileAbove(realRoot, 'Cargo.toml')) {
    const meta = await cargoMeta(project, session, env);
    for (const p of meta?.packages ?? []) add({ name: p.name, dir: realDir(path.dirname(p.manifest)), lib: p.lib ?? null, bins: p.bins });
    noteScripts(meta, packages);
    // A path crate that the workspace excludes is no package of --no-deps.
    if (meta?.workspaceRoot !== undefined) workspace = realDir(meta.workspaceRoot);
    if (workspace !== realRoot) addEach(appCrates(workspace).crates);
  }
  const debugDir = realDir(debug.dir);
  // With a build for a named target, what runs in the build (a proc macro, a build script) is in the host's folder.
  const at = cargoTargetDir(project.root, env);
  const host = !('unknown' in at) && at.sub !== '' ? [realDir(path.join(debugDir, '..', '..', 'debug'))] : [];
  st.readOrigins = () => unitOrigins([debugDir, ...host], workspace, packages, !isInsideRel(path.relative(workspace, debugDir)));
  let origins = st.readOrigins();
  const crates = plan.kind === 'here' ? [] : [...plan.crates];
  const seeds = crates.length;
  let origin = plan.kind === 'here' ? null : targetOwner(plan.from);
  // BB-293: where only what a build script left is from another folder, cargo is asked whether the crate has one now.
  const asked = packages.filter((p) => p.script === undefined && !crates.includes(p.name) && origins.of(p).scriptOnly);
  for (const p of asked) if (p.script === undefined) noteScripts(await cargoMeta(project, session, env, path.join(p.dir, 'Cargo.toml')), packages);
  if (asked.length) origins = st.readOrigins();
  for (const p of packages) {
    if (crates.includes(p.name)) continue;
    const found = origins.of(p);
    if (!found.elsewhere) continue;
    crates.push(p.name);
    origin ??= found.origin;
  }
  return crates.length === 0 ? true : { crates, origin, cratesOnly: seeds === 0 };
}

/** Notes in `packages` which of them has a build script, for those that cargo's answer names. */
function noteScripts(meta: CargoMeta | null, packages: readonly PackageUnits[]): void {
  for (const p of meta?.packages ?? []) {
    const units = packages.find(({ dir }) => dir === realDir(path.dirname(p.manifest)));
    if (units) units.script = p.script === true;
  }
}

/** cargo's rule for a package name; only such a name goes onto cargo's command line. */
const PACKAGE_NAME = /^(?!-)[\p{L}\p{N}_-]{1,255}$/u;
/** The most packages one `cargo clean` names. */
const CLEAN_PACKAGES = 64;
/** The most crates that verify's own line about a clean names. */
const CLEAN_SHOWN = 8;
const cleanArgs = (crates: readonly string[]) => ['clean', '--locked', ...crates.flatMap((c) => ['-p', c])];

/**
 * cargo's own answer about the workspace, `cargo metadata --no-deps` (D68a):
 * its packages, their folders and their bins. Null when cargo gives none (a
 * Cargo.toml it cannot read, a cargo that was stopped): the callers keep the
 * answers they had, and the build's own error speaks. `manifest`: of the
 * workspace of that Cargo.toml, for a path crate that the app's does not name.
 */
async function cargoMeta(project: Project, session: ProcessSession, env: NodeJS.ProcessEnv, manifest?: string): Promise<CargoMeta | null> {
  const r = await session.run('cargo metadata', 'cargo', [...METADATA_ARGS, ...(manifest === undefined ? [] : ['--manifest-path', manifest])], { cwd: project.root, env: { ...env, CARGO_TERM_COLOR: 'never' } });
  return r.error || r.code !== 0 ? null : parseMetadata(r.stdout);
}

/**
 * After cargo build (D68a, BB-060): the binary verify is about to run is the
 * evidence of where it was built. The dep-info that ownTarget reads before
 * the build is not what the binary embeds: a plain `cargo build` in a copy
 * rewrites it and leaves the binary alone, `build.dep-info-basedir` makes it
 * relative, and a CARGO_TARGET_DIR shared by two same-named apps holds one
 * for both. So the binary's own bytes are read for the path of each
 * `#[folder]` of the workspace's crates (embedEvidence):
 *
 * - this folder's path: built here, nothing is said;
 * - the same folder of another checkout: the server would serve that
 *   folder's files. `cargo clean -p` on the workspace's packages (ownTarget's
 *   own clean, with its answers for a clean that fails, D66g), one more
 *   build, one more read; VERIFY-002 naming both folders if it still does;
 * - no such path (rust-embed's debug-embed, a release-style build): nothing
 *   is said and nothing is cleaned.
 *
 * Only a binary cargo reused is read: a unit compiled in this run was built
 * here. (A crate of the workspace that holds a `#[folder]` and was reused
 * counts too: its path is linked into a binary that was only linked again.)
 * The crates whose `#[folder]` is looked for are the workspace's packages as
 * cargo metadata names them, and the crates inside the root with an embed
 * struct that the root Cargo.toml names by path (embedCrates), which
 * --no-deps leaves out. No crate of this build is another checkout: those,
 * and every crate cargo names in a compiler-artifact of this run
 * (builtManifests), which holds the path dependencies outside the root.
 */
async function builtHere(project: Project, session: ProcessSession, env: NodeJS.ProcessEnv, st: RunState, outcome: CargoOutcome, meta: CargoMeta | null, rebuilt: boolean): Promise<string | null> {
  const executable = outcome.executable as string;
  if (session.abortedBy) return executable;
  const crates = new Map<string, string>();
  for (const p of meta?.packages ?? []) crates.set(p.name, path.dirname(p.manifest));
  try {
    const toml = readRegular(path.join(project.root, 'Cargo.toml'), CONFIG_FILE_CAP);
    if (toml.ok) {
      const own = meta === null ? crateName(toml.text) : null;
      if (own !== null) crates.set(own, project.root);
      for (const c of embedCrates(project.root, toml.text)) if (!crates.has(c.name)) crates.set(c.name, c.dir);
    }
  } catch {
    // Not read: cargo's own list stands.
  }
  const folders = embedFoldersOf([...crates.values()]);
  if (folders.length === 0) return executable;
  if (!rebuilt && !outcome.reused) {
    const reused = outcome.reusedManifests ?? [];
    const holds = (manifest: string) => folders.some((f) => path.relative(f.crateDir, realDir(path.dirname(manifest))) === '');
    if (!reused.some(holds)) return executable;
  }
  const read = readBinary(executable);
  if (!read.ok) {
    if (read.why === 'too-large') st.info.push(`cargo: the binary is larger than verify reads (${Math.round((read.size ?? 0) / 1_048_576)} MiB), so verify did not check which folder it embeds`);
    return executable;
  }
  // Every crate of this build is this checkout's, with or without a #[folder] found in it: the
  // workspace's packages, and each crate cargo built a unit of in this run. A path dependency
  // outside the root (`shared = { path = "../shared" }`) is no package of cargo metadata --no-deps
  // and is linked into the binary with its own #[folder] path. Another checkout is never among
  // them: cargo names the Cargo.toml it resolved for this build, whoever filled the target directory.
  const built = (outcome.builtManifests ?? []).map((manifest) => path.dirname(manifest));
  const own = [...new Set([project.root, ...crates.values(), ...built])].map(realDir);
  const evidence = embedEvidence(read.bytes, folders, { own });
  if (evidence.kind !== 'elsewhere') return executable;
  if (rebuilt) {
    const ctx = { root: project.root };
    st.steps.cargo = 'failed';
    st.diagnostics.push({
      layer: 'rust',
      code: VERIFY_CARGO_FAILED,
      severity: 'error',
      file: evidence.file,
      line: evidence.line,
      column: 0,
      message: `the binary still embeds another folder after cargo clean and a rebuild: it holds ${projectText(stripUnsafe(evidence.other), 240)}, not this app's ${projectPath(evidence.here, ctx)}, so the server would serve that folder's files`,
    });
    st.next.push(VERIFY_NEXT.otherFolder);
    return null;
  }
  // BB-193: and every other path package of this build whose Cargo.toml is inside the root, by real
  // path (a path dependency at any depth, embed or not); one outside it is no other checkout's (D68a),
  // and a crate vendored into the root is the registry's.
  const realRoot = realDir(project.root);
  for (const dir of (outcome.pathManifests ?? []).map((manifest) => path.dirname(manifest))) {
    if (!isInsideRel(path.relative(realRoot, realDir(dir)))) continue;
    try {
      const toml = readRegular(path.join(dir, 'Cargo.toml'), CONFIG_FILE_CAP);
      const name = toml.ok ? crateName(toml.text) : null;
      if (name !== null && !crates.has(name)) crates.set(name, dir);
    } catch {
      // Not read: the others are cleaned.
    }
  }
  const names = [...crates.keys()].filter((n) => PACKAGE_NAME.test(n));
  if (names.length === 0) return executable;
  if (!(await ownTarget(project, session, env, st, { crates: names, origin: path.basename(evidence.otherCrate), cratesOnly: false }))) return null;
  return cargoLevel(project, session, env, st, { meta });
}

function realDir(dir: string): string {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
}

/** cargo's whole line while it waits for a lock: `    Blocking waiting for file lock on <what>`, and nothing else on it. */
const LOCK_WAIT = new RegExp(`^\\s*${LOCK_WAIT_LINE} on (\\S.*?)\\s*$`);
/**
 * The names cargo gives the locks of this app's target folder (cargo 1.93:
 * `artifact directory` for target/debug, `build directory` for the rest). A
 * group an earlier verify left can hold these, and only these.
 */
const TARGET_LOCKS: ReadonlySet<string> = new Set(['build directory', 'artifact directory']);

/**
 * The lock a stderr line of cargo says it waits for (BB-066), as cargo names
 * it (`package cache`, `build directory`), stripped and capped: it is the
 * child's text. Null for any other line, also one that only holds the words.
 */
export function lockWait(line: string): { what: string; target: boolean } | null {
  const m = LOCK_WAIT.exec(line);
  if (!m) return null;
  const what = cap(stripUnsafe(m[1]), 80);
  return what ? { what, target: TARGET_LOCKS.has(m[1]) } : null;
}

/** `again`: the build after builtHere's clean, with the cargo metadata the first build already asked for. */
async function cargoLevel(project: Project, session: ProcessSession, env: NodeJS.ProcessEnv, st: RunState, again?: { meta: CargoMeta | null; unproven?: number }): Promise<string | null> {
  const noted = new Set<string>();
  let reaping: Promise<void> = Promise.resolve();
  const r = await session.run('cargo build', 'cargo', [...CARGO_ARGS], {
    cwd: project.root,
    env: { ...env, CARGO_TERM_COLOR: 'never' },
    onStderrLine: (line) => {
      const wait = lockWait(line);
      // One line for each lock, however often cargo says it waits.
      const key = wait?.target ? 'target' : wait?.what;
      if (!wait || key === undefined || noted.has(key)) return;
      noted.add(key);
      if (!wait.target) {
        // Another cargo's lock (the package cache while it downloads, say): no group of an earlier verify holds it.
        st.info.push(`cargo waited for its ${projectText(wait.what)} lock, which another cargo process holds`);
        return;
      }
      reaping = session.reapPrevious().then((n) => {
        st.info.push(
          n > 0
            ? `cargo waited for the target lock; stopped ${n} process group(s) an earlier verify left`
            : 'cargo is waiting for the target lock, which another process holds (an editor, another build)',
        );
      });
    },
  });
  await reaping;
  if (r.error?.code === 'ENOENT') throw cargoMissing();
  if (r.error) {
    notStarted('cargo', r.error, st);
    return null;
  }
  if (stoppedFromOutside(r, session)) {
    st.steps.cargo = 'failed';
    st.diagnostics.push(cliFinding('CLI-014', 'rust', `cargo build was stopped by ${r.signal}, a signal verify did not send (out of memory or killed)`));
    st.next.push(VERIFY_NEXT.signalled);
    return null;
  }
  // cargo's own answer names the bin to run (BB-061); the crate name stands in when cargo gives none.
  // A build that failed is asked about once cargo came to build: the places its errors name are from the workspace root.
  const asks = r.code === 0 || (session.abortedBy === null && /^\{/m.test(r.stdout));
  const meta = again ? again.meta : asks ? await cargoMeta(project, session, env) : null;
  st.cargoWrites = meta?.writes ?? st.cargoWrites;
  const crate = rootCrate(project);
  const outcome = parseCargo(r.stdout, r.stderr, r.code, project.root, crate, r.signal, meta);
  // BB-278: cargo names each unit that it did not compile. One that nothing has shown to be from this checkout, wherever
  // this cargo keeps it, is built again: its crate first, then, where a clean by name left it, everything. Before that no
  // result stands, nor does an error, which another checkout's crate can cause. The units are read now: while cargo
  // waited for the lock, another checkout may have built the one that verify looked at before.
  const origins = st.readOrigins?.() ?? unitOrigins([], realDir(meta?.workspaceRoot ?? project.root), [], true);
  const unproven = [...new Set((outcome.reusedUnits ?? []).filter((unit) => !origins.proven(unit)).map((unit) => unit.manifest))];
  if (unproven.length && !session.abortedBy) {
    const tries = again?.unproven ?? 0;
    const names = unproven.map((manifest) => packageNameAt(manifest));
    if (tries === 2) {
      st.steps.cargo = 'failed';
      st.diagnostics.push({ layer: 'rust', code: VERIFY_CARGO_FAILED, severity: 'error', file: '', line: 0, column: 0, message: `cargo still reuses crates after cargo clean, and they do not say which checkout built them (${projectText(names.filter((n) => n !== null).join(', '), 160)})` });
      st.next.push(VERIFY_NEXT.cleanFailed);
      return null;
    }
    const crates = tries === 0 && names.every((name) => name !== null) ? names : [];
    if (!(await ownTarget(project, session, env, st, { crates, origin: null, cratesOnly: true }))) return null;
    return cargoLevel(project, session, env, st, { meta, unproven: crates.length ? 1 : 2 });
  }
  if (r.code !== 0) st.printed = { step: 'cargo', lines: cargoLines(r.stderr, outcome.printed) };
  if (outcome.environment) {
    st.steps.cargo = 'failed';
    st.diagnostics.push(cliFinding(outcome.environment.code, 'rust', outcome.environment.message), ...outcome.findings);
    st.next.push(...cargoNext(outcome.environment, env, project.root));
    return null;
  }
  st.diagnostics.push(...outcome.findings);
  if (outcome.undecided) st.next.push(VERIFY_NEXT.defaultRun);
  if (r.code !== 0 || outcome.findings.length) {
    st.steps.cargo = 'failed';
    return null;
  }
  st.info.push(`cargo: ${outcome.rebuilt} unit${outcome.rebuilt === 1 ? '' : 's'} compiled in ${(r.ms / 1000).toFixed(1)} s`);
  if (!outcome.executable) {
    st.steps.cargo = 'failed';
    st.diagnostics.push({ layer: 'rust', code: VERIFY_CARGO_FAILED, severity: 'error', file: '', line: 0, column: 0, message: 'cargo built no binary for the root package' });
    return null;
  }
  st.steps.cargo = 'ok';
  // The binary itself says where it was built (BB-060).
  return builtHere(project, session, env, st, outcome, meta, again !== undefined && again.unproven === undefined);
}

/** The name of the package whose Cargo.toml this is, for cargo's command line; null when it cannot be read. */
function packageNameAt(manifest: string): string | null {
  try {
    const toml = readRegular(manifest, CONFIG_FILE_CAP);
    const name = toml.ok ? crateName(toml.text) : null;
    return name !== null && PACKAGE_NAME.test(name) ? name : null;
  } catch {
    return null;
  }
}

/**
 * The next lines for a server that stopped at start, one per kind of bind
 * error: a BIND or LOAD error shows one page a run, unless the answer lists
 * them all (BIND-110, or more than one route: BB-125); a MANIFEST code asks
 * for a frontend rebuild; a FRAME-1xx code gets its catalogue fix.
 */
export function startupNext(bindErrors: readonly RawVerifyDiagnostic[], catalogue: CatalogueLookup, manifest: string = DEFAULT_MANIFEST): string[] {
  const next: string[] = [];
  const listed = bindErrors.some((d) => d.code === 'BIND-110') || new Set(bindErrors.flatMap((d) => d.route ?? [])).size > 1;
  for (const d of bindErrors) {
    let line: string = listed ? VERIFY_NEXT.fixThenVerify('full', bindErrors.some((d) => d.file !== '')) : VERIFY_NEXT.onePage;
    if (d.code.startsWith('MANIFEST-')) line = VERIFY_NEXT.manifest(manifest);
    else if (d.code.startsWith('FRAME-')) {
      const fix = renderCatalogue(catalogue(d.code)?.fix);
      line = fix ? VERIFY_NEXT.frame(fix) : VERIFY_NEXT.frameUnknown;
    }
    if (!next.includes(line)) next.push(line);
  }
  return next;
}

/** The manifest a MANIFEST next line names when the build config gives no other: the template's. */
export const DEFAULT_MANIFEST = 'admin/dist/manifest.json';

/** The build's manifest as a next line names it: root-relative, under the configured outputDir. */
export function manifestShown(project: Project, config: BuildConfig | null): string {
  return projectPath(manifestFile(project, config), { root: project.root });
}

async function serveLevel(project: Project, config: BuildConfig | null, manifest: Manifest | null, executable: string, session: ProcessSession, env: NodeJS.ProcessEnv, st: RunState, catalogue: CatalogueLookup, codes: ReadonlySet<string> | null): Promise<void> {
  const started = cargoConfigEnv(project.root, env);
  if (started.unread) st.info.push(started.unread);
  const scan = rustScanOf(project, st);
  const r = await serveAndProbe(session, executable, project.root, started.env, manifest, (route) => routeRegistered(scan, route));
  serveOutcome(r, { manifest, config, root: project.root, codes, manifestFile: manifestShown(project, config) }, catalogue, st);
}

/**
 * What each template's server prints when its Assets hold no manifest.json.
 * With this run's manifest there, the server's binary reads another folder: a
 * debug build of rust-embed reads the folder it was built in, and cargo calls
 * the binary fresh after that folder is renamed or moved (BB-060); or cargo
 * built it before the frontend, with the files compiled in.
 */
const NO_FRONTEND = /\bFrontend not built\b/;

/** The VERIFY-003 of a server that exited: how and when, then what stopped it (BB-093). */
function serverExited(r: ServeResult, how: string): RawVerifyDiagnostic {
  const cause = exitCause(r.stderr, r.stdout);
  return { layer: 'serve', code: VERIFY_SERVER_EXITED, severity: 'error', file: '', line: 0, column: 0, message: `the server exited with ${how}${cause ? `: ${cause}` : ''}` };
}

/** The most pages one info line names. */
const PAGES_SHOWN = 5;

/** The pages an info line names: the first few, then a count; fewer where the line would be cut at its cap. */
function pagesLine(pages: readonly string[], line: (names: string) => string): string {
  for (let n = Math.min(pages.length, PAGES_SHOWN); ; n--) {
    const more = pages.length - n;
    const text = line(`${pages.slice(0, n).join(', ')}${more > 0 ? ` and ${more} more` : ''}`);
    if (n === 1 || text.length <= MESSAGE_CAP) return text;
  }
}

/** What verify full makes of one server run: its findings, the bind and pages steps, and the next lines. */
export function serveOutcome(r: ServeResult, ctx: ResolveContext & { manifestFile?: string }, catalogue: CatalogueLookup, st: RunState): void {
  // BB-212: what the run showed, for a code the server printed in no fixed form.
  const run = { listened: !r.exitedEarly && Boolean(r.url), pagesFailed: Boolean(r.died) || r.findings.some((d) => d.layer === 'serve' && d.severity === 'error') };
  const fromOutput = parseServerOutput(r.stdout, r.stderr, { ...ctx, run });
  const bindErrors = fromOutput.filter((d) => d.layer === 'bind' && d.severity === 'error');
  st.diagnostics.push(...fromOutput, ...r.findings);
  st.printed = { step: r.exitedEarly || !r.url ? 'bind' : 'pages', lines: `${r.stdout}\n${r.stderr}`.split(/\r?\n/) };
  if (r.exitedEarly) {
    st.steps.bind = 'failed';
    st.steps.pages = 'skipped';
    if (bindErrors.length) st.next.push(...startupNext(bindErrors, catalogue, ctx.manifestFile));
    else if (r.startError) {
      const message = `the app's binary could not be started (${projectText(r.startError)}): it was built for another platform, or this folder does not allow running programs`;
      st.diagnostics.push({ layer: 'serve', code: VERIFY_SERVER_EXITED, severity: 'error', file: '', line: 0, column: 0, message });
    } else {
      st.diagnostics.push(serverExited(r, `${r.exitCode ?? 'a signal'} before it listened`));
      if (ctx.manifest !== null && NO_FRONTEND.test(r.stderr)) {
        st.info.push(`the server found no frontend, though ${ctx.manifestFile ?? DEFAULT_MANIFEST} is there: its binary was built in another folder (an app folder renamed or moved since), or before the frontend was`);
        st.next.push(VERIFY_NEXT.noFrontend);
      }
    }
    return;
  }
  if (!r.url) {
    st.steps.bind = 'failed';
    st.steps.pages = 'skipped';
    return;
  }
  st.steps.bind = bindErrors.length ? 'failed' : 'ok';
  if (!r.loopback) {
    st.steps.pages = 'skipped';
    return;
  }
  if (r.died) st.diagnostics.push(serverExited(r, `${r.died.with} ${r.died.route === null ? 'after it listened' : `while verify requested ${projectText(r.died.route)}`}`));
  if (r.findings.some((d) => d.code === 'CLI-010')) st.next.push(VERIFY_NEXT.sandbox('full'));
  const pageErrors = [...r.findings, ...fromOutput].filter((d) => d.layer === 'serve' && d.severity === 'error');
  st.steps.pages = r.died || pageErrors.length ? 'failed' : 'ok';
  st.info.push(`server: started in the app root and listened on loopback; ${r.pages} GET${r.pages === 1 ? '' : 's'}`);
  const elsewhere = (r.elsewhere ?? []).map((e) => `${projectText(e.route, 80)} answered ${e.status}${e.to === null ? '' : ` to ${projectText(e.to, 80)}`}`);
  if (elsewhere.length) {
    const it = elsewhere.length === 1 ? 'that page' : 'those pages';
    const asks = r.elsewhere!.some((e) => e.withCookie) ? 'follows no redirect, is not signed in and keeps no cookie' : 'follows no redirect and is not signed in';
    st.info.push(pagesLine(elsewhere, (names) => `pages: ${names}; verify ${asks}, so it did not see ${it}`));
  }
  const unasked = ctx.manifest ? parameterRoutes(ctx.manifest).map((route) => projectText(route, 80)) : [];
  if (unasked.length) {
    const [has, it, one] = unasked.length === 1 ? ['has', 'it', 'one'] : ['have', 'them', 'one of each'];
    st.info.push(pagesLine(unasked, (names) => `pages: ${names} ${has} a parameter, so verify did not request ${it}; open ${one} yourself`));
  }
}

export const verifyCommand: CommandSpec<typeof input, VerifyData> = {
  name: 'verify',
  summary: 'Build and run the app for real: verify build (the frontend build) or verify full (build, cargo, the server and its pages; the done command)',
  positional: 'level',
  input,
  // Runs the build script, cargo and the app binary (plan §10 A2); no MCP tool.
  caps: { writes: true, execs: true },
  async run(args, ctx) {
    const env = ctx.env ?? process.env;
    if (execDisabled(env)) {
      throw new CliRefusal('CLI-005', `${NO_EXEC_ENV} is set, and forma verify runs the build, cargo and the app binary`, ['forma check (static; it runs nothing)']);
    }
    const project = findProject(ctx.cwd);
    const report = readVersions(project, ctx.cliVersion, ctx.cwd);
    assertVersionsMatch(report);
    const level = args.level;
    const timeoutMs = args.timeout !== undefined ? args.timeout * 1000 : DEFAULT_TIMEOUT_MS;
    const config = readBuildConfig(project);
    const manifestPath = manifestFile(project, config);
    const server = level === 'full' ? serverNear(project) : null;
    const router = oldRouter(project, report, ctx.cwd);
    const st: RunState = { diagnostics: [], info: [...(report.info ?? []), ...(router ? [router.line] : []), ...(config?.notRead ? [config.notRead] : []), ...(config ? callsInfo(config, project.root) : [])], steps: {}, next: [] };
    // An outputDir verify cannot read without running build.ts: it looks in the folder the server embeds, else dist, and says so (BB-033).
    if (config?.outputUnknown) {
      const why =
        config.handed?.outputDir !== undefined && config.givenAt
          ? `outputDir is a literal, but the call at line ${config.givenAt} is given a list or object that it may change, so verify could not rely on it`
          : 'outputDir is not a literal verify can read without running build.ts';
      st.info.push(`build.ts: ${why}; it looked for the build in ${outputShown(project, config)}`);
    }
    // A build whose manifest verify did not find left none to read: one there is an earlier build's.
    const manifestOfRun = () => (st.steps.dist === 'skipped' ? null : readManifest(manifestPath));
    const catalogue = catalogueFor(report.versions.core);
    const skip = [path.dirname(manifestPath), ...(config?.calls?.others ?? []), ...(config?.diagnosticsJson ? [config.diagnosticsJson] : (config?.diagnosticsMaybe ?? [])).map((file) => path.resolve(project.npmDir, file))];
    // What this run's steps read: the frontend build always, the cargo step in verify full on an app with a server.
    // Where the pages' imports could not be followed to files outside the npm folder, each place once (BB-290).
    const unwatched = new Map<string, Unwatched>();
    const sources: InputSources = { npmDir: project.npmDir, rust: level === 'full' && project.mode === 'stack', env, unwatched: (at) => unwatched.set(JSON.stringify(at), at) };
    const before = snapshotInputs(project.root, skip, sources);
    let atBuildEnd: InputSnapshot | null = null;
    // verify's own files go under the safe-write controls (plan §10, BB-003):
    // a symlinked target/ or target/forma-cli refuses CLI-017 before any write.
    // The lock and the pidfile are created only by link() from a claim file
    // (which fails on an existing name), and the pidfile is later replaced by
    // rename(): neither leaf is ever written through. Each has two hard links
    // for a moment while it is claimed, so a second link is not a refusal here
    // (BB-025, D62d): the run that holds them answers CLI-013 below.
    safeTarget(project.root, PIDFILE_REL, { allowHardLinks: true });
    safeTarget(project.root, `${PIDFILE_REL}.lock`, { allowHardLinks: true });
    // One run per cargo target folder too (BB-203): the lock of the folder cargo builds into, when it is not target/.
    let shared = sources.rust ? sharedTarget(project.root, env) : null;
    if (shared) safeTarget(shared.dir, TARGET_LOCK_REL, { allowHardLinks: true });
    const session = new ProcessSession({ pidfile: pidfileFor(project.root), deadline: Date.now() + timeoutMs, answers: true, ...(shared ? { targetLock: shared.lock } : {}) });
    let manifest: Manifest | null = null;
    let complete = false;
    // A forwarded signal stopped the session: run no further level.
    const live = () => session.abortedBy === null;
    try {
      let reaped;
      try {
        reaped = await session.start();
        if (sources.rust && !shared && live()) {
          const dir = await workspaceTarget(project, session, env);
          if (dir && live()) {
            shared = { dir, lock: path.join(dir, ...TARGET_LOCK_REL.split('/')), from: 'Cargo workspace default' };
            safeTarget(shared.dir, TARGET_LOCK_REL, { allowHardLinks: true });
            session.holdWorkspaceTarget(shared.lock);
            st.workspaceTarget = dir;
          }
        }
      } catch (err) {
        // The lock and the pidfile could not be created under target/forma-cli
        // (a read-only app root or folder): the environment, CLI-019 (BB-023, D62c).
        // The cargo target folder's lock (BB-203) names that folder: it is the one that refused.
        if (isPermissionError(err)) {
          const why = (err as NodeJS.ErrnoException).code === 'EROFS' ? ' (read-only file system)' : '';
          const at = (err as NodeJS.ErrnoException).path;
          const inShared = shared && typeof at === 'string' && isInsideRel(path.relative(shared.dir, at)) && !isInsideRel(path.relative(path.dirname(pidfileFor(project.root)), at));
          if (shared && inShared) throw new CliRefusal('CLI-019', `forma verify cannot create its lock in the cargo target folder ${projectPath(shared.dir, { root: project.root })}${why}`);
          throw new CliRefusal('CLI-019', `forma verify cannot create its lock and pidfile in ${path.posix.dirname(PIDFILE_REL)}/${why}`);
        }
        if (!(err instanceof SessionBusy)) throw err;
        // Refused before building. The other run's pidfile stays as it is.
        if (shared && err.file === shared.lock) {
          // The app's own lock is this run's: the holder is a run of another app folder. The folder is
          // named with where it came from, so the next line can be run where projectPath hides it.
          const held = `${TARGET_LOCK_REL} in the cargo target folder ${projectPath(shared.dir, { root: project.root })} (${shared.from})`;
          throw new CliRefusal('CLI-013', `forma verify (pid ${err.owner}) of another app folder holds ${held}, which this run builds into too`, [VERIFY_NEXT.busy(err.owner, held)], { pid: err.owner });
        }
        const held = path.relative(project.root, err.file || pidfileFor(project.root)).split(path.sep).join('/');
        throw new CliRefusal('CLI-013', `forma verify (pid ${err.owner}) holds ${held}`, [VERIFY_NEXT.busy(err.owner, held)], { pid: err.owner });
      }
      if (reaped.reaped.length) st.info.push(`stopped ${reaped.reaped.length} process group(s) an earlier verify left running`);
      complete = await runLevels(level, project.mode === 'ts-only', live, stoppable(st, live, {
        build: async () => {
          const built = (await buildLevel(level, project, config, manifestPath, session, env, st, ctx.cwd)) && (!live() || (await sheetsLevel(project, config, st)));
          // Not of a stopped run, which has little time left for its answer (BB-122).
          if (!session.abortedBy) atBuildEnd = snapshotInputs(project.root, skip, sources, () => session.checkAnswerTime());
          manifest = manifestOfRun();
          return built;
        },
        dist: () => st.steps.dist === 'skipped' || (distLevel(project, manifest, config, st) && (project.mode !== 'stack' || embedLevel(project, config, st))),
        tsOnly: () => {
          if (server?.sure) {
            // BB-156: in verify full it is the error that stands where the server's steps would, and no info line.
            st.steps.cargo = st.steps.bind = st.steps.pages = 'skipped';
            st.info = st.info.filter((line) => line !== server.line);
            st.diagnostics.push(cliFinding('CLI-003', 'rust', server.line));
            st.next.push(VERIFY_NEXT.adminFolder);
            return;
          }
          st.steps.cargo = st.steps.bind = st.steps.pages = 'n/a';
          if (server === null) st.info.push('TypeScript-only app: cargo, the props bind and the server are not applicable');
        },
        cargo: async () => ((await ownTarget(project, session, env, st)) ? cargoLevel(project, session, env, st) : null),
        serve: async (exe) => {
          await serveLevel(project, config, manifest, exe, session, env, st, catalogue, bundleCodes(report.versions.core));
          return st.steps.bind === 'ok' && st.steps.pages === 'ok';
        },
      }));
    } catch (err) {
      if (!(err instanceof ExecTimeout)) throw err;
      const layer: VerifyLayer = err.label.startsWith('cargo') ? 'rust' : err.label.startsWith('npm') ? 'build' : 'serve';
      st.diagnostics.push(cliFinding('CLI-006', layer, `${err.label} did not finish within ${Math.round(timeoutMs / 1000)} s; its process tree was stopped`));
      st.next.push(VERIFY_NEXT.background);
    } finally {
      await session.close();
    }
    if (session.abortedBy) {
      // The step it stopped is marked by stoppable(); what is left to say is which signal, and to run again.
      complete = false;
      st.info.push(`stopped by ${session.abortedBy}; nothing after it ran`);
      st.next.push(VERIFY_NEXT.again(level));
    }
    manifest = manifestOfRun();
    const changes = runChanges(before, atBuildEnd, snapshotInputs(project.root, skip, sources, () => session.checkAnswerTime()));
    let changed = outsideCargo(changes.changed, project, st.cargoWrites ?? []);
    if (config?.outputUnknown) {
      // The folder in admin/ that the run wrote a manifest.json into is what the build wrote, not what it read.
      const wrote = changed.filter((f) => path.basename(f) === 'manifest.json' && isInsideRel(path.relative(project.npmDir, path.dirname(f)))).map((f) => path.dirname(f) + path.sep);
      // Nor are the folders an interrupted build left, beside whichever folder that was (BB-089).
      changed = changed.filter((f) => !wrote.some((dir) => f.startsWith(dir)) && !inBuildWorking(path.relative(project.npmDir, f)));
    }
    const stale = changed.length > 0;
    const dist = st.steps.dist === 'skipped' ? 'unknown' : distMode(manifest);
    if (dist === 'browser' && config && manifest && browserRoutesForSsrPages(manifest, config).length) {
      st.info.push(`${outputShown(project, config)} holds browser-mode routes for server-rendered pages (as npm run build leaves them)`);
    }
    const errors = st.diagnostics.filter((d) => d.severity === 'error');
    const done = level === 'full' && complete && errors.length === 0 && !stale && st.steps.dist !== 'skipped';
    if (st.steps.build === 'ok' && unwatched.size > 0) st.info.push(unwatchedInfo([...unwatched.values()], { root: project.root }));
    if (changes.duringBuild.length > 0) {
      st.info.push(`outside the npm folder, ${shownInputs(changes.duringBuild, { root: project.root })} changed while the build ran; if the build did not write ${changes.duringBuild.length === 1 ? 'it' : 'them'}, run forma verify ${level} again`);
    }
    if (stale) {
      const files = shownInputs(changed, { root: project.root });
      st.info.push(`inputs changed while verify ran: ${files}`);
      // A stopped run already says to run it again.
      if (!session.abortedBy) st.next.unshift(VERIFY_NEXT.stale(files, level));
    }
    if (errors.length && !st.next.length) st.next.push(VERIFY_NEXT.fixThenVerify(level, errors.some((d) => d.file !== '')));
    if (level === 'build' && errors.length === 0 && !session.abortedBy) st.next.push(VERIFY_NEXT.full);
    const data = renderVerify({
      level,
      done,
      next: st.next,
      dist_mode: dist,
      stale,
      stopped: session.abortedBy !== null,
      versions: report.versions,
      steps: st.steps,
      info: st.info,
      diagnostics: st.diagnostics,
      output: printedOf(st),
      ctx: { root: project.root, aliases: rootAliases(ctx.cwd, project.root) },
      catalogue,
      docs: findingExplainDoc,
    });
    return { exit: exitFor(data, st.diagnostics), data };
  },
  text: verifyText,
};

/** The levels of one run, as runLevels calls them. */
export interface Levels {
  build(): Promise<boolean>;
  dist(): boolean;
  tsOnly(): void;
  cargo(): Promise<string | null>;
  serve(executable: string): Promise<boolean>;
}

/**
 * The one rule for a signal verify forwarded (BB-064, D51's abort path): a
 * level that returns once `live()` is false was stopped, whatever it made of
 * its child's exit. What it added to the answer (findings, info and next
 * lines, step states) is discarded, its step is `stopped`, and it reports
 * failure so no later level starts. A killed build script is then no
 * VERIFY-001, a killed cargo no VERIFY-002 and a killed server no VERIFY-003,
 * and no level needs a branch of its own for it. The dist and TypeScript-only
 * levels start no child and wait for nothing, so no signal lands inside them.
 */
export function stoppable(st: RunState, live: () => boolean, levels: Levels): Levels {
  const guard = async <T>(step: VerifyStep, stoppedAs: T, run: () => Promise<T>): Promise<T> => {
    const mark = { diagnostics: st.diagnostics.length, info: st.info.length, next: st.next.length, steps: { ...st.steps }, printed: st.printed };
    let result = stoppedAs;
    try {
      result = await run();
    } catch (err) {
      // Stopped between two children of one level: the session refuses the next spawn by throwing.
      if (live() || err instanceof ExecTimeout) throw err;
    }
    if (live()) return result;
    st.diagnostics.length = mark.diagnostics;
    st.info.length = mark.info;
    st.next.length = mark.next;
    st.steps = { ...mark.steps, [step]: 'stopped' };
    st.printed = mark.printed;
    return stoppedAs;
  };
  return {
    ...levels,
    build: () => guard('build', false, () => levels.build()),
    cargo: () => guard<string | null>('cargo', null, () => levels.cargo()),
    serve: (executable) => guard('bind', false, () => levels.serve(executable)),
  };
}

/**
 * The order of the levels, stopping at the first that fails, and before any
 * level once `live()` is false (a forwarded signal stopped the session: no
 * further step starts). True when every level of `full` ran and passed.
 */
export async function runLevels(level: 'build' | 'full', tsOnly: boolean, live: () => boolean, levels: Levels): Promise<boolean> {
  const built = await levels.build();
  if (level !== 'full' || !built || !live()) return false;
  if (tsOnly) {
    levels.tsOnly();
    return levels.dist();
  }
  if (!levels.dist() || !live()) return false;
  const exe = await levels.cargo();
  if (!exe || !live()) return false;
  return levels.serve(exe);
}

/** 3 when an environment code was found (CLI-006, 010, 011), 2 on any other error, else 0; a verify full that did not check the dist (BB-105) is not done, and so no 0. */
export function exitFor(data: VerifyData, raw: RawVerifyDiagnostic[]): ExitCode {
  const env = raw.some((d) => d.severity === 'error' && /^CLI-\d{3}$/.test(d.code) && CODES[d.code as CliCode]?.exit === 3);
  if (env) return EXIT.environment;
  if (!data.ok || data.stale || (data.level === 'full' && data.steps.dist === 'skipped')) return EXIT.refused;
  return EXIT.ok;
}

/** The pidfile of verify's process groups, relative to the app root. */
const PIDFILE_REL = 'target/forma-cli/verify.pid';

/** verify's lock in a cargo target folder that is not the app's target/ (BB-203), relative to that folder: the name the app's own has in target/. */
const TARGET_LOCK_REL = 'forma-cli/verify.pid.lock';

/**
 * The cargo target folder verify full builds into (cargoTargetDir: the
 * environment and the cargo configs), by its real path, verify's lock in it
 * (BB-203), and what set it (the variable, or build.target-dir as cargoTargetDir
 * reads it); null when it is the app's own target/, or cannot be worked out.
 */
function sharedTarget(root: string, env: NodeJS.ProcessEnv): { dir: string; lock: string; from: string } | null {
  const at = cargoTargetDir(root, env);
  if ('unknown' in at) return null;
  const dir = realDir(at.dir);
  if (dir === realDir(path.join(root, 'target'))) return null;
  const from = env.CARGO_TARGET_DIR ? 'CARGO_TARGET_DIR' : env.CARGO_BUILD_TARGET_DIR ? 'CARGO_BUILD_TARGET_DIR' : 'build.target-dir of a cargo config';
  return { dir, lock: path.join(dir, ...TARGET_LOCK_REL.split('/')), from };
}

/** The pidfile of verify's process groups in an app. */
export function pidfileFor(root: string): string {
  return path.join(root, ...PIDFILE_REL.split('/'));
}
