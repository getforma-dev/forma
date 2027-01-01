// `forma catalog build|check|diff` (FORMA-504): an application's A2UI catalogs.
//
// - build and check run each catalog.ts that build.ts names and hand it to
//   `writeCatalog` of the app's own @getforma/a2ui, through the app's own
//   @getforma/build (`@getforma/build/catalogs`), as the build itself does.
//   check has it write nothing. It then compares each released document with a
//   commit (src/core/catalog-history.ts), which only git can tell.
// - diff compares two documents (src/core/catalog-diff.ts). It runs nothing and
//   needs no package, so the MCP tool catalog_diff is the same code.
//
// build and check run the app's code in this process, and check starts git:
// FORMA_CLI_NO_EXEC=1 refuses both (CLI-005). Exit 2 when a finding exists; a
// difference between two documents is an answer, exit 0.

import path from 'node:path';
import { z } from 'zod';
import { catalogChanges, olderPage, type CatalogChange, type OlderPage } from '../core/catalog-diff.js';
import { CATALOG_CATALOGUE, DECLARATION, OUTDATED } from '../core/catalog-codes.js';
import { commitOf, releasedSince } from '../core/catalog-history.js';
import { catalogListProblems, catalogSources, documentsToCompare, NO_CATALOG, PUBLISHED_FOLDER, releasedVersions, type CatalogSource } from '../core/catalogs.js';
import { CliRefusal, EXIT, PERMISSION_ERRNOS, UsageError, type ExitCode } from '../core/codes.js';
import type { CommandContext, CommandSpec } from '../core/commands.js';
import { CLI_CATALOGUE, importInstalled, quietly, resolveInstalled } from '../core/compiler.js';
import { readBuildConfig, type BuildConfig } from '../core/entries.js';
import { execDisabled, NO_EXEC_ENV } from '../core/exec.js';
import { findProject, leaveLaunchFolder, reinstallLine, type Project } from '../core/project.js';
import { ANSWER_CAP, cap, capInfo, displayPath, findingLines, MESSAGE_CAP, PAGE_SIZE, projectPath, quote, quoteArg, renderDiagnostic, renderMessage, stripUnsafe, toJson, UNTRUSTED_BANNER, type CheckDiagnostic, type PathContext, type RawDiagnostic } from '../core/render.js';
import { assertVersionsMatch, readVersions } from '../core/versions.js';
import { findingExplainDoc } from './explain.js';
import { rootAliases } from './check.js';

const documents = {
  old: z.string().min(1).max(4096).optional().describe('A released version (v1), an id or a path. Default: the newest released version'),
  new: z.string().min(1).max(4096).optional().describe('The newer one. Default: generated/catalog.json'),
};
const input = z
  .object({
    task: z.enum(['build', 'check', 'diff']),
    ...documents,
    since: z.string().min(1).max(200).optional().describe('With check: the commit to compare released documents with, where it is not the last one. In CI, that of the branch the change goes to'),
  })
  .strict();
const toolInput = z.object(documents).strict();

// ---------------------------------------------------------------------------
// build and check
// ---------------------------------------------------------------------------

interface CatalogsData {
  done: false;
  next: string[];
  schema: 'forma-catalog/1';
  ok: boolean;
  action: 'build' | 'check';
  /** Each catalog, and the files in its folder that were written, or that check found out of date. */
  catalogs: { file: string; changed: string[] }[];
  total: number;
  diagnostics: CheckDiagnostic[];
  truncated: boolean;
  info: string[];
  untrusted_fields: string[];
}

/** What `@getforma/build/catalogs` gives (packages/build/src/catalogs.ts, `runCatalogs`). */
interface CatalogRun {
  file: string;
  changed: string[];
  findings: { message: string; file?: string; line?: number; column?: number; code?: string }[];
}
type RunCatalogs = (names: string[], options: { check: boolean }) => Promise<CatalogRun[]>;

const NEXT = {
  build: 'forma catalog build',
  again: 'Fix each finding, then run forma catalog check again',
  checkApp: 'forma check',
} as const;

function readAll(ctx: CommandContext): { project: Project; config: BuildConfig | null; sources: CatalogSource[] | null; paths: PathContext } {
  const project = findProject(ctx.cwd);
  const config = readBuildConfig(project);
  return { project, config, sources: catalogSources(config, project.npmDir), paths: { root: project.root, aliases: rootAliases(ctx.cwd, project.root) } };
}

function knownSources(sources: CatalogSource[] | null): CatalogSource[] {
  if (sources) return sources;
  throw new UsageError('build.ts could not be read without running it, so its catalogs are not known: write catalogs as a list of paths in its build() call', ['forma check']);
}

async function writeOrCheck(action: 'build' | 'check', since: string | undefined, ctx: CommandContext): Promise<{ exit: ExitCode; data: CatalogsData }> {
  const env = ctx.env ?? process.env;
  if (execDisabled(env)) throw new CliRefusal('CLI-005', `${NO_EXEC_ENV} is set, and forma catalog ${action} runs the app's catalog.ts`, ['forma check (static; it runs nothing)']);
  const { project, config, sources: read, paths } = readAll(ctx);
  // Before the app's esbuild starts in this folder, as forma check does.
  if (ctx.ownsProcess) leaveLaunchFolder(project.npmDir);
  const versions = readVersions(project, ctx.cliVersion, ctx.cwd);
  assertVersionsMatch(versions);
  const sources = knownSources(read);
  const answer = (catalogs: CatalogsData['catalogs'], diagnostics: RawDiagnostic[], info: string[], next: string[]) =>
    result(action, catalogs, diagnostics, [...(versions.info ?? []), ...info], next, paths);
  if (config === null || sources.length === 0) return answer([], [], [NO_CATALOG], []);

  const problems = catalogListProblems(config, sources);
  if (problems.some(({ code }) => code === 'BUILD-809')) {
    throw new CliRefusal('CLI-003', `build.ts names a catalog, and this app has no @getforma/a2ui that can write one`, [`Install @getforma/a2ui in ${project.mode === 'stack' ? 'admin/' : 'the app'}, or take the catalog out of catalogs in build.ts`]);
  }
  if (problems.length > 0) return answer([], problems, [], [NEXT.again]);

  // A commit that is not there is the caller's mistake, so it is said before the app's code runs.
  const compared = action === 'check' ? commitOf(sources[0].folder, since ?? 'HEAD', env) : undefined;
  if (since !== undefined && compared && !('commit' in compared) && compared.none === 'commit') {
    throw new UsageError(`git has no commit ${quoteArg(since)} here`, ['Fetch that commit first, or name another one']);
  }

  const runs = await quietly(async () => (await loadRunner(project, ctx.cwd))(sources.map(({ file }) => file), { check: action === 'check' }));
  const diagnostics: RawDiagnostic[] = [];
  const info: string[] = [];
  runs.forEach((run, i) => {
    const { file, folder } = sources[i];
    const add = (code: string, at: Partial<CatalogRun['findings'][number]>, message: string): void =>
      void diagnostics.push({ layer: 'catalog', code, strict: true, page: '', file: at.file ?? file, line: at.line ?? 0, column: at.column ?? 0, message });
    for (const finding of run.findings) {
      if (finding.code !== undefined && PERMISSION_ERRNOS.has(finding.code)) throw new CliRefusal('CLI-019', `the files of ${projectPath(file, paths)} cannot be read or written (${finding.code})`);
      add(finding.code !== undefined && Object.hasOwn(CATALOG_CATALOGUE, finding.code) ? finding.code : DECLARATION, finding, finding.message);
    }
    if (action === 'check' && run.changed.length > 0) add(OUTDATED, {}, `${run.changed.join(', ')} ${run.changed.length === 1 ? 'is' : 'are'} out of date`);
    if (compared && 'commit' in compared) {
      const history = releasedSince(folder, compared.commit, projectPath(path.join(folder, PUBLISHED_FOLDER), paths), env);
      diagnostics.push(...history.diagnostics);
      info.push(...history.info);
    }
  });
  if (compared && 'none' in compared) info.push(NOT_COMPARED[compared.none]);
  const catalogs = runs.map((run, i) => ({ file: displayPath(sources[i].file, paths), changed: run.changed }));
  const next = diagnostics.length === 0 ? [NEXT.checkApp] : diagnostics.every(({ code }) => code === OUTDATED) ? [NEXT.build] : [NEXT.again];
  return answer(catalogs, diagnostics, info, next);
}

const NOT_COMPARED = {
  git: 'released documents were not compared with a commit, because git is not installed: one that was edited or deleted is not noticed',
  repository: 'released documents were not compared with a commit, because git finds no repository here that it may read: one that was edited or deleted is not noticed',
  commit: 'released documents were not compared with a commit, because the repository has none yet: one that was edited or deleted is not noticed',
} as const;

/** `runCatalogs` of the app's own @getforma/build. */
async function loadRunner(project: Project, cwd: string): Promise<RunCatalogs> {
  const at = { project, cwd };
  const found = resolveInstalled(project.npmDir, '@getforma/build', false, at, undefined, './catalogs');
  if (!found) {
    const { cause, run, next, why } = reinstallLine(project.npmDir, at);
    throw new CliRefusal('CLI-003', `@getforma/build is not installed; ${cause}run ${run}${why}`, [next]);
  }
  return (await importInstalled(found, '@getforma/build', project.npmDir, at)).runCatalogs as RunCatalogs;
}

function result(action: 'build' | 'check', catalogs: CatalogsData['catalogs'], raw: RawDiagnostic[], info: string[], next: string[], paths: PathContext): { exit: ExitCode; data: CatalogsData } {
  const all = raw.map((finding) => renderDiagnostic(finding, paths, (code) => CATALOG_CATALOGUE[code] ?? CLI_CATALOGUE[code] ?? null, findingExplainDoc));
  const data: CatalogsData = {
    done: false,
    next,
    schema: 'forma-catalog/1',
    ok: all.length === 0,
    action,
    catalogs,
    total: all.length,
    diagnostics: all.slice(0, PAGE_SIZE),
    truncated: all.length > PAGE_SIZE,
    info: capInfo(info).map((line) => cap(stripUnsafe(line), MESSAGE_CAP)),
    untrusted_fields: ['catalogs[].file', 'diagnostics[].message', 'diagnostics[].file', 'info[]'],
  };
  while (tooLong(data, catalogsText) && (data.diagnostics.length > 1 || data.catalogs.length > 1)) {
    (data.diagnostics.length > 1 ? data.diagnostics : data.catalogs).pop();
    data.truncated = true;
  }
  return { exit: data.ok ? EXIT.ok : EXIT.refused, data };
}

const tooLong = <T>(data: T, print: (data: T) => string): boolean => toJson(data).length > ANSWER_CAP || print(data).length > ANSWER_CAP;

function catalogsText(data: CatalogsData): string {
  const n = data.catalogs.length;
  const head = data.total > 0 ? `${data.total} finding${data.total === 1 ? '' : 's'}` : n === 0 ? 'nothing to do' : data.action === 'check' ? `${n} catalog${n === 1 ? ' is' : 's are'} right` : `${n} catalog${n === 1 ? '' : 's'}`;
  return [
    UNTRUSTED_BANNER,
    `forma catalog ${data.action}: ${head}`,
    ...(data.action === 'build' ? data.catalogs.flatMap(({ file, changed }) => (changed.length > 0 ? [`${quote(file)}: wrote ${changed.join(', ')}`] : data.ok ? [`${quote(file)}: nothing changed`] : [])) : []),
    ...data.diagnostics.flatMap(findingLines),
    ...(data.truncated ? [`(cut: ${data.diagnostics.length} of ${data.total} findings are shown)`] : []),
    ...data.info.map((line) => `info: ${line}`),
    ...data.next.map((line) => `next: ${line}`),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// diff
// ---------------------------------------------------------------------------

interface DiffData {
  done: false;
  next: string[];
  schema: 'forma-catalog-diff/1';
  ok: true;
  /** The two documents; null when there is nothing to compare, which `info` says. */
  from: { file: string; id: string } | null;
  to: { file: string; id: string } | null;
  /** What a page built with the older document does with what a server with the newer one may send. */
  older_page: OlderPage | null;
  total: number;
  changes: CatalogChange[];
  truncated: boolean;
  info: string[];
  untrusted_fields: string[];
}

/** More never fit in an answer: each takes over 50 characters. So the rest of a very long list is not even rendered. */
const MOST_CHANGES = ANSWER_CAP / 50;

function diff(args: { old?: string; new?: string }, ctx: CommandContext): { exit: ExitCode; data: DiffData } {
  const { sources, paths } = readAll(ctx);
  // Two paths need nothing of build.ts.
  const isPath = (name: string | undefined): boolean => name !== undefined && /\.json$/.test(name) && !/^https?:/.test(name);
  const found = documentsToCompare(isPath(args.old) && isPath(args.new) ? (sources ?? []) : knownSources(sources), args, ctx.cwd, paths);
  const data: DiffData = {
    done: false, next: [], schema: 'forma-catalog-diff/1', ok: true, from: null, to: null, older_page: null, total: 0, changes: [], truncated: false, info: [],
    untrusted_fields: ['from.file', 'from.id', 'to.file', 'to.id', 'changes[].where', 'changes[].change', 'info[]'],
  };
  if ('nothing' in found) {
    data.info.push(cap(stripUnsafe(found.nothing), MESSAGE_CAP));
    return { exit: EXIT.ok, data };
  }
  const { from, to } = found;
  const show = (text: string): string => renderMessage(text, paths);
  const changes = catalogChanges(from.document, to.document);
  Object.assign(data, {
    from: { file: displayPath(from.file, paths), id: show(from.id) },
    to: { file: displayPath(to.file, paths), id: show(to.id) },
    older_page: olderPage(changes),
    total: changes.length,
    truncated: changes.length > MOST_CHANGES,
    changes: changes.slice(0, MOST_CHANGES).map((change) => ({ ...change, where: show(change.where), change: show(change.change) })),
  });
  if (changes.length > 0) {
    data.info.push(from.id === to.id
      ? 'both documents have the same id. Once a catalog is released, any change needs a new one'
      : 'a page asks for its catalog by id, so an older page gets the older document as long as the server still has it');
    data.next = from.id === to.id ? ['forma catalog check'] : [`Keep the older document in ${PUBLISHED_FOLDER}/ while a page may still name it`];
  }
  while (tooLong(data, diffText) && data.changes.length > 1) {
    data.changes.length -= Math.ceil(data.changes.length / 20);
    data.truncated = true;
  }
  return { exit: EXIT.ok, data };
}

const OLDER_PAGE: Readonly<Record<OlderPage, string>> = {
  draws: 'can draw all that a server with the newer document may send',
  differently: 'can draw what a server with the newer document may send, but not always as it was meant',
  refuses: 'may refuse what a server with the newer document sends',
};
const BESIDE: Readonly<Record<OlderPage, string>> = { draws: '', differently: ' (an older page draws it otherwise)', refuses: ' (an older page may refuse it)' };

/** A change in a line of forma's own: escaped as every quoted text is, with its quotation marks left to read. */
const clause = (change: string): string => toJson(change).slice(1, -1).replaceAll('\\"', '"');

function diffText(data: DiffData): string {
  const { from, to, older_page: page } = data;
  if (!from || !to || page === null) return [UNTRUSTED_BANNER, ...data.info.map((line) => `forma catalog diff: ${line}`)].join('\n');
  const lines = (list: readonly CatalogChange[], title: string): string[] => (list.length === 0 ? [] : [title, ...list.map((change) => `  ${quote(change.where)} ${clause(change.change)}${BESIDE[change.older_page]}`)]);
  const sentences = data.changes.filter(({ kind }) => kind === 'sentence');
  return [
    UNTRUSTED_BANNER,
    `forma catalog diff: ${data.total === 0 ? 'no change' : `${data.total} change${data.total === 1 ? '' : 's'}`}`,
    `from ${quote(from.file)}: ${quote(from.id)}`,
    `to ${quote(to.file)}: ${quote(to.id)}`,
    ...lines(data.changes.filter(({ kind }) => kind !== 'sentence'), 'for a page and for a model:'),
    ...lines(sentences, 'for a model only:'),
    ...(data.truncated ? [`(cut: ${data.changes.length} of ${data.total} changes are shown, those that matter to an older page first)`] : []),
    `an older page ${OLDER_PAGE[page]}`,
    ...data.info.map((line) => `info: ${line}`),
    ...data.next.map((line) => `next: ${line}`),
  ].join('\n');
}

export const catalogCommand: CommandSpec<typeof input, CatalogsData | DiffData> = {
  name: 'catalog',
  summary: 'The A2UI catalogs that build.ts names: build writes their files, check finds what is out of date or changed after its release, diff compares two documents, by default the newest release with generated/catalog.json',
  positionals: ['task', 'old', 'new'],
  input,
  // build and check run catalog.ts, and check starts git.
  caps: { writes: true, execs: true },
  async run({ task: action, since, ...args }, ctx) {
    if (action !== 'check' && since !== undefined) throw new UsageError(`forma catalog ${action} takes no --since`, ['forma catalog --help']);
    if (action === 'diff') return diff(args, ctx);
    if (args.old !== undefined) throw new UsageError(`forma catalog ${action} takes no document, not ${quoteArg(args.old)}`, ['forma catalog --help']);
    return writeOrCheck(action, since, ctx);
  },
  text: (data) => (data.schema === 'forma-catalog/1' ? catalogsText(data) : diffText(data)),
};

/** The MCP tool: `forma catalog diff`, which reads two documents and runs nothing. */
export const catalogDiffTool: CommandSpec<typeof toolInput, DiffData> = {
  name: 'catalog_diff',
  summary: 'What changed between two documents of an A2UI catalog, and whether an older page can draw what a newer server sends',
  mcpTool: 'catalog_diff',
  shellCommand: 'catalog --help',
  input: toolInput,
  caps: { writes: false, execs: false },
  run: diff,
  text: diffText,
};
