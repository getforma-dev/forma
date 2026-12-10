// `forma check`, level fast (plan §5, steps 1.2 and 1.3): a static check that
// never runs app code. This step brings the compiler layer: the app's SSR
// entries, read from build.ts without running it, through the app's own
// compiler and esbuild (D36). Lints (1.4) and types (1.5) join later.
//
// Exit 0 when there is nothing to report (still done:false, next: verify full);
// 2 when there are findings; 3 on a version mismatch (CLI-001) or a broken
// install (CLI-003).

import { realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CliRefusal, EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { checkEntries, CLI_CATALOGUE, compilerInstalled, loadCompiler, loadEsbuild, NOT_INSTALLED } from '../core/compiler.js';
import { docPointer } from '../core/docs.js';
import { readBuildConfig, ssrEntries, type SsrEntry } from '../core/entries.js';
import { type Bundle, loadBundle } from '../core/knowledge.js';
import { containedPath, findProject, type Project } from '../core/project.js';
import {
  checkText,
  isInsideRel,
  renderCheck,
  skippedEntryInfo,
  type CatalogueLookup,
  type CheckData,
  type DocLookup,
  type LayerState,
  type PathContext,
  type RawDiagnostic,
} from '../core/render.js';
import { assertVersionsMatch, readVersions } from '../core/versions.js';

const input = z
  .object({
    cursor: z.number().int().min(0).optional().describe('Show findings from this position (a truncated answer names it)'),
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
}

/** Runs the compiler layer, or says in one info line why it is n/a (D15: never suggests installing). */
export async function compilerLayer(project: Project, ctx: PathContext): Promise<CompilerLayer> {
  const layer: CompilerLayer = { state: 'n/a', info: [], diagnostics: [], catalogue: (c) => CLI_CATALOGUE[c] ?? null };
  if (!compilerInstalled(project.npmDir)) {
    layer.info.push(`compiler layer n/a: ${NOT_INSTALLED}`);
    return layer;
  }
  const config = readBuildConfig(project);
  if (!config) {
    layer.info.push(`compiler layer n/a: no build.ts in ${npmDirLabel(project)}`);
    return layer;
  }
  for (const key of config.unread) layer.info.push(`build.ts: ${key} is not a literal the check can read without running build.ts; it was skipped`);
  const entries: SsrEntry[] = [];
  for (const entry of ssrEntries(config)) {
    try {
      containedPath(project.root, entry.entry);
      containedPath(project.root, entry.client);
      entries.push(entry);
    } catch (err) {
      if (!(err instanceof CliRefusal)) throw err;
      layer.info.push(skippedEntryInfo(entry.page, entry.entry, ctx));
    }
  }
  if (entries.length === 0) {
    layer.info.push('compiler layer n/a: build.ts declares no server-rendered entry');
    return layer;
  }
  // Imported only now that there is a page to check.
  const { compiler, reason } = await loadCompiler(project.npmDir);
  if (!compiler) {
    layer.info.push(`compiler layer n/a: ${reason}`);
    return layer;
  }
  const esbuild = await loadEsbuild(project.npmDir);
  try {
    layer.diagnostics = await checkEntries(compiler, esbuild, entries, project.npmDir);
  } finally {
    await esbuild.stop?.();
  }
  layer.state = 'ran';
  layer.catalogue = compiler.catalogue;
  return layer;
}

/** Doc pointers from the bundle for the app's core version; none when this CLI ships no such bundle. */
function docLookup(coreVersion: string): DocLookup {
  let bundle: Bundle | null = null;
  try {
    bundle = loadBundle(coreVersion);
  } catch {
    bundle = null;
  }
  return (code) => {
    const pointer = bundle ? docPointer(bundle, code) : null;
    return pointer ? { path: pointer.path, lines: pointer.lines } : null;
  };
}

export const checkCommand: CommandSpec<typeof input, CheckData> = {
  name: 'check',
  summary: 'Static check of the app without running it: compiler findings for its server-rendered pages',
  mcpTool: 'check',
  input,
  // Runs the app's compiler and esbuild's own service, nothing else (plan §10 A1).
  caps: { writes: false, execs: false },
  async run(args, ctx) {
    const project = findProject(ctx.cwd);
    const report = readVersions(project, ctx.cliVersion);
    assertVersionsMatch(report);
    const pathCtx: PathContext = { root: project.root, aliases: rootAliases(ctx.cwd, project.root) };
    const compiler = await compilerLayer(project, pathCtx);
    const data = renderCheck({
      versions: report.versions,
      layers: { compiler: compiler.state },
      info: compiler.info,
      diagnostics: compiler.diagnostics,
      cursor: args.cursor ?? 0,
      ctx: pathCtx,
      catalogue: compiler.catalogue,
      docs: docLookup(report.versions.core),
    });
    return { exit: data.total > 0 ? EXIT.refused : EXIT.ok, data };
  },
  text: checkText,
};
