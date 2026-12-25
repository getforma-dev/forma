// The build level of `forma verify` (plan §5 `verify build`, step 2.1): which
// npm script builds the app, what its output says, and what admin/dist holds
// afterwards.
//
// Sources of findings, deduplicated on code and place:
// - formatBuildDiagnostic lines (`@tag build/src/diagnostics.ts:309-323`):
//   `<file>:<l>:<c>  CODE  message` or `(page p)  CODE  message`, each followed
//   by `why:` and `fix:` lines that are skipped (why and fix come from the
//   catalogue, never from tool output);
// - the compiler's `   IR: CODE CODE <file>:<l>:<c>: message` warnings, which a
//   strict SSR failure prints twice with the code doubled (spike 0.2);
// - thrown or warned BUILD codes: `Error: BUILD-8xx ...`, `  - BUILD-815 ...` in
//   an invalid-config list, `BUILD-8xx: message` (other coded log lines, such as
//   the FORMA-301 navigation budget note, are not findings);
// - the diagnostics JSON, when build.ts names one and the run wrote it (with an
//   esbuild failure build() writes none, REPORT-0.1 D1);
// - esbuild's `<file>:<l>:<c>: ERROR: message` lines, as VERIFY-001, and its
//   `error: message` lines, which have no place (BB-139).
// A failed build with none of these gives one VERIFY-001 with what the script
// said (scriptError, BB-096).

import { statSync } from 'node:fs';
import path from 'node:path';
import type { BuildConfig } from './entries.js';
import { ssrEntries } from './entries.js';
import { readJsonFile, type Project } from './project.js';
import type { DistMode, RawVerifyDiagnostic } from './render.js';
import { isInsideRel, OUTPUT_LINES, stripUnsafe } from './render.js';
import { embedDirs, embedReport, scanRust, type RustScan } from './rust-scan.js';
import { table } from './table.js';

export const VERIFY_BUILD_FAILED = 'VERIFY-001';

/** The script verify runs: build:ssr when the app has one, else build; null when neither. */
export function buildScript(packageJson: unknown): 'build:ssr' | 'build' | null {
  if (packageJson === null || typeof packageJson !== 'object') return null;
  const scripts = (packageJson as Record<string, unknown>).scripts;
  if (scripts === null || typeof scripts !== 'object') return null;
  const s = scripts as Record<string, unknown>;
  if (typeof s['build:ssr'] === 'string') return 'build:ssr';
  if (typeof s.build === 'string') return 'build';
  return null;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const CODE = String.raw`[A-Z]{2,8}-\d{3}`;
const FORMATTED = new RegExp(String.raw`^(\S.*?):(\d+):(\d+)  (${CODE})  (.*)$`);
const PAGE_LEVEL = new RegExp(String.raw`^\(page (.*)\)  (${CODE})  (.*)$`);
const IR_LINE = new RegExp(String.raw`^\s*IR: (${CODE}) (?:\1 )?(.+?):(\d+):(\d+): (.*)$`);
// Only BUILD codes: the build also logs notes such as `FORMA-301 N3/N4: ...` budgets.
const THROWN = /^\s*(?:-\s+)?(?:[A-Za-z]*Error(?: \[\w+\])?: |error: )?(?:@getforma\/build: )?(BUILD-\d{3})(?::\s*|\s+)(.*)$/;
const ESBUILD_ERROR = /^(?:✘ \[ERROR\] )?(\S.*?):(\d+):(\d+): ERROR: (.*)$/;
/** The page a coded error with no place names: `BUILD-606 IR emission failed for home: ...`. */
const FAILED_FOR = / failed for (\S+): /;
const ERROR_LINE = /^(?:[A-Za-z]*Error(?: \[\w+\])?|✘ \[ERROR\]|error): ?(.*)$/;
/** The heading esbuild's API puts above its error lines. */
const ERROR_HEADING = /\bBuild failed with \d+ errors?:$/;

/** A line that names the error of a build script (BB-096): a JavaScript error, tsc's, esbuild's, or a shell's for a missing command or file. */
const NAMES_ERROR = /Error(?: \[\w+\])?:|^error: |\berror TS\d+: |\[ERROR\]|command not found|is not recognized|No such file/;
// Tailwind prints the missing source before Node's generic command failure.
const MISSING_CSS_INPUT = /^Specified input file `.+` does not exist\.$/;
/** A decorative border printed around a build error by tools such as Tailwind. */
const BOX_BORDER = /^[\s\u2500-\u257f]+$/u;
/** tsc's own form of an error: `src/a.ts(1,14): error TS2322: text`. */
const TSC_ERROR = /^(\S.*?)\((\d+),(\d+)\): (error TS\d+: .*)$/;
/** A line that goes on with the error above it: indented or a list item, and no line of a stack. */
const GOES_ON = /^(?!\s+at )(?:\s+\S|- )/;
/** The script and the command npm echoes before it runs one. */
const NPM_ECHO = /^> /;
/** npm's own lines: its error report, and what it echoes. */
const NPM_LINE = /^(?:npm (?:error|ERR!|warn|WARN|notice)(?!\w)|> )/;
/** A line of npm's error report that says what went wrong: none of its fields, its heading for the script that failed or its log's path. */
const NPM_SAYS = /^npm (?:error|ERR!) (?!(?:code|errno|syscall|path|location|workspace|command|signal)\b|Lifecycle script |A complete log of )\S/;

/** A line Node.js prints after an uncaught error that does not say its cause: of the stack, its version, its hint, brackets only (BB-129, BB-279). */
const NODE_REST = /^(?:\s+at .*(?::\d+:\d+|<anonymous>|native|index \d+)\)?(?: \{)?|Node\.js v\S*|\(Use `\S+ --trace-uncaught \.\.\.` .*\)|[[\](){},;\s]*)$/;

/** The place that Node.js prints above the source line of an uncaught error, and the caret line it prints below it. */
const FRAME_PLACE = /^(?:file:\/\/|node:|[\\/]|[A-Za-z]:[\\/]).*:\d+$/;
const FRAME_CARET = /^\s*\^+\s*$/;

/** Node's sentence about a rejected value that is no error, which it gives last. */
const REJECTED = /^\[?UnhandledPromiseRejection: .*?(The promise rejected with the reason .*)$/;
/** An uncaught value that says nothing by itself: an error's bare name, undefined, null. */
const BARE_VALUE = /^(?:undefined|null|\[?[\w$]*(?:Error|Exception)(?: \[\w+\])?\]?)$/;

/**
 * Lines without what Node.js quotes of the source of an uncaught error
 * (BB-264): the place, the source line, the caret line. `thrown` is the first
 * line it prints after the first caret line that is none of NODE_REST, the
 * uncaught value itself (BB-279); -1 where there is none.
 */
function withoutFrames(all: string[]): { lines: string[]; thrown: number } {
  const lines: string[] = [];
  let after = -1;
  for (let i = 0; i < all.length; i++) {
    if (FRAME_PLACE.test(all[i]) && FRAME_CARET.test(all[i + 2] ?? '')) {
      if (after < 0) after = lines.length;
      i += 2;
    } else lines.push(all[i]);
  }
  return { lines, thrown: after < 0 ? -1 : lines.findIndex((l, i) => i >= after && !NODE_REST.test(l)) };
}

/** What Node.js printed of the uncaught value at `thrown`: its line, with those under it that go on with it. */
function thrownValue(lines: string[], thrown: number, code: number | null): string {
  const under = lines.slice(thrown + 1);
  const end = under.findIndex((l) => !GOES_ON.test(l));
  const said = [lines[thrown], ...under.slice(0, end < 0 ? under.length : end)].map((l) => l.trim()).join(' ');
  if (BARE_VALUE.test(said)) return `the build script exited with ${code ?? 'an error'} and said only "${said}"`;
  return REJECTED.exec(said)?.[1] ?? said;
}

/** What a build script printed, by stream, and the code it exited with. */
export interface ScriptOutput {
  stderr: string;
  stdout: string;
  code: number | null;
}

/**
 * What a failed build script said (BB-096), from its stderr, then its stdout:
 * the first line that names an error, outside the source that Node.js quotes,
 * with the lines under it that go on with it, or the uncaught value that
 * Node.js prints before that line, when its line names no error; else the error
 * npm itself gives (a nested npm or npx that could not run a command); else the
 * last line that is neither npm's own nor one of Node's around an uncaught
 * error. A tsc error has its place.
 */
function scriptError(script: ScriptOutput): Pick<RawVerifyDiagnostic, 'file' | 'line' | 'column' | 'message'> {
  const printed = [script.stderr, script.stdout].map((text) => text.split(/\r?\n/).map((l) => l.replace(ANSI, '')));
  const streams = printed.map((lines) => lines.filter((l) => !NPM_LINE.test(l)));
  const framed = streams.map(withoutFrames);
  for (const { lines, thrown } of framed) {
    const names = (l: string) => NAMES_ERROR.test(l) || MISSING_CSS_INPUT.test(l);
    const first = lines.findIndex((l) => names(l) && !ERROR_HEADING.test(l));
    const at = first < 0 ? lines.findIndex(names) : first;
    if (thrown >= 0 && !names(lines[thrown]) && (at < 0 || at > thrown)) return { file: '', line: 0, column: 0, message: thrownValue(lines, thrown, script.code) };
    if (at < 0) continue;
    const line = lines[at].trim();
    const under = lines.slice(at + 1);
    const end = under.findIndex((l) => !GOES_ON.test(l));
    const tsc = TSC_ERROR.exec(line);
    const said = tsc?.[4] ?? ERROR_LINE.exec(line)?.[1] ?? line;
    const continued = under.slice(0, end < 0 ? under.length : end).filter((l) => !BOX_BORDER.test(l));
    const own = [said, ...continued.map((l) => l.trim())].join(' ').trim();
    // Nothing on the line or under it (esbuild's `Error: `, its text after a line break): the next line that says something (BB-159).
    const message = own || (under.find((l) => l.trim() !== '' && !BOX_BORDER.test(l))?.trim() ?? `the build script exited with ${script.code ?? 'an error'} and said only "${line}"`);
    return { file: tsc?.[1] ?? '', line: Number(tsc?.[2] ?? 0), column: Number(tsc?.[3] ?? 0), message };
  }
  const last = framed.flatMap(({ lines }) => lines.filter((l) => l.trim() !== '' && !NODE_REST.test(l)).slice(-1))[0];
  const own = printed.flat().filter((l) => l.trim() !== '' && !NPM_ECHO.test(l));
  const message = own.find((l) => NPM_SAYS.test(l)) ?? last ?? `the build script exited with ${script.code ?? 'an error'} and printed ${!own.length ? 'nothing' : own.every((l) => NPM_LINE.test(l)) ? "only npm's own lines" : 'no line that says why'}`;
  return { file: '', line: 0, column: 0, message: message.trim() };
}

/**
 * What a build script printed, as the answer shows its last lines (BB-129):
 * stderr's last, without npm's own lines where there are others; and where
 * there are more than the answer shows, without Node's stack, so that the
 * cause above it is among them.
 */
export function scriptLines(stderr: string, stdout: string): string[] {
  const printed = `${stdout}\n${stderr}`.split(/\r?\n|\r/).filter((l) => l.trim() !== '');
  const without = (lines: string[], noise: RegExp) => lines.filter((l) => !noise.test(l.replace(ANSI, '')));
  const own = without(printed, NPM_LINE);
  if (!own.length) return printed.filter((l) => !NPM_ECHO.test(l));
  const said = own.length > OUTPUT_LINES ? without(own, NODE_REST) : own;
  return said.length ? said : own;
}

/** Whether a finding's message is tsc's: its column is 1-based as printed, where esbuild's is not. */
export function isTscError(message: string): boolean {
  return /^error TS\d+: /.test(message);
}

/** A message without the code and place the build repeats at its start. */
function cleanMessage(code: string, message: string): string {
  let m = message.trim();
  while (m.startsWith(`${code} `)) m = m.slice(code.length + 1).trimStart();
  return m.replace(/^\S+?:\d+:\d+:\s*/, '');
}

function key(d: RawVerifyDiagnostic, base: string): string {
  return d.file ? `${d.code}|${path.resolve(base, d.file)}|${d.line}|${d.column}` : `${d.code}|${d.page ?? ''}|${d.message}`;
}

/** Adds findings that are not there yet (same code at the same place); returns the list. */
export function mergeFindings(into: RawVerifyDiagnostic[], more: RawVerifyDiagnostic[], base: string): RawVerifyDiagnostic[] {
  const seen = new Set(into.map((d) => key(d, base)));
  for (const d of more) {
    const k = key(d, base);
    if (seen.has(k)) continue;
    // A place-less finding that a placed one of the same code already covers.
    if (!d.file && into.some((e) => e.code === d.code && e.file && d.message.includes(e.message))) continue;
    seen.add(k);
    into.push(d);
  }
  return into;
}

/**
 * The findings in a build's output (stderr and stdout, in that order). `failed`
 * is the build's exit: coded lines of a failed build are errors, of a passing
 * one warnings. `base` resolves relative file names (the npm directory).
 * `script` is the same output by stream, for a failure that names no code.
 */
export function parseBuildOutput(text: string, failed: boolean, base: string, script: ScriptOutput = { stderr: text, stdout: '', code: null }): RawVerifyDiagnostic[] {
  const severity = failed ? 'error' : 'warning';
  const found: RawVerifyDiagnostic[] = [];
  const esbuild: RawVerifyDiagnostic[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(ANSI, '');
    let m: RegExpExecArray | null;
    if ((m = IR_LINE.exec(line))) {
      const [, code, file, l, c, msg] = m;
      mergeFindings(found, [{ layer: 'build', code, severity, file, line: +l, column: +c, message: cleanMessage(code, msg) }], base);
    } else if ((m = FORMATTED.exec(line))) {
      const [, file, l, c, code, msg] = m;
      mergeFindings(found, [{ layer: 'build', code, severity, file, line: +l, column: +c, message: cleanMessage(code, msg) }], base);
    } else if ((m = PAGE_LEVEL.exec(line))) {
      const [, page, code, msg] = m;
      mergeFindings(found, [{ layer: 'build', code, severity, file: '', line: 0, column: 0, page, message: cleanMessage(code, msg) }], base);
    } else if ((m = ESBUILD_ERROR.exec(line))) {
      const [, file, l, c, msg] = m;
      mergeFindings(esbuild, [{ layer: 'build', code: VERIFY_BUILD_FAILED, severity: 'error', file, line: +l, column: +c, message: msg }], base);
    } else if ((m = THROWN.exec(line))) {
      const [, code, msg] = m;
      const page = FAILED_FOR.exec(line)?.[1];
      mergeFindings(found, [{ layer: 'build', code, severity, file: '', line: 0, column: 0, ...(page ? { page } : {}), message: cleanMessage(code, msg) }], base);
    }
  }
  if (failed) mergeFindings(found, esbuild, base);
  if (failed && found.length === 0) {
    found.push({ layer: 'build', code: VERIFY_BUILD_FAILED, severity: 'error', ...scriptError(script) });
  }
  return found;
}

/** The most of a JSON file the build wrote (its manifest, its diagnostics report) that the CLI reads: the manifest embeds the IR. */
export const DIST_JSON_CAP = 64 * 1024 * 1024;

/**
 * The diagnostics JSON a build wrote (`{version, strict, diagnostics[]}`), when
 * it is newer than `since`; null when absent, older or unreadable.
 */
export function readDiagnosticsJson(file: string, since: number): RawVerifyDiagnostic[] | null {
  try {
    if (statSync(file).mtimeMs + 1000 < since) return null;
    const read = readJsonFile(file, DIST_JSON_CAP);
    if (!read.ok) return null;
    const doc = read.value as { diagnostics?: unknown };
    if (!Array.isArray(doc.diagnostics)) return null;
    const out: RawVerifyDiagnostic[] = [];
    for (const d of doc.diagnostics) {
      if (d === null || typeof d !== 'object') continue;
      const r = d as Record<string, unknown>;
      if (typeof r.code !== 'string') continue;
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      out.push({
        layer: 'build',
        code: r.code,
        severity: r.severity === 'error' ? 'error' : 'warning',
        file: typeof r.file === 'string' ? r.file : '',
        line: num(r.line),
        column: num(r.column),
        message: cleanMessage(r.code, typeof r.message === 'string' ? r.message : ''),
        ...(typeof r.page === 'string' && !r.file ? { page: r.page } : {}),
      });
    }
    return out;
  } catch {
    return null;
  }
}

/** True when a failed build's output points at the network or permissions (npm E403, EACCES ...). */
export function npmEnvironmentFailure(text: string): boolean {
  return /\bnpm (?:ERR!|error) code (?:E403|E401|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|EACCES|EPERM)\b/.test(stripUnsafe(text));
}

/** Node's refusal of a local pipe or port in a failed build's output (tsx opens one): a sandbox without network (BB-094). Null when there is none. */
export function localRefusal(text: string): string | null {
  return /\b(?:listen|connect) (?:EPERM|EACCES)\b/.exec(text)?.[0] ?? null;
}

/** esbuild's own words when its program in node_modules is not this machine's, or is not there (BB-159): what npm ci mends. */
const ESBUILD_PROGRAM =
  /You installed esbuild for another platform than the one you're currently using\.|The package "@esbuild\/[^"\s]+" could not be found, and is needed by esbuild|Host version "[^"\s]*" does not match binary version "[^"\s]*"/;

/** The line of a failed build that says esbuild cannot run from this node_modules, in esbuild's words; null when there is none. */
export function esbuildProgramFailure(text: string): string | null {
  return ESBUILD_PROGRAM.exec(stripUnsafe(text))?.[0] ?? null;
}

// ---------------------------------------------------------------------------
// admin/dist
// ---------------------------------------------------------------------------

export interface ManifestRoute {
  mode?: string;
  ir?: string;
  js?: unknown;
  navigation?: { group?: string; owner?: string; outlet?: string | null } | null;
}

/** dist/manifest.json's two tables. Keyed by project text: no prototype (table.ts). */
export interface Manifest {
  routes: Record<string, ManifestRoute>;
  aliases: Record<string, string>;
}

/** The folder the frontend build writes: <npm dir>/<outputDir or dist>; a guess when build.ts does not say (outputUnknown). One place, for verify, check --log and info. */
export function outputFolder(project: Project, config: BuildConfig | null): string {
  if (config?.embeddedOutput !== undefined) return config.embeddedOutput;
  return path.resolve(project.npmDir, config?.outputDir ?? 'dist');
}

/** Where the build writes its manifest: <npm dir>/<outputDir or dist>/manifest.json. */
export function manifestFile(project: Project, config: BuildConfig | null): string {
  return path.join(outputFolder(project, config), 'manifest.json');
}

/**
 * Whether the folder the build writes is the folder the binary embeds
 * (BB-033). A manifest written in this run proves the build, not that the
 * server reads it: the binary serves the folder its `#[folder = "..."]`
 * names, whatever outputDir says.
 * - same: an embed attribute names the build's folder;
 * - differs: none does, and one names another folder under the npm directory
 *   (the frontend's own), so the server would serve what an earlier build
 *   left there;
 * - unknown: the Rust sources name no such folder (no attribute, or an embed
 *   of something else only), or they were not read whole (embedReport's
 *   `whole`: a module not found, a `$` in an attribute, a file read in part).
 *   What was not read may name the build's folder, so 'differs' is never said
 *   then (BB-103); nor when build.ts does not say which folder it writes.
 * `partial` is there when the scan of some file stopped at its work budget
 * (D69(a)): the files read only in part.
 */
export type DistLink =
  | { state: 'same'; partial?: string[] }
  | { state: 'differs'; built: string; embedded: string; file: string; line: number }
  | { state: 'unknown'; partial?: string[] };

export function distLink(project: Project, config: BuildConfig | null, scanned?: RustScan): DistLink {
  const scan = scanned ?? scanRust(project.root);
  if (!scan.read) return { state: 'unknown' };
  const built = outputFolder(project, config);
  const read = embedReport(scan);
  const partial = read.partial.length ? { partial: read.partial } : {};
  const embeds = embedDirs(project.root, read.folders);
  if (embeds.some((e) => path.relative(built, e.dir) === '')) return { state: 'same', ...partial };
  if (!read.whole || config?.outputUnknown) return { state: 'unknown', ...partial };
  const frontend = embeds.find((e) => {
    const rel = path.relative(project.npmDir, e.dir);
    return rel === '' || isInsideRel(rel);
  });
  return frontend ? { state: 'differs', built, embedded: frontend.dir, file: frontend.file, line: frontend.line } : { state: 'unknown' };
}

export function readManifest(file: string): Manifest | null {
  try {
    const read = readJsonFile(file, DIST_JSON_CAP);
    if (!read.ok) return null;
    const m = read.value as Record<string, unknown>;
    // Looked up by routes a log names (check --log): no prototype (BB-074).
    const routes = table<ManifestRoute>(m.routes !== null && typeof m.routes === 'object' ? Object.entries(m.routes as Record<string, ManifestRoute>) : []);
    const aliases = table<string>(m.aliases !== null && typeof m.aliases === 'object' ? Object.entries(m.aliases as Record<string, string>) : []);
    return { routes, aliases };
  } catch {
    return null;
  }
}

/** Whether every route is server-rendered, a browser shell, both, or there is no manifest. */
export function distMode(manifest: Manifest | null): DistMode {
  if (!manifest) return 'absent';
  const modes = new Set(Object.values(manifest.routes).map((r) => (r?.mode === 'ssr' ? 'ssr' : 'browser')));
  if (modes.size === 0) return 'absent';
  if (modes.size === 2) return 'mixed';
  return modes.has('ssr') ? 'ssr' : 'browser';
}

/** The page names a manifest route belongs to: its navigation owner and its IR module's alias name. */
export function routePages(manifest: Manifest, route: string): string[] {
  const r = manifest.routes[route];
  if (!r) return [];
  const out: string[] = [];
  if (r.navigation?.owner) out.push(r.navigation.owner);
  if (r.ir) {
    for (const [alias, file] of Object.entries(manifest.aliases)) {
      if (file === r.ir && alias.endsWith('.ir')) out.push(alias.slice(0, -3));
    }
  }
  return out;
}

/**
 * CLI-007: routes the manifest serves as browser shells (mode "browser", no
 * ir) while build.ts declares one of their pages server-rendered. A page built
 * with `ssr: false` (dashboard's '/') is a browser page by design and never
 * counts.
 */
export function browserRoutesForSsrPages(manifest: Manifest, config: BuildConfig): Array<{ route: string; page: string }> {
  const ssrPages = new Set(ssrEntries(config).map((e) => e.page));
  const out: Array<{ route: string; page: string }> = [];
  for (const [route, r] of Object.entries(manifest.routes)) {
    if (!r || r.mode !== 'browser' || r.ir) continue;
    const page = (config.routes[route] ?? []).find((p) => ssrPages.has(p));
    if (page) out.push({ route, page });
  }
  return out;
}

/**
 * CLI-007 (BB-178): browser routes with no js at all (a shell with no script
 * stays blank) while a page build.ts declares server-rendered is carried by no
 * route (none has its .ir, none names it in build.ts's `routes[...].js`, and
 * it owns no navigation). Both facts, or none: a page with no route yet is no
 * finding. Several of either are named together, never paired; nothing when
 * build.ts was not read whole.
 */
export function blankRoutesForUnroutedPages(manifest: Manifest, config: BuildConfig): { routes: string[]; pages: string[] } | null {
  if (config.unread.length) return null;
  const named = new Set(Object.values(config.routes).flat());
  const carried = new Set(Object.keys(manifest.routes).flatMap((route) => routePages(manifest, route)));
  const pages = [...new Set(ssrEntries(config).map((e) => e.page))].filter((page) => !named.has(page) && !carried.has(page));
  const routes = Object.entries(manifest.routes).flatMap(([route, r]) => (r?.mode === 'browser' && !r.ir && !(Array.isArray(r.js) && r.js.length) ? [route] : []));
  return pages.length && routes.length ? { routes, pages } : null;
}
