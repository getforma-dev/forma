// The A2UI catalogs that build.ts names (FORMA-504), as files: which there are,
// what the build would refuse of the list, and the documents beside each. It
// reads and runs nothing of the app's code; src/commands/catalog.ts does that.

import { readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { isObject, type Json } from './catalog-diff.js';
import { UsageError } from './codes.js';
import { BUNDLE_FAILURE } from './compiler.js';
import type { BuildConfig } from './entries.js';
import { parseJson } from './json.js';
import { CONFIG_FILE_CAP, containedPath, notReadReason, readJsonFile, readRegular } from './project.js';
import { isInsideRel, projectPath, projectText, quoteArg, type PathContext, type RawDiagnostic } from './render.js';
import { compareMinor, majorMinor } from './versions.js';

/** The folder of released documents, beside `catalog.ts`. */
export const PUBLISHED_FOLDER = 'published';

/**
 * How build.ts names the standard catalog (`BASIC_CATALOG` of @getforma/build): by the words that a page imports. It
 * comes with @getforma/a2ui, so there is no file of it here.
 */
const BASIC_CATALOG = '@getforma/a2ui/basic';
/** The first Forma minor whose build knows that name. An older one takes it for a path, and fails. */
const KNOWS_BASIC = '3.3';
/** How build.ts names a catalog that another package brings (`PACKAGED` of @getforma/build): by the package, with its scope. A file of that name is a file. */
const PACKAGED = /^@[\w.~-]+\/[\w.~-]+$/;
const isPackaged = (name: string, file: string): boolean => name === BASIC_CATALOG || (PACKAGED.test(name) && !isFile(file));

/** One `catalog.ts`. */
export interface CatalogSource {
  /** As build.ts writes it. */
  name: string;
  /** Absolute, as build.ts names it. */
  file: string;
  folder: string;
}

/**
 * The catalogs build.ts names; null when it may name some that cannot be read without running it. The standard catalog
 * and the catalog of any other package are left out where the app's own @getforma/build knows such a name, which its
 * version says.
 */
export function catalogSources(config: BuildConfig | null, npmDir: string): CatalogSource[] | null {
  if (config?.notRead || config?.parseError || config?.catalogs === 'unread') return null;
  if (!config?.catalogs) return [];
  return config.catalogs.files.flatMap((name) => {
    const file = path.resolve(path.dirname(config.file), name);
    if (isPackaged(name, file) && knowsBasic(npmDir)) return [];
    return [{ name, file, folder: path.dirname(file) }];
  });
}

const knowsBasic = (npmDir: string): boolean => buildIsFrom(npmDir, KNOWS_BASIC);

/** Whether the app's installed @getforma/build is of this minor or a later one. */
export function buildIsFrom(npmDir: string, from: string): boolean {
  const read = readJsonFile(path.join(npmDir, 'node_modules', '@getforma', 'build', 'package.json'));
  const minor = read.ok && isObject(read.value) && typeof read.value.version === 'string' ? majorMinor(read.value.version) : null;
  return minor !== null && compareMinor(minor, from) >= 0;
}

/** What the build refuses of the list, in its words, at the place where build.ts gives it. */
export function catalogListProblems(config: BuildConfig, sources: readonly CatalogSource[]): RawDiagnostic[] {
  if (config.catalogs === undefined || config.catalogs === 'unread') return [];
  const { line, column } = config.catalogs;
  const output = config.outputUnknown ? null : path.resolve(path.dirname(config.file), config.outputDir ?? 'dist');
  const folders = new Set<string>();
  return sources.flatMap(({ name, file, folder }) => {
    const refuse = (code: string, why: string): RawDiagnostic[] => [{ layer: 'lint', code, strict: true, page: '', file: config.file, line, column, message: `catalogs names ${projectText(name)}${why}` }];
    if (name === BASIC_CATALOG) return refuse(BUNDLE_FAILURE, `, which is not a file: as the name of the standard catalog it needs @getforma/build ${KNOWS_BASIC}`);
    if (isPackaged(name, file)) return refuse(BUNDLE_FAILURE, `, which is not a file: as the name of a package that brings a catalog it needs @getforma/build ${KNOWS_BASIC}`);
    if (!isFile(file)) return refuse(BUNDLE_FAILURE, ', which is not a file');
    if (output !== null && isInsideRel(path.relative(output, file))) return refuse(BUNDLE_FAILURE, ', which is inside outputDir: the build replaces outputDir whole, and would delete the declaration');
    const real = realpathSync(folder);
    if (folders.has(real)) return refuse(BUNDLE_FAILURE, ' beside another catalog: each needs a folder of its own, because both would write the same generated/');
    folders.add(real);
    return hasGenerator(file) ? [] : refuse('BUILD-809', ', and no @getforma/a2ui that can write a catalog is found from it');
  });
}

/**
 * Whether the app has a `@getforma/a2ui` that can write this catalog: the nearest one above the file, as the build
 * finds it. Read here and not asked of Node, which would remember in an MCP session that there was none.
 */
function hasGenerator(file: string): boolean {
  for (let dir = path.dirname(realpathSync(file)); ; dir = path.dirname(dir)) {
    const read = readJsonFile(path.join(dir, 'node_modules', '@getforma', 'a2ui', 'package.json'));
    if (read.ok) return isObject(read.value) && isObject(read.value.exports) && read.value.exports['./build'] !== undefined;
    if (dir === path.dirname(dir)) return false;
  }
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** A document of a catalog, read. */
export interface CatalogDocument {
  file: string;
  id: string;
  document: Json;
}

const GENERATED = path.join('generated', 'catalog.json');
/** An id's or a file's version, as `@getforma/a2ui` reads it: `v1`, or `v1_0` as upstream writes it. */
const VERSION = /^v\d+(?:_\d+)*$/;
/** No catalog nests this deep. One that does could end the process that compares it. */
const DEEPEST = 100;

export const workingDocument = ({ folder }: CatalogSource): string => path.join(folder, GENERATED);
export const isWritten = (source: CatalogSource): boolean => isFile(workingDocument(source));

/** The released versions of a catalog, the oldest first. */
export function releasedVersions({ folder }: CatalogSource): string[] {
  let names: string[];
  try {
    names = readdirSync(path.join(folder, PUBLISHED_FOLDER));
  } catch {
    return [];
  }
  const versions = names.flatMap((name) => (name.endsWith('.json') && VERSION.test(name.slice(0, -5)) ? [name.slice(0, -5)] : []));
  return versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export const releasedDocument = ({ folder }: CatalogSource, version: string): string => path.join(folder, PUBLISHED_FOLDER, `${version}.json`);

/** Reads a catalog's document, inside the app root. Refuses what is none. */
export function readDocument(file: string, ctx: PathContext): CatalogDocument {
  const read = readRegular(containedPath(ctx.root, file), CONFIG_FILE_CAP);
  const shown = projectPath(file, ctx);
  if (!read.ok) throw new UsageError(read.why === 'missing' ? `there is no ${shown}` : `${shown} was not read: ${notReadReason(read.why)}`, [file.endsWith(GENERATED) ? 'forma catalog build' : DIFF_HELP]);
  let document: unknown;
  try {
    document = parseJson(read.text);
  } catch {
    throw new UsageError(`${shown} is not JSON`, [DIFF_HELP]);
  }
  const id = isObject(document) ? document.catalogId : undefined;
  if (!isObject(document) || typeof id !== 'string') throw new UsageError(`${shown} is not the document of a catalog: it has no "catalogId"`, [DIFF_HELP]);
  if (deeperThan(document, DEEPEST)) throw new UsageError(`${shown} is nested deeper than ${DEEPEST} levels, which no catalog is`, [DIFF_HELP]);
  return { file, id, document };
}

const DIFF_HELP = 'forma catalog --help';

function deeperThan(value: unknown, most: number): boolean {
  let level = [value];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > most) return true;
    level = level.flatMap((each) => (each !== null && typeof each === 'object' ? Object.values(each) : []));
  }
  return false;
}

/** The two documents a diff is between, or a sentence that says why there is nothing to compare. */
export function documentsToCompare(sources: readonly CatalogSource[], args: { old?: string; new?: string }, cwd: string, ctx: PathContext): { from: CatalogDocument; to: CatalogDocument } | { nothing: string } {
  if (args.old === undefined) {
    if (sources.length === 0) return { nothing: NO_CATALOG };
    const source = only(sources, ctx);
    const newest = releasedVersions(source).at(-1);
    if (newest === undefined) return { nothing: `${projectPath(source.file, ctx)} has no released version in ${PUBLISHED_FOLDER}/ yet, so there is nothing to compare with` };
    return { from: readDocument(releasedDocument(source, newest), ctx), to: readDocument(workingDocument(source), ctx) };
  }
  const from = named(args.old, sources, cwd, ctx);
  if (args.new !== undefined) return { from, to: named(args.new, sources, cwd, ctx) };
  const beside = sources.find(({ folder }) => isInsideRel(path.relative(folder, from.file)));
  return { from, to: readDocument(workingDocument(beside ?? only(sources, ctx)), ctx) };
}

export const NO_CATALOG = 'build.ts names no A2UI catalog of its own. One that is declared in a catalog.ts is named in the catalogs list of its build() call';

function only(sources: readonly CatalogSource[], ctx: PathContext): CatalogSource {
  if (sources.length === 1) return sources[0];
  throw new UsageError(sources.length === 0 ? NO_CATALOG : `build.ts names ${sources.length} catalogs. Say which documents to compare: ${sources.slice(0, 5).map((source) => projectPath(workingDocument(source), ctx)).join(', ')}`, [DIFF_HELP]);
}

/** A document by its version, its id or its path. */
function named(name: string, sources: readonly CatalogSource[], cwd: string, ctx: PathContext): CatalogDocument {
  const released = sources.flatMap((source) => releasedVersions(source).map((version) => ({ version, file: releasedDocument(source, version) })));
  if (VERSION.test(name)) {
    const files = released.filter(({ version }) => version === name).map(({ file }) => file);
    if (files.length === 1) return readDocument(files[0], ctx);
    throw new UsageError(files.length === 0 ? `no catalog of build.ts has a released ${name}` : `${files.length} catalogs have a released ${name}. Give the path of one: ${files.slice(0, 5).map((file) => projectPath(file, ctx)).join(', ')}`, [DIFF_HELP]);
  }
  if (/^https?:\/\//.test(name)) {
    // A released document first: it is what a page that has the id was built with.
    for (const file of [...released.map((each) => each.file), ...sources.filter(isWritten).map(workingDocument)]) {
      const found = readDocument(file, ctx);
      if (found.id === name) return found;
    }
    throw new UsageError(`no catalog of build.ts has a document with the id ${quoteArg(name, 200)}`, [DIFF_HELP]);
  }
  return readDocument(path.resolve(cwd, name), ctx);
}
