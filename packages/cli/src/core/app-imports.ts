// Where an import of the app's source leads (BB-243), for the lint layer's walk.
//
// The app's build is the judge: a file it bundles from inside the app root is a
// file the lint reads. So an import is led as esbuild leads it with the options
// of @getforma/build, in this order:
// - a relative path: the extensions and the index files that esbuild tries;
// - `paths`, then `baseUrl`, of the nearest tsconfig.json up to the app root,
//   with what it extends;
// - a `#name` of the nearest package.json's `imports`;
// - a package that node_modules links in from inside the app root, by its
//   package.json: `exports`, else `browser`, `module` or `main`, else an index.
//
// An installed package is not the app's source: its package.json says where a
// name leads (BB-257), and the walk opens none of its files. Nothing of a config
// or a package outside the app root is read: what was not read is told apart
// from what is not there, so that the lint can say it (D71f). An import of a
// folder there leads to the folder, whatever its package.json names (BB-253).
// Two rare forms of a package's package.json have no effect here: a `browser`
// map of files, and a `require` condition beside `import`.
//
// A name is compared with every key of `paths`, `imports` or `exports`. For a
// table that no app has (20,000 `paths`) that takes seconds, and is left so.

import { readdirSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { parseJson } from './json.js';
import { inNodeModules, realOrNull, type LinkedPackages } from './linked-packages.js';
import { CONFIG_FILE_CAP, readContained } from './project.js';
import { isInsideRel } from './render.js';

/** Where an import leads; null for the name of a package that is not there, or of an installed one that has no file for it. */
export type Lead =
  /** A file: a source or not, inside the app root or not; or a folder outside it. `byName`: a package's name led there. */
  | { file: string; byName: boolean }
  /**
   * The real folder of a package that is linked in from outside the app root.
   * Its package.json is not read: `file` is what the import names, as written.
   */
  | { linked: string; file: string; byName: true }
  /** An alias or a package of the app's, and no file was found for it; or it may be an alias of a config that was not read (`config`). */
  | { nowhere: 'file' | 'config' }
  | null;

/** An import that esbuild drops in TypeScript, since the file uses none of its names as a value: one of them is not marked as a type ('value'), or none is left ('type'). */
export type Unused = 'value' | 'type';

export interface AppImports {
  /** Where the import `specifier` of a file leads: `dir` is the real folder of the file. */
  (dir: string, specifier: string): Lead;
  /** Which of those the build keeps all the same in the files of a folder, by an option of tsconfig.json. */
  unusedKept(dir: string): readonly Unused[];
  listed: Listed;
  /** The package.json and config files that were read so far to lead them. */
  configsRead(): string[];
  /**
   * The app's own package.json files that are not strict JSON (BB-266), by
   * their real path: those read to lead the import `specifier` of a file, or,
   * with no specifier, those of its folder and the folders above it.
   */
  notStrict(dir: string, specifier?: string): readonly NotStrict[];
}

export interface NotStrict {
  file: string;
  line: number;
  column: number;
}

type Table = Record<string, unknown>;
const isTable = (value: unknown): value is Table => typeof value === 'object' && value !== null && !Array.isArray(value);
/** A string of a JSON text, to its end where it is not closed, so that a text is read through once. */
const STRING = String.raw`("(?:\\[^]|[^"\\])*(?:"|\\?$))`;
const COMMENTS = new RegExp(String.raw`${STRING}|//.*|/\*[^]*?(?:\*/|$)`, 'g');
const TRAILING_COMMAS = new RegExp(String.raw`${STRING}|,(?=\s*[}\]])`, 'g');

/** Where a JSON text stops being strict JSON, as npm and esbuild read it; null when it is. */
export function jsonError(text: string): { line: number; column: number } | null {
  try {
    parseJson(text);
    return null;
  } catch (err) {
    // Node tells the place of most errors. Of the others it is the first comment or trailing comma, else the file's start.
    const told = / in JSON at position (\d+)/.exec(String(err))?.[1];
    const extra = [COMMENTS, TRAILING_COMMAS].map((form) => [...text.matchAll(form)].find((m) => m[1] === undefined)?.index ?? Infinity);
    const at = told !== undefined ? Number(told) : Math.min(...extra);
    const before = text.slice(0, at === Infinity ? 0 : at).split('\n');
    return { line: before.length, column: before[before.length - 1].length + 1 };
  }
}

export function isFile(p: string): boolean {
  try {
    return statSync(p, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

/** Whether the listing of a file's folder holds its name. */
export type Listed = (file: string) => boolean;

/**
 * As esbuild finds a file (BB-280): it compares the last part of the path with
 * the folder's listing, whatever the letter case, but in the Unicode form that
 * is there. macOS opens the file by either form. A folder that cannot be listed
 * counts as one that holds it. Each folder is listed once in the life of the
 * function, one run of the layer.
 */
export function folderListings(): Listed {
  const listings = new Map<string, Set<string> | null>();
  const lower = (name: string) => name.replace(/./gsu, (c) => c.toLowerCase());
  return (file) => {
    const dir = path.dirname(file);
    let names = listings.get(dir);
    if (names === undefined) {
      try {
        names = new Set(readdirSync(dir));
      } catch {
        names = null;
      }
      listings.set(dir, names);
    }
    const name = path.basename(file);
    return names === null || names.has(name) || [...names].some((other) => lower(other) === lower(name));
  };
}

/** What esbuild adds to an import's path, in its order. */
export const BUILD_EXTENSIONS = ['', '.tsx', '.ts', '.jsx', '.js', '.css', '.json'];
/** The TypeScript that esbuild takes for a script that is not there. */
const TS_FOR_JS: ReadonlyArray<[RegExp, string[]]> = [
  [/\.jsx?$/, ['.ts', '.tsx']],
  [/\.mjs$/, ['.mts']],
  [/\.cjs$/, ['.cts']],
];
const behindScript = (base: string) => TS_FOR_JS.flatMap(([js, ts]) => (js.test(base) ? ts.map((ext) => base.replace(js, ext)) : []));

/** The files esbuild tries for an import's path, in its order. */
export function filesTried(base: string): string[] {
  return [...BUILD_EXTENSIONS.map((ext) => base + ext), ...behindScript(base)];
}

/** A relative import, and one that names a folder (`.`, `..`, `./list/`). */
export const RELATIVE = /^\.\.?(?:\/|$)/;
const FOLDER = /(?:^|\/)\.{0,2}$/;
/** A package's name, and the path in it. */
const PACKAGE = /^((?:@[^/]+\/)?[^/]+)(.*)$/s;
const NPM_NAME = /^(?:@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*$/i;
const URL_LIKE = /^(?:https?|data):|^\/\//;
const DECLARATIONS = /\.d\.[cm]?ts$/;
/** The conditions of package.json's `exports` that the build takes, and the most of them inside one another. */
const CONDITIONS = ['import', 'module', 'browser', 'default'];
const CONDITIONS_DEPTH = 16;
/** The most configs that extend one another in a row. */
const EXTENDS_DEPTH = 8;

/** The entry of a table of names and patterns for a name: its own, else the pattern with the most before its `*`; and what the `*` stands for. */
function matched(table: Table, name: string): { value: unknown; star: string } | null {
  if (Object.hasOwn(table, name)) return { value: table[name], star: '' };
  let best: { key: string; head: string; tail: string } | null = null;
  for (const key of Object.keys(table)) {
    const [head, tail, more] = key.split('*');
    if (tail === undefined || more !== undefined || name.length < head.length + tail.length || !name.startsWith(head) || !name.endsWith(tail)) continue;
    if (best === null || head.length > best.head.length || (head.length === best.head.length && tail.length > best.tail.length)) best = { key, head, tail };
  }
  return best && { value: table[best.key], star: name.slice(best.head.length, name.length - best.tail.length) };
}

/** The first target that a value of package.json's `exports` gives under the build's conditions. */
function target(value: unknown, depth = 0): string | null {
  if (typeof value === 'string') return value;
  if (depth === CONDITIONS_DEPTH) return null;
  const options = Array.isArray(value) ? value : isTable(value) ? Object.keys(value).filter((name) => CONDITIONS.includes(name)).map((name) => value[name]) : [];
  for (const option of options) {
    const found = target(option, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

const CONFIG_DIR = '${configDir}';

/** What a tsconfig.json, with what it extends, says of imports. */
interface Aliases {
  /** The folder of that tsconfig.json: what a leading `${configDir}` stands for, also in a config that it extends (BB-258). */
  dir: string;
  paths?: Table;
  /** The folder of the config that holds `paths`: they are relative to it where there is no baseUrl. */
  pathsIn?: string;
  baseUrl?: string;
  /** The options that keep an unused import. */
  verbatimModuleSyntax?: unknown;
  importsNotUsedAsValues?: unknown;
  preserveValueImports?: unknown;
  /** The names that JSX calls. */
  jsxFactory?: unknown;
  jsxFragmentFactory?: unknown;
  /** One of the configs was not read: it is outside the app root, not there, or not JSON. */
  partial: boolean;
}

/** Leads the imports of an app. What was read is kept for the life of the function, one run of the layer. */
export function appImports(root: string, packages: LinkedPackages, listed: Listed = folderListings()): AppImports {
  const isTop = (dir: string) => dir === root || path.dirname(dir) === dir;

  const tables = new Map<string, Table | null>();
  const manifests = new Map<string, NotStrict | null>();
  /** What was read of `notStrict` since it was last emptied. */
  const met = new Set<NotStrict>();
  /** The object in a JSON file inside the app root, which may hold comments and trailing commas; null when it is not there or was not read. */
  const table = (file: string): Table | null => {
    let found = tables.get(file);
    if (found === undefined) {
      found = null;
      const read = isFile(file) ? readContained(root, file, CONFIG_FILE_CAP) : null;
      if (read?.ok) {
        try {
          const value: unknown = parseJson(read.text.replace(COMMENTS, '$1').replace(TRAILING_COMMAS, '$1'));
          if (isTable(value)) found = value;
        } catch {
          // Not JSON: TypeScript says so of a config, and `notStrict` has a package.json.
        }
      }
      tables.set(file, found);
    }
    return found;
  };
  /** A folder's package.json, read to the end though it holds a comment or a trailing comma: where it leads is still known. */
  const manifest = (folder: string): Table | null => {
    const file = path.join(folder, 'package.json');
    let bad = manifests.get(file);
    if (bad === undefined) {
      const read = !installed(folder) && isFile(file) ? readContained(root, file, CONFIG_FILE_CAP) : null;
      const at = read?.ok ? jsonError(read.text) : null;
      bad = at && { file: realOrNull(file) ?? file, ...at };
      manifests.set(file, bad);
    }
    if (bad) met.add(bad);
    return table(file);
  };
  /** The folder of the nearest package.json, from a folder of the app up to its root. */
  const scopeOf = (dir: string): string | null => (manifest(dir) !== null ? dir : isTop(dir) ? null : scopeOf(path.dirname(dir)));

  /** Whether something is at a path, and is outside the app root. */
  const isOutside = (p: string): boolean => {
    const real = realOrNull(p);
    return real !== null && !isInsideRel(path.relative(root, real));
  };
  const found = (file: string) => isFile(file) && listed(file);
  const fileOf = (base: string) => filesTried(base).find(found) ?? null;
  /** The file of a folder: what its package.json's browser, module or main names, else its index. The folder itself, where its package.json is outside the app root. */
  const fileIn = (folder: string): string | null => {
    const own = manifest(folder);
    if (own === null && isFile(path.join(folder, 'package.json')) && isOutside(folder)) return folder;
    for (const field of ['browser', 'module', 'main']) {
      const main = own?.[field];
      const found = typeof main === 'string' ? fileOf(path.join(folder, main)) ?? fileOf(path.join(folder, main, 'index')) : null;
      if (found !== null) return found;
    }
    return fileOf(path.join(folder, 'index'));
  };
  /** The file or folder at a path; a `?query` or `#hash` is tried as a part of the name, and then without. */
  const at = (base: string): string | null => {
    const query = path.basename(base).search(/(?!^)[?#]/);
    return fileOf(base) ?? fileIn(base) ?? (query === -1 ? null : at(path.join(path.dirname(base), path.basename(base).slice(0, query))));
  };
  /** What package.json's `exports` or `imports` give for a name. */
  const given = (map: unknown, name: string): string | null => {
    const found = matched(isTable(map) && Object.keys(map).some((key) => /^[.#]/.test(key)) ? map : { '.': map }, name);
    return found && (target(found.value)?.replaceAll('*', () => found.star) ?? null);
  };
  /** The file of a package's folder that they give: they name it in full. */
  const exported = (folder: string, to: string | null): string | null => {
    const base = to?.startsWith('./') ? path.join(folder, to) : null;
    const file = base === null ? undefined : [base, ...behindScript(base)].find(found);
    return file === undefined || DECLARATIONS.test(file) ? null : file;
  };

  const configs = new Map<string, Aliases>();
  /** What a config says, read for the tsconfig.json of the folder `start`. */
  const aliasesIn = (config: string, start = path.dirname(config), depth = 0): Aliases => {
    const key = `${start}\0${config}`;
    const known = configs.get(key);
    if (known) return known;
    const own = depth < EXTENDS_DEPTH ? table(config) : null;
    const found: Aliases = { dir: start, partial: own === null };
    configs.set(key, found);
    const dir = path.dirname(config);
    for (const name of [own?.extends ?? []].flat()) {
      const base = typeof name === 'string' ? extended(dir, name) : null;
      const from: Aliases = base === null ? { dir: start, partial: true } : aliasesIn(base, start, depth + 1);
      Object.assign(found, from, { partial: found.partial || from.partial });
    }
    const options = isTable(own?.compilerOptions) ? own.compilerOptions : {};
    if (typeof options.baseUrl === 'string') found.baseUrl = pathOf(found, dir, options.baseUrl);
    if (isTable(options.paths)) Object.assign(found, { paths: options.paths, pathsIn: dir });
    for (const name of ['verbatimModuleSyntax', 'importsNotUsedAsValues', 'preserveValueImports', 'jsxFactory', 'jsxFragmentFactory'] as const) if (name in options) found[name] = options[name];
    return found;
  };
  /** The path that a config gives, from the folder `from` unless it is written with `${configDir}`. */
  const pathOf = (aliases: Aliases, from: string, name: string) => (name.startsWith(CONFIG_DIR) ? path.join(aliases.dir, name.slice(CONFIG_DIR.length)) : path.resolve(from, name));
  /** The config that an `extends` names: by its path, or in a package. */
  const extended = (dir: string, name: string): string | null => {
    const [, pkg = '', rest = ''] = PACKAGE.exec(name) ?? [];
    const base = RELATIVE.test(name) || path.isAbsolute(name) ? path.resolve(dir, name) : path.join(packages.folder(dir, pkg) ?? path.join(dir, 'node_modules', pkg), rest);
    return [base, `${base}.json`, path.join(base, 'tsconfig.json')].find(isFile) ?? null;
  };
  const nearest = new Map<string, Aliases | null>();
  /** The aliases of the nearest tsconfig.json, from a folder of the app up to its root. */
  const aliasesFor = (dir: string): Aliases | null => {
    let found = nearest.get(dir);
    if (found === undefined) {
      const config = ['tsconfig.json', 'jsconfig.json'].map((name) => path.join(dir, name)).find(isFile);
      found = config !== undefined ? aliasesIn(config) : isTop(dir) ? null : aliasesFor(path.dirname(dir));
      nearest.set(dir, found);
    }
    return found;
  };

  /** Whether a path is in a node_modules folder: one of the app's, for a path inside its root. */
  const installed = (p: string) => {
    const rel = path.relative(root, p);
    return inNodeModules(isInsideRel(rel) ? rel : p);
  };
  /** What was found: as it was reached, or by its real path where that went through node_modules. */
  const to = (file: string, byName = false): Lead => ({ file: (installed(file) ? realOrNull(file) : null) ?? file, byName });

  const lead = (dir: string, specifier: string): Lead => {
    if (RELATIVE.test(specifier)) {
      const base = path.resolve(dir, specifier);
      const file = FOLDER.test(specifier) ? fileIn(base) : at(base);
      return file !== null ? to(file) : isOutside(base) ? to(base) : null;
    }
    const aliases = aliasesFor(dir);
    const alias = aliases?.paths ? matched(aliases.paths, specifier) : null;
    // An alias to declarations is TypeScript's alone.
    const targets = [alias?.value ?? []].flat().filter((name): name is string => typeof name === 'string' && !DECLARATIONS.test(name));
    const bases = targets.map((name) => pathOf(aliases!, aliases!.baseUrl ?? aliases!.pathsIn!, name.replace('*', () => alias!.star)));
    if (aliases?.baseUrl !== undefined) bases.push(path.join(aliases.baseUrl, specifier));
    if (path.isAbsolute(specifier)) bases.push(specifier);
    for (const base of bases) {
      const file = at(base);
      if (file !== null) return to(file);
    }
    // A folder outside the app root is there, whatever the build finds in it.
    const outside = bases.find(isOutside);
    const nowhere: Lead = outside !== undefined ? to(outside) : { nowhere: aliases?.partial && alias === null ? 'config' : 'file' };
    const scope = scopeOf(dir);
    const own = scope === null ? null : manifest(scope);
    if (specifier.startsWith('#')) {
      if (scope === null) return nowhere;
      const name = given(own?.imports, specifier);
      // One that is no path is a package's, as an import of it in that folder.
      if (name !== null && /^[^./#]/.test(name)) return lead(scope, name);
      const file = exported(scope, name);
      return file === null ? nowhere : to(file);
    }
    if (isBuiltin(specifier) || URL_LIKE.test(specifier)) return null;
    const [, name = '', rest = ''] = PACKAGE.exec(specifier) ?? [];
    // A package with exports may name itself.
    const folder = own?.name === name && own.exports ? scope : packages.folder(dir, name);
    if (folder === null) return alias !== null || aliases?.partial || outside !== undefined || !NPM_NAME.test(name) ? nowhere : null;
    if (!installed(folder) && !isInsideRel(path.relative(root, folder))) return { linked: folder, file: path.join(folder, rest), byName: true };
    const exports = manifest(folder)?.exports ?? null;
    const file = exports !== null ? exported(folder, given(exports, `.${rest}`)) : rest ? at(path.join(folder, rest)) : fileIn(folder);
    return file !== null ? to(file, true) : installed(folder) ? null : { nowhere: 'file' };
  };
  const leads = new Map<string, { to: Lead; notStrict: NotStrict[] }>();
  const known = (dir: string, specifier: string) => {
    const key = `${dir}\0${specifier}`;
    let found = leads.get(key);
    if (found === undefined) {
      met.clear();
      found = { to: lead(dir, specifier), notStrict: [...met] };
      leads.set(key, found);
    }
    return found;
  };
  const above = new Map<string, readonly NotStrict[]>();
  const notStrictAbove = (dir: string): readonly NotStrict[] => {
    let found = above.get(dir);
    if (found === undefined) {
      met.clear();
      manifest(dir);
      const own = [...met];
      found = isTop(dir) ? own : [...own, ...notStrictAbove(path.dirname(dir))];
      above.set(dir, found);
    }
    return found;
  };
  return Object.assign((dir: string, specifier: string) => known(dir, specifier).to, {
    listed,
    configsRead: () => [...tables.keys()].filter(isFile),
    notStrict: (dir: string, specifier?: string) => (specifier === undefined ? notStrictAbove(dir) : known(dir, specifier).notStrict),
    unusedKept(dir: string): Unused[] {
      const { verbatimModuleSyntax, importsNotUsedAsValues, preserveValueImports, jsxFactory = 'h', jsxFragmentFactory = 'Fragment', partial } = aliasesFor(dir) ?? {};
      if (verbatimModuleSyntax === true || importsNotUsedAsValues === 'preserve' || importsNotUsedAsValues === 'error') return ['value', 'type'];
      const kept: Unused[] = [];
      // Where JSX calls other names than the build's own, any name may be used.
      if (preserveValueImports === true || jsxFactory !== 'h' || jsxFragmentFactory !== 'Fragment') kept.push('value');
      // A config that was not read may hold verbatimModuleSyntax. Then the build keeps an import whose names are all marked as types.
      if (partial && verbatimModuleSyntax === undefined) kept.push('type');
      return kept;
    },
  });
}
