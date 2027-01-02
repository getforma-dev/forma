/**
 * @getforma/build: the A2UI catalogs an application declares (`BuildConfig.catalogs`, FORMA-500). The entry
 * `@getforma/build/catalogs` is this module without the build around it, for `forma catalog` (FORMA-504).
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
import type { CompilerDiagnostic } from './diagnostics.js';
import { isInside, shownPath } from './sheet-files.js';
import type { CatalogManifest } from './types.js';
import { forView, withoutPageAdvice } from './view-advice.js';
import { compileViews, isModule, type ServerCatalog, serverViews, type ServerViews, type ViewCompiler } from './views.js';
import { watchSourceRecovery } from './watch-source-recovery.js';

export { compileViews, type CompiledViews, type ViewCompiler } from './views.js';

type WriteCatalog = (declared: unknown, folder: string, options: { readonly check: boolean }) => string[];

/** One `catalog.ts`. */
interface Source {
  /** As build.ts names it, for messages. */
  readonly name: string;
  readonly file: string;
  readonly folder: string;
  readonly write: WriteCatalog;
}

/** What is wrong with one catalog, and where in the author's files. */
export interface CatalogFinding {
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
  /** The error's own, when it has one: `@getforma/a2ui`'s documented code, or the system's, such as `EACCES`. */
  readonly code?: string;
}

/** What `runCatalogs` did, or would do, with one `catalog.ts`. */
export interface CatalogRun {
  readonly file: string;
  /** The files that were out of date, by their path from the catalog's folder. */
  readonly changed: readonly string[];
  /** Why it was refused. Then no file changed. */
  readonly findings: readonly CatalogFinding[];
}

/** What the compiler says about the views of one catalog, which is named as build.ts names it. */
export interface ViewReport {
  readonly catalog: string;
  readonly diagnostics: readonly CompilerDiagnostic[];
  /** Whether the server has views of it. When these were refused, they are the ones that were compiled last. */
  readonly isServed: boolean;
}

export interface Catalogs {
  /** The documents as they are on disk: each file's path under `outputDir`, which is the path of its catalog's id. */
  documents(): Map<string, Buffer>;
  /**
   * Compiles the views as they are on disk, for a server. The Basic Catalog's come with `@getforma/a2ui`, because a
   * surface may hold components of both. A catalog with a refused view keeps the modules and notes of its last call
   * without one, and holds back no other. `near`: see `compileViews`.
   */
  views(compiler: ViewCompiler, near: string): ServerViews & { readonly reports: readonly ViewReport[] };
  /** Called in watch mode after a save was written. */
  onWritten?: () => void;
}

/**
 * How an application with no catalog of its own asks for what a server draws the standard one with: by the words that
 * its page imports. It names no file. Beside a `catalog.ts` it changes nothing, because the Basic Catalog comes with any.
 */
export const BASIC_CATALOG = '@getforma/a2ui/basic';

/**
 * A catalog that a package brings is named by the package, with its scope: `@getforma/a2ui-data`. The package has
 * `./views.json`, which names the catalog's id, its notes for a server, its compiled views and its document.
 */
const PACKAGED = /^@[\w.~-]+\/[\w.~-]+$/;
const BASIC_PACKAGE = '@getforma/a2ui';
/** The package that an entry names, when it is no file. */
const packageOf = (name: string): string | undefined => (name === BASIC_CATALOG ? BASIC_PACKAGE : PACKAGED.test(name) && !existsSync(name) ? name : undefined);

/** The entries that name a `catalog.ts`. */
const declared = (names: readonly string[]): string[] => names.filter(name => packageOf(name) === undefined);
/** The entries that name the catalog of a package other than the standard one, which comes with any. */
const brought = (names: readonly string[]): string[] => names.filter(name => ![undefined, BASIC_PACKAGE].includes(packageOf(name)));

/** What is wrong with the `catalogs` of a configuration, before anything is loaded or written. */
export function catalogProblems(catalogs: unknown, isInOutput: (file: string) => boolean): string[] {
  if (catalogs === undefined) return [];
  if (!Array.isArray(catalogs) || catalogs.some(file => typeof file !== 'string')) return [`catalogs must be a list of paths, one for each catalog.ts, the name of a package that brings a catalog, or '${BASIC_CATALOG}' for the standard catalog alone`];
  const folders = new Set<string>();
  return declared(catalogs as string[]).flatMap(name => {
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
  const sources = await Promise.all(declared(names).map(load));
  const lastGood = new Map<Source, ServerCatalog>();
  // With no catalog of the application's own, its `@getforma/a2ui` is the one installed where the build runs.
  const [first] = sources;
  const from = first?.file ?? join(process.cwd(), 'package.json');
  const basic = (): ServerCatalog => broughtBy(BASIC_PACKAGE, first?.name ?? BASIC_CATALOG, from);
  // Read once, before anything is written: a name that leads to no catalog fails the build, as a path that is no file does.
  const packaged = brought(names).map(name => ({ name, ...broughtBy(packageOf(name)!, name, from) }));
  const catalogs: Catalogs = { documents: () => documentsOf(sources, packaged), views: (compiler, near) => viewsOf(sources, lastGood, compiler, near, basic, packaged) };
  for (const source of sources) {
    if (watch) await watchSource(source, catalogs);
    else report(source, await declare(source, await bundled(source)));
  }
  return catalogs;
}

/**
 * For a tool that wants the results and not a build (`forma catalog`): writes each catalog, or with `check` says what
 * writing it would change. One that is refused keeps no other from its turn. `BASIC_CATALOG` is passed over: it has
 * no files to write, so there is a run for each `catalog.ts` and none for it.
 */
export async function runCatalogs(names: readonly string[], { check = false }: { readonly check?: boolean } = {}): Promise<CatalogRun[]> {
  const runs: CatalogRun[] = [];
  for (const source of await Promise.all(declared(names).map(load))) {
    try {
      runs.push({ file: source.file, changed: await declare(source, await bundled(source), check), findings: [] });
    } catch (error) {
      if (!(error instanceof CatalogRefusal)) throw error;
      runs.push({ file: source.file, changed: [], findings: error.findings });
    }
  }
  return runs;
}

/** An entry of a package that the application installed: of `@getforma/a2ui`, unless another is named. `use` says what it is for. */
function entryOf(name: string, file: string, entry: string, use: string, from = BASIC_PACKAGE): string {
  try {
    return createRequire(file).resolve(`${from}/${entry}`);
  } catch (error) {
    if (!['MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    if (from !== BASIC_PACKAGE) throw new Error(`BUILD-809 catalogs names '${name}', and no ${from} that can ${use} is installed where the build looks for it. Install one that has ./views.json in the application, or take '${name}' out of catalogs`);
    const [where, entry] = name === BASIC_CATALOG ? ['the folder of the build', `'${name}'`] : [name, 'the catalog'];
    throw new Error(`BUILD-809 catalogs needs @getforma/a2ui, and none that can ${use} is found from ${where}. Install @getforma/a2ui in the application that has the catalog, or take ${entry} out of catalogs`);
  }
}

/** Finds the generator that the application installed. */
async function load(name: string): Promise<Source> {
  const file = realpathSync(resolve(name));
  const folder = dirname(file);
  const generator = entryOf(name, file, 'build', 'write a catalog');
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

/** The bundle, or the errors in place of one. */
async function bundled(source: Source): Promise<Bundled> {
  try {
    return await esbuild.build(bundleOf(source));
  } catch (error) {
    if (Array.isArray((error as esbuild.BuildFailure).errors)) return error as esbuild.BuildFailure;
    throw error;
  }
}
interface Bundled { readonly errors: readonly esbuild.Message[]; readonly outputFiles?: readonly esbuild.OutputFile[] | undefined }

const report = ({ name }: Source, written: readonly string[]): void => {
  if (written.length > 0) console.log(`   Catalog ${name}: wrote ${written.join(', ')}`);
};

const filesIn = (folder: string, name: RegExp): string[] => (existsSync(folder) ? readdirSync(folder).filter(each => name.test(each)).sort().map(each => join(folder, each)) : []);

/** Runs a finished bundle, writes its catalog and returns the files that changed. A refusal has the place in the author's file. */
async function declare(source: Source, { errors, outputFiles = [] }: Bundled, check = false): Promise<string[]> {
  if (errors.length > 0) throw new CatalogRefusal(source, errors.map(({ text, location }) => ({ message: text, ...(location && { file: resolve(location.file), line: location.line, column: location.column + 1 }) })));
  const [map, code] = [/\.map$/, /\.mjs$/].map(name => outputFiles.find(({ path }) => name.test(path))?.text ?? '');
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'forma-catalog-')));
  try {
    const module = join(scratch, 'catalog.mjs');
    writeFileSync(module, code!);
    const { default: declared } = await import(pathToFileURL(module).href) as { default?: Declared };
    if (typeof declared?.document !== 'object') throw new Error('has no catalog as its default export. End it with "export default defineCatalog({ ... })"');
    const id = declared.document?.catalogId;
    if (typeof id === 'string' && pathOf(id) === undefined) throw Object.assign(new Error(noAddress(id)), { stack: declared.at?.catalog?.stack });
    return source.write(declared, source.folder, { check });
  } catch (error) {
    const message = String((error as Error)?.message ?? error).replace(/^catalog\.mjs:\d+:\d+: /, '');
    const { code } = (error ?? {}) as { code?: unknown };
    throw new CatalogRefusal(source, [{ message, ...placeOf(error, basename(scratch), map!, source.folder), ...(typeof code === 'string' && { code }) }]);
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

/** `file:line:column  message` for each finding, as the build prints its diagnostics. */
class CatalogRefusal extends Error {
  constructor({ name, file }: Source, readonly findings: readonly CatalogFinding[]) {
    const lines = findings.map(({ message, file: at, line, column }) => `${at === undefined ? name : `${at === file ? name : relative(process.cwd(), at)}:${line}:${column}`}  ${message}`);
    super(`@getforma/build: the catalog was not written:\n${lines.join('\n')}`);
  }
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
            report(source, await declare(source, result));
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
function documentsOf(sources: readonly Source[], packaged: readonly Packaged[]): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  const owners = new Map<string, { readonly name: string; readonly id: string }>();
  const both = (one: string, other: string, path: string): Error => new Error(`@getforma/build: ${one} and ${other} would both be served at /${path}. Give one of them another id`);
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
      if (other) throw both(other.name, source.name, path);
      owners.set(key, { name: source.name, id });
      found.set(path, bytes);
    }
  }
  // A server reads the document of a package's catalog where it reads its own: in the output, at the path of the id.
  for (const { name, id, document } of packaged) {
    const path = pathOf(id);
    if (document === undefined || path === undefined) continue;
    const key = path.toLowerCase();
    const other = owners.get(key);
    // The path leaves the host out, so another catalog can have the same one. It would be read at this one's address.
    if (other !== undefined && other.id !== id) throw both(other.name, name, path);
    // The application's own document of that id is the one its page and its server draw with.
    if (other !== undefined) continue;
    owners.set(key, { name, id });
    found.set(path, document);
  }
  return found;
}

function viewsOf(sources: readonly Source[], lastGood: Map<Source, ServerCatalog>, compiler: ViewCompiler, near: string, basicCatalog: () => ServerCatalog, packaged: readonly Packaged[]): ReturnType<Catalogs['views']> {
  const reports: ViewReport[] = [];
  const own = new Set<string>();
  for (const source of sources) {
    const { name, folder } = source;
    // Refused in watch mode before it was ever written. That was printed, and the next save comes here again.
    if (!existsSync(join(folder, 'generated/catalog.json'))) continue;
    const generated = (file: string): unknown => JSON.parse(readFileSync(join(folder, 'generated', file), 'utf8'));
    const { catalogId: id, components } = generated('catalog.json') as { catalogId: string; components: object };
    const server = generated('server.json') as CatalogManifest['server'];
    const beside = readdirSync(folder);
    // A component without a file is pending: the generator refuses any other.
    const views = Object.keys(components).filter(component => server[component]?.browserOnly !== true)
      .flatMap(component => [`${component}.tsx`, `${component}.ts`].find(file => beside.includes(file)) ?? []);
    const modules = new Map<string, Uint8Array>();
    const diagnostics: CompilerDiagnostic[] = [];
    // One by one: what is refused can stand in a file that a view imports, and the advice is for the view.
    for (const view of views.map(file => join(folder, file))) {
      const compiled = withoutPageAdvice(() => compileViews(compiler, [view], near));
      for (const [component, module] of compiled.modules) modules.set(component, module);
      for (const each of compiled.diagnostics) {
        const said = each.strict ? forView(each, name, view) : each;
        diagnostics.push(each.strict ? { ...said, fix: fixOf(said, name) } : said);
      }
    }
    own.add(id);
    if (!diagnostics.some(({ strict }) => strict)) lastGood.set(source, { id, server, modules });
    reports.push({ catalog: name, diagnostics, isServed: lastGood.has(source) });
  }
  // An application's own catalog goes before a package's of the same id, as it does before the standard one.
  const served = [...sources.flatMap(source => lastGood.get(source) ?? []), ...packaged.filter(({ id }) => !own.has(id))];
  const basic = basicCatalog();
  // An application may declare the Basic Catalog itself. Then its own views are the ones its page draws, and the
  // package's do not stand in for them while they are refused.
  const isOwn = own.has(basic.id) || served.some(({ id }) => id === basic.id);
  return { ...serverViews([...served, ...(isOwn ? [] : [basic])]), reports };
}

/** What the author of a view can do. The compiler's own words for BUILD-602 are about the entry of a page, which a view has none of. */
function fixOf({ code, fix }: CompilerDiagnostic, catalog: string): string {
  if (code === 'BUILD-602') return `Correct the file if it cannot be parsed, and export the component from it as a function. A ComponentImplementation is no function: it needs browserOnly in ${catalog}.`;
  return `${fix} Or mark the component browserOnly in ${catalog}, and let its file export a ComponentImplementation: the server then leaves it to the page.`;
}

/** A catalog that a package brings, with the name it has in `catalogs`. */
type Packaged = ServerCatalog & { readonly name: string; readonly document?: Buffer };

/** The name of a component, which is the beginning of a file's name in the output. */
const COMPONENT = /^[A-Z][A-Za-z0-9]*$/;

/**
 * The catalog of a package with the modules that the package was released with, and its document when `views.json`
 * names one. `@getforma/a2ui` names none: the standard's document comes with the server's crate. `file` is where the
 * package is looked for from.
 *
 * All of it is published, and nobody reads the `views.json` of a package. So each path in it leads to a file beside it,
 * with its links followed, and to one of the kind that it is there for.
 * Verified by: packages/build/tests/catalog-views.test.ts > "a package gives files of its own folder and of their kind, and the build says which entry is none"
 */
function broughtBy(from: string, name: string, file: string): ServerCatalog & { readonly document?: Buffer } {
  const list = realpathSync.native(entryOf(name, file, 'views.json', from === BASIC_PACKAGE ? 'give a server the views of the Basic Catalog' : 'give a server the views of its catalog', from));
  const folder = dirname(list);
  const refusal = (reason: string): Error => new Error(`BUILD-809 the build takes no catalog from ${from}: ${reason}. Install another release of ${from}, or take it out of catalogs`);
  const homes = (createRequire(file).resolve.paths(from) ?? []).map(each => join(each, from)).filter(existsSync);
  if (homes.length > 0 && !homes.some(home => isInside(list, realpathSync.native(home)))) throw refusal(`its views.json is a link to ${shownPath(list)}, which is no file of the package`);
  const take = (path: unknown, entry: string, kind: string, isKind: (bytes: Buffer) => boolean): Buffer => {
    const names = `its views.json names ${JSON.stringify(path)} as ${entry}`;
    let found: string, bytes: Buffer | undefined;
    try {
      found = realpathSync.native(join(folder, String(path)));
      if (isInside(found, folder)) bytes = readFileSync(found);
    } catch (error) {
      throw refusal(`${names}, and there is no such file (${(error as NodeJS.ErrnoException).code ?? String(error)})`);
    }
    if (bytes === undefined) throw refusal(`${names}, which leads to ${shownPath(found)}, outside the folder of views.json`);
    if (!isKind(bytes)) throw refusal(`${names}, which is no ${kind}`);
    return bytes;
  };
  const { id, server, views, document } = (jsonIn(readFileSync(list)) ?? {}) as { id?: unknown; server: CatalogManifest['server']; views?: unknown; document?: unknown };
  if (typeof id !== 'string' || typeof views !== 'object' || views === null) throw refusal('its views.json is no JSON with the "id" of a catalog and its "views"');
  const modules = new Map(Object.entries(views).map(([component, path]) => {
    if (!COMPONENT.test(component)) throw refusal(`its views.json has a view with the name ${JSON.stringify(component)}, which is not the name of a component: a capital, then letters and digits`);
    return [component, take(path, `the view of ${component}`, 'compiled module', isModule)] as const;
  }));
  return { id, server, modules, ...(document !== undefined && { document: take(document, 'its document', `JSON with the catalogId ${JSON.stringify(id)}`, bytes => idIn(bytes) === id) }) };
}

function jsonIn(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString());
  } catch {
    return undefined;
  }
}

function idIn(document: Buffer): string {
  const parsed = jsonIn(document) as { catalogId?: unknown } | null | undefined;
  return parsed === undefined ? 'not JSON' : String(parsed?.catalogId);
}

/** The path that an id names, without its first slash. The folder keeps a document apart from the build's own files, which have none. */
function pathOf(id: string): string | undefined {
  if (!URL.canParse(id)) return undefined;
  const { protocol, href, origin, pathname } = new URL(id);
  const isPlain = /^https?:$/.test(protocol) && href === id && href === origin + pathname;
  return isPlain && /^(?:\/[\w~-][\w.~-]*)+\/[\w~-][\w.~-]*\.json$/.test(pathname) ? pathname.slice(1) : undefined;
}
const noAddress = (id: string): string => `"${id}" is not an address the catalog can be served at. Use http or https, a folder and a file name that ends in .json, such as "https://example.com/catalogs/reports/v1/catalog.json"`;
