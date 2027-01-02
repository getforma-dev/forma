/**
 * @getforma/build: the pictures and fonts that a style sheet names (FORMA-655).
 *
 * `url(./images/layers.png)` in a sheet is the file beside that sheet, also where the sheet is a library's and was
 * reached by `@import`. The build writes the file to the output with the hash of its content in its name, and the sheet
 * names it there. That holds for a sheet that a page imports and for `cssEntries` alike. An address that is not relative,
 * `data:`, `https:`, `//host`, `/static/pin.png` or `#name`, stays word for word, and nothing is ever fetched.
 *
 * Without a file, an address in a sheet that a page imports stops the build. In `cssEntries` it stays as it is written, with
 * one warning for all: before 3.3 the build left every address there alone, and a server may answer it.
 *
 * What a sheet names is published, and most sheets come with a package that nobody reads. So only pictures and fonts are
 * taken, and the sheet of an installed package gets files of packages alone, whatever path or link leads out of them. The
 * same holds for the sheets that it imports (`SheetFiles.stray`).
 *
 * Verified by: packages/build/tests/sheet-files.test.ts
 */
import type { ImportKind, OnResolveResult, Plugin } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import nodeModule from 'node:module';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { addressesIn, lineAt, withAddresses } from './css-read.js';

const KINDS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'cur', 'apng', 'bmp', 'woff2', 'woff', 'ttf', 'otf', 'eot'];
/** The name of a file that a sheet can bring, in the output. */
export const SHEET_FILE = new RegExp(`\\.(?:${KINDS.join('|')})$`);

/** Where forma-server serves the output. */
const SERVED = '/_assets/';

/** An address that leads to a file beside its sheet: no scheme, no host, no first slash, and more than `?a` or `#b`. */
export const isRelative = (address: string): boolean => !/^(?:[/?#]|[a-z][a-z\d+.-]*:|$)/i.test(address);

/** `address` as a string of CSS. */
export const cssString = (address: string): string => `"${address.replace(/["\\\n\r\f]/g, character => `\\${character.charCodeAt(0).toString(16)} `)}"`;

/** An address that no file answers. */
export interface Unanswered {
  sheet: string;
  address: string;
  /** What is wrong, with the path that was looked at. */
  reason: string;
  /** The file is there, and `sheet` is a package's that cannot bring it. */
  isStray?: true;
}

/**
 * A path as messages show it: from the folder of the build, with slashes. That folder can have two names, as on Windows,
 * which shortens `runneradmin` to `RUNNER~1`. A file is then near to the one under which it was found.
 */
export function shownPath(path: string): string {
  const [named, real] = [process.cwd(), realpathSync.native(process.cwd())].map(folder => relative(folder, path) || path) as [string, string];
  return (real.length < named.length ? real : named).split(sep).join('/');
}

/** Whether `file` is in `folder`. Both are real paths, as `realpathSync.native` gives them: with the letters that the disk has. */
export const isInside = (file: string, folder: string): boolean => file.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** Whether a real path is that of an installed package. One that is linked from a folder of the application's own has no such path. */
const isInstalled = (real: string): boolean => /[\\/]node_modules[\\/]/.test(real);

/** The name of a package, where `path` begins with one. */
const nameIn = (path: string): string | undefined => /^(?:@[^/\\?#]+\/)?[^./\\?#][^/\\?#]*/.exec(path)?.[0];

/** Where Yarn's Plug'n'Play has the package: there no `node_modules` holds a link to one of the workspace. */
function folderByYarn(name: string, sheet: string): string | undefined {
  const { findPnpApi } = nodeModule as { findPnpApi?: (from: string) => { resolveToUnqualified(name: string, from: string): string | null } | null };
  try { return findPnpApi?.(sheet)?.resolveToUnqualified(name, sheet) ?? undefined; } catch { return undefined; }
}

/** Whether the bundler looks for packages with Yarn's Plug'n'Play: where it has one of these files in `folder` or above it. */
function hasPlugnplay(folder: string): boolean {
  for (let at = folder, below = ''; at !== below; below = at, at = dirname(at)) if (['.pnp.data.json', '.pnp.cjs', '.pnp.js'].some(file => existsSync(join(at, file)))) return true;
  return false;
}

/** Marks the question of a plugin for the bundler's own answer. */
export const ITS_OWN = Symbol();

export class SheetFiles {
  /** The files by their names in the output. */
  readonly files = new Map<string, Uint8Array>();
  /** By the path of a file, its name in the output. A production build bundles more than once, and each time reads the same. */
  private readonly read = new Map<string, string>();

  /** Folders of the application that is built: where the build runs, and those of its entries. A folder that has one of them in it is the application, or is above it. */
  private readonly ofApplication: readonly string[];
  private readonly isPlugnplay: boolean;

  /** `fontDir` is the folder whose `.woff2` files the build copies under their own names. */
  constructor(private readonly fontDir: string | undefined, entries: readonly string[], private readonly watch = false) {
    this.ofApplication = [process.cwd(), ...entries.map(entry => dirname(entry)).filter(existsSync)].map(folder => realpathSync.native(folder));
    this.isPlugnplay = hasPlugnplay(process.cwd());
  }

  /**
   * Why `sheet` cannot bring `file`, to which its `address` led. The sheet of an installed package brings files of
   * packages in `node_modules`, installed or linked, and no other. A package is what is in a `node_modules` above the
   * sheet, and what the address names there, before its links are followed: each layout of npm, pnpm and Yarn links or
   * keeps packages somewhere else. A link there can also come from an installed package: `"x": "file:../../src"` in its
   * dependencies makes npm link that folder. So what is linked has to have a `package.json`, and is neither the
   * application nor a folder above it. The sheet of a package that is linked from a folder of the application's own brings
   * what it likes, as the application's does.
   */
  stray(file: string, sheet: string, address: string): Unanswered | undefined {
    const real = realpathSync.native(file), from = realpathSync.native(sheet);
    if (!isInstalled(from)) return undefined;
    const unlinked = fileOf(address, from).file, named = nameIn(address);
    let isOwn = false;
    const isOfPackage = (at: string | undefined): boolean => {
      if (at === undefined || !existsSync(join(at, 'package.json'))) return false;
      const folder = realpathSync.native(at);
      if (!isInside(real, folder)) return false;
      if (!this.ofApplication.some(own => isInside(own + sep, folder))) return true;
      isOwn ||= this.ofApplication.some(own => isInside(real, own));
      return false;
    };
    for (let above = dirname(from), below = ''; above !== below; below = above, above = dirname(above)) {
      const installed = join(above, 'node_modules');
      if (isInside(real, installed)) return undefined;
      const beside = isInside(unlinked, installed) ? nameIn(relative(installed, unlinked).split(sep).join('/')) : undefined;
      for (const name of [beside, named]) if (name !== undefined && isOfPackage(join(installed, name))) return undefined;
    }
    if (named !== undefined && isOfPackage(folderByYarn(named, sheet))) return undefined;
    // Plug'n'Play keeps a package in a place that only Yarn knows, and a build can run without Yarn.
    if (this.isPlugnplay && isInstalled(real) && !address.startsWith('.') && !existsSync(unlinked)) return undefined;
    const reason = isOwn ? 'is a file of your application, and the sheet of an installed package cannot name one' : 'is in no package of node_modules, and the sheet of an installed package can name no other file';
    return { sheet, address, reason: `${shownPath(real)} ${reason}`, isStray: true };
  }

  /** What `sheet` has to say for its relative `address`, or why no file answers it. */
  addressOf(address: string, sheet: string): string | Unanswered {
    const { file, rest } = fileOf(address, sheet);
    const unanswered = (reason: string): Unanswered => ({ sheet, address, reason });
    try {
      const real = realpathSync(file);
      if (!statSync(real).isFile()) return unanswered(`${shownPath(file)} is not a file`);
      if (!SHEET_FILE.test(file.toLowerCase())) return unanswered(`${shownPath(file)} is neither a picture nor a font (${KINDS.join(', ')})`);
      const stray = this.stray(real, sheet, address);
      if (stray !== undefined) return stray;
      // A page preloads the copy. Under a second name the browser would load the same font twice. `native` spells the name
      // as the folder does, where a file system ignores case and the address has another.
      if (this.copies(real)) return SERVED + encodeURIComponent(basename(realpathSync.native(real))) + rest;
      return SERVED + this.nameOf(real, file) + rest;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? String(error);
      if (!['ENOENT', 'ENOTDIR'].includes(code)) return unanswered(`${shownPath(file)} cannot be read (${code})`);
    }
    // The output is one folder, so the name of a font that `fontDir` copies there has always led to it.
    const [, name] = /^(?:\.\/)?([^/?#]+)/.exec(address) ?? [];
    const copy = this.fontDir !== undefined && name !== undefined && basename(file) === decoded(name) ? join(this.fontDir, decoded(name)) : undefined;
    return copy !== undefined && existsSync(copy) && readdirSync(this.fontDir!).includes(basename(copy)) && this.copies(realpathSync(copy)) ? address : unanswered(`there is no file ${shownPath(file)}`);
  }

  /** Whether the build copies this font from `fontDir` under its own name. */
  private copies(real: string): boolean {
    return this.fontDir !== undefined && real.endsWith('.woff2') && existsSync(this.fontDir) && dirname(real) === realpathSync(this.fontDir);
  }

  /**
   * The name in the output: that of the file in plain letters, so that it is the same in an address, and the hash. In small
   * ones, because two names that differ in nothing else are one file on many systems, and a server compares them exactly.
   */
  private nameOf(real: string, file: string): string {
    const known = this.watch ? undefined : this.read.get(file);
    if (known !== undefined) return known;
    const bytes = readFileSync(real);
    const ending = extname(file);
    const plain = basename(file, ending).replace(/[^\w-]+/g, '-').slice(0, 100).toLowerCase();
    const name = `${plain}.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}${ending.toLowerCase()}`;
    this.files.set(name, bytes);
    this.read.set(file, name);
    return name;
  }

  /** Those of the files that `css` names, as the build wrote it. */
  namedIn(css: string): string[] {
    return [...this.files.keys()].filter(name => css.includes(SERVED + name));
  }

  writeTo(folder: string): void {
    for (const [name, bytes] of this.files) writeFileSync(join(folder, name), bytes);
  }

  /**
   * For the bundler. An address without a file is added to `unanswered` and the bundling goes on, so that all of them
   * are known at its end. Without that list, as on a save in watch mode, it is an error of the bundler at its place.
   */
  plugin(unanswered?: Unanswered[]): Plugin {
    return {
      name: 'forma-sheet-files',
      setup: builder => {
        /** What a package's sheet imports, or has a class from (`composes`), when it is not the package's to bring. */
        const refusal = async (path: string, sheet: string, kind: ImportKind): Promise<OnResolveResult | undefined> => {
          const found = await builder.resolve(path, { kind, importer: sheet, namespace: 'file', resolveDir: dirname(sheet), pluginData: ITS_OWN });
          // What is not found has the bundler's own message.
          const stray = found.errors.length > 0 || found.external || found.namespace !== 'file' ? undefined : this.stray(found.path, sheet, path);
          if (stray === undefined) return undefined;
          if (!unanswered) return { errors: [{ text: inPlace(path, stray) }] };
          unanswered.push(stray);
          return { path, external: true };
        };
        builder.onResolve({ filter: /^/, namespace: 'file' }, ({ kind, path, importer, pluginData }) => {
          if (pluginData === ITS_OWN) return undefined;
          if (kind === 'import-rule' && path.startsWith('/')) return { path, external: true };
          if (kind === 'import-rule' || kind === 'composes-from') return isInstalled(realpathSync.native(importer)) ? refusal(path, importer, kind) : undefined;
          if (kind !== 'url-token') return undefined;
          if (!isRelative(path)) return { path, external: true };
          const found = this.addressOf(path, importer), watchFiles = [fileOf(path, importer).file];
          if (typeof found === 'string') return { path: found, external: true, watchFiles };
          if (!unanswered) return { errors: [{ text: inPlace(`url(${path})`, found) }], watchFiles };
          unanswered.push(found);
          return { path, external: true };
        });
        builder.onLoad({ filter: /\.css$/, namespace: 'file' }, ({ path }) => {
          const css = readFileSync(path, 'utf8');
          if (!/image-set\(/i.test(css)) return undefined;
          return { contents: withUrls(css), loader: path.endsWith('.module.css') ? 'local-css' : 'css' };
        });
      },
    };
  }
}

/** The bundler takes `image-set("a.png" 1x)` as it is written. It means `image-set(url("a.png") 1x)`, which it reads. */
export const withUrls = (css: string): string => withAddresses(css, ({ kind, value }) => (kind === 'image' ? `url(${cssString(value)})` : undefined));

/** The file that a relative address leads to. `?v=4.7.0` and `#iefix` are no part of its name, and stay behind the new one. */
export function fileOf(address: string, sheet: string): { file: string; rest: string } {
  const [, path = '', rest = ''] = /^([^?#]*)([^]*)$/.exec(address) ?? [];
  return { file: resolve(dirname(realpathSync(sheet)), decoded(path)), rest };
}

/** An address is written with `%20`, and the name of its file is not. */
function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** One line for each address, with its sheet and the lines on which it stands there. */
function linesOf(unanswered: readonly Unanswered[], more: (address: string) => string = () => ''): string {
  const found = unanswered.map(({ sheet, address, reason }) => {
    const css = readFileSync(sheet, 'utf8'), path = shownPath(realpathSync(sheet));
    const at = [...new Set(addressesIn(css).filter(({ value }) => value === address).map(({ start }) => lineAt(css, start)))];
    const text = `${path}${at.length > 0 ? `:${at.join(', ')}` : ''}  ${address}: ${reason}${more(address)}`.replace(/[\u0000-\u001f\u007f]/g, '?'); // A package's sheet can say anything.
    return { path, line: at[0] ?? 0, text };
  });
  // The bundler reads sheets side by side, so they come in any order.
  found.sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1));
  return [...new Set(found.map(({ text }) => text))].join('\n  - ');
}

/** What to do about the addresses that no file answers, and about those that a package's sheet cannot have, where there are any. */
const wayOut = (unanswered: readonly Unanswered[], ofOthers: string): string => [
  ...(unanswered.some(({ isStray }) => !isStray) ? [ofOthers] : []),
  ...(unanswered.some(({ isStray }) => isStray) ? [STRAY_WAY_OUT] : []),
].join('\n  ');
const STRAY_WAY_OUT = 'For the sheet of an installed package there are two ways. Take the address out of it with a patch of the package, and name the file in a sheet of your own. Or keep the package in a folder of your own that node_modules links to: then its sheets can name any file of yours.';

/** The message of the bundler at the place of an address. */
const inPlace = (address: string, { reason, isStray }: Unanswered): string => `${address}: ${reason}${isStray ? `. ${STRAY_WAY_OUT}` : ''}`;

/** The refusal for the sheets that pages import. */
export const unansweredError = (unanswered: readonly Unanswered[]): Error => new Error(`@getforma/build: a style sheet names a file that the build cannot take
  - ${linesOf(unanswered)}
  ${wayOut(unanswered, 'A relative address is a file beside the sheet that says it. Correct the address, or put the file there. An address that your server answers itself begins with a slash, as in url(/static/pin.png).')}`);

/** What a browser asks for when a sheet of the output says `address`. */
function askedFor(address: string): string {
  const server = 'http://localhost';
  return URL.canParse(address, server + SERVED) ? new URL(address, server + SERVED).href.replace(server, '') : address;
}

/** The one warning for the addresses in `cssEntries` that stay as they are. */
export const leftWarning = (left: readonly Unanswered[]): string => `cssEntries: the build has no file for these addresses, and leaves them as they are written
  - ${linesOf(left, address => `. A browser will ask for ${askedFor(address)}`)}
  ${wayOut(left, 'Where your server answers what the browser asks for, write that in the sheet, with its slash in front, and the build says nothing of it. Where it does not, correct the address, or put the file there.')}`;
