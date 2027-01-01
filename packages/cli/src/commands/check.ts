// `forma check`, level fast (plan §5, steps 1.2-1.5): a static check that
// never runs app code. Three layers, run and reported in this order:
// - compiler: the app's SSR entries, read from build.ts without running it,
//   through the app's own compiler and esbuild (D36);
// - lint: what the app's build refuses of any page, CHECK-001, found by making
//   the build's first pass in memory with the app's own esbuild, one bundle of
//   every entry with the installed packages (src/core/bundle.ts); CHECK-101 (a
//   mutable getter read once, BUILD-304's rule, D44) on every file of the app
//   that this bundle took; CHECK-102 (a mounted SSR page missing from
//   ssrEntryPoints) and CHECK-103 (entries that are not a plain literal, so the
//   pages were not found statically, D62b), src/core/lint.ts;
// - types: the app's own TypeScript over its tsconfig.json, noEmit, warm in a
//   long-lived process (src/core/types.ts); --no-types skips it;
// - log, with --log <file|->: a captured server log's BIND, LOAD, RENDER,
//   MANIFEST, HEAD and FRAME lines, through verify's parser (bind-parse.ts), so
//   the findings are verify full's for the same lines, with both locations
//   (step 2.4, D59). The input rules are src/core/log-input.ts's; nothing in
//   the log runs.
//
// Exit 2 only when an error-severity finding exists (D45); notes and warnings
// (CHECK-102, a dynamic-config CHECK-103, a non-strict compiler note, a TS warning) are listed but exit 0
// with ok:true (still done:false, next: verify full). 3 on a version mismatch (CLI-001), a Babel that
// makes the compiler's findings false (CLI-001, BB-121) or a broken install (CLI-003).

import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { findingExplainDoc } from './explain.js';
import { z } from 'zod';
import { EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { bundlePages, type BundleRequest } from '../core/bundle.js';
import {
  BUNDLE_FAILURE,
  catalogueOf,
  checkEntries,
  checkEntriesWith,
  compilerInstalled,
  MAX_STALLED_ENTRIES,
  missingEntry,
  NOT_INSTALLED,
  transformVerdict,
  withMessageFix,
  type LoadedCompiler,
  type OnUnread,
  type RunBounds,
  type TransformVerdict,
} from '../core/compiler.js';
import { CliRefusal } from '../core/codes.js';
import { docPointer } from '../core/docs.js';
import { manifestFile, readManifest } from '../core/build-report.js';
import { logListened, parseServerLog } from '../core/bind-parse.js';
import { callsInfo, entriesUnknown, readBuildConfig, repeatedPages, ssrEntries, unreadInfo, type BuildConfig, type SsrEntry } from '../core/entries.js';
import { type Bundle, loadBundle } from '../core/knowledge.js';
import { readLog, type LogText } from '../core/log-input.js';
import { bundleEntries, LINT_CATALOGUE, lintLayer, onceOnly, SERVER_FUNCTION, type LintLayer, type PagesBundle } from '../core/lint.js';
import {
  containedPath,
  containmentReason,
  ContainmentRefusal,
  deniedToRead,
  existsNotRegular,
  findProject,
  leaveLaunchFolder,
  PATH_DENIED_REASON,
  type Project,
  type RunsIn,
} from '../core/project.js';
import {
  checkText,
  guardBoundInfo,
  isInsideRel,
  renderCheck,
  notRegularEntryInfo,
  skippedEntryInfo,
  type CatalogueEntry,
  skippedPageInfo,
  stalledPageInfo,
  machinePageInfo,
  unbuiltPageInfo,
  uncheckedFileInfo,
  unreadFileInfo,
  type CatalogueLookup,
  type CheckData,
  type DocLookup,
  type LayerState,
  type PathContext,
  type RawDiagnostic,
} from '../core/render.js';
import { ODD_REASON, oddSourceFrom } from '../core/source-guard.js';
import { freshToolchain, runToolchain, workerToolchain, type Toolchain } from '../core/toolchain.js';
import { outsideRoot, TS_CODE, typesCatalogue, typesLayer } from '../core/types.js';
import { assertVersionsMatch, babelMisread, readVersions, VERSION_UNTRUSTED_FIELDS } from '../core/versions.js';

const input = z
  .object({
    cursor: z.number().int().min(0).optional().describe('Show findings from this position (a truncated answer names it)'),
    noTypes: z.boolean().optional().describe('Skip the TypeScript layer'),
    log: z.string().min(1).max(4096).optional().describe("A captured server log inside the app root ('-' reads stdin in the shell): its coded lines join as layer log"),
  })
  .strict();

/** The spellings of the root that messages may carry: its real path and the path the user ran from. */
export function rootAliases(cwd: string, root: string): string[] {
  const out = new Set<string>([root]);
  try {
    const resolved = path.resolve(cwd);
    const rel = path.relative(root, realpathSync.native(cwd));
    if (rel === '') out.add(resolved);
    else if (isInsideRel(rel) && resolved.endsWith(`${path.sep}${rel}`)) out.add(resolved.slice(0, resolved.length - rel.length - 1));
  } catch {
    // cwd vanished: the real root is enough.
  }
  return [...out];
}

function npmDirLabel(project: Project): string {
  return project.mode === 'stack' ? 'admin/' : 'the app root';
}

interface CompilerLayer {
  state: LayerState;
  info: string[];
  diagnostics: RawDiagnostic[];
  catalogue: CatalogueLookup;
  /** The pages that it left out: a file that their build reads is not a regular file or is over the cap, or their bundle did not finish. */
  skipped: Set<string>;
  /** The pages whose files it looked at for such a file, and found none. */
  guarded: Set<string>;
}

/**
 * The page's own finding for an entry a permission denies (BB-029): a folder
 * on its path that forma may not enter, or the file itself. The page is not
 * skipped with an info line, as a path the check will not read is: the app's
 * own build fails on this entry the same way (D43, D62b), so it is CHECK-001
 * at the entry, with one sentence for the folder and the file.
 */
function deniedEntry(page: string, file: string): RawDiagnostic {
  return { layer: 'compiler', code: BUNDLE_FAILURE, strict: true, page, file, line: 0, column: 0, message: PATH_DENIED_REASON };
}

/** Runs the compiler layer, or says in one info line why it is n/a (D15: never suggests installing). `cwd` is where forma runs, for the line of a refusal. */
export async function compilerLayer(project: Project, ctx: PathContext, toolchain: Toolchain = freshToolchain, cwd: string = project.npmDir): Promise<CompilerLayer> {
  const at = { project, cwd };
  // The CLI's own rows, with the fix of the rule that a message names: the lint layer's CHECK-001 has them where this layer is n/a.
  const layer: CompilerLayer = { state: 'n/a', info: [], diagnostics: [], catalogue: catalogueOf(new Map()), skipped: new Set(), guarded: new Set() };
  const config = readBuildConfig(project);
  if (!config) {
    layer.info.push(`compiler layer n/a: no build.ts in ${npmDirLabel(project)}`);
    return layer;
  }
  if (config.notRead) {
    layer.info.push(`compiler layer n/a: ${config.notRead}`);
    return layer;
  }
  layer.info.push(...unreadInfo(config, 'the check'));
  const entries: SsrEntry[] = [];
  // Entries that are not there, or that a permission denies: findings, not skips.
  const failed: RawDiagnostic[] = [];
  const declared = ssrEntries(config);
  if (!compilerInstalled(project.npmDir)) {
    // BB-128: of pages it did not read, no absence is claimed (D71f).
    const none = entriesUnknown(config) === null && !config.calls;
    const pages = declared.length > 0 ? 'the server-rendered pages that build.ts declares were not checked' : none ? 'no page is server-rendered' : 'any server-rendered page that build.ts declares was not checked';
    layer.info.push(`compiler layer n/a: ${NOT_INSTALLED}, so ${pages}`);
    return layer;
  }
  const repeated = repeatedPages(config);
  for (const entry of declared) {
    // Two entries for one page: the lint layer's finding, on build.ts (BB-127).
    if (repeated.has(entry.page)) continue;
    const files = entry.client === entry.entry ? [entry.entry] : [entry.entry, entry.client];
    // The file that is refused is the one named, with the check's own reason (BB-029).
    let refused: ContainmentRefusal | null = null;
    let refusedFile = '';
    for (const file of files) {
      try {
        containedPath(project.root, file);
      } catch (err) {
        if (!(err instanceof ContainmentRefusal)) throw err;
        refused = err;
        refusedFile = file;
        break;
      }
    }
    if (refused !== null) {
      // Only 'denied' is the page's own failure; a path that is outside, or
      // through a link that does not resolve, is one the check will not read.
      if (refused.why === 'denied') failed.push(deniedEntry(entry.page, refusedFile));
      else layer.info.push(skippedEntryInfo(entry.page, refusedFile, ctx, containmentReason(refused.why)));
      continue;
    }
    // A file that is not there (BB-126): the page's finding, as a denied one is.
    const missing = files.filter((file) => !existsSync(file));
    if (missing.length > 0) {
      failed.push(...missing.map((file) => missingEntry('compiler', entry.page, file)));
      continue;
    }
    // A FIFO or device at an entry would hang the compiler's read (BB-002).
    const odd = [entry.entry, entry.client].find(existsNotRegular);
    if (odd !== undefined) {
      layer.info.push(notRegularEntryInfo(entry.page, odd, ctx));
      continue;
    }
    // An entry file forma may not open: the same finding as a folder on its
    // path, not the errno's own text from the compiler's read.
    const closed = files.find(deniedToRead);
    if (closed !== undefined) {
      failed.push(deniedEntry(entry.page, closed));
      continue;
    }
    // The same for what the compiler and esbuild read from the entry on: a
    // module it imports, a tsconfig.json on the way (BB-022).
    let bound: number | null = null;
    const walk = { onBound: (max: number) => void (bound = max) };
    const unreadable = oddSourceFrom(entry.entry, project.root, walk) ?? (entry.client !== entry.entry ? oddSourceFrom(entry.client, project.root, walk) : null);
    // The walk is bounded; a page that passes the bound says so.
    if (bound !== null) layer.info.push(guardBoundInfo(entry.page, bound));
    if (unreadable !== null) {
      layer.info.push(skippedPageInfo(entry.page, unreadable.file, ODD_REASON[unreadable.why], ctx));
      layer.skipped.add(entry.page);
      continue;
    }
    layer.guarded.add(entry.page);
    entries.push(entry);
  }
  if (entries.length === 0 && failed.length === 0) {
    // Entries that were read and all skipped are not "no entries" (BB-002,
    // BB-022), and neither are entries that could not be read (BB-016).
    const unknown = entriesUnknown(config);
    layer.info.push(
      declared.length > 0
        ? 'compiler layer n/a: every server-rendered entry was skipped'
        : unknown
          ? `compiler layer n/a: it could not run, because ${unknown}; forma verify build runs the real build`
          : `compiler layer n/a: ${config.calls ? 'the build() call that was read' : 'build.ts'} declares no server-rendered entry`,
    );
    return layer;
  }
  // Imported only now that there is a page to check.
  const { compiler, reason } = await toolchain.compiler(project.npmDir, at);
  if (!compiler) {
    layer.info.push(`compiler layer n/a: ${reason}`);
    // What was found without it stands (BB-126).
    layer.diagnostics = failed;
    return layer;
  }
  let checked: RawDiagnostic[] = [];
  // Pages whose bundle did not finish by its deadline (BB-030).
  let stalled = 0;
  if (entries.length > 0) {
    const onUnread: OnUnread = (page, file, why) => layer.info.push(unreadFileInfo(page, file, ODD_REASON[why], ctx));
    const bounds: RunBounds = {
      at,
      onStalled: (page, ms, errno) => {
        stalled++;
        layer.skipped.add(page);
        // A stall with the process out of file handles is the machine's state (D66f), in BB-031's line.
        layer.info.push(errno !== undefined ? machinePageInfo(page, errno) : ms === null ? unbuiltPageInfo(page, MAX_STALLED_ENTRIES) : stalledPageInfo(page, ms));
      },
      onMachine: (page, errno) => {
        stalled++;
        layer.skipped.add(page);
        layer.info.push(machinePageInfo(page, errno));
      },
    };
    const worker = toolchain.worker;
    if (worker) {
      // Off this thread (BB-068): the worker loads the compiler and esbuild
      // itself and runs the same engine; its deadline is held here.
      checked = await checkEntriesWith((entry, entryBounds) => worker.entry(project.npmDir, entry, onUnread, entryBounds), entries, bounds);
    } else {
      const esbuild = await toolchain.esbuild(project.npmDir, at);
      try {
        // With no worker, the toolchain loaded the compiler itself.
        checked = await checkEntries(compiler as LoadedCompiler, esbuild, entries, project.npmDir, onUnread, bounds);
      } finally {
        await esbuild.stop?.();
      }
    }
  }
  if (stalled === entries.length && failed.length === 0) {
    // As above: entries that were all skipped are not a layer that ran. An
    // entry a permission denies is a finding, not a skip (BB-029).
    layer.info.push('compiler layer n/a: every server-rendered entry was skipped');
    return layer;
  }
  // In the order build.ts declares the pages (the sort is stable).
  const order = new Map(declared.map((entry, i) => [entry.page, i]));
  layer.diagnostics = [...failed, ...checked].sort((a, b) => (order.get(a.page) ?? 0) - (order.get(b.page) ?? 0));
  layer.state = 'ran';
  layer.catalogue = compiler.catalogue;
  return layer;
}

/**
 * The bundle of the pages for the lint layer (bundle.ts): the build's first
 * pass over every entry that the check may read, in the toolchain's worker,
 * else on this thread. `compiler` is the compiler layer's, for the pages that
 * it left out. Where esbuild is not installed it is not asked, and the layer
 * says so; installed and not loading is the refusal that it is for a
 * server-rendered page. `deadlineMs` is the tests' own.
 */
export async function pagesBundle(
  project: Project,
  config: BuildConfig,
  ctx: PathContext,
  toolchain: Toolchain,
  compiler: Pick<CompilerLayer, 'skipped' | 'guarded'> = { skipped: new Set(), guarded: new Set() },
  at?: RunsIn,
  deadlineMs?: number,
): Promise<PagesBundle> {
  const { entries, info } = bundleEntries(project, config, ctx, compiler);
  if (entries.length === 0) return { entries, info, bundled: { kind: 'bundle', errors: [], inputs: [], own: [], outside: [], unread: [], replaced: [], passes: 0 } };
  if (!existsSync(path.join(project.npmDir, 'node_modules', 'esbuild', 'package.json'))) return { entries, info, bundled: { kind: 'none', why: 'not-installed' } };
  const request: BundleRequest = {
    npmDir: project.npmDir,
    root: project.root,
    entries: entries.map(({ file }) => file),
    ...(config.formaAlias !== undefined ? { formajs: config.formaAlias } : config.formaAliasUnknown ? { formajs: null } : {}),
    ...(deadlineMs !== undefined ? { deadlineMs } : {}),
  };
  if (toolchain.worker?.bundle) return { entries, info, bundled: await toolchain.worker.bundle(request, at) };
  const esbuild = await toolchain.esbuild(project.npmDir, at);
  try {
    return { entries, info, bundled: await bundlePages(esbuild, request) };
  } finally {
    await esbuild.stop?.();
  }
}

/** How many unparsed files of one run esbuild is asked about; the ones past it get the 'not checked' line unasked. */
const MAX_TRANSFORM_ASKS = 20;

/** The installed esbuild's verdict on one file: through the toolchain's worker, else on this thread. */
async function askEsbuild(toolchain: Toolchain, npmDir: string, file: string, deadlineMs?: number): Promise<TransformVerdict> {
  if (toolchain.worker?.transform) return toolchain.worker.transform(npmDir, file);
  let esbuild;
  try {
    esbuild = await toolchain.esbuild(npmDir);
  } catch (err) {
    // No esbuild to ask: the file's line says it was not checked.
    if (err instanceof CliRefusal) return { verdict: 'unknown' };
    throw err;
  }
  try {
    return await transformVerdict(esbuild, file, deadlineMs);
  } finally {
    await esbuild.stop?.();
  }
}

/**
 * Nothing calls this any more (FORMA-586): onceOnly gives these files their lines.
 * The files of browser pages that forma's parser could not read (BB-073,
 * D68c), each answered: CHECK-001 at the file when the installed esbuild's
 * own transform rejects it too (the app's build fails the same way, D62b),
 * else an info line that says it was not checked. A file another layer
 * already reports (`reported`) gets neither.
 *
 * Each file asked has its own deadline. A service that did not answer by it,
 * or is dead (`lost`), is not asked again in this run: it would not answer
 * the next file either, so a broken service costs one deadline, not one for
 * each file, and the files after it get the 'not checked' line unasked.
 * `deadlineMs` is the deadline of an ask on this thread (the tests' own); the
 * worker keeps its own.
 */
export async function unparsedFiles(lint: LintLayer, reported: ReadonlySet<string>, npmDir: string, ctx: PathContext, toolchain: Toolchain, deadlineMs?: number): Promise<void> {
  let asked = 0;
  let lost = false;
  for (const u of lint.unparsed) {
    if (reported.has(u.file)) continue;
    const answer: TransformVerdict = !lost && asked++ < MAX_TRANSFORM_ASKS ? await askEsbuild(toolchain, npmDir, u.file, deadlineMs) : { verdict: 'unknown' };
    if (answer.verdict === 'unknown' && answer.lost) lost = true;
    if (answer.verdict === 'rejected') {
      lint.diagnostics.push({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page: u.page, file: u.file, line: answer.line, column: answer.column, message: answer.text });
    } else {
      lint.info.push(uncheckedFileInfo(u.file, u.line, u.column, ctx));
    }
  }
}

function bundleFor(coreVersion: string): Bundle | null {
  try {
    return loadBundle(coreVersion);
  } catch {
    return null;
  }
}

/** CLI codes have an explain command. Runtime codes use the app's version-matched bundle. */
function docLookup(bundle: Bundle | null): DocLookup {
  return (code) => {
    const own = findingExplainDoc(code);
    if (own) return own;
    const pointer = bundle ? docPointer(bundle, code) : null;
    return pointer ? { path: pointer.path, lines: pointer.lines } : null;
  };
}

interface LogLayer {
  info: string[];
  diagnostics: RawDiagnostic[];
}

/**
 * The log layer: the log read by the input rules, its coded lines parsed as
 * verify full parses the server's output, each a finding of layer log. An
 * error stays an error (exit 2); a warning (BIND-201) is a note (D45).
 */
export function logLayer(project: Project, config: BuildConfig | null, { text, info }: LogText, codes: ReadonlySet<string> | null = null): LogLayer {
  const manifest = readManifest(manifestFile(project, config));
  const found = parseServerLog(text, { manifest, config, root: project.root, codes });
  const diagnostics: RawDiagnostic[] = found.map((d) => ({
    layer: 'log',
    code: d.code,
    strict: d.severity === 'error',
    page: d.page ?? '',
    file: d.file,
    line: d.line,
    column: d.column,
    message: d.message,
    ...(d.route !== undefined ? { route: d.route } : {}),
    ...(d.prop_path !== undefined ? { prop_path: d.prop_path } : {}),
    ...(d.ts !== undefined ? { ts: d.ts } : {}),
    ...(d.rust !== undefined ? { rust: d.rust } : {}),
  }));
  // A bind code is an error where the log shows no listening (BB-212); a log of stderr alone never shows it.
  const noReadyLine =
    found.some((d) => d.layer === 'bind' && d.severity === 'error') && !logListened(text)
      ? ["The log holds no FORMA_LISTENING line, so its BIND codes are read as a server that did not listen; the server prints that line to stdout, so if it listened, capture both streams (2>&1) and check again"]
      : [];
  return { info: [...info, ...noReadyLine], diagnostics };
}

/**
 * BB-177: a message of esbuild or TypeScript placed in a file whose real path
 * is outside the app root may quote that file (a link, an `extends`, the
 * resolver's own reads of package.json or tsconfig.json): the finding keeps its
 * code and place, and its message is forma's own, with none of the file's text.
 * It names a command that runs the same tool, which shows the words (BB-277).
 */
function withoutOutsideText(diagnostics: RawDiagnostic[], project: Project): RawDiagnostic[] {
  const outside = outsideRoot(project.root);
  const where = project.mode === 'stack' ? 'admin/' : 'the app root';
  return diagnostics.map(({ quotes, ...d }) => {
    if (quotes === undefined || outside(quotes) === null) return d;
    const [tool, command] = d.layer === 'types' ? ['TypeScript', `npx tsc --noEmit -p . in ${where}`] : ['esbuild', 'forma verify build'];
    return { ...d, message: `${tool} could not use this file, which is outside the app root, so its text is not shown; ${command} shows its words` };
  });
}

export const checkCommand: CommandSpec<typeof input, CheckData> = {
  name: 'check',
  summary: 'Static check of the app without running it: compiler, lint and TypeScript findings',
  mcpTool: 'check',
  input,
  // Runs the app's compiler, esbuild's own service and the app's TypeScript in
  // process, nothing else (plan §10 A1).
  caps: { writes: false, execs: false },
  async run(args, ctx) {
    const project = findProject(ctx.cwd);
    // Before the app's esbuild is loaded: it starts its service in the folder
    // the process is in at that moment, and the launch folder may not stay
    // (BB-031). Every path below is resolved against ctx.cwd, the string.
    if (ctx.ownsProcess) leaveLaunchFolder(project.npmDir);
    const report = readVersions(project, ctx.cliVersion, ctx.cwd);
    assertVersionsMatch(report);
    // The log is read first: a refused input stops the check before any layer runs.
    const logText = args.log === undefined ? null : await readLog({ log: args.log, cwd: ctx.cwd, root: project.root, ...(ctx.stdin ? { stdin: ctx.stdin } : {}) });
    const pathCtx: PathContext = { root: project.root, aliases: rootAliases(ctx.cwd, project.root) };
    // The MCP door passes its session's toolchain, resolved once (step 5.2).
    // A run that is the process builds, and runs TypeScript, in workers of its
    // own (BB-068, BB-153), ended with the run; a caller that embeds the
    // command runs both on its thread, with one esbuild service for the run.
    const own = ctx.toolchain !== undefined ? null : ctx.ownsProcess ? workerToolchain() : runToolchain();
    const toolchain = ctx.toolchain ?? own ?? freshToolchain;
    let data: CheckData;
    try {
      // Asked before the compiler layer, so that the two run side by side (BB-153); a refusal is thrown where it is awaited.
      const typesAsked = args.noTypes ? undefined : toolchain.types?.layer(project);
      typesAsked?.catch(() => {});
      const compiler = await compilerLayer(project, pathCtx, toolchain, ctx.cwd);
      // BB-121: a Babel the compiler misreads makes its refusals false, so one refusal of ours stands in their place.
      const misread = compiler.diagnostics.some((d) => d.strict && d.code.startsWith('BUILD-')) ? babelMisread(project, 'forma check') : null;
      if (misread !== null) {
        // A session holds the Babel it loaded; the check after the next line must load the one installed then.
        toolchain.reload?.(project.npmDir);
        throw new CliRefusal('CLI-001', misread.message, [misread.next], { versions: report.versions, untrusted_fields: [...VERSION_UNTRUSTED_FIELDS] });
      }
      const config = readBuildConfig(project);
      const lint = lintLayer(project, config, pathCtx, {
        compilerReportsReactiveReads: config ? await toolchain.reactiveReads(project.npmDir) : null,
        ...(config ? { bundle: await pagesBundle(project, config, pathCtx, toolchain, compiler, { project, cwd: ctx.cwd }) } : {}),
      });
      const types = args.noTypes
        ? { state: 'skipped' as const, info: ['types layer skipped (--no-types)'], diagnostics: [] }
        : await (typesAsked ?? typesLayer(project, (npmDir) => toolchain.typescript(npmDir)));
      // After the layers that may report the same mistake (an SSR page's CHECK-001, a TS syntax error).
      onceOnly(lint, compiler.diagnostics, types.diagnostics, pathCtx);
      const bundle = bundleFor(report.versions.core);
      const log = logText ? logLayer(project, config, logText, bundle && new Set(bundle.diagnostics.codes.map((r) => r.code))) : null;
      // Server codes (BIND, RENDER, ...) from a log are in the bundle's catalogue.
      const rows = new Map<string, CatalogueEntry>((bundle?.diagnostics.codes ?? []).map((r) => [r.code, r]));
      const catalogue: CatalogueLookup = (code, message, file) =>
        compiler.catalogue(code, message) ??
        LINT_CATALOGUE[code] ??
        (TS_CODE.test(code) ? typesCatalogue(code, message, project.mode, file) : null) ??
        // The server's codes of a log, and the build's own code that the lint layer reports where no compiler is installed.
        (log || code === SERVER_FUNCTION ? withMessageFix(rows.get(code) ?? null, code, message) : null);
      data = renderCheck({
        versions: report.versions,
        layers: { compiler: compiler.state, lint: lint.state, types: types.state, ...(log ? { log: 'ran' as const } : {}) },
        // A page skipped for its path is named once, whichever layer met it first. The
        // types layer's lines, one for each file it skipped, and the lint
        // layer's for the others (BB-167) come last: they may be past the
        // lines an answer carries (BB-112).
        info: [
          ...new Set([...(report.info ?? []), ...(config ? callsInfo(config, project.root) : []), ...(log?.info ?? []), ...compiler.info, ...lint.info, ...types.info]),
          ...[...lint.outside].filter((line) => !types.info.includes(`types layer ${line}`)).map((line) => `lint layer ${line}`),
        ],
        diagnostics: withoutOutsideText([...compiler.diagnostics, ...lint.diagnostics, ...types.diagnostics, ...(log?.diagnostics ?? [])], project),
        cursor: args.cursor ?? 0,
        ctx: pathCtx,
        catalogue,
        docs: docLookup(bundle),
        // Every input but the cursor: the lines that name another page carry them (BB-039).
        flags: { noTypes: args.noTypes === true, ...(args.log !== undefined ? { log: args.log } : {}) },
      });
    } finally {
      await own?.close();
    }
    return { exit: data.ok ? EXIT.ok : EXIT.refused, data };
  },
  text: checkText,
};
