/**
 * @getforma/build: the A2UI catalogs an application declares (`BuildConfig.catalogs`, FORMA-500).
 *
 * Each `catalog.ts` is bundled, run, and handed to `writeCatalog` of the application's own `@getforma/a2ui`, which
 * writes `generated/` beside it. That happens before anything else is bundled, because a page imports those files, and
 * again on each save in watch mode. The build then puts each document at the address its id names.
 *
 * `@getforma/a2ui` is loaded from the folder of the catalog and is no dependency of this package: only an application
 * that declares a catalog needs it.
 */
import * as esbuild from 'esbuild';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire, SourceMap, type SourceMapPayload } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { watchSourceRecovery } from './watch-source-recovery.js';

type WriteCatalog = (declared: unknown, folder: string) => string[];

/** One `catalog.ts`. */
interface Source {
  /** As build.ts names it, for messages. */
  readonly name: string;
  readonly file: string;
  readonly folder: string;
  readonly write: WriteCatalog;
}

export interface Catalogs {
  /** The documents as they are on disk: each file's path under `outputDir`, which is the path of its catalog's id. */
  documents(): Map<string, Buffer>;
  /** Called in watch mode after a save was written. */
  onWritten?: () => void;
}

/** What is wrong with the `catalogs` of a configuration, before anything is loaded or written. */
export function catalogProblems(catalogs: unknown, isInOutput: (file: string) => boolean): string[] {
  if (catalogs === undefined) return [];
  if (!Array.isArray(catalogs) || catalogs.some(file => typeof file !== 'string')) return ['catalogs must be a list of paths, one for each catalog.ts'];
  const folders = new Set<string>();
  return (catalogs as string[]).flatMap(name => {
    if (!existsSync(name) || !statSync(name).isFile()) return [`catalogs names '${name}', which is not a file`];
    if (isInOutput(name)) return [`catalogs names '${name}', which is inside outputDir: the build replaces outputDir whole, and would delete the declaration`];
    const folder = realpathSync(dirname(resolve(name)));
    if (folders.has(folder)) return [`catalogs names '${name}' beside another catalog: each needs a folder of its own, because both would write the same generated/`];
    folders.add(folder);
    return [];
  });
}

/** Writes every catalog. In watch mode a refused one is printed instead of thrown, and each is written again when it is saved. */
export async function writeCatalogs(names: readonly string[], watch: boolean): Promise<Catalogs> {
  const sources = await Promise.all(names.map(load));
  const catalogs: Catalogs = { documents: () => documentsOf(sources) };
  for (const source of sources) {
    if (watch) await watchSource(source, catalogs);
    else await declare(source, await esbuild.build(bundleOf(source)).catch((error: esbuild.BuildFailure) => {
      if (Array.isArray(error.errors)) return error;
      throw error;
    }));
  }
  return catalogs;
}

/** Finds the generator that the application installed. */
async function load(name: string): Promise<Source> {
  const file = realpathSync(resolve(name));
  const folder = dirname(file);
  let generator: string;
  try {
    generator = createRequire(file).resolve('@getforma/a2ui/build');
  } catch (error) {
    if (!['MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    throw new Error(`BUILD-809 catalogs needs @getforma/a2ui, and none that can write a catalog is found from ${name}. Install @getforma/a2ui in the application that has the catalog, or take the catalog out of catalogs`);
  }
  const { writeCatalog } = await import(pathToFileURL(generator).href) as { writeCatalog: WriteCatalog };
  return { name, file, folder, write: writeCatalog };
}

/**
 * Everything is bundled in, also `@getforma/a2ui/define`, so the module can run from a folder that has no packages.
 * `onRead` hears the text of `catalog.ts` that a bundle was made from.
 */
function bundleOf({ file, folder }: Source, onRead?: (text: string) => void): esbuild.BuildOptions & { write: false } {
  return {
    entryPoints: [file], outfile: join(folder, 'catalog.mjs'), write: false,
    bundle: true, platform: 'node', format: 'esm', sourcemap: 'external', logLevel: 'silent',
    plugins: [{
      name: 'forma-catalog-inputs',
      setup(builder) {
        // The generator also reads the views beside the declaration and the released documents.
        builder.onLoad({ filter: /./ }, ({ path }) => {
          if (path !== file) return undefined;
          const released = join(folder, 'published');
          const contents = readFileSync(file, 'utf8');
          onRead?.(contents);
          return {
            contents, loader: 'ts', resolveDir: folder,
            watchDirs: [folder, released],
            watchFiles: [file, ...filesIn(folder, /\.tsx?$/), ...filesIn(released, /\.json$/)],
          };
        });
      },
    }],
  };
}

const filesIn = (folder: string, name: RegExp): string[] => (existsSync(folder) ? readdirSync(folder).filter(each => name.test(each)).sort().map(each => join(folder, each)) : []);

/** Runs a finished bundle and writes its catalog. Throws one message, with the place in the author's file. */
async function declare(source: Source, { errors, outputFiles = [] }: { readonly errors: readonly esbuild.Message[]; readonly outputFiles?: readonly esbuild.OutputFile[] | undefined }): Promise<void> {
  if (errors.length > 0) throw refusal(source, errors.map(({ text, location }) => [text, location ? { file: resolve(location.file), line: location.line, column: location.column + 1 } : undefined]));
  const [map, code] = [/\.map$/, /\.mjs$/].map(name => outputFiles.find(({ path }) => name.test(path))?.text ?? '');
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'forma-catalog-')));
  try {
    const module = join(scratch, 'catalog.mjs');
    writeFileSync(module, code!);
    const { default: declared } = await import(pathToFileURL(module).href) as { default?: Declared };
    if (typeof declared?.document !== 'object') throw new Error('has no catalog as its default export. End it with "export default defineCatalog({ ... })"');
    const id = declared.document?.catalogId;
    if (typeof id === 'string' && pathOf(id) === undefined) throw Object.assign(new Error(noAddress(id)), { stack: declared.at?.catalog?.stack });
    const written = source.write(declared, source.folder);
    if (written.length > 0) console.log(`   Catalog ${source.name}: wrote ${written.join(', ')}`);
  } catch (error) {
    const message = String((error as Error)?.message ?? error).replace(/^catalog\.mjs:\d+:\d+: /, '');
    throw refusal(source, [[message, placeOf(error, basename(scratch), map!, source.folder)]]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
interface Declared { readonly document?: { readonly catalogId?: unknown }; readonly at?: { readonly catalog?: { readonly stack?: string } } }

interface Place { readonly file: string; readonly line: number; readonly column: number }

/** Where in the author's files an error of the bundle stands. The generator says which call was wrong; any other error has only its stack. */
function placeOf(error: unknown, scratch: string, map: string, folder: string): Place | undefined {
  const { line, column, stack = '' } = (error ?? {}) as Partial<Place> & { stack?: string };
  const [, stackLine, stackColumn] = new RegExp(`${scratch}[\\\\/]catalog\\.mjs:(\\d+):(\\d+)`).exec(stack) ?? [];
  const at = [line ?? Number(stackLine), column ?? Number(stackColumn)] as const;
  if (at.some(Number.isNaN)) return undefined;
  const entry = new SourceMap(JSON.parse(map) as SourceMapPayload).findEntry(at[0] - 1, at[1] - 1);
  return 'originalSource' in entry ? { file: resolve(folder, entry.originalSource), line: entry.originalLine + 1, column: entry.originalColumn + 1 } : undefined;
}

/** `file:line:column  message`, as the build prints its diagnostics. */
function refusal({ name, file }: Source, findings: readonly (readonly [message: string, place: Place | undefined])[]): Error {
  const lines = findings.map(([message, place]) => `${place ? `${place.file === file ? name : relative(process.cwd(), place.file)}:${place.line}:${place.column}` : name}  ${message}`);
  return new Error(`@getforma/build: the catalog was not written:\n${lines.join('\n')}`);
}

async function watchSource(source: Source, catalogs: Catalogs): Promise<void> {
  let read = '';
  const { plugins = [], ...options } = bundleOf(source, text => { read = text; });
  let settled!: () => void;
  const first = new Promise<void>(resolve => { settled = resolve; });
  const recovery = watchSourceRecovery();
  const context = recovery.attach(await esbuild.context({
    ...options,
    plugins: [...plugins, {
      name: 'forma-catalog-write',
      setup(builder) {
        builder.onEnd(async result => {
          try {
            // esbuild reads the file for itself after `onLoad` did, and compares later saves with that. It takes a save
            // in between for the text of this bundle, and would never build it.
            // Verified by: packages/build/tests/watch-catalog-source.test.ts > "a save between the two reads of catalog.ts is written too"
            if (existsSync(source.file) && readFileSync(source.file, 'utf8') !== read) recovery.changed();
            await declare(source, result);
            catalogs.onWritten?.();
          } catch (error) {
            console.error(`${(error as Error).message}\n   The files written last stay in use until this is fixed.`);
          } finally {
            settled();
          }
        });
      },
    }, recovery.plugin],
  }));
  await context.watch();
  await first;
}

/**
 * The document of each catalog, and the released ones a page in use may still name: an id is an address, so it has to
 * lead to its document for as long as the application keeps it.
 */
function documentsOf(sources: readonly Source[]): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  const owners = new Map<string, Source>();
  for (const source of sources) {
    const own = new Set<string>();
    for (const file of [...filesIn(join(source.folder, 'generated'), /^catalog\.json$/), ...filesIn(join(source.folder, 'published'), /\.json$/)]) {
      const bytes = readFileSync(file);
      const id = idIn(bytes);
      const path = pathOf(id);
      if (path === undefined) throw new Error(`@getforma/build: ${relative(process.cwd(), file)}: ${noAddress(id)}`);
      // Two spellings of one name are one file on macOS and Windows.
      const key = path.toLowerCase();
      if (own.has(key)) continue; // The released document is the one just written.
      own.add(key);
      const other = owners.get(key);
      if (other) throw new Error(`@getforma/build: ${other.name} and ${source.name} would both be served at /${path}. Give one of them another id`);
      owners.set(key, source);
      found.set(path, bytes);
    }
  }
  return found;
}

function idIn(document: Buffer): string {
  try {
    return String((JSON.parse(document.toString()) as { catalogId?: unknown } | null)?.catalogId);
  } catch {
    return 'not JSON';
  }
}

/** The path that an id names, without its first slash. The folder keeps a document apart from the build's own files, which have none. */
function pathOf(id: string): string | undefined {
  if (!URL.canParse(id)) return undefined;
  const { protocol, href, origin, pathname } = new URL(id);
  const isPlain = /^https?:$/.test(protocol) && href === id && href === origin + pathname;
  return isPlain && /^(?:\/[\w~-][\w.~-]*)+\/[\w~-][\w.~-]*\.json$/.test(pathname) ? pathname.slice(1) : undefined;
}
const noAddress = (id: string): string => `"${id}" is not an address the catalog can be served at. Use http or https, a folder and a file name that ends in .json, such as "https://example.com/catalogs/reports/v1/catalog.json"`;
